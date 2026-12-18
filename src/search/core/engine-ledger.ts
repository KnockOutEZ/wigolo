// On-disk engine health ledger: one JSON record per engine under
// `<dataDir>/engine-health/`, so a rest learned in one process (a CLI call, the
// MCP server, the daemon) holds in the next.
//
// Each update runs under a per-engine lock file, so two processes recording the
// same engine do not lose each other's failure (and with it a rest). The
// exceptions: a lock held past LOCK_WAIT_MS by a crashed or stalled holder, when
// the update runs without it rather than stall a search, and a folder that
// refuses the lock, when the update is not saved. The record is replaced by an
// atomic rename, so a lock-free reader always sees a whole record.

import { randomUUID } from 'node:crypto';
import {
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { basename, join } from 'node:path';
import { getConfig } from '../../config.js';
import { createLogger } from '../../logger.js';

const log = createLogger('search');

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
  /** Epoch ms the rest in force began. Unset when not resting. */
  restingSince?: number;
  /** Short reason given with the last failure, for diagnosis. */
  detail?: string;
}

export interface EngineFailure {
  reason: EngineFailureReason;
  /** Parsed `Retry-After`, in ms. When finite it sets the rest (capped at one day), but never shortens one in force. */
  retryAfterMs?: number;
  /** Epoch ms the failed call started. A call already out when the rest in force
   * began failed in the outage that earned it: it adds nothing to the record. */
  startedAt?: number;
  /** Short reason, kept on the record. Must hold no local paths. */
  detail?: string;
}

