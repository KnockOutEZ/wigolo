// Engine rest state machine, backed by the on-disk health ledger.
//
// WHY: two broken engines used to stay dark for a whole run and nobody could
// see why; and with the state in process memory, every new CLI process called a
// blocked engine again. The ledger rests an engine after repeated failures
// (doubling, capped), records why, and a success ends the rest. The rest rules
// themselves are pinned in tests/unit/search/core/engine-ledger.test.ts; these
// tests pin how the wrapper applies them.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../../src/types.js';
import {
  wrapWithRetryAndBreaker,
  BreakerOpenError,
  resetBreakers,
  _resetBreakersForTest,
} from '../../../src/search/core/engine-base.js';
import { readEngineRecord, restRemainingMs } from '../../../src/search/core/engine-ledger.js';
import {
  nextUserAgent,
  USER_AGENT_POOL,
} from '../../../src/search/engines/user-agents.js';

function makeResult(title: string): RawSearchResult {
  return {
    title,
    url: `https://example.com/${title}`,
    snippet: '',
    relevance_score: 1,
    engine: 'test',
  };
}

function makeEngine(
  name: string,
  behavior: (q: string, opts?: SearchEngineOptions) => Promise<RawSearchResult[]>,
): SearchEngine {
  return { name, search: behavior };
}

/** Start a wrapped call and flush the internal retry backoff timer.
 * Resolves to the result or the caught error. */
async function settleCall(
  wrapped: SearchEngine,
): Promise<RawSearchResult[] | unknown> {
  const p = wrapped.search('q').catch((e: unknown) => e);
  await vi.runAllTimersAsync();
  return p;
}

