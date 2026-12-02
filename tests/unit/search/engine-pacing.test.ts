// Pacing: requests to one engine are spaced by a small random gap.
//
// WHY: the queries of one search (the user query plus its variants) and
// searches run back to back used to reach the same engine with no gap at all.
// A burst like that is an easy signal for an engine to rate-limit or challenge
// on. Each engine now keeps a per-process schedule: a request starts no sooner
// than a minimum gap plus random jitter after the previous one to that engine.
// Two limits keep the wait honest:
//   - a wait never pushes a search past its deadline: a request that cannot
//     start before the pool deadline is skipped instead of sent late;
//   - different engines never wait on each other.
// This replaced the old skip-only throttle: a rate-limit-prone engine (one
// registered with a longer gap) now waits for its slot when it fits the
// deadline, and is skipped only when it does not.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../../src/types.js';
import {
  wrapWithRetryAndBreaker,
  runEnginesParallel,
  resetBreakers,
  BreakerOpenError,
  EngineChallengeError,
  ThrottledError,
  registerEngineMinInterval,
  MARGINALIA_MIN_INTERVAL_MS,
  ENGINE_PACE_MIN_GAP_MS,
  ENGINE_PACE_JITTER_MS,
  ENGINE_PACE_SEND_MARGIN_MS,
  type EngineEntry,
} from '../../../src/search/core/engine-base.js';
import { readEngineRecord } from '../../../src/search/core/engine-ledger.js';

function makeResult(engine: string): RawSearchResult {
  return { title: 'T', url: `https://x/${engine}`, snippet: '', relevance_score: 1, engine };
}

/** An engine that records the (fake) clock at every request it receives. */
function recordingEngine(name: string, sentAt: number[], behavior?: () => Promise<RawSearchResult[]>): SearchEngine {
  return {
    name,
    search: async (_q: string, _o?: SearchEngineOptions) => {
      sentAt.push(Date.now());
      return behavior ? behavior() : [makeResult(name)];
    },
  };
}