const CHALLENGE_REST_MS = 10 * 60_000;
const MAX_DETAIL = 200;
/** Failures in a row below this count are blips and earn no rest. */
export const REST_FAILURE_THRESHOLD = 3;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
const RETRY_AFTER_MAX_MS = 24 * 60 * 60_000;
/** A lock older than this (or dated this far ahead) was left by a process that died mid-update. */
const LOCK_STALE_MS = 2_000;
const LOCK_WAIT_MS = 1_000;
/** Windows reports a file its holder is still deleting as EPERM; that clears within moments. */
const EPERM_RETRIES = 20;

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
    (r.restingSince !== undefined && !isTime(r.restingSince)) ||
    (r.reason !== undefined && !REASONS.includes(r.reason)) ||
    (r.detail !== undefined && (typeof r.detail !== 'string' || r.detail.length > MAX_DETAIL))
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
        if (attempt >= EPERM_RETRIES || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw err;
        sleepSync(1); // long enough to outlast an antivirus scan or an open-file hold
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

let swept = false;

// True unless the process is known to be gone. EPERM means it exists but
// belongs to someone else.
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

// A writer that crashed between its write and its rename leaves a temp file.
// The first update in each process removes those that are old and whose writer
// (the pid in the name) is gone; a live writer that stalled keeps its file.
function sweepOrphanedTemps(): void {
  if (swept) return;
  swept = true;
  try {
    for (const name of readdirSync(ledgerDir())) {
      const pid = Number(/\.json\.tmp-(\d+)-/.exec(name)?.[1]);
      if (!Number.isSafeInteger(pid) || processAlive(pid)) continue;
      const path = join(ledgerDir(), name);
      if (isStale(statSync(path))) rmSync(path, { force: true });
    }
  } catch {
    /* no folder yet, or a file vanished mid-sweep: nothing to clear */
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

type LockOutcome = 'held' | 'timed-out' | 'unavailable';

// Runs the read-compute-write under the engine's lock file. Waits are about a
// millisecond in practice. A health record must never stall or break a search:
// if the lock cannot be had within LOCK_WAIT_MS the update runs without it (two
// such updates can then overwrite each other), and if the folder refuses the lock
// at all the update is computed and returned but not written.
function updateRecord(engine: string, compute: (prev: EngineRecord | undefined) => EngineRecord): EngineRecord {
  sweepOrphanedTemps();
  const lock = `${recordPath(engine)}.lock`;
  // Written into the lock, so the holder only removes a lock it still owns.
  const token = `${process.pid}-${randomUUID()}`;
  const outcome = acquireLock(lock, token);
  try {
    const record = compute(readEngineRecord(engine));
    if (outcome !== 'unavailable') writeRecord(record);
    return record;
  } finally {
    if (outcome === 'held') releaseLock(lock, token);
  }
}

function acquireLock(lock: string, token: string): LockOutcome {
  const deadline = Date.now() + LOCK_WAIT_MS;
  let epermRetries = 0;
  try {
    mkdirSync(ledgerDir(), { recursive: true });
  } catch (err) {
    // A file in the folder's place, or a read-only parent: waiting will not fix it.
    return giveUp(err);
  }
  for (;;) {
    let fd: number;
    try {
      fd = openSync(lock, 'wx');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // EPERM may be a lock still being deleted (Windows): a few short retries.
      if (code === 'EPERM' && ++epermRetries <= EPERM_RETRIES) {
        sleepSync(1);
        continue;
      }
      // Only an existing lock is contention. Anything else (a read-only or
      // immutable folder, access denied, a bad name) will not clear by waiting.
      if (code !== 'EEXIST') return giveUp(err);
      takeOverIfStale(lock, token);
      if (Date.now() > deadline) return 'timed-out';
      sleepSync(1);
      continue;
    }
    try {
      writeFileSync(fd, token);
      closeSync(fd);
      return 'held';
    } catch (err) {
      try {
        closeSync(fd);
      } catch {
        /* already closed */
      }
      // No token proves the lock is still ours, so it is left to go stale and be taken over.
      return giveUp(err);
    }
  }
}

function giveUp(err: unknown): LockOutcome {
  log.warn('engine health ledger unavailable; this update is not saved', {
    code: (err as NodeJS.ErrnoException).code,
    error: String(err),
  });
  return 'unavailable';
}

const isStale = (st: Stats) => Math.abs(Date.now() - st.mtimeMs) > LOCK_STALE_MS;

// A lock is dead once it is stale, or at once when the writer named in its token
// is gone: waiting out the stale age would block the event loop for LOCK_WAIT_MS.
// A lock with no token yet (its holder is writing it) counts as live.
function isDead(lock: string, st: Stats): boolean {
  if (isStale(st)) return true;
  let pid: number;
  try {
    pid = Number(/^(\d+)-/.exec(readFileSync(lock, 'utf8'))?.[1]);
  } catch {
    return false;
  }
  return Number.isSafeInteger(pid) && !processAlive(pid);
}

// Takeovers and releases both run under the `<lock>.takeover` guard, created with
// `wx` and held for a few microseconds. While a takeover holds it, the lock cannot
// be released and created afresh, so the file the takeover moves is the dead lock
// it checked. A guard as old as a dead lock was left by a process that died
// holding it, and is cleared.
function tryGuard(guard: string): 'held' | 'busy' | 'refused' {
  try {
    closeSync(openSync(guard, 'wx'));
    return 'held';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EPERM') return 'busy'; // a guard still being deleted (Windows)
    if (code !== 'EEXIST') return 'refused';
    try {
      if (isStale(statSync(guard))) rmSync(guard, { force: true });
    } catch {
      /* gone already */
    }
    return 'busy';
  }
}

function dropGuard(guard: string): void {
  try {
    rmSync(guard, { force: true });
  } catch {
    /* the stale check in tryGuard clears it */
  }
}

// A dead lock (see isDead; a stale one may be dated in the future by a skewed
// clock) was left by a process that died mid-update. Several waiters can judge
// the same dead lock stale at once; if each removed it, a slow one would remove
// the lock a fast one had just created, and both would update at once. So only
// the guard holder takes a lock over, and it checks the lock again under the
// guard: a lock created after an earlier takeover is fresh by then and stays.
// The lock is moved to a unique name and deleted only if it is the file judged
// stale. Anything else is linked back, which never overwrites a newer lock.
function takeOverIfStale(lock: string, token: string): void {
  try {
    if (!isDead(lock, statSync(lock))) return;
  } catch {
    return; // released meanwhile: the next attempt can take it
  }
  const guard = `${lock}.takeover`;
  if (tryGuard(guard) !== 'held') return;
  try {
    let judged: Stats;
    try {
      judged = statSync(lock);
    } catch {
      return;
    }
    if (!isDead(lock, judged)) return;
    const moved = `${lock}.stale-${token}`;
    try {
      renameSync(lock, moved);
    } catch {
      return;
    }
    try {
      let same = false;
      try {
        const st = statSync(moved);
        same = st.ino === judged.ino && st.mtimeMs === judged.mtimeMs;
      } catch {
        /* cannot confirm: treat it as live */
      }
      if (!same) linkSync(moved, lock);
    } catch {
      /* a newer lock already stands; the moved one goes */
    } finally {
      rmSync(moved, { force: true });
    }
  } catch {
    /* best effort: the next attempt retries */
  } finally {
    dropGuard(guard);
  }
}

// Removes the lock only if it still holds this holder's token: a holder that
// stalled past LOCK_STALE_MS may have lost it to a successor. Waits for a takeover
// in progress (microseconds). Without the guard within LOCK_WAIT_MS the lock is
// left to go stale and be taken over. Never throws, so it cannot hide an update error.
function releaseLock(lock: string, token: string): void {
  const guard = `${lock}.takeover`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (let state = tryGuard(guard); state !== 'held'; state = tryGuard(guard)) {
    if (state === 'refused' || Date.now() > deadline) return;
    sleepSync(1);
  }
  try {
    if (readFileSync(lock, 'utf8') === token) rmSync(lock, { force: true });
  } catch {
    /* already gone, or unreadable: leave it to the stale check */
  } finally {
    dropGuard(guard);
  }
}

function backoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures < REST_FAILURE_THRESHOLD) return 0;
  return Math.min(BACKOFF_BASE_MS * 2 ** (consecutiveFailures - REST_FAILURE_THRESHOLD), BACKOFF_MAX_MS);
}

// A rest further out than any rule allows was dated by a clock wrong by over a
// day. It is not a rest: held to the cap it would never end, because a skipped
// engine records no failure to correct it.
function restLeftMs(record: EngineRecord, now: number): number {
  const left = record.restingUntil - now;
  return left > 0 && left <= RETRY_AFTER_MAX_MS ? left : 0;
}

export function recordEngineFailure(engine: string, failure: EngineFailure, at?: number): EngineRecord {
  return updateRecord(engine, (prev) => {
    // Read the clock once the lock is held: a rest written while this update
    // waited must not look further out than it is.
    const now = at ?? Date.now();
    const held = prev && restLeftMs(prev, now) > 0 ? prev.restingUntil : 0;
    // Every call out during a network drop fails at once. Counted one by one they
    // would escalate a single outage to the longest rest. That holds after a short
    // rest has ended too. A start dated ahead of now came from a wrong clock.
    const since = prev?.restingSince;
    if (prev && since !== undefined && since <= now && failure.startedAt !== undefined && failure.startedAt <= since) {
      return prev;
    }
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
    let restMs: number;
    const retryAfterMs = failure.retryAfterMs;
    // NaN or Infinity would be stored as null and lose the streak: treat as absent.
    if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs)) {
      restMs = Math.min(Math.max(0, retryAfterMs), RETRY_AFTER_MAX_MS);
    } else {
      restMs = backoffMs(consecutiveFailures);
      if (failure.reason === 'challenge') restMs = Math.max(restMs, CHALLENGE_REST_MS);
    }
    // A failure never shortens a rest already in force.
    const restingUntil = Math.max(held, restMs > 0 ? now + restMs : 0);
    const restingSince = restingUntil === 0 ? undefined : restingUntil > held ? now : (prev?.restingSince ?? now);
    return {
      engine,
      ...(prev?.lastSuccessAt !== undefined ? { lastSuccessAt: prev.lastSuccessAt } : {}),
      lastFailureAt: now,
      reason: failure.reason,
      consecutiveFailures,
      restingUntil,
      ...(restingSince !== undefined ? { restingSince } : {}),
      ...(failure.detail ? { detail: failure.detail.slice(0, MAX_DETAIL) } : {}),
    };
  });
}

