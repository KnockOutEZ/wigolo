import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resetConfig } from '../../../../src/config.js';
import {
  CHALLENGE_REST_MS,
  ledgerDir,
  parseRetryAfter,
  readEngineRecord,
  recordEngineFailure,
  recordEngineSuccess,
  resetEngineLedger,
  restRemainingMs,
} from '../../../../src/search/core/engine-ledger.js';

const LEDGER_MODULE = fileURLToPath(new URL('../../../../src/search/core/engine-ledger.ts', import.meta.url));
const T0 = Date.UTC(2026, 11, 2, 12, 0, 0);
const MIN = 60_000;

let dataDir: string;
let savedDataDir: string | undefined;

beforeEach(() => {
  savedDataDir = process.env.WIGOLO_DATA_DIR;
  dataDir = mkdtempSync(join(tmpdir(), 'wigolo-ledger-'));
  process.env.WIGOLO_DATA_DIR = dataDir;
  resetConfig();
});

afterEach(() => {
  if (savedDataDir === undefined) delete process.env.WIGOLO_DATA_DIR;
  else process.env.WIGOLO_DATA_DIR = savedDataDir;
  resetConfig();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('engine ledger — rest periods', () => {
  it('lives inside the configured data dir, so tests and the referee sandbox never touch ~/.wigolo', () => {
    expect(ledgerDir().startsWith(dataDir)).toBe(true);
    recordEngineSuccess('bing', T0);
    expect(readdirSync(ledgerDir())).toEqual(['bing.json']);
  });

  it('rests an engine 10 minutes after a challenge, even on the first one', () => {
    // A challenge page means the engine already flagged us; calling again deepens the block.
    const rec = recordEngineFailure('duckduckgo', { reason: 'challenge' }, T0);
    expect(CHALLENGE_REST_MS).toBe(10 * MIN);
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

  it('a later failure never shortens a rest already in force, but Retry-After still sets it exactly', () => {
    // A challenge rests the engine; a request already in flight then times out. The rest must hold.
    recordEngineFailure('duckduckgo', { reason: 'challenge' }, T0);
    const after = recordEngineFailure('duckduckgo', { reason: 'timeout' }, T0 + 1000);
    expect(after.reason).toBe('timeout');
    expect(after.restingUntil).toBe(T0 + 10 * MIN);
    expect(recordEngineFailure('duckduckgo', { reason: 'rate-limit', retryAfterMs: 5000 }, T0 + 2000).restingUntil).toBe(T0 + 7000);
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
});

describe('parseRetryAfter', () => {
  it('reads delta-seconds and HTTP dates, and ignores junk', () => {
    expect(parseRetryAfter('120', T0)).toBe(120_000);
    expect(parseRetryAfter(new Date(T0 + 90_000).toUTCString(), T0)).toBe(90_000);
    expect(parseRetryAfter(new Date(T0 - 5000).toUTCString(), T0)).toBe(0);
    expect(parseRetryAfter('soon', T0)).toBeUndefined();
    expect(parseRetryAfter('-3', T0)).toBeUndefined();
    expect(parseRetryAfter(null, T0)).toBeUndefined();
  });

  it('caps an absurd value at one day so a bad header cannot disable an engine for good', () => {
    expect(parseRetryAfter('999999999', T0)).toBe(24 * 60 * MIN);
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
        try { JSON.parse(readFileSync(join(L.ledgerDir(), 'shared.json'), 'utf8')); } catch { torn++; }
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
