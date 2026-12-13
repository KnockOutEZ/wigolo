// Soft-deadline on parallel engine dispatch + session-scoped adaptive
// down-weight of chronically-tripped engines.
//
// WHY: the overall search response is a Promise.all over the engine pool, so
// it blocks on the SLOWEST engine. A straggler hanging toward its 10s abort
// budget drags the entire response to 10s even though the fast engines
// returned in <300ms. A soft-deadline caps that tail: once the deadline
// elapses, stragglers are recorded as timed-out and we stop blocking on them.
// A CHRONICALLY-tripped engine (many session trips) additionally gets a
// TIGHTER per-engine budget so we stop paying its cost every call — generic,
// data-driven (observed session trips), never keyed on an engine name. A
// transiently-slow-once engine must NOT be penalized, and a benched engine
// must still be able to recover.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../../src/types.js';
import {
  runEnginesParallel,
  wrapWithRetryAndBreaker,
  isEngineChronicallyUnhealthy,
  _resetBreakersForTest,
  type EngineEntry,
} from '../../../src/search/core/engine-base.js';

function makeResult(engine: string, url: string): RawSearchResult {
  return { title: 'T', url, snippet: '', relevance_score: 1, engine };
}

function fastEngine(name: string, results: RawSearchResult[]): EngineEntry {
  return {
    engine: {
      name,
      search: async () => results,
    },
  };
}

/** An engine whose search() resolves after `delayMs` (respecting fake timers). */
function slowEngine(name: string, delayMs: number, results: RawSearchResult[]): EngineEntry {
  return {
    engine: {
      name,
      search: (): Promise<RawSearchResult[]> =>
        new Promise((resolve) => setTimeout(() => resolve(results), delayMs)),
    },
  };
}

/** An engine that never settles — models a hung upstream connection. */
function hangingEngine(name: string): EngineEntry {
  return {
    engine: {
      name,
      search: (): Promise<RawSearchResult[]> => new Promise(() => {}),
    },
  };
}

describe('runEnginesParallel soft-deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  it('returns as soon as the soft deadline elapses without blocking on a hung engine', async () => {
    const entries: EngineEntry[] = [
      fastEngine('bing', [makeResult('bing', 'https://a.com/1')]),
      hangingEngine('marginalia'),
    ];

    const p = runEnginesParallel(entries, 'q', {}, { softDeadlineMs: 2_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    const outcomes = await p;

    const bing = outcomes.find((o) => o.engine === 'bing');
    const marg = outcomes.find((o) => o.engine === 'marginalia');
    expect(bing?.ok).toBe(true);
    expect(bing?.results).toHaveLength(1);
    // The hung engine is recorded as a timed-out outcome, not awaited.
    expect(marg?.ok).toBe(false);
    expect(marg?.timedOut).toBe(true);
  });

  it('still collects a slow-but-within-deadline engine before returning', async () => {
    const entries: EngineEntry[] = [
      fastEngine('bing', [makeResult('bing', 'https://a.com/1')]),
      slowEngine('marginalia', 1_500, [makeResult('marginalia', 'https://b.com/1')]),
    ];

    const p = runEnginesParallel(entries, 'q', {}, { softDeadlineMs: 5_000 });
    await vi.advanceTimersByTimeAsync(1_500);
    const outcomes = await p;

    const marg = outcomes.find((o) => o.engine === 'marginalia');
    expect(marg?.ok).toBe(true);
    expect(marg?.timedOut).toBeUndefined();
    expect(marg?.results).toHaveLength(1);
  });

  it('resolves immediately once ALL engines settle, without waiting out the deadline', async () => {
    const entries: EngineEntry[] = [
      fastEngine('bing', [makeResult('bing', 'https://a.com/1')]),
      slowEngine('marginalia', 500, [makeResult('marginalia', 'https://b.com/1')]),
    ];

    const p = runEnginesParallel(entries, 'q', {}, { softDeadlineMs: 30_000 });
    await vi.advanceTimersByTimeAsync(500);
    const outcomes = await p;
    // Both settled well before the 30s deadline — no hang.
    expect(outcomes.every((o) => o.ok)).toBe(true);
  });

  it('preserves legacy Promise.all behaviour when no soft deadline is given', async () => {
    const entries: EngineEntry[] = [
      fastEngine('bing', [makeResult('bing', 'https://a.com/1')]),
      slowEngine('marginalia', 3_000, [makeResult('marginalia', 'https://b.com/1')]),
    ];
    const p = runEnginesParallel(entries, 'q', {});
    await vi.advanceTimersByTimeAsync(3_000);
    const outcomes = await p;
    // Without a deadline we wait for the slow engine (no timedOut outcome).
    expect(outcomes.find((o) => o.engine === 'marginalia')?.ok).toBe(true);
    expect(outcomes.every((o) => o.timedOut === undefined)).toBe(true);
  });
});

