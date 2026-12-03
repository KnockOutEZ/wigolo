// Burst-load engine-pool resilience: failure-class breaker cooldowns +
// degraded-dispatch recovery.
//
// WHY: round-3 blind benchmark exposed engine-pool collapse under burst.
// mojeek 403s (reputational, persistent) and marginalia 429s (rate-limit,
// transient) tripped breakers with IDENTICAL 60s cooldowns that CASCADED
// across consecutive searches — within a burst the pool degraded to
// bing-only and result quality cratered. Two independent teeth here:
//
//   (c) A 429 that says how long to wait (Retry-After) rests exactly that
//       long, so it recovers FASTER than a 403 (reputational) block on the
//       ledger's ladder — keyed on the response, never on an engine name.
//   (a) When a dispatch wave degrades below the pool floor AND some engines
//       were skipped (breaker open) or are probe-only, the orchestrator runs
//       ONE recovery wave that force-probes those engines so recovery happens
//       WITHIN the burst instead of being hostage to the full cooldown.
//
// Deterministic — engines are scripted mocks; no live network.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../../src/types.js';
import {
  engineHttpError,
  wrapWithRetryAndBreaker,
  _resetBreakersForTest,
} from '../../../src/search/core/engine-base.js';
import { restRemainingMs } from '../../../src/search/core/engine-ledger.js';

function makeResult(engine: string, url: string): RawSearchResult {
  return { title: 'T', url, snippet: '', relevance_score: 1, engine };
}

function makeEngine(
  name: string,
  behavior: (q: string, opts?: SearchEngineOptions) => Promise<RawSearchResult[]>,
): SearchEngine {
  return { name, search: behavior };
}

/** Start a wrapped call and flush the internal retry backoff timer. */
async function settleCall(wrapped: SearchEngine): Promise<RawSearchResult[] | unknown> {
  const p = wrapped.search('q').catch((e: unknown) => e);
  await vi.runAllTimersAsync();
  return p;
}

describe('failure-aware engine rests', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  const limited = (name: string) =>
    engineHttpError(name, new Response('', { status: 429, headers: { 'Retry-After': '5' } }));

  it('a 429 that names its wait recovers faster than a 403 block', async () => {
    const rateLimited = wrapWithRetryAndBreaker(
      makeEngine('rl', async () => {
        throw limited('rl');
      }),
      { retryAttempts: 1 },
    );
    const forbidden = wrapWithRetryAndBreaker(
      makeEngine('fb', async () => {
        throw new Error('Upstream returned 403');
      }),
      { retryAttempts: 1 },
    );

    // Each rest is read right after its own calls: pacing moves the fake clock
    // between requests to one engine.
    for (let i = 0; i < 3; i++) await settleCall(rateLimited);
    expect(restRemainingMs('rl')).toBe(5_000);
    for (let i = 0; i < 3; i++) await settleCall(forbidden);
    expect(restRemainingMs('fb')).toBe(60_000);

    // Past the 429's wait but not the 403's: one is callable, the other still dark.
    vi.advanceTimersByTime(restRemainingMs('rl') + 1);
    expect(restRemainingMs('rl')).toBe(0);
    expect(restRemainingMs('fb')).toBeGreaterThan(0);
  });

  it('an ordinary failure earns no rest until it repeats', async () => {
    // NEGATIVE: one connection reset is a blip; resting on it would empty the pool.
    const plain = wrapWithRetryAndBreaker(
      makeEngine('plain', async () => {
        throw new Error('ECONNRESET socket hang up');
      }),
      { retryAttempts: 1 },
    );
    await settleCall(plain);
    await settleCall(plain);
    expect(restRemainingMs('plain')).toBe(0);
    await settleCall(plain);
    expect(restRemainingMs('plain')).toBe(60_000);
  });
});