/** A success ends the failure streak and any rest. A success from a call that was
 * already out when a rest began is not that: one search sends two requests, and
 * whichever answer lands last must not decide whether the engine rests. */
export function recordEngineSuccess(engine: string, now?: number, startedAt?: number): EngineRecord {
  return updateRecord(engine, (prev) => {
    const at = now ?? Date.now();
    const since = prev?.restingSince;
    if (
      prev &&
      since !== undefined &&
      since <= at &&
      prev.restingUntil > at &&
      startedAt !== undefined &&
      startedAt <= since
    ) {
      return prev;
    }
    return {
      engine,
      lastSuccessAt: at,
      ...(prev?.lastFailureAt !== undefined ? { lastFailureAt: prev.lastFailureAt } : {}),
      ...(prev?.reason !== undefined ? { reason: prev.reason } : {}),
      consecutiveFailures: 0,
      restingUntil: 0,
    };
  });
}

/** Milliseconds the engine has left to rest; 0 when it may be called. Never more than one day. */
export function restRemainingMs(engine: string, now = Date.now()): number {
  const record = readEngineRecord(engine);
  return record ? restLeftMs(record, now) : 0;
}

/** Every readable record in the ledger, for `doctor` and the health reset. */
export function listEngineRecords(): EngineRecord[] {
  let names: string[];
  try {
    names = readdirSync(ledgerDir()).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out: EngineRecord[] = [];
  for (const name of names) {
    let engine: unknown;
    try {
      engine = (JSON.parse(readFileSync(join(ledgerDir(), name), 'utf8')) as { engine?: unknown } | null)?.engine;
    } catch {
      continue;
    }
    // A record only counts under its own file name, as readEngineRecord finds it.
    if (typeof engine !== 'string' || basename(recordPath(engine)) !== name) continue;
    const record = readEngineRecord(engine);
    if (record) out.push(record);
  }
  return out;
}

/** Forget every engine. Test runs and referee sets call this before they start. */
export function resetEngineLedger(): void {
  rmSync(ledgerDir(), { recursive: true, force: true });
}
