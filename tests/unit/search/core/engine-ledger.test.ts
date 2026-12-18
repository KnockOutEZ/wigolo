import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resetConfig } from '../../../../src/config.js';
import {
  listEngineRecords,
  readEngineRecord,
  recordEngineFailure,
  recordEngineSuccess,
  resetEngineLedger,
  restRemainingMs,
} from '../../../../src/search/core/engine-ledger.js';

// Pass-through fs, with hooks a test can set to simulate another process acting
// in the middle of an update, or a cleanup that fails.
const fsHooks = vi.hoisted(() => ({
  onRead: undefined as ((path: unknown) => void) | undefined,
  onRm: undefined as ((path: unknown) => void) | undefined,
  onOpen: undefined as ((path: unknown) => void) | undefined,
  afterStat: undefined as ((path: unknown) => void) | undefined,
  afterRename: undefined as ((from: unknown) => void) | undefined,
  onRename: undefined as ((from: unknown) => void) | undefined,
  onWrite: undefined as ((target: unknown) => void) | undefined,
}));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: ((...args: Parameters<typeof actual.readFileSync>) => {
      fsHooks.onRead?.(args[0]);
      return actual.readFileSync(...args);
    }) as typeof actual.readFileSync,
    writeFileSync: ((...args: Parameters<typeof actual.writeFileSync>) => {
      fsHooks.onWrite?.(args[0]);
      return actual.writeFileSync(...args);
    }) as typeof actual.writeFileSync,
    rmSync: ((...args: Parameters<typeof actual.rmSync>) => {
      fsHooks.onRm?.(args[0]);
      return actual.rmSync(...args);
    }) as typeof actual.rmSync,
    openSync: ((...args: Parameters<typeof actual.openSync>) => {
      fsHooks.onOpen?.(args[0]);
      return actual.openSync(...args);
    }) as typeof actual.openSync,
    renameSync: ((...args: Parameters<typeof actual.renameSync>) => {
      fsHooks.onRename?.(args[0]);
      actual.renameSync(...args);
      fsHooks.afterRename?.(args[0]);
    }) as typeof actual.renameSync,
    statSync: ((...args: Parameters<typeof actual.statSync>) => {
      const result = actual.statSync(...args);
      fsHooks.afterStat?.(args[0]);
      return result;
    }) as typeof actual.statSync,
  };
});

const LEDGER_MODULE = fileURLToPath(new URL('../../../../src/search/core/engine-ledger.ts', import.meta.url));
const T0 = Date.UTC(2026, 11, 2, 12, 0, 0);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

let dataDir: string;
/** Where the ledger must live: `<WIGOLO_DATA_DIR>/engine-health`. */
const ledgerDir = () => join(dataDir, 'engine-health');
let savedDataDir: string | undefined;

beforeEach(() => {
  savedDataDir = process.env.WIGOLO_DATA_DIR;
  dataDir = mkdtempSync(join(tmpdir(), 'wigolo-ledger-'));
  process.env.WIGOLO_DATA_DIR = dataDir;
  resetConfig();
});

