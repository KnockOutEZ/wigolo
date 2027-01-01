// Engine rests live in the on-disk health ledger, not in process memory.
// WHY: the CLI is one process per call. With in-memory breaker state every new
// process called a blocked engine again; in the 0.3.5 release run one engine
// timed out on all 30 searches. These tests pin that a rest learned anywhere is
// honoured everywhere, and that a resting engine costs a search nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resetConfig } from '../../../src/config.js';
import {
  BreakerOpenError,
  classifyEngineFailure,
  engineHttpError,
  isEngineChronicallyUnhealthy,
  parseRetryAfter,
  resetBreakers,
  runEnginesParallel,
  wrapWithRetryAndBreaker,
} from '../../../src/search/core/engine-base.js';
import { readEngineRecord, recordEngineFailure } from '../../../src/search/core/engine-ledger.js';
import type { RawSearchResult, SearchEngine } from '../../../src/types.js';

const MIN = 60_000;
const BASE_MODULE = fileURLToPath(new URL('../../../src/search/core/engine-base.ts', import.meta.url));

let dataDir: string;
let savedDataDir: string | undefined;

beforeEach(() => {
  savedDataDir = process.env.WIGOLO_DATA_DIR;
  dataDir = mkdtempSync(join(tmpdir(), 'wigolo-rest-'));
  process.env.WIGOLO_DATA_DIR = dataDir;
  resetConfig();
});

afterEach(() => {
  vi.useRealTimers();
  if (savedDataDir === undefined) delete process.env.WIGOLO_DATA_DIR;
  else process.env.WIGOLO_DATA_DIR = savedDataDir;
  resetConfig();
  rmSync(dataDir, { recursive: true, force: true });
});

function counting(name: string, fail?: () => Error): SearchEngine & { calls: number } {
  const engine = {
    name,
    calls: 0,
    async search(): Promise<RawSearchResult[]> {
      engine.calls++;
      if (fail) throw fail();
      return [{ title: 't', url: `https://${name}.example/`, snippet: 's', relevance_score: 1, engine: name }];
    },
  };
  return engine;
}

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

const importBase = `const B = await import(${JSON.stringify(pathToFileURL(BASE_MODULE).href)});`;

describe('engine rests survive a restart', () => {
  it('an engine the first process saw challenged is skipped by the second, with no request sent', async () => {
    await runChild(`${importBase}
      const ddg = B.wrapWithRetryAndBreaker({ name: 'duckduckgo', async search() { throw new Error('DDG returned 202 captcha challenge'); } }, { retryAttempts: 1 });
      await ddg.search('q').catch(() => {});`);

    const out = await runChild(`${importBase}
      let calls = 0;
      const ddg = B.wrapWithRetryAndBreaker({ name: 'duckduckgo', async search() { calls++; return []; } });
      const started = Date.now();
      const [o] = await B.runEnginesParallel([{ engine: ddg }], 'q');
      process.stdout.write(JSON.stringify({ calls, waited: Date.now() - started, o }));`);
    const { calls, waited, o } = JSON.parse(out);

    expect(calls).toBe(0);
    expect(waited).toBeLessThan(100);
    expect(o).toMatchObject({ engine: 'duckduckgo', ok: false, skipped: true, restReason: 'challenge' });
    // A challenge rests the engine 10 minutes; most of it is left.
    expect(o.cooldownRemainingMs).toBeGreaterThan(9 * MIN);
    expect(o.cooldownRemainingMs).toBeLessThanOrEqual(10 * MIN);
  }, 30_000);
});