describe('engine rest state machine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  it('rests after 3 failures and rejects with BreakerOpenError carrying the rest left', async () => {
    const spy = vi.fn(async () => {
      throw new Error('boom');
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('hf1', spy));

    for (let i = 0; i < 3; i++) {
      const err = await settleCall(wrapped);
      expect(err).toBeInstanceOf(Error);
    }
    const callsBefore = spy.mock.calls.length;

    const rejection = await settleCall(wrapped);
    expect(rejection).toBeInstanceOf(BreakerOpenError);
    const breakerErr = rejection as BreakerOpenError;
    expect(breakerErr.cooldownRemainingMs).toBeGreaterThan(0);
    expect(breakerErr.cooldownRemainingMs).toBeLessThanOrEqual(60_000);
    expect(breakerErr.reason).toBe('error');
    // A resting engine must NOT be called.
    expect(spy.mock.calls.length).toBe(callsBefore);
  });

  it('calls the engine again once the rest ends, and a success closes it', async () => {
    let calls = 0;
    const spy = vi.fn(async () => {
      calls++;
      if (calls <= 3) throw new Error('boom');
      return [makeResult('ok')];
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('hf4', spy), { retryAttempts: 1 });

    for (let i = 0; i < 3; i++) await settleCall(wrapped); // rests 60s
    vi.advanceTimersByTime(60_000);
    expect(await settleCall(wrapped)).toEqual([makeResult('ok')]);

    expect(readEngineRecord('hf4')).toMatchObject({ consecutiveFailures: 0, restingUntil: 0 });
    expect(await settleCall(wrapped)).toEqual([makeResult('ok')]);
  });

  it('rests twice as long when the first call after a rest fails too', async () => {
    const spy = vi.fn(async () => {
      throw new Error('still down');
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('hf5', spy), { retryAttempts: 1 });

    for (let i = 0; i < 3; i++) await settleCall(wrapped); // rests 60s
    vi.advanceTimersByTime(60_000);

    await settleCall(wrapped); // fails again -> rests 120s
    const callsAfterProbe = spy.mock.calls.length;

    // 60s later: still resting.
    vi.advanceTimersByTime(60_000);
    expect(await settleCall(wrapped)).toBeInstanceOf(BreakerOpenError);
    expect(spy.mock.calls.length).toBe(callsAfterProbe);

    // At 120s past the second rest: called again.
    vi.advanceTimersByTime(60_000);
    await settleCall(wrapped);
    expect(spy.mock.calls.length).toBeGreaterThan(callsAfterProbe);
  });

  it('keeps only the failure reason, so hostile upstream text never reaches doctor or telemetry', async () => {
    // An upstream body echoed into an error message could carry terminal escapes
    // or unbounded text. The ledger stores one of four fixed reasons instead.
    const spy = vi.fn(async () => {
      throw new Error(`\x1b[31mhostile\x1b[0m body ${'x'.repeat(2000)}`);
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('hf9', spy));
    await settleCall(wrapped);
    const record = readEngineRecord('hf9');
    expect(record?.reason).toBe('error');
    expect(JSON.stringify(record)).not.toContain('hostile');
  });
});

// Shared rotating user-agent pool.
//
// WHY: HTML-scraping engines (bing, duckduckgo, mojeek) 403 on IP/UA
// reputation. A single hardcoded UA can't recover; a fresh fingerprint on
// retry often clears the block. The pool is SHARED and applied by error
// class (403/blocked) across every HTML-scraping engine — not a per-engine
// special case — so the capability is pattern-level.
describe('shared user-agent pool', () => {
  it('exposes more than one browser-like user agent so retries can rotate', () => {
    expect(USER_AGENT_POOL.length).toBeGreaterThan(1);
    for (const ua of USER_AGENT_POOL) {
      expect(ua).toMatch(/Mozilla\/5\.0/);
    }
  });

  it('never returns the previous user agent so a retry gets a fresh fingerprint', () => {
    // WHY: the whole point of rotating on a 403 is a DIFFERENT fingerprint;
    // handing back the same UA would make the retry pointless.
    let prev: string | undefined;
    const seen = new Set<string>();
    for (let i = 0; i < USER_AGENT_POOL.length * 3; i++) {
      const ua = nextUserAgent(prev);
      expect(ua).not.toBe(prev);
      seen.add(ua);
      prev = ua;
    }
    // Rotation cycles the whole pool, not just two entries.
    expect(seen.size).toBe(USER_AGENT_POOL.length);
  });

  it('returns a valid pool member even with no previous UA', () => {
    const ua = nextUserAgent(undefined);
    expect(USER_AGENT_POOL).toContain(ua);
  });
});

// In-call retry backoff + UA rotation on blocked errors.
//
// WHY: item 6 — the engine pool silently shrinks under load. The two gaps
// the audit flagged: (1) the in-call retry backoff was a FLAT 100ms, (2) a
// 403/blocked engine retried with the SAME fingerprint and stayed dark. The
// fix keeps the already-correct adaptive cooldown + half-open probe (proven
// above) and adds exponential in-call backoff + a UA-rotation hook driven by
// the engine-agnostic retry loop.
describe('adaptive in-call retry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  it('grows the in-call backoff across attempts instead of a flat 100ms', async () => {
    // WHY: a flat 100ms retry hammers a rate-limited engine and rarely
    // clears a transient block. Backoff must GROW (100ms then ~300ms).
    const waits: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const timeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
        if (typeof ms === 'number' && ms > 0) waits.push(ms);
        return (realSetTimeout as unknown as (...a: unknown[]) => unknown)(fn, ms, ...rest);
      }) as unknown as typeof setTimeout);

    const spy = vi.fn(async () => {
      throw new Error('boom');
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('rb1', spy), {
      retryAttempts: 3,
    });

    const p = wrapped.search('q').catch(() => undefined);
    await vi.runAllTimersAsync();
    await p;

    timeoutSpy.mockRestore();

    // 3 attempts => 2 inter-attempt backoffs, strictly increasing.
    expect(waits.length).toBeGreaterThanOrEqual(2);
    expect(waits[0]).toBe(100);
    expect(waits[1]).toBeGreaterThan(waits[0]);
    expect(waits[1]).toBe(300);
    // Engine was retried the full configured count.
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('defaults to two attempts with a 100ms backoff (legacy behaviour preserved)', async () => {
    // WHY: existing callers pass no retry config — the default retry loop
    // must stay a 2-attempt / 100ms shape so the breaker trip tests hold.
    const waits: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const timeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
        if (typeof ms === 'number' && ms > 0) waits.push(ms);
        return (realSetTimeout as unknown as (...a: unknown[]) => unknown)(fn, ms, ...rest);
      }) as unknown as typeof setTimeout);

    const spy = vi.fn(async () => {
      throw new Error('boom');
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('rb2', spy));

    const p = wrapped.search('q').catch(() => undefined);
    await vi.runAllTimersAsync();
    await p;
    timeoutSpy.mockRestore();

    expect(spy).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([100]);
  });

  it('rotates to a different user agent on a 403/blocked retry via the engine onRetry hook', async () => {
    // WHY: IP/UA-reputation 403s often clear on a fresh fingerprint. The
    // retry loop is engine-agnostic, so it drives an optional onRetry hook;
    // an HTML-scraping engine rotates its UA there. Assert > 1 distinct UA
    // was observed across the attempts and that the SECOND attempt did not
    // reuse the FIRST attempt's UA.
    const observedUas: string[] = [];
    let currentUa = USER_AGENT_POOL[0];
    const engine = {
      name: 'rb3',
      async search(): Promise<RawSearchResult[]> {
        observedUas.push(currentUa);
        throw new Error('rb3 returned 403');
      },
      onRetry(_attempt: number, lastErr: unknown): void {
        // Rotate only for the blocked error class.
        if (lastErr instanceof Error && /\b403\b/.test(lastErr.message)) {
          currentUa = nextUserAgent(currentUa);
        }
      },
    };
    const wrapped = wrapWithRetryAndBreaker(engine, {
      retryAttempts: 3,
    });

    const p = wrapped.search('q').catch(() => undefined);
    await vi.runAllTimersAsync();
    await p;

    expect(observedUas.length).toBe(3);
    const distinct = new Set(observedUas);
    expect(distinct.size).toBeGreaterThan(1);
    expect(observedUas[1]).not.toBe(observedUas[0]);
  });

  it('does not invoke onRetry after the final attempt', async () => {
    // WHY: onRetry prepares the NEXT attempt; firing it after the last
    // attempt would rotate state with no call to use it.
    const onRetry = vi.fn();
    const engine = {
      name: 'rb4',
      search: vi.fn(async (): Promise<RawSearchResult[]> => {
        throw new Error('rb4 returned 403');
      }),
      onRetry,
    };
    const wrapped = wrapWithRetryAndBreaker(engine, {
      retryAttempts: 2,
    });

    const p = wrapped.search('q').catch(() => undefined);
    await vi.runAllTimersAsync();
    await p;

    // 2 attempts => onRetry fires exactly once (between attempt 1 and 2).
    expect(engine.search).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(1, expect.any(Error));
  });
});

