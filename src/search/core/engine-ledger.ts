// On-disk engine health ledger: one JSON record per engine under
// `<dataDir>/engine-health/`, so a rest learned in one process (a CLI call, the
// MCP server, the daemon) holds in the next.
//
// One file per engine, each replaced by an atomic rename: a reader always sees
// a whole record, and two processes recording different engines never touch
// the same file. Two processes recording the SAME engine at the same instant
// race read-modify-write and the later write wins; both are fresh observations
// of that engine, so the cost is at most one missed step of back-off.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getConfig } from '../../config.js';

export type EngineFailureReason = 'challenge' | 'rate-limit' | 'timeout' | 'error';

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

export function ledgerDir(): string {
  return join(getConfig().dataDir, 'engine-health');
}

// Engine names are plugin-controllable; encode anything outside [a-z0-9-] so a
// name can neither leave the directory nor collide with another name's file.
function recordPath(engine: string): string {
  const safe = engine.replace(/[^a-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);
  return join(ledgerDir(), `${safe}.json`);
}

export function readEngineRecord(engine: string): EngineRecord | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(recordPath(engine), 'utf8'));
  } catch {
    return undefined;
  }
  const r = raw as Partial<EngineRecord> | null;
  if (!r || r.engine !== engine || typeof r.consecutiveFailures !== 'number' || typeof r.restingUntil !== 'number') {
    return undefined;
  }
  return r as EngineRecord;
}

function writeRecord(record: EngineRecord): void {
  const path = recordPath(record.engine);
  mkdirSync(ledgerDir(), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, JSON.stringify(record), 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, path);
      return;
    } catch (err) {
      // Windows refuses to replace a file another process has open for a moment.
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 20 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) {
        rmSync(tmp, { force: true });
        throw err;
      }
    }
  }
}

function backoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures < BACKOFF_THRESHOLD) return 0;
  return Math.min(BACKOFF_BASE_MS * 2 ** (consecutiveFailures - BACKOFF_THRESHOLD), BACKOFF_MAX_MS);
}

export function recordEngineFailure(engine: string, failure: EngineFailure, now = Date.now()): EngineRecord {
  const prev = readEngineRecord(engine);
  const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
  let restMs = backoffMs(consecutiveFailures);
  if (failure.reason === 'challenge') restMs = Math.max(restMs, CHALLENGE_REST_MS);
  if (failure.retryAfterMs !== undefined) restMs = Math.min(failure.retryAfterMs, RETRY_AFTER_MAX_MS);
  const record: EngineRecord = {
    engine,
    ...(prev?.lastSuccessAt !== undefined ? { lastSuccessAt: prev.lastSuccessAt } : {}),
    lastFailureAt: now,
    reason: failure.reason,
    consecutiveFailures,
    restingUntil: restMs > 0 ? now + restMs : 0,
  };
  writeRecord(record);
  return record;
}

export function recordEngineSuccess(engine: string, now = Date.now()): EngineRecord {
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