describe('engine rests in one process', () => {
  it('an engine that keeps timing out is rested at the failure threshold, then skipped at no cost', async () => {
    const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    const engine = counting('slowpoke', timeout);
    const wrapped = wrapWithRetryAndBreaker(engine, { retryAttempts: 1 });

    // Two timeouts are blips: the engine is still called.
    for (let i = 0; i < 2; i++) await expect(wrapped.search('q')).rejects.toThrow(/timeout/);
    expect(engine.calls).toBe(2);
    expect(readEngineRecord('slowpoke')).toMatchObject({ reason: 'timeout', consecutiveFailures: 2, restingUntil: 0 });

    // The third reaches the threshold and starts a rest.
    await expect(wrapped.search('q')).rejects.toThrow(/timeout/);
    expect(engine.calls).toBe(3);
    expect(isEngineChronicallyUnhealthy('slowpoke')).toBe(true);

    const started = Date.now();
    const [o] = await runEnginesParallel([{ engine: wrapped }], 'q', undefined, { softDeadlineMs: 3_500 });
    expect(engine.calls).toBe(3);
    expect(Date.now() - started).toBeLessThan(100);
    expect(o).toMatchObject({ skipped: true, restReason: 'timeout' });
    expect(o.cooldownRemainingMs).toBeGreaterThan(0.9 * MIN);
  });

  it('a Retry-After on the response sets the rest exactly, from the first failure', async () => {
    const res = new Response('', { status: 429, headers: { 'Retry-After': '120' } });
    const engine = counting('limited', () => engineHttpError('Limited', res));
    const wrapped = wrapWithRetryAndBreaker(engine, { retryAttempts: 1 });
    await expect(wrapped.search('q')).rejects.toThrow('Limited returned 429');

    const err = await wrapped.search('q').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BreakerOpenError);
    expect((err as BreakerOpenError).reason).toBe('rate-limit');
    expect((err as BreakerOpenError).cooldownRemainingMs).toBeGreaterThan(115_000);
    expect((err as BreakerOpenError).cooldownRemainingMs).toBeLessThanOrEqual(120_000);
    expect(engine.calls).toBe(1);
  });

  it('a success ends the rest streak, so one later failure earns no rest', async () => {
    let failing = true;
    const engine = counting('flaky', () => new Error('Flaky returned 500'));
    const wrapped = wrapWithRetryAndBreaker(
      { name: 'flaky', search: (q) => (failing ? engine.search(q) : Promise.resolve([])) },
      { retryAttempts: 1 },
    );
    for (let i = 0; i < 2; i++) await expect(wrapped.search('q')).rejects.toThrow();
    failing = false;
    await expect(wrapped.search('q')).resolves.toEqual([]);
    expect(readEngineRecord('flaky')?.consecutiveFailures).toBe(0);
    failing = true;
    await expect(wrapped.search('q')).rejects.toThrow('Flaky returned 500');
    expect(readEngineRecord('flaky')).toMatchObject({ consecutiveFailures: 1, restingUntil: 0 });
  });

  it('a rest another process records mid-call stops the in-call retry: no second request', async () => {
    let calls = 0;
    const wrapped = wrapWithRetryAndBreaker({
      name: 'duckduckgo',
      async search() {
        calls++;
        // While this request is out, another process is challenged and rests the engine.
        recordEngineFailure('duckduckgo', { reason: 'challenge' });
        throw new Error('DDG returned 500');
      },
    });
    // A slow ledger write is fine. Scheduling a retry after learning of the rest is not.
    const timer = vi.spyOn(globalThis, 'setTimeout');
    try {
      await expect(wrapped.search('q')).rejects.toThrow('DDG returned 500');
      expect(calls).toBe(1);
      expect(timer).not.toHaveBeenCalled();
    } finally {
      timer.mockRestore();
    }
  });

  it('a rest recorded during the retry wait stops the retry before it is sent', async () => {
    let calls = 0;
    const wrapped = wrapWithRetryAndBreaker({
      name: 'bing',
      async search() {
        calls++;
        // Another process rests the engine just after this attempt fails, inside the wait.
        setTimeout(() => recordEngineFailure('bing', { reason: 'challenge' }), 10);
        throw new Error('Bing returned 500');
      },
    });
    await expect(wrapped.search('q')).rejects.toThrow('Bing returned 500');
    expect(calls).toBe(1);
  });

  it('a burst of calls that fail together earns the first rest, not a longer one', async () => {
    // A brief network drop during research, which runs several searches at once:
    // every call already out fails. That is one outage, not eight in a row.
    const engine = {
      name: 'burst',
      calls: 0,
      async search(): Promise<RawSearchResult[]> {
        engine.calls++;
        await new Promise((r) => setTimeout(r, 20));
        throw new Error('Burst returned 503');
      },
    };
    const wrapped = wrapWithRetryAndBreaker(engine);
    const started = Date.now();
    await Promise.all(Array.from({ length: 8 }, () => wrapped.search('q').catch(() => undefined)));
    const rec = readEngineRecord('burst');
    expect(rec?.consecutiveFailures).toBe(3);
    expect(rec!.restingUntil - started).toBeGreaterThan(MIN);
    expect(rec!.restingUntil - Date.now()).toBeLessThanOrEqual(MIN);
    await expect(wrapped.search('q')).rejects.toBeInstanceOf(BreakerOpenError);
  });

  it('a search challenged on one of its two requests rests the engine, whichever answer lands last', async () => {
    // One search sends the query and its bare error token 250 ms apart. A success
    // that lands last must not clear the rest the challenged request earned.
    // Zero jitter keeps the paced send gap fixed, so the inner delay decides order.
    const jitter = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      for (const challengeLandsFirst of [true, false]) {
        resetBreakers();
        const wrapped = wrapWithRetryAndBreaker(
          {
            name: 'challenge-pair',
            async search(query: string): Promise<RawSearchResult[]> {
              const challenged = query === 'E0502';
              await new Promise((r) => setTimeout(r, challenged === challengeLandsFirst ? 10 : 40));
              if (challenged) throw new Error('Challenge-pair returned 202 captcha challenge');
              return [];
            },
          },
          { retryAttempts: 1, minIntervalMs: 0 },
        );
        const outcomes = await Promise.allSettled([wrapped.search('rust borrow checker'), wrapped.search('E0502')]);
        expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
        const resting = readEngineRecord('challenge-pair')!.restingUntil - Date.now();
        expect(resting).toBeGreaterThan(9 * MIN);
        expect(resting).toBeLessThanOrEqual(10 * MIN);
      }
    } finally {
      jitter.mockRestore();
    }
  });

  it('a call made after a rest ends and fails again escalates the rest', async () => {
    mkdirSync(join(dataDir, 'engine-health'), { recursive: true });
    const now = Date.now();
    writeFileSync(
      join(dataDir, 'engine-health', 'again.json'),
      JSON.stringify({ engine: 'again', consecutiveFailures: 3, restingUntil: now - 1, restingSince: now - MIN - 1 }),
    );
    const wrapped = wrapWithRetryAndBreaker(counting('again', () => new Error('Again returned 500')), { retryAttempts: 1 });
    await expect(wrapped.search('q')).rejects.toThrow('Again returned 500');
    const rec = readEngineRecord('again');
    expect(rec?.consecutiveFailures).toBe(4);
    expect(rec!.restingUntil - Date.now()).toBeGreaterThan(1.9 * MIN);
  });

  it('a rest dated more than a day ahead by a wrong clock does not keep the engine out', async () => {
    mkdirSync(join(dataDir, 'engine-health'), { recursive: true });
    writeFileSync(
      join(dataDir, 'engine-health', 'skewed.json'),
      JSON.stringify({ engine: 'skewed', consecutiveFailures: 3, restingUntil: Date.now() + 365 * 24 * 60 * MIN }),
    );
    const engine = counting('skewed');
    const [o] = await runEnginesParallel([{ engine: wrapWithRetryAndBreaker(engine) }], 'q');
    expect(o).toMatchObject({ ok: true });
    expect(o.skipped).toBeUndefined();
    expect(engine.calls).toBe(1);
    // The success clears the bad date, so doctor stops showing it too.
    expect(readEngineRecord('skewed')).toMatchObject({ consecutiveFailures: 0, restingUntil: 0 });
  });

  it('a clean engine that succeeds costs no ledger write', async () => {
    const wrapped = wrapWithRetryAndBreaker(counting('healthy'));
    await wrapped.search('q');
    expect(readEngineRecord('healthy')).toBeUndefined();
  });

  it('a ledger that cannot be written never breaks a search', async () => {
    // A folder where each engine's record file should be: the atomic rename onto
    // it throws, which must not replace the engine's own error or result.
    mkdirSync(join(dataDir, 'engine-health', 'x.json', 'blocker'), { recursive: true });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const failing = wrapWithRetryAndBreaker(counting('x', () => new Error('X returned 500')), { retryAttempts: 1 });
      await expect(failing.search('q')).rejects.toThrow('X returned 500');
      await expect(wrapWithRetryAndBreaker(counting('y')).search('q')).resolves.toHaveLength(1);
    } finally {
      stderr.mockRestore();
    }
  });

  it('the health reset clears every rest, so a resting engine is called again at once', async () => {
    recordEngineFailure('duckduckgo', { reason: 'challenge' });
    const engine = counting('duckduckgo');
    const wrapped = wrapWithRetryAndBreaker(engine);
    await expect(wrapped.search('q')).rejects.toBeInstanceOf(BreakerOpenError);
    resetBreakers();
    await expect(wrapped.search('q')).resolves.toHaveLength(1);
    expect(engine.calls).toBe(1);
  });
});