// A rate limit with no Retry-After is a failure like any other: repeated, it
// earns a rest on the ledger's ladder. With Retry-After the engine says how
// long, and the rest is exactly that (see engine-rest-ledger.test.ts).
describe('rest reset', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetBreakers();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetBreakers();
  });

  it('a 429 with no Retry-After rests on the ladder after three in a row', async () => {
    const spy = vi.fn(async () => {
      throw new Error('Upstream returned 429 too many requests');
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('rl429', spy), { retryAttempts: 1 });
    await settleCall(wrapped);
    await settleCall(wrapped);
    expect(restRemainingMs('rl429')).toBe(0);
    await settleCall(wrapped);
    expect(readEngineRecord('rl429')?.reason).toBe('rate-limit');
    expect(restRemainingMs('rl429')).toBe(60_000);
  });

  it('resetBreakers() clears the ledger so a resting engine is immediately dispatchable', async () => {
    let calls = 0;
    const spy = vi.fn(async () => {
      calls++;
      if (calls <= 3) throw new Error('boom');
      return [makeResult('after-reset')];
    });
    const wrapped = wrapWithRetryAndBreaker(makeEngine('reset1', spy), { retryAttempts: 1 });

    await settleCall(wrapped);
    await settleCall(wrapped);
    await settleCall(wrapped); // resting
    expect(restRemainingMs('reset1')).toBeGreaterThan(0);

    resetBreakers();

    expect(readEngineRecord('reset1')).toBeUndefined();
    const results = await settleCall(wrapped);
    expect(results).toEqual([makeResult('after-reset')]);
  });

  it('_resetBreakersForTest is a delegating alias for resetBreakers (importer stability)', () => {
    // WHY: 15 test files import _resetBreakersForTest; it must keep working as
    // an alias so renaming to the public resetBreakers causes zero churn.
    expect(_resetBreakersForTest).toBe(resetBreakers);
  });
});
