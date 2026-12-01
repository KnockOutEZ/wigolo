// On-disk engine health ledger: one JSON record per engine under
// `<dataDir>/engine-health/`, so a rest learned in one process (a CLI call, the
// MCP server, the daemon) holds in the next.
//
// Each update runs under a per-engine lock file, so two processes recording the
// same engine never lose each other's failure (and with it a rest). The record
// is replaced by an atomic rename, so a lock-free reader always sees a whole
// record.

import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getConfig } from '../../config.js';

const REASONS = ['challenge', 'rate-limit', 'timeout', 'error'] as const;
export type EngineFailureReason = (typeof REASONS)[number];

export interface EngineRecord {
  engine: string;
  lastSuccessAt?: number;
  lastFailureAt?: number;
  /** Reason of the last failure. Kept after a success for diagnosis. */
  reason?: EngineFailureReason;
  consecutiveFailures: number;
  /** Epoch ms before which the engine should not be called. 0 = not resting. */
  restingUntil: number;
}

export interface EngineFailure {
  reason: EngineFailureReason;
  /** Parsed `Retry-After`, in ms. When present it sets the rest exactly. */
  retryAfterMs?: number;
}

export const CHALLENGE_REST_MS = 10 * 60_000;
/** Failures below this count are blips and earn no rest. */
const BACKOFF_THRESHOLD = 3;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
const RETRY_AFTER_MAX_MS = 24 * 60 * 60_000;
/** A lock older than this was left by a process that died mid-update. */
const LOCK_STALE_MS = 2_000;
const LOCK_WAIT_MS = 1_000;

export function ledgerDir(): string {
  return join(getConfig().dataDir, 'engine-health');
}

// Engine names are plugin-controllable; encode anything outside [a-z0-9-] so a
// name can neither leave the directory nor collide with another name's file.
function recordPath(engine: string): string {
  const safe = engine.replace(/[^a-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);
  return join(ledgerDir(), `${safe}.json`);
}

function isTime(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

export function readEngineRecord(engine: string): EngineRecord | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(recordPath(engine), 'utf8'));
  } catch {
    return undefined;
  }
  const r = raw as Partial<EngineRecord> | null;
  if (
    !r ||
    r.engine !== engine ||
    !Number.isSafeInteger(r.consecutiveFailures) ||
    (r.consecutiveFailures as number) < 0 ||
    !isTime(r.restingUntil) ||
    (r.lastSuccessAt !== undefined && !isTime(r.lastSuccessAt)) ||
    (r.lastFailureAt !== undefined && !isTime(r.lastFailureAt)) ||
    (r.reason !== undefined && !REASONS.includes(r.reason))
  ) {
    return undefined;
  }
  return r as EngineRecord;
}

function writeRecord(record: EngineRecord): void {
  const path = recordPath(record.engine);
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  try {
    writeFileSync(tmp, JSON.stringify(record), 'utf8');
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, path);
        return;
      } catch (err) {
        // Windows refuses to replace a file another process has open for a moment.
        const code = (err as NodeJS.ErrnoException).code;
        if (attempt >= 20 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw err;
      }
    }
  } finally {
    rmSync(tmp, { force: true });
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Holds the engine's lock file for the read-compute-write. Waits are
// microseconds in practice. If the lock cannot be had within LOCK_WAIT_MS the
// update runs anyway: a health record must never stall a search.
function withEngineLock<T>(engine: string, update: () => T): T {
  mkdirSync(ledgerDir(), { recursive: true });
  const lock = `${recordPath(engine)}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(lock, 'wx');
    } catch (err) {
      // EPERM: Windows reports a lock file pending deletion this way.
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST' && code !== 'EPERM') throw err;
      let age = 0;
      try {
        age = Date.now() - statSync(lock).mtimeMs;
      } catch {
        continue;
      }
      if (age > LOCK_STALE_MS) {
        rmSync(lock, { force: true });
        continue;
      }
      if (Date.now() > deadline) break;
      sleepSync(1);
    }
  }
  try {
    return update();
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
      rmSync(lock, { force: true });
    }
  }
}

function backoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures < BACKOFF_THRESHOLD) return 0;
  return Math.min(BACKOFF_BASE_MS * 2 ** (consecutiveFailures - BACKOFF_THRESHOLD), BACKOFF_MAX_MS);
}

export function recordEngineFailure(engine: string, failure: EngineFailure, now = Date.now()): EngineRecord {
  return withEngineLock(engine, () => {
    const prev = readEngineRecord(engine);
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
    let restingUntil: number;
    if (failure.retryAfterMs !== undefined) {
      restingUntil = now + Math.min(failure.retryAfterMs, RETRY_AFTER_MAX_MS);
    } else {
      let restMs = backoffMs(consecutiveFailures);
      if (failure.reason === 'challenge') restMs = Math.max(restMs, CHALLENGE_REST_MS);
      // A failure never shortens a rest already in force.
      restingUntil = Math.max(prev?.restingUntil ?? 0, restMs > 0 ? now + restMs : 0);
    }
    const record: EngineRecord = {
      engine,
      ...(prev?.lastSuccessAt !== undefined ? { lastSuccessAt: prev.lastSuccessAt } : {}),
      lastFailureAt: now,
      reason: failure.reason,
      consecutiveFailures,
      restingUntil,
    };
    writeRecord(record);
    return record;
  });
}

export function recordEngineSuccess(engine: string, now = Date.now()): EngineRecord {
  return withEngineLock(engine, () => {
    const prev = readEngineRecord(engine);
    const record: EngineRecord = {
      engine,
      lastSuccessAt: now,
      ...(prev?.lastFailureAt !== undefined ? { lastFailureAt: prev.lastFailureAt } : {}),
      ...(prev?.reason !== undefined ? { reason: prev.reason } : {}),
      consecutiveFailures: 0,
      restingUntil: 0,
    };
    writeRecord(record);
    return record;
  });
}

/** Milliseconds the engine has left to rest; 0 when it may be called. */
export function restRemainingMs(engine: string, now = Date.now()): number {
  const record = readEngineRecord(engine);
  return record ? Math.max(0, record.restingUntil - now) : 0;
}

/** Forget every engine. Test runs and referee sets call this before they start. */
export function resetEngineLedger(): void {
  rmSync(ledgerDir(), { recursive: true, force: true });
}

/** Parse a `Retry-After` header (delta-seconds or HTTP date) into ms, capped at one day. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Math.min(Number(trimmed) * 1000, RETRY_AFTER_MAX_MS);
  if (!/[a-z]/i.test(trimmed)) return undefined;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.min(Math.max(0, at - now), RETRY_AFTER_MAX_MS);
}