describe('failure reasons recorded in the ledger', () => {
  it.each([
    ['DDG returned 202 captcha challenge', 'challenge'],
    ['Mojeek returned captcha challenge', 'challenge'],
    ['Marginalia returned 429', 'rate-limit'],
    ['GitHub code rate-limited (403)', 'rate-limit'],
    ['Bing returned 503', 'error'],
    ['Mojeek returned 403', 'error'],
    ['request timed out', 'timeout'],
  ])('%s → %s', (message, reason) => {
    expect(classifyEngineFailure(new Error(message)).reason).toBe(reason);
  });

  it('an abort by the request timeout is a timeout', () => {
    const err = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    expect(classifyEngineFailure(err)).toEqual({ reason: 'timeout' });
  });

  it('carries Retry-After in seconds or as a date', () => {
    const now = Date.UTC(2026, 11, 2, 12, 0, 0);
    expect(parseRetryAfter('30', now)).toBe(30_000);
    expect(parseRetryAfter(new Date(now + 90_000).toUTCString(), now)).toBe(90_000);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
    const res = new Response('', { status: 503, headers: { 'Retry-After': '45' } });
    expect(classifyEngineFailure(engineHttpError('Bing', res))).toEqual({ reason: 'error', retryAfterMs: 45_000 });
    // The engine session (Bing) hands back headers as a record of lower-cased names.
    const session = { status: 429, headers: { 'retry-after': '120' } };
    expect(classifyEngineFailure(engineHttpError('Bing', session))).toEqual({ reason: 'rate-limit', retryAfterMs: 120_000 });
  });
});