describe('engine pacing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetBreakers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetBreakers();
  });

  it('the default gap is small: a fraction of the pool deadline', () => {
    expect(ENGINE_PACE_MIN_GAP_MS).toBeGreaterThan(0);
    expect(ENGINE_PACE_MIN_GAP_MS + ENGINE_PACE_JITTER_MS).toBeLessThanOrEqual(1_000);
    expect(MARGINALIA_MIN_INTERVAL_MS).toBe(2_000);
  });

  it('two requests to one engine are spaced by at least the minimum gap', async () => {
    const sentAt: number[] = [];
    const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace1', sentAt));
    const t0 = Date.now();

    // Two queries of one search dispatched to the same engine at the same instant.
    const both = Promise.all([wrapped.search('a'), wrapped.search('b')]);
    await vi.runAllTimersAsync();
    await both;

    expect(sentAt).toHaveLength(2);
    expect(sentAt[0]).toBe(t0);
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(ENGINE_PACE_MIN_GAP_MS);
    expect(sentAt[1] - sentAt[0]).toBeLessThanOrEqual(ENGINE_PACE_MIN_GAP_MS + ENGINE_PACE_JITTER_MS);
  });

  it('the gap is random: jitter on top of the minimum', async () => {
    const gaps: number[] = [];
    for (const r of [0, 0.5, 0.99]) {
      resetBreakers();
      vi.spyOn(Math, 'random').mockReturnValue(r);
      const sentAt: number[] = [];
      const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace-jitter', sentAt));
      const both = Promise.all([wrapped.search('a'), wrapped.search('b')]);
      await vi.runAllTimersAsync();
      await both;
      gaps.push(sentAt[1] - sentAt[0]);
    }
    expect(gaps[0]).toBe(ENGINE_PACE_MIN_GAP_MS);
    expect(gaps[1]).toBe(ENGINE_PACE_MIN_GAP_MS + Math.round(0.5 * ENGINE_PACE_JITTER_MS));
    expect(gaps[2]).toBeGreaterThan(gaps[1]);
  });

  it('back-to-back searches are paced too, and a request after the gap is not delayed', async () => {
    const sentAt: number[] = [];
    const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace2', sentAt));

    await wrapped.search('a');
    const second = wrapped.search('b');
    await vi.runAllTimersAsync();
    await second;
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(ENGINE_PACE_MIN_GAP_MS);

    // Well after the gap: sent at once, no timer needed.
    vi.advanceTimersByTime(5_000);
    const before = Date.now();
    await wrapped.search('c');
    expect(sentAt[2]).toBe(before);
  });

  it('requests to different engines are not delayed', async () => {
    const sentA: number[] = [];
    const sentB: number[] = [];
    const t0 = Date.now();
    const entries: EngineEntry[] = [
      { engine: wrapWithRetryAndBreaker(recordingEngine('pace-a', sentA)) },
      { engine: wrapWithRetryAndBreaker(recordingEngine('pace-b', sentB)) },
    ];

    // No timer is advanced: a paced (waiting) request would never settle.
    const outcomes = await runEnginesParallel(entries, 'q', undefined, { softDeadlineMs: 3_500 });
    expect(outcomes.every((o) => o.ok)).toBe(true);
    expect(sentA).toEqual([t0]);
    expect(sentB).toEqual([t0]);
  });

  it('one engine shared by several verticals keeps one schedule (keyed by name)', async () => {
    const sentAt: number[] = [];
    const generalCopy = wrapWithRetryAndBreaker(recordingEngine('pace-shared', sentAt));
    const newsCopy = wrapWithRetryAndBreaker(recordingEngine('pace-shared', sentAt));
    const both = Promise.all([generalCopy.search('a'), newsCopy.search('a')]);
    await vi.runAllTimersAsync();
    await both;
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(ENGINE_PACE_MIN_GAP_MS);
  });

  it('the delay never pushes a search past its deadline: a request that cannot start in time is skipped', async () => {
    const sentAt: number[] = [];
    const spy = vi.fn(async () => {
      sentAt.push(Date.now());
      return [makeResult('slow-gap')];
    });
    // A 2s gap and a 3.5s pool deadline: only two of four same-engine requests
    // fit. No jitter, so the second slot (2s) lands before the send margin.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    registerEngineMinInterval('pace-deadline', 2_000);
    const engine = wrapWithRetryAndBreaker({ name: 'pace-deadline', search: spy });
    const entries: EngineEntry[] = [{ engine }, { engine }, { engine }, { engine }];
    const t0 = Date.now();

    const run = runEnginesParallel(entries, 'q', undefined, { softDeadlineMs: 3_500 });
    await vi.runAllTimersAsync();
    const outcomes = await run;
    const settledAt = Date.now();

    expect(settledAt - t0).toBeLessThanOrEqual(3_500);
    expect(sentAt.every((t) => t - t0 < 3_500 - ENGINE_PACE_SEND_MARGIN_MS)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(outcomes.filter((o) => o.ok)).toHaveLength(2);
    const skipped = outcomes.filter((o) => o.skipped);
    expect(skipped).toHaveLength(2);
    // A skip reports when the engine is next free, and is not a rest.
    expect(skipped.every((o) => (o.cooldownRemainingMs ?? 0) > 0 && o.restReason === undefined)).toBe(true);
  });

  it('no request leaves in the last part of the pool window: each has the send margin left to answer', async () => {
    // WHY: a request sent 0.1 s before the pool deadline cannot answer in time.
    // It is cut off as a timeout the engine did not cause, and the engine gets
    // blamed for it. A wide array query (12 variants) queued that many.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const sentAt: number[] = [];
    const engine = wrapWithRetryAndBreaker(recordingEngine('pace-margin', sentAt));
    const entries: EngineEntry[] = Array.from({ length: 12 }, () => ({ engine }));
    const t0 = Date.now();

    const run = runEnginesParallel(entries, 'q', undefined, { softDeadlineMs: 3_500 });
    await vi.runAllTimersAsync();
    const outcomes = await run;

    // Slots every 250 ms; only those before 3.5 s - 1 s go out: 0 ms to 2250 ms.
    expect(sentAt.map((t) => t - t0)).toEqual([0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250]);
    const skipped = outcomes.filter((o) => o.skipped);
    expect(skipped).toHaveLength(2);
    expect(skipped.every((o) => o.paced === true)).toBe(true);
    expect(outcomes.some((o) => o.timedOut)).toBe(false);
  });

  it('the send margin never takes more than half of a short budget', async () => {
    // A chronically failing engine gets a 1.2 s budget; a full 1 s margin would
    // leave it a 0.2 s window and pace out its second request.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const sentAt: number[] = [];
    const engine = wrapWithRetryAndBreaker(recordingEngine('pace-margin-short', sentAt));
    const entries: EngineEntry[] = Array.from({ length: 4 }, () => ({ engine }));
    const t0 = Date.now();

    const run = runEnginesParallel(entries, 'q', undefined, { softDeadlineMs: 1_200 });
    await vi.runAllTimersAsync();
    await run;

    expect(sentAt.map((t) => t - t0)).toEqual([0, 250, 500]);
  });

  it('a paced skip is marked paced; a skip for a rest is not', async () => {
    // WHY: a paced skip is not an engine failure. Telemetry must not report it
    // as a rest, and the pool must not treat it as a tripped engine.
    registerEngineMinInterval('pace-mark', 2_000);
    const paced = wrapWithRetryAndBreaker({ name: 'pace-mark', search: async () => [makeResult('pace-mark')] });
    const resting: SearchEngine = {
      name: 'pace-resting',
      search: async () => {
        throw new BreakerOpenError('pace-resting', 30_000, 'challenge');
      },
    };

    const run = runEnginesParallel([{ engine: paced }, { engine: paced }, { engine: resting }], 'q', undefined, {
      softDeadlineMs: 1_000,
    });
    await vi.runAllTimersAsync();
    const outcomes = await run;

    expect(outcomes[0].ok).toBe(true);
    expect(outcomes[1]).toMatchObject({ skipped: true, paced: true });
    expect(outcomes[2]).toMatchObject({ skipped: true, restReason: 'challenge' });
    expect(outcomes[2].paced).toBeUndefined();
  });

  it('a skipped request does not take a slot from later requests', async () => {
    registerEngineMinInterval('pace-noreserve', 2_000);
    const spy = vi.fn(async () => [makeResult('pace-noreserve')]);
    const engine = wrapWithRetryAndBreaker({ name: 'pace-noreserve', search: spy });

    await engine.search('a');
    // Inside a 500ms deadline the next slot (2s out) does not fit: skipped.
    const err = await engine.search('b', { deadlineAt: Date.now() + 500 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ThrottledError);
    expect(err).toBeInstanceOf(BreakerOpenError);

    // After the gap a request goes straight out: the skip reserved nothing.
    vi.advanceTimersByTime(2_000 + ENGINE_PACE_JITTER_MS);
    await engine.search('c');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('a request that waited is not sent when the engine was rested during the wait', async () => {
    // WHY: pacing gives the first response time to land. If it was a challenge,
    // the queued request must not ask again at once; that deepens the block.
    let calls = 0;
    const spy = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new EngineChallengeError('challenge page');
      return [makeResult('pace-rest')];
    });
    const wrapped = wrapWithRetryAndBreaker({ name: 'pace-rest', search: spy });

    const first = wrapped.search('a').catch((e: unknown) => e);
    const second = wrapped.search('b').catch((e: unknown) => e);
    await vi.runAllTimersAsync();

    expect(await first).toBeInstanceOf(EngineChallengeError);
    const err = await second;
    expect(err).toBeInstanceOf(BreakerOpenError);
    expect((err as BreakerOpenError).reason).toBe('challenge');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('a retry is paced like any other request', async () => {
    const sentAt: number[] = [];
    let calls = 0;
    const wrapped = wrapWithRetryAndBreaker(
      recordingEngine('pace-retry', sentAt, async () => {
        calls++;
        if (calls === 1) throw new Error('boom');
        return [makeResult('pace-retry')];
      }),
    );
    const run = wrapped.search('a');
    await vi.runAllTimersAsync();
    await expect(run).resolves.toHaveLength(1);
    expect(sentAt).toHaveLength(2);
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(ENGINE_PACE_MIN_GAP_MS);
  });

  it('a retry that cannot start before the deadline is not sent; the first failure is reported', async () => {
    const spy = vi.fn(async () => {
      throw new Error('boom');
    });
    const wrapped = wrapWithRetryAndBreaker({ name: 'pace-retry-deadline', search: spy });
    const run = wrapped.search('a', { deadlineAt: Date.now() + 50 }).catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    const err = await run;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('boom');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('a failure is dated from when its request was sent, not from when it queued', async () => {
    // WHY: the ledger ignores a failure that started before the current rest
    // (one network drop must not count many times). A request that queued
    // before a short rest but was sent after it ended is a new failure.
    registerEngineMinInterval('pace-dated', 2_000);
    let calls = 0;
    const wrapped = wrapWithRetryAndBreaker(
      {
        name: 'pace-dated',
        search: async () => {
          calls++;
          if (calls === 1) throw Object.assign(new Error('pace-dated returned 429'), { retryAfterMs: 1_000 });
          throw new Error('boom');
        },
      },
      { retryAttempts: 1 },
    );
    const first = wrapped.search('a').catch((e: unknown) => e);
    const second = wrapped.search('b').catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    await first;
    await second;
    expect(calls).toBe(2);
    expect(readEngineRecord('pace-dated')?.consecutiveFailures).toBe(2);
  });

  it('registerEngineMinInterval sets a longer gap for one engine by name', async () => {
    registerEngineMinInterval('pace-reg', 2_000);
    const sentAt: number[] = [];
    const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace-reg', sentAt));
    const both = Promise.all([wrapped.search('a'), wrapped.search('b')]);
    await vi.runAllTimersAsync();
    await both;
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(2_000);
  });

  it('a clock stepped backwards does not leave the engine without a slot', async () => {
    // WHY: the schedule is wall-clock time. After the clock steps back (a sync
    // after sleep), a slot recorded before the step lies far in the future;
    // honouring it would skip every request to the engine until the clock
    // caught up.
    const sentAt: number[] = [];
    const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace-clock', sentAt));
    await wrapped.search('a');
    vi.setSystemTime(Date.now() - 60 * 60_000);
    const t = Date.now();
    await wrapped.search('b', { deadlineAt: t + 3_500 });
    expect(sentAt[1]).toBe(t);
  });

  describe('when timers fire late (a stalled event loop)', () => {
    // WHY: a busy process delivers overdue timers together. Reserved slots are
    // spaced, but two waits ending in one tick must not send two requests at
    // once, and a wait that ends past the deadline must not send at all.
    let pending: Array<() => void>;
    const flush = () => new Promise<void>((r) => setImmediate(r));
    const fireDue = async () => {
      const due = pending.splice(0);
      for (const fn of due) fn();
      await flush();
      await flush();
    };
    beforeEach(() => {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date'] });
      pending = [];
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => {
        pending.push(fn);
        return 0;
      }) as unknown as typeof setTimeout);
      vi.spyOn(Math, 'random').mockReturnValue(0);
    });

    it('two waits that end in the same tick still send one request per gap', async () => {
      const sentAt: number[] = [];
      const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace-stall', sentAt));
      const t0 = Date.now();
      const runs = [wrapped.search('a'), wrapped.search('b'), wrapped.search('c')];
      await flush();
      expect(sentAt).toEqual([t0]);

      vi.setSystemTime(t0 + 5_000);
      await fireDue();
      expect(sentAt).toHaveLength(2);

      vi.setSystemTime(t0 + 5_000 + ENGINE_PACE_MIN_GAP_MS);
      await fireDue();
      await Promise.all(runs);
      expect(sentAt).toHaveLength(3);
      expect(sentAt[2] - sentAt[1]).toBeGreaterThanOrEqual(ENGINE_PACE_MIN_GAP_MS);
    });

    it('a second stall does not let two waiting requests send together', async () => {
      const sentAt: number[] = [];
      const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace-stall2', sentAt));
      const t0 = Date.now();
      const runs = ['a', 'b', 'c', 'd'].map((q) => wrapped.search(q));
      await flush();
      expect(sentAt).toHaveLength(1);

      vi.setSystemTime(t0 + 5_000);
      await fireDue();
      expect(sentAt).toHaveLength(2);

      // The two still waiting are delivered together again, later.
      vi.setSystemTime(t0 + 9_000);
      await fireDue();
      expect(sentAt).toHaveLength(3);

      vi.setSystemTime(t0 + 9_000 + ENGINE_PACE_MIN_GAP_MS);
      await fireDue();
      await Promise.all(runs);
      expect(sentAt).toHaveLength(4);
      for (let i = 1; i < sentAt.length; i++) {
        expect(sentAt[i] - sentAt[i - 1]).toBeGreaterThanOrEqual(ENGINE_PACE_MIN_GAP_MS);
      }
    });

    it('a request skipped for a late wake gives back its slot', async () => {
      const spy = vi.fn(async () => [makeResult('pace-release')]);
      const wrapped = wrapWithRetryAndBreaker({ name: 'pace-release', search: spy });
      const t0 = Date.now();
      await wrapped.search('a');
      const late = wrapped.search('b', { deadlineAt: t0 + 300 }).catch((e: unknown) => e);
      await flush();
      vi.setSystemTime(t0 + 400);
      await fireDue();
      expect(await late).toBeInstanceOf(ThrottledError);

      // The last request actually sent was at t0, so this one may go now.
      const next = wrapped.search('c', { deadlineAt: t0 + 450 });
      await flush();
      await expect(next).resolves.toHaveLength(1);
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('giving back a slot never takes the slot a later request holds', async () => {
      const spy = vi.fn(async () => [makeResult('pace-keep')]);
      const wrapped = wrapWithRetryAndBreaker({ name: 'pace-keep', search: spy });
      const t0 = Date.now();
      await wrapped.search('a');
      // B holds the slot at +250 (deadline +300); C holds the one after it.
      const late = wrapped.search('b', { deadlineAt: t0 + 300 }).catch((e: unknown) => e);
      const held = wrapped.search('c');
      await flush();
      vi.setSystemTime(t0 + 400);
      await fireDue();
      expect(await late).toBeInstanceOf(ThrottledError);
      await held;

      // C's reservation (next slot +750) still stands, so D has no slot before
      // its deadline at +700, though the gap from C's send (+650) would fit.
      const err = await wrapped.search('d', { deadlineAt: t0 + 700 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ThrottledError);
    });

    it('a gap wait that cannot end before the deadline is skipped at once, with no timer left', async () => {
      // WHY: a timer kept for a request that can no longer be sent outlives the
      // pool and can hold a short-lived CLI process open.
      registerEngineMinInterval('pace-nofit', 2_000);
      const spy = vi.fn(async () => [makeResult('pace-nofit')]);
      const wrapped = wrapWithRetryAndBreaker({ name: 'pace-nofit', search: spy });
      const t0 = Date.now();
      await wrapped.search('a');
      const b = wrapped.search('b');
      const c = wrapped.search('c', { deadlineAt: t0 + 4_500 }).catch((e: unknown) => e);
      await flush();
      // Both timers fire together at +3500: B sends; C would need until +5500.
      vi.setSystemTime(t0 + 3_500);
      await fireDue();
      await b;
      expect(await c).toBeInstanceOf(ThrottledError);
      expect(pending).toHaveLength(0);
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('a wait that ends past the deadline sends nothing and records no failure', async () => {
      const spy = vi.fn(async () => [makeResult('pace-late')]);
      const wrapped = wrapWithRetryAndBreaker({ name: 'pace-late', search: spy });
      const t0 = Date.now();
      await wrapped.search('a');
      // Slot at t0+250 fits the deadline at t0+300, but the timer fires at t0+400.
      const late = wrapped.search('b', { deadlineAt: t0 + 300 }).catch((e: unknown) => e);
      await flush();
      vi.setSystemTime(t0 + 400);
      await fireDue();
      expect(await late).toBeInstanceOf(ThrottledError);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(readEngineRecord('pace-late')?.consecutiveFailures ?? 0).toBe(0);
    });
  });

  it('resetBreakers clears the schedule', async () => {
    registerEngineMinInterval('pace-reset', 2_000);
    const sentAt: number[] = [];
    const wrapped = wrapWithRetryAndBreaker(recordingEngine('pace-reset', sentAt));
    await wrapped.search('a');
    resetBreakers();
    const t = Date.now();
    await wrapped.search('b');
    expect(sentAt[1]).toBe(t);
  });
});