describe('chronic status from the ledger failure streak', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  async function settle(wrapped: SearchEngine): Promise<unknown> {
    const p = wrapped.search('q').catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    return p;
  }

  it('marks an engine chronic once it has earned a rest, and a success ends it', async () => {
    // WHY: an engine that keeps failing should stop costing the pool its full
    // wait; but chronic status must be ESCAPABLE, or one bad burst would pin the
    // engine to the tighter budget for good. The streak lives in the ledger, so
    // the next process knows it too.
    let calls = 0;
    const spy = vi.fn(async () => {
      calls++;
      if (calls <= 3) throw new Error('down');
      return [makeResult('e', 'https://ok/1')];
    });
    const wrapped = wrapWithRetryAndBreaker({ name: 'flaky', search: spy }, { retryAttempts: 1 });

    await settle(wrapped);
    await settle(wrapped);
    expect(isEngineChronicallyUnhealthy('flaky')).toBe(false);
    await settle(wrapped); // third failure in a row: rested
    expect(isEngineChronicallyUnhealthy('flaky')).toBe(true);

    vi.advanceTimersByTime(60_000);
    await settle(wrapped); // succeeds -> chronic status escapes
    expect(isEngineChronicallyUnhealthy('flaky')).toBe(false);
  });

  it('does NOT mark a once-failing engine as chronic', async () => {
    const wrapped = wrapWithRetryAndBreaker(
      { name: 'blip', search: async () => { throw new Error('one-time blip'); } },
      { retryAttempts: 1 },
    );
    await settle(wrapped);
    expect(isEngineChronicallyUnhealthy('blip')).toBe(false);
  });

  it('_resetBreakersForTest clears chronic status', async () => {
    const wrapped = wrapWithRetryAndBreaker(
      { name: 'x', search: async () => { throw new Error('down'); } },
      { retryAttempts: 1 },
    );
    for (let i = 0; i < 3; i++) await settle(wrapped);
    expect(isEngineChronicallyUnhealthy('x')).toBe(true);
    _resetBreakersForTest();
    expect(isEngineChronicallyUnhealthy('x')).toBe(false);
  });
});

describe('chronically-tripped engine gets a tighter soft budget (generic, data-driven)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  it('drops a chronically-tripped hung engine at its reduced budget, well before the pool deadline', async () => {
    // Give the engine a ledger failure streak at the chronic threshold, then
    // dispatch it hung alongside a fast engine. Its reduced per-engine budget
    // must fire before the (much larger) pool soft deadline.
    const chronic = 'chronic-eng';
    const failing = wrapWithRetryAndBreaker(
      { name: chronic, search: async () => { throw new Error('down'); } },
      { retryAttempts: 1 },
    );
    for (let i = 0; i < 3; i++) {
      const p = failing.search('q').catch(() => {});
      await vi.runAllTimersAsync();
      await p;
    }
    vi.advanceTimersByTime(600_000); // its rest is over; it is dispatched again
    expect(isEngineChronicallyUnhealthy(chronic)).toBe(true);

    const entries: EngineEntry[] = [
      fastEngine('bing', [makeResult('bing', 'https://a.com/1')]),
      hangingEngine(chronic),
    ];

    const p = runEnginesParallel(entries, 'q', {}, {
      softDeadlineMs: 30_000,
      chronicSoftDeadlineMs: 1_000,
    });
    // Advance only to the CHRONIC budget, not the pool deadline.
    await vi.advanceTimersByTimeAsync(1_000);
    const outcomes = await p;

    const c = outcomes.find((o) => o.engine === chronic);
    expect(c?.ok).toBe(false);
    expect(c?.timedOut).toBe(true);
    expect(outcomes.find((o) => o.engine === 'bing')?.ok).toBe(true);
  });

  it('a healthy engine (no failure streak) is NOT capped at the chronic budget', async () => {
    // NEGATIVE: a slow-but-healthy engine that is slower than the chronic
    // budget but faster than the pool deadline must still be collected.
    const entries: EngineEntry[] = [
      fastEngine('bing', [makeResult('bing', 'https://a.com/1')]),
      slowEngine('healthy', 2_000, [makeResult('healthy', 'https://b.com/1')]),
    ];
    expect(isEngineChronicallyUnhealthy('healthy')).toBe(false);

    const p = runEnginesParallel(entries, 'q', {}, {
      softDeadlineMs: 30_000,
      chronicSoftDeadlineMs: 1_000,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    const outcomes = await p;

    const h = outcomes.find((o) => o.engine === 'healthy');
    expect(h?.ok).toBe(true);
    expect(h?.timedOut).toBeUndefined();
    expect(h?.results).toHaveLength(1);
  });
});