afterEach(() => {
  fsHooks.onRead = undefined;
  fsHooks.onRm = undefined;
  fsHooks.onOpen = undefined;
  fsHooks.afterStat = undefined;
  fsHooks.afterRename = undefined;
  fsHooks.onRename = undefined;
  fsHooks.onWrite = undefined;
  if (savedDataDir === undefined) delete process.env.WIGOLO_DATA_DIR;
  else process.env.WIGOLO_DATA_DIR = savedDataDir;
  resetConfig();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('engine ledger — rest periods', () => {
  it('lives inside the configured data dir, so tests and the referee sandbox never touch ~/.wigolo', () => {
    recordEngineSuccess('bing', T0);
    expect(readdirSync(ledgerDir())).toEqual(['bing.json']);
  });

  it('rests an engine 10 minutes after a challenge, even on the first one', () => {
    // A challenge page means the engine already flagged us; calling again deepens the block.
    const rec = recordEngineFailure('duckduckgo', { reason: 'challenge' }, T0);
    expect(rec.restingUntil).toBe(T0 + 10 * MIN);
    expect(restRemainingMs('duckduckgo', T0 + 9 * MIN)).toBe(MIN);
    expect(restRemainingMs('duckduckgo', T0 + 10 * MIN)).toBe(0);
  });

  it('honours Retry-After over every computed rest, longer or shorter', () => {
    const long = recordEngineFailure('startpage', { reason: 'challenge', retryAfterMs: 45 * MIN }, T0);
    expect(long.restingUntil).toBe(T0 + 45 * MIN);
    const short = recordEngineFailure('mojeek', { reason: 'rate-limit', retryAfterMs: 20_000 }, T0);
    expect(short.restingUntil).toBe(T0 + 20_000);
  });

  it('does not rest an engine for a single blip, then backs off as failures repeat', () => {
    const r1 = recordEngineFailure('brave', { reason: 'error' }, T0);
    const r2 = recordEngineFailure('brave', { reason: 'error' }, T0);
    expect(r1.restingUntil).toBe(0);
    expect(r2.restingUntil).toBe(0);
    const r3 = recordEngineFailure('brave', { reason: 'error' }, T0);
    const r4 = recordEngineFailure('brave', { reason: 'error' }, T0);
    const r5 = recordEngineFailure('brave', { reason: 'error' }, T0);
    expect(r3.restingUntil - T0).toBe(MIN);
    expect(r4.restingUntil - T0).toBe(2 * MIN);
    expect(r5.restingUntil - T0).toBe(4 * MIN);
    expect(r5.consecutiveFailures).toBe(5);
  });

  it('backs off on repeated timeouts exactly like other failures, and caps the rest', () => {
    // The 0.3.5 release run: one engine timed out on all 30 searches and every search waited for it.
    let rec = recordEngineFailure('qwant', { reason: 'timeout' }, T0);
    for (let i = 0; i < 2; i++) rec = recordEngineFailure('qwant', { reason: 'timeout' }, T0);
    expect(rec.reason).toBe('timeout');
    expect(rec.restingUntil - T0).toBe(MIN);
    for (let i = 0; i < 27; i++) rec = recordEngineFailure('qwant', { reason: 'timeout' }, T0);
    expect(rec.consecutiveFailures).toBe(30);
    expect(rec.restingUntil - T0).toBe(30 * MIN);
  });

  it('keeps the longer of the challenge rest and the back-off', () => {
    let rec = recordEngineFailure('yahoo', { reason: 'error' }, T0);
    for (let i = 0; i < 8; i++) rec = recordEngineFailure('yahoo', { reason: 'error' }, T0);
    expect(rec.restingUntil - T0).toBe(30 * MIN);
    rec = recordEngineFailure('yahoo', { reason: 'challenge' }, T0);
    expect(rec.restingUntil - T0).toBe(30 * MIN);
  });

  it('a success ends the rest and the failure streak but keeps the last failure for diagnosis', () => {
    for (let i = 0; i < 4; i++) recordEngineFailure('bing', { reason: 'timeout' }, T0);
    expect(restRemainingMs('bing', T0)).toBeGreaterThan(0);
    const ok = recordEngineSuccess('bing', T0 + 1000);
    expect(ok).toMatchObject({ consecutiveFailures: 0, restingUntil: 0, lastSuccessAt: T0 + 1000, lastFailureAt: T0, reason: 'timeout' });
    expect(restRemainingMs('bing', T0 + 1000)).toBe(0);
    // After recovery a single new failure is a blip again, not a continuation of the old streak.
    expect(recordEngineFailure('bing', { reason: 'error' }, T0 + 2000).restingUntil).toBe(0);
  });

  it('an unknown engine is not resting', () => {
    expect(readEngineRecord('never-seen')).toBeUndefined();
    expect(restRemainingMs('never-seen', T0)).toBe(0);
  });

  it('reset clears every record so a test run or referee set starts from a clean slate', () => {
    recordEngineFailure('duckduckgo', { reason: 'challenge' }, T0);
    recordEngineFailure('bing', { reason: 'challenge' }, T0);
    resetEngineLedger();
    expect(readEngineRecord('duckduckgo')).toBeUndefined();
    expect(restRemainingMs('bing', T0)).toBe(0);
    resetEngineLedger();
  });

  it('a damaged record reads as no record instead of throwing into a search', () => {
    recordEngineSuccess('bing', T0);
    writeFileSync(join(ledgerDir(), 'bing.json'), '{"engine":"bing","restingUn');
    expect(readEngineRecord('bing')).toBeUndefined();
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
  });

  it('a record with impossible values reads as no record, so a streak never starts below one', () => {
    for (const bad of [
      { engine: 'bing', consecutiveFailures: -2, restingUntil: 0 },
      { engine: 'bing', consecutiveFailures: 1.5, restingUntil: 0 },
      { engine: 'bing', consecutiveFailures: 1, restingUntil: -5 },
      { engine: 'bing', consecutiveFailures: 1, restingUntil: 'soon' },
      { engine: 'bing', consecutiveFailures: 1, restingUntil: 0, lastFailureAt: 'yesterday' },
      { engine: 'bing', consecutiveFailures: 0, restingUntil: 0, lastSuccessAt: -1 },
      { engine: 'bing', consecutiveFailures: 1, restingUntil: 0, reason: 'typo' },
    ]) {
      mkdirSync(ledgerDir(), { recursive: true });
      writeFileSync(join(ledgerDir(), 'bing.json'), JSON.stringify(bad));
      expect(readEngineRecord('bing'), JSON.stringify(bad)).toBeUndefined();
    }
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
  });

  it('a later failure never shortens a rest already in force, not even with a shorter Retry-After', () => {
    // A challenge rests the engine for 10 minutes. A short Retry-After from another
    // request must not let the engine be called again while the challenge stands.
    recordEngineFailure('duckduckgo', { reason: 'challenge' }, T0);
    const after = recordEngineFailure('duckduckgo', { reason: 'timeout' }, T0 + 1000);
    expect(after.reason).toBe('timeout');
    expect(after.restingUntil).toBe(T0 + 10 * MIN);
    expect(recordEngineFailure('duckduckgo', { reason: 'rate-limit', retryAfterMs: 5000 }, T0 + 2000).restingUntil).toBe(T0 + 10 * MIN);
    // A longer Retry-After still lengthens it.
    expect(recordEngineFailure('duckduckgo', { reason: 'rate-limit', retryAfterMs: 20 * MIN }, T0 + 3000).restingUntil).toBe(T0 + 3000 + 20 * MIN);
  });

  it('failures from calls already out when the rest began neither lengthen it nor add to the streak', () => {
    // A brief network drop during research: eight searches were in flight and all fail together.
    // That is one outage, so it earns the first rest (1 minute), not a 30-minute one.
    let rec = recordEngineFailure('bing', { reason: 'error', startedAt: T0 }, T0 + 10);
    for (let i = 1; i < 8; i++) rec = recordEngineFailure('bing', { reason: 'error', startedAt: T0 }, T0 + 10 + i);
    expect(rec.consecutiveFailures).toBe(3);
    expect(rec.restingUntil).toBe(T0 + 12 + MIN);
    // Not even a Retry-After from such a call lengthens it.
    rec = recordEngineFailure('bing', { reason: 'rate-limit', retryAfterMs: DAY, startedAt: T0 }, T0 + 30);
    expect(rec).toMatchObject({ consecutiveFailures: 3, restingUntil: T0 + 12 + MIN });
  });

  it('a search that is challenged on one of its two requests rests the engine, whichever answer lands last', () => {
    // One search sends the query and its bare error token. A success recorded last
    // used to clear the challenge rest its sibling earned, so the rest depended on
    // the order the two answers arrived in.
    const restAfter = (order: Array<'challenge' | 'success'>) => {
      resetEngineLedger();
      for (const outcome of order) {
        if (outcome === 'challenge') recordEngineFailure('duckduckgo', { reason: 'challenge', startedAt: T0 }, T0 + 250);
        else recordEngineSuccess('duckduckgo', T0 + 250, T0);
      }
      const rec = readEngineRecord('duckduckgo');
      return { restingUntil: rec?.restingUntil, restLeftMs: restRemainingMs('duckduckgo', T0 + 250) };
    };
    const expected = { restingUntil: T0 + 250 + 10 * MIN, restLeftMs: 10 * MIN };
    expect(restAfter(['challenge', 'success'])).toEqual(expected);
    expect(restAfter(['success', 'challenge'])).toEqual(expected);
    // A success from a call sent after the rest began is a real recovery and clears it.
    recordEngineSuccess('duckduckgo', T0 + 500, T0 + 400);
    expect(restRemainingMs('duckduckgo', T0 + 500)).toBe(0);
  });

  it('a call already out when a short rest began adds nothing even if it fails after that rest ends', () => {
    recordEngineFailure('bing', { reason: 'error', startedAt: T0 }, T0);
    recordEngineFailure('bing', { reason: 'error', startedAt: T0 }, T0 + 1);
    // Retry-After: 1 rests the engine for one second.
    recordEngineFailure('bing', { reason: 'rate-limit', retryAfterMs: 1000, startedAt: T0 }, T0 + 2);
    // A request from before that rest fails two seconds later: still the same outage.
    let rec = recordEngineFailure('bing', { reason: 'error', startedAt: T0 }, T0 + 2000);
    expect(rec).toMatchObject({ consecutiveFailures: 3, restingUntil: T0 + 1002 });
    // A request started after the rest ended is a new failure.
    rec = recordEngineFailure('bing', { reason: 'error', startedAt: T0 + 1500 }, T0 + 2500);
    expect(rec).toMatchObject({ consecutiveFailures: 4, restingUntil: T0 + 2500 + 2 * MIN });
  });

  it('a one-day rest written while this update waited for the lock is kept, not mistaken for a wrong clock', () => {
    // Another writer records a one-day Retry-After at T0 + 500 while this update, called at T0, waits.
    mkdirSync(ledgerDir(), { recursive: true });
    writeFileSync(
      join(ledgerDir(), 'bing.json'),
      JSON.stringify({ engine: 'bing', consecutiveFailures: 1, restingUntil: T0 + 500 + DAY, restingSince: T0 + 500 }),
    );
    let calls = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (calls++ === 0 ? T0 : T0 + 500));
    let rec;
    try {
      rec = recordEngineFailure('bing', { reason: 'error' });
    } finally {
      clock.mockRestore();
    }
    expect(rec).toMatchObject({ consecutiveFailures: 2, restingUntil: T0 + 500 + DAY });
  });

  it('a call that starts after the rest began still counts, so sequential failures keep escalating', () => {
    for (let i = 0; i < 3; i++) recordEngineFailure('bing', { reason: 'error', startedAt: T0 + i }, T0 + i);
    // Another process, unaware of the rest, starts a call after it began: that is a new failure.
    let rec = recordEngineFailure('bing', { reason: 'error', startedAt: T0 + 5 }, T0 + 6);
    expect(rec).toMatchObject({ consecutiveFailures: 4, restingUntil: T0 + 6 + 2 * MIN });
    // After the rest ends, the next call fails again: 4 minutes.
    const t = T0 + 3 * MIN;
    rec = recordEngineFailure('bing', { reason: 'error', startedAt: t }, t + 5);
    expect(rec).toMatchObject({ consecutiveFailures: 5, restingUntil: t + 5 + 4 * MIN });
  });

  it('a failed write leaves no temporary file behind', () => {
    recordEngineSuccess('bing', T0);
    // A directory where the record file goes makes the rename fail on every platform.
    rmSync(join(ledgerDir(), 'bing.json'));
    mkdirSync(join(ledgerDir(), 'bing.json', 'x'), { recursive: true });
    expect(() => recordEngineSuccess('bing', T0)).toThrow();
    expect(readdirSync(ledgerDir()).sort()).toEqual(['bing.json']);
  });

  it('engine names cannot escape the ledger directory', () => {
    recordEngineFailure('../../evil/name', { reason: 'error' }, T0);
    const files = readdirSync(ledgerDir());
    expect(files).toHaveLength(1);
    expect(files[0]).not.toContain('/');
    expect(readEngineRecord('../../evil/name')?.engine).toBe('../../evil/name');
  });

  it('caps a Retry-After at one day, so one bad header cannot shut an engine off for good', () => {
    const rec = recordEngineFailure('bing', { reason: 'rate-limit', retryAfterMs: 400 * DAY }, T0);
    expect(rec.restingUntil).toBe(T0 + DAY);
  });

  it('a Retry-After that is not a finite number counts as absent and keeps the streak', () => {
    // NaN would be stored as null, the record would then read as damaged, and the streak would restart at one.
    recordEngineFailure('bing', { reason: 'error' }, T0);
    recordEngineFailure('bing', { reason: 'error', retryAfterMs: Number.NaN }, T0);
    const rec = recordEngineFailure('bing', { reason: 'error', retryAfterMs: Number.NEGATIVE_INFINITY }, T0);
    expect(rec).toMatchObject({ consecutiveFailures: 3, restingUntil: T0 + MIN });
    expect(readEngineRecord('bing')).toMatchObject({ consecutiveFailures: 3, restingUntil: T0 + MIN });
    expect(recordEngineFailure('brave', { reason: 'error', retryAfterMs: Number.POSITIVE_INFINITY }, T0).restingUntil).toBe(0);
  });

  it('a rest further out than any rule allows (a clock wrong by over a day) is not a rest', () => {
    // Held to one day, it would never end: the engine is skipped, so no failure ever comes to trim it.
    mkdirSync(ledgerDir(), { recursive: true });
    writeFileSync(join(ledgerDir(), 'bing.json'), JSON.stringify({ engine: 'bing', consecutiveFailures: 1, restingUntil: T0 + 365 * DAY }));
    expect(restRemainingMs('bing', T0)).toBe(0);
    // The next failure does not carry the bad date forward: one more blip earns no rest.
    expect(recordEngineFailure('bing', { reason: 'error' }, T0)).toMatchObject({ consecutiveFailures: 2, restingUntil: 0 });
    // Nor does its start time hold back later failures: a call made now still counts.
    writeFileSync(
      join(ledgerDir(), 'mojeek.json'),
      JSON.stringify({ engine: 'mojeek', consecutiveFailures: 3, restingUntil: T0 + 365 * DAY, restingSince: T0 + 365 * DAY - MIN }),
    );
    expect(recordEngineFailure('mojeek', { reason: 'error', startedAt: T0 }, T0 + 5)).toMatchObject({ consecutiveFailures: 4, restingUntil: T0 + 5 + 2 * MIN });
    // A rest of exactly the cap still holds.
    recordEngineFailure('brave', { reason: 'rate-limit', retryAfterMs: DAY }, T0);
    expect(restRemainingMs('brave', T0)).toBe(DAY);
  });

  it('engine names that differ only in punctuation or case get separate records', () => {
    // A naive encoding (say "/" to "_", or lower-casing) would merge these, and one engine's rest would silence another.
    const names = ['a/b', 'a_b', 'A_B', 'a\\b', 'a.b', 'a b', '..', '.', 'ä'];
    for (const name of names) recordEngineFailure(name, { reason: 'error' }, T0);
    expect(readdirSync(ledgerDir())).toHaveLength(names.length);
    for (const name of names) expect(readEngineRecord(name)?.consecutiveFailures, name).toBe(1);
  });

  it('a failed write throws its own error even when removing the temp file also fails', () => {
    recordEngineSuccess('bing', T0);
    rmSync(join(ledgerDir(), 'bing.json'));
    mkdirSync(join(ledgerDir(), 'bing.json', 'x'), { recursive: true });
    fsHooks.onRm = (p) => {
      if (String(p).includes('.tmp-')) throw Object.assign(new Error('cleanup failed'), { code: 'EBUSY' });
    };
    let thrown: unknown;
    try {
      recordEngineSuccess('bing', T0);
    } catch (err) {
      thrown = err;
    }
    expect((thrown as NodeJS.ErrnoException | undefined)?.syscall).toBe('rename');
  });
});

describe('engine ledger — lock file', () => {
  const lockPath = () => join(ledgerDir(), 'bing.json.lock');
  const plantLock = (mtimeMs: number) => {
    mkdirSync(ledgerDir(), { recursive: true });
    writeFileSync(lockPath(), 'someone-else');
    utimesSync(lockPath(), mtimeMs / 1000, mtimeMs / 1000);
  };

  it('takes over a lock left by a process that died mid-update', () => {
    plantLock(Date.now() - 10_000);
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
    // Taken over and released: without the takeover the update runs lock-free after 1 s and the dead lock stays.
    expect(existsSync(lockPath())).toBe(false);
  });

  it('takes over at once a fresh lock whose writer has exited, instead of blocking the event loop for a second', async () => {
    // Updates are synchronous, so every millisecond spent waiting on a lock stalls every search in the process.
    const deadPid = await new Promise<number>((resolve) => {
      const p = spawn(process.execPath, ['-e', '']);
      p.on('exit', () => resolve(p.pid!));
    });
    mkdirSync(ledgerDir(), { recursive: true });
    writeFileSync(lockPath(), `${deadPid}-crashed`);
    let started = Date.now();
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
    expect(Date.now() - started).toBeLessThan(300);
    expect(existsSync(lockPath())).toBe(false);

    // A fresh lock whose writer is alive is still waited for: it may be mid-update.
    writeFileSync(lockPath(), `${process.pid}-live`);
    started = Date.now();
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(existsSync(lockPath())).toBe(true);
  });

  it('takes over a lock dated in the future by a skewed clock instead of stalling every update', () => {
    plantLock(Date.now() + 60 * MIN);
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(existsSync(lockPath())).toBe(false);
  });

  it("a holder whose lock was taken over never deletes its successor's lock", () => {
    fsHooks.onRead = (p) => {
      if (!String(p).endsWith('bing.json')) return;
      fsHooks.onRead = undefined;
      // This holder stalled past the stale threshold; another process judged the lock stale and took it.
      rmSync(lockPath());
      writeFileSync(lockPath(), 'successor');
    };
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(readFileSync(lockPath(), 'utf8')).toBe('successor');
  });

  it('waits on a live lock with a pause between tries, then gives up after about a second', () => {
    plantLock(Date.now());
    let attempts = 0;
    fsHooks.onOpen = (p) => {
      if (String(p) === lockPath()) attempts++;
    };
    const started = Date.now();
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
    const waited = Date.now() - started;
    // A health record never stalls a search for long, and the wait does not spin a core.
    expect(waited).toBeGreaterThanOrEqual(1_000);
    expect(waited).toBeLessThan(1_900);
    expect(attempts).toBeLessThan(1_500);
    expect(readFileSync(lockPath(), 'utf8')).toBe('someone-else');
  });

  // Refusals as Windows reports access denied (EPERM) and as POSIX does (EACCES).
  for (const code of ['EPERM', 'EACCES']) {
    it(`a ledger folder that refuses the lock file (${code}) costs the search nothing: no hang, no throw, no write`, () => {
      // No lock file exists, so this is not contention. The old loop treated EPERM as
      // contention, its stat then failed with ENOENT, and it retried forever without a sleep.
      let attempts = 0;
      fsHooks.onOpen = (p) => {
        if (!String(p).endsWith('.lock')) return;
        attempts++;
        // Let a broken loop out eventually, so a regression fails this test instead of hanging the run.
        if (attempts < 20_000) throw Object.assign(new Error(`${code}: refused`), { code });
      };
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const started = Date.now();
      let rec;
      let logged: string[] = [];
      try {
        rec = recordEngineFailure('bing', { reason: 'challenge' }, T0);
      } finally {
        logged = stderr.mock.calls.map(([line]) => String(line));
        stderr.mockRestore();
      }
      expect(Date.now() - started).toBeLessThan(500);
      // EPERM is also Windows' "still being deleted", so it gets 20 short retries; EACCES none.
      expect(attempts).toBe(code === 'EPERM' ? 21 : 1);
      // The caller still learns the rest it would have recorded; nothing reaches the disk.
      expect(rec).toMatchObject({ consecutiveFailures: 1, restingUntil: T0 + 10 * MIN });
      expect(readEngineRecord('bing')).toBeUndefined();
      expect(logged.some((line) => line.includes('engine health ledger') && line.includes(code))).toBe(true);
    });
  }

  // Any waiter that moves a lock away leaves the path empty for a moment; a third
  // waiter that creates its lock then would hold it alongside the rightful holder.
  const thirdWaiterGrabsEmptyPath = () => {
    fsHooks.afterRename = (from) => {
      if (String(from) !== lockPath()) return;
      fsHooks.afterRename = undefined;
      writeFileSync(lockPath(), 'third-waiter', { flag: 'wx' });
    };
  };

  it('a lock file still being deleted (EPERM for a moment, as on Windows) is waited for, not skipped', () => {
    // Under plain contention on Windows, opening a lock its holder is deleting fails with EPERM.
    // Skipping the update there loses it: the two-process test lost 1 of 300 on Windows CI.
    let attempts = 0;
    fsHooks.onOpen = (p) => {
      if (String(p) === lockPath() && ++attempts <= 3) throw Object.assign(new Error('EPERM: delete pending'), { code: 'EPERM' });
    };
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(readEngineRecord('bing')?.consecutiveFailures).toBe(1);
    expect(attempts).toBe(4);
  });

  it('a release whose guard file is still being deleted waits for it, then releases', () => {
    let attempts = 0;
    fsHooks.onOpen = (p) => {
      if (String(p).endsWith('.takeover') && ++attempts <= 2) throw Object.assign(new Error('EPERM: delete pending'), { code: 'EPERM' });
    };
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(existsSync(lockPath())).toBe(false);
    expect(attempts).toBe(3);
  });

  it('two waiters that judge the same dead lock stale never both hold it', () => {
    plantLock(Date.now() - 10_000);
    fsHooks.afterStat = (p) => {
      if (String(p) !== lockPath()) return;
      fsHooks.afterStat = undefined;
      // Right after this waiter judged the lock stale, another waiter that judged
      // the same dead lock stale takes it over first and is now mid-update.
      rmSync(lockPath());
      writeFileSync(lockPath(), 'other-waiter');
    };
    thirdWaiterGrabsEmptyPath();
    recordEngineFailure('bing', { reason: 'error' }, T0);
    // The other waiter's fresh lock must survive in place: removing or moving it lets two update at once.
    expect(readFileSync(lockPath(), 'utf8')).toBe('other-waiter');
    expect(readdirSync(ledgerDir()).sort()).toEqual(['bing.json', 'bing.json.lock']);
  });

  it('only one waiter at a time may take a dead lock over', () => {
    plantLock(Date.now() - 10_000);
    const guard = `${lockPath()}.takeover`;
    let stats = 0;
    let rivalTookOver = false;
    fsHooks.afterStat = (p) => {
      if (String(p) !== lockPath() || ++stats !== 2) return;
      fsHooks.afterStat = undefined;
      // This waiter has re-checked the dead lock and is about to move it. A rival
      // waiter that judged it stale too tries its own takeover now, by the same rules.
      try {
        writeFileSync(guard, '', { flag: 'wx' });
      } catch {
        return; // refused: a takeover is in progress
      }
      rivalTookOver = true;
      rmSync(lockPath());
      writeFileSync(lockPath(), 'rival');
      rmSync(guard);
    };
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
    // Two takeovers at once is how one waiter moves the lock the other has just created.
    expect(rivalTookOver).toBe(false);
    expect(readdirSync(ledgerDir())).toEqual(['bing.json']);
  });

  it('a holder releases its lock only when no takeover is in progress', () => {
    // A takeover checks the dead lock, then moves it. A release plus a fresh lock in
    // between would make it move a live lock; so a release waits for the takeover guard.
    mkdirSync(ledgerDir(), { recursive: true });
    const guard = `${lockPath()}.takeover`;
    writeFileSync(guard, '');
    const lockSeenWhileGuardHeld: boolean[] = [];
    fsHooks.onOpen = (p) => {
      if (String(p) !== guard) return;
      lockSeenWhileGuardHeld.push(existsSync(lockPath()));
      if (lockSeenWhileGuardHeld.length === 3) rmSync(guard); // the takeover ends
    };
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(lockSeenWhileGuardHeld.slice(0, 2)).toEqual([true, true]);
    expect(lockSeenWhileGuardHeld.length).toBeGreaterThanOrEqual(3);
    expect(readdirSync(ledgerDir())).toEqual(['bing.json']);
  });

  it('a holder that cannot take the guard leaves its lock to go stale instead of removing it unguarded', () => {
    // An unguarded removal could land inside a takeover's check-then-move and let it move a live lock.
    fsHooks.onOpen = (p) => {
      if (String(p).endsWith('.takeover')) throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
    };
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
    expect(readEngineRecord('bing')?.consecutiveFailures).toBe(1);
    expect(existsSync(lockPath())).toBe(true);
  });

  it('a lock whose token could not be written is never removed by path', () => {
    // Without a token nothing proves the lock is still this process's: if it stalled
    // past 2 s the lock may already belong to a successor. It is left to go stale.
    mkdirSync(ledgerDir(), { recursive: true });
    fsHooks.onWrite = (target) => {
      if (typeof target === 'number') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    };
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    let rec;
    try {
      rec = recordEngineFailure('bing', { reason: 'error' }, T0);
    } finally {
      stderr.mockRestore();
    }
    expect(rec?.consecutiveFailures).toBe(1);
    expect(readEngineRecord('bing')).toBeUndefined();
    expect(existsSync(lockPath())).toBe(true);
  });

  it('a lock that turns live during the takeover is put back, not deleted', () => {
    plantLock(Date.now() - 10_000);
    let stats = 0;
    fsHooks.afterStat = (p) => {
      if (String(p) !== lockPath() || ++stats !== 2) return;
      fsHooks.afterStat = undefined;
      // Between the guarded re-check and the move the lock changed anyway: this waiter
      // stalled inside the guard past 2 s, the guard was cleared as dead, and the lock turned over.
      rmSync(lockPath());
      writeFileSync(lockPath(), 'new-holder');
    };
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(readFileSync(lockPath(), 'utf8')).toBe('new-holder');
    expect(readdirSync(ledgerDir()).sort()).toEqual(['bing.json', 'bing.json.lock']);
  });

  it('a takeover guard left by a crashed waiter does not block takeovers for good', () => {
    plantLock(Date.now() - 10_000);
    const guard = `${lockPath()}.takeover`;
    writeFileSync(guard, '');
    utimesSync(guard, (Date.now() - 10_000) / 1000, (Date.now() - 10_000) / 1000);
    const started = Date.now();
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
    // Without clearing the dead guard every update would wait out the full second and leave the dead lock.
    expect(Date.now() - started).toBeLessThan(500);
    expect(readdirSync(ledgerDir())).toEqual(['bing.json']);
  });

  it('never takes a dead lock over while another waiter holds the takeover guard', () => {
    // Moving the lock without the guard is how a slow waiter removes a lock a fast one just created.
    plantLock(Date.now() - 10_000);
    writeFileSync(`${lockPath()}.takeover`, '');
    const started = Date.now();
    expect(recordEngineFailure('bing', { reason: 'error' }, T0).consecutiveFailures).toBe(1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_000);
    expect(readFileSync(lockPath(), 'utf8')).toBe('someone-else');
  });

  it('a file in the ledger folder\'s place gives up at once instead of waiting it out as contention', () => {
    writeFileSync(ledgerDir(), 'not a folder');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const started = Date.now();
    let rec;
    try {
      rec = recordEngineFailure('bing', { reason: 'challenge' }, T0);
    } finally {
      stderr.mockRestore();
    }
    // The search that recorded it must not stall: the folder error does not clear by waiting.
    expect(Date.now() - started).toBeLessThan(200);
    expect(rec).toMatchObject({ consecutiveFailures: 1, restingUntil: T0 + 10 * MIN });
  });

  it('a record held open by another program (as on Windows) is retried with a pause, not spun', () => {
    let refusals = 0;
    fsHooks.onRename = (from) => {
      if (String(from).includes('.tmp-') && ++refusals <= 5) throw Object.assign(new Error('EBUSY: held'), { code: 'EBUSY' });
    };
    const started = Date.now();
    recordEngineFailure('bing', { reason: 'error' }, T0);
    expect(readEngineRecord('bing')?.consecutiveFailures).toBe(1);
    // Five pauses of at least a millisecond: an antivirus hold outlasts a spin of no length.
    expect(Date.now() - started).toBeGreaterThanOrEqual(5);
  });

  it('a success keeps a rest recorded while it waited for the ledger lock', () => {
    const startedAt = Date.now();
    plantLock(startedAt);
    let afterEntry = 0;
    let restAt = 0;
    fsHooks.onOpen = (p) => {
      if (String(p) !== lockPath()) return;
      if (afterEntry === 0) {
        afterEntry = Date.now();
        return;
      }
      if (Date.now() <= afterEntry) return;
      // The lock holder records a challenge rest after recordEngineSuccess
      // entered and then releases the lock.
      restAt = Date.now();
      writeFileSync(
        join(ledgerDir(), 'bing.json'),
        JSON.stringify({
          engine: 'bing',
          consecutiveFailures: 1,
          reason: 'challenge',
          lastFailureAt: restAt,
          restingSince: restAt,
          restingUntil: restAt + 10 * MIN,
        }),
      );
      rmSync(lockPath());
      fsHooks.onOpen = undefined;
    };
    const rec = recordEngineSuccess('bing', undefined, startedAt);
    expect(restAt).toBeGreaterThan(afterEntry);
    expect(rec).toMatchObject({
      consecutiveFailures: 1,
      reason: 'challenge',
      restingSince: restAt,
      restingUntil: restAt + 10 * MIN,
    });
    expect(readEngineRecord('bing')).toMatchObject({
      consecutiveFailures: 1,
      reason: 'challenge',
      restingSince: restAt,
      restingUntil: restAt + 10 * MIN,
    });
    expect(existsSync(lockPath())).toBe(false);
  });
});

describe('engine ledger — listing and leftovers', () => {
  it('lists every readable record and nothing else, for doctor and the health reset', () => {
    recordEngineFailure('bing', { reason: 'challenge' }, T0);
    recordEngineSuccess('wikipedia', T0);
    writeFileSync(join(ledgerDir(), 'junk.json'), '{');
    // A record whose name does not match its file is not the engine's record.
    writeFileSync(join(ledgerDir(), 'mdn.json'), JSON.stringify({ engine: 'bing', consecutiveFailures: 0, restingUntil: 0 }));
    expect(listEngineRecords().map((r) => r.engine).sort()).toEqual(['bing', 'wikipedia']);
  });

  it('an empty or missing ledger lists nothing', () => {
    expect(listEngineRecords()).toEqual([]);
  });

  it('the first update in a process clears temp files left by a crashed writer, but not a live one', async () => {
    mkdirSync(ledgerDir(), { recursive: true });
    const deadPid = await new Promise<number>((resolve) => {
      const p = spawn(process.execPath, ['-e', '']);
      p.on('exit', () => resolve(p.pid!));
    });
    const old = (Date.now() - 10_000) / 1000;
    const orphan = join(ledgerDir(), `bing.json.tmp-${deadPid}-dead`);
    const young = join(ledgerDir(), `bing.json.tmp-${deadPid}-young`);
    // A live writer that stalled past the stale age between its write and its rename.
    const stalled = join(ledgerDir(), `bing.json.tmp-${process.pid}-stalled`);
    // A writer we may not signal (another user's process) may still be live:
    // init (pid 1) on POSIX, the System process (pid 4) on Windows.
    const foreignPid = process.platform === 'win32' ? 4 : 1;
    const foreign = join(ledgerDir(), `bing.json.tmp-${foreignPid}-foreign`);
    for (const f of [orphan, young, stalled, foreign]) writeFileSync(f, '{');
    for (const f of [orphan, stalled, foreign]) utimesSync(f, old, old);
    vi.resetModules();
    const fresh = await import('../../../../src/search/core/engine-ledger.js');
    fresh.recordEngineFailure('wikipedia', { reason: 'error' }, T0);
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(young)).toBe(true);
    expect(existsSync(stalled)).toBe(true);
    expect(existsSync(foreign)).toBe(true);
  });
});

