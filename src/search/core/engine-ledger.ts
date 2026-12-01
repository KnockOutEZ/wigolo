// On-disk engine health ledger: one JSON record per engine under
// `<dataDir>/engine-health/`, so a rest learned in one process (a CLI call, the
// MCP server, the daemon) holds in the next.
//
// Each update runs under a per-engine lock file, so two processes recording the
// same engine do not lose each other's failure (and with it a rest). The one
// exception: a lock held past LOCK_WAIT_MS by a crashed or stalled holder, when
// the update runs without it rather than stall a search. The record is replaced
// by an atomic rename, so a lock-free reader always sees a whole record.

import { randomUUID } from 'node:crypto';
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
  /** Parsed `Retry-After`, in ms. When finite it sets the rest exactly (capped at one day). */
  retryAfterMs?: number;
}

const CHALLENGE_REST_MS = 10 * 60_000;
/** Failures below this count are blips and earn no rest. */
const BACKOFF_THRESHOLD = 3;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
const RETRY_AFTER_MAX_MS = 24 * 60 * 60_000;
/** A lock older than this (or dated this far ahead) was left by a process that died mid-update. */
const LOCK_STALE_MS = 2_000;
const LOCK_WAIT_MS = 1_000;

function ledgerDir(): string {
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
  } catch (err) {
    // Best effort: a failed cleanup must never hide the write or rename error.
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* the original error is the one worth reporting */
    }
    throw err;
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Holds the engine's lock file for the read-compute-write. Waits are about a
// millisecond in practice. If the lock cannot be had within LOCK_WAIT_MS the
// update runs without it: a health record must never stall a search. Two such
// updates can then overwrite each other.
function withEngineLock<T>(engine: string, update: () => T): T {
  mkdirSync(ledgerDir(), { recursive: true });
  const lock = `${recordPath(engine)}.lock`;
  // Written into the lock, so the holder only removes a lock it still owns.
  const token = `${process.pid}-${randomUUID()}`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  let owned = false;
  while (!owned) {
    let fd: number;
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
      // Math.abs: a lock dated in the future by a skewed clock is no fresher than a dead one.
      if (Math.abs(age) > LOCK_STALE_MS) {
        rmSync(lock, { force: true });
        continue;
      }
      if (Date.now() > deadline) break;
      sleepSync(1);
      continue;
    }
    try {
      writeFileSync(fd, token);
    } catch (err) {
      // Best effort, so the write error is the one reported.
      try {
        closeSync(fd);
        rmSync(lock, { force: true });
      } catch {
        /* the stale check clears it later */
      }
      throw err;
    }
    closeSync(fd);
    owned = true;
  }
  try {
    return update();
  } finally {
    if (owned) releaseLock(lock, token);
  }
}

// A holder that stalled past LOCK_STALE_MS may have lost its lock to a successor;
// it must not delete the successor's. Never throws, so it cannot hide an update error.
function releaseLock(lock: string, token: string): void {
  try {
    if (readFileSync(lock, 'utf8') === token) rmSync(lock, { force: true });
  } catch {
    /* already gone, or unreadable: leave it to the stale check */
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
    const retryAfterMs = failure.retryAfterMs;
    // NaN or Infinity would be stored as null and lose the streak: treat as absent.
    if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs)) {
      restingUntil = now + Math.min(Math.max(0, retryAfterMs), RETRY_AFTER_MAX_MS);
    } else {
      let restMs = backoffMs(consecutiveFailures);
      if (failure.reason === 'challenge') restMs = Math.max(restMs, CHALLENGE_REST_MS);
      // A failure never shortens a rest already in force. A rest further out
      // than any rule allows came from a skewed clock and is cut to the cap.
      const held = Math.min(prev?.restingUntil ?? 0, now + RETRY_AFTER_MAX_MS);
      restingUntil = Math.max(held, restMs > 0 ? now + restMs : 0);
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

/** Milliseconds the engine has left to rest; 0 when it may be called. Never more than one day. */
export function restRemainingMs(engine: string, now = Date.now()): number {
  const record = readEngineRecord(engine);
  return record ? Math.min(Math.max(0, record.restingUntil - now), RETRY_AFTER_MAX_MS) : 0;
}

/** Forget every engine. Test runs and referee sets call this before they start. */
export function resetEngineLedger(): void {
  rmSync(ledgerDir(), { recursive: true, force: true });
}