function runChild(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      env: { ...process.env, WIGOLO_DATA_DIR: dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += String(d)));
    p.stderr.on('data', (d) => (err += String(d)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`child exited ${code}: ${err}`))));
  });
}

const importLedger = `const L = await import(${JSON.stringify(pathToFileURL(LEDGER_MODULE).href)});`;

describe('engine ledger — across processes', () => {
  it('a record written by one process is read back by a second process', async () => {
    // The CLI is one process per call: a rest learned in one call must hold in the next.
    for (let i = 0; i < 3; i++) recordEngineFailure('duckduckgo', { reason: 'timeout' }, T0);
    recordEngineFailure('duckduckgo', { reason: 'challenge' }, T0);
    const out = await runChild(`${importLedger}
      process.stdout.write(JSON.stringify({ rec: L.readEngineRecord('duckduckgo'), rest: L.restRemainingMs('duckduckgo', ${T0 + MIN}) }));`);
    const { rec, rest } = JSON.parse(out);
    expect(rec).toMatchObject({ engine: 'duckduckgo', reason: 'challenge', consecutiveFailures: 4, lastFailureAt: T0 });
    expect(rest).toBe(9 * MIN);
  }, 30_000);

  it('two processes writing at once leave a readable ledger with no update lost', async () => {
    const CYCLES = 150;
    // Each writer also reads the shared file raw while the other writes it: a
    // torn (half-written) record would fail JSON.parse mid-race, not just at the end.
    const writer = (id: number) => runChild(`${importLedger}
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      let torn = 0;
      for (let i = 0; i < ${CYCLES}; i++) {
        L.recordEngineFailure('shared', { reason: i % 2 ? 'timeout' : 'challenge' }, ${T0} + i);
        L.recordEngineFailure('only-${id}', { reason: 'error' }, ${T0} + i);
        try { JSON.parse(readFileSync(join(${JSON.stringify(ledgerDir())}, 'shared.json'), 'utf8')); } catch { torn++; }
      }
      process.stdout.write(String(torn));`);
    const torn = await Promise.all([writer(0), writer(1)]);
    expect(torn).toEqual(['0', '0']);

    const files = readdirSync(ledgerDir()).sort();
    expect(files).toEqual(['only-0.json', 'only-1.json', 'shared.json']);
    for (const f of files) expect(() => JSON.parse(readFileSync(join(ledgerDir(), f), 'utf8'))).not.toThrow();
    expect(readEngineRecord('only-0')?.consecutiveFailures).toBe(CYCLES);
    expect(readEngineRecord('only-1')?.consecutiveFailures).toBe(CYCLES);
    // Both processes hammer the same engine: a lost update would drop failures,
    // and with them a challenge rest that one process had just recorded.
    expect(readEngineRecord('shared')?.consecutiveFailures).toBe(2 * CYCLES);
  }, 60_000);
});
