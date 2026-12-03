// Reserve engines start inside the first dispatch, not in a wave after it.
//
// WHY: when fewer than half the engines answered, the search used to wait for
// the first wave to end and then run a whole recovery wave under its own
// budget, so a slow or failing pool paid for two waves back to back. Reserve
// engines are held back from the first dispatch and start as soon as the first
// engines are slow (no agreement by the hedge time) or failing (fewer than half
// can still return results). They share the pool's one soft deadline. A pool
// that answers in time never starts them, so a healthy search sends no extra
// requests. Deterministic: scripted engines, fake timers.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RawSearchResult } from '../../../src/types.js';
import type { EngineEntry, EngineOutcome } from '../../../src/search/core/engine-base.js';

const verticalState: Record<'general' | 'news' | 'code' | 'docs' | 'papers' | 'images', EngineEntry[]> = {
  general: [],
  news: [],
  code: [],
  docs: [],
  papers: [],
  images: [],
};

vi.mock('../../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => {},
}));
vi.mock('../../../src/search/core/verticals/news.js', () => ({
  getNewsEngines: () => verticalState.news,
  _resetNewsEnginesForTest: () => {},
}));
vi.mock('../../../src/search/core/verticals/code.js', () => ({
  getCodeEngines: () => verticalState.code,
  _resetCodeEnginesForTest: () => {},
}));
vi.mock('../../../src/search/core/verticals/docs.js', () => ({
  getDocsEngines: () => verticalState.docs,
  _resetDocsEnginesForTest: () => {},
}));
vi.mock('../../../src/search/core/verticals/papers.js', () => ({
  getPapersEngines: () => verticalState.papers,
  _resetPapersEnginesForTest: () => {},
}));
vi.mock('../../../src/search/core/verticals/images.js', () => ({
  getImageEngines: () => verticalState.images,
  _resetImageEnginesForTest: () => {},
}));

const { runV1Search, RESERVE_HEDGE_MS } = await import('../../../src/search/core/orchestrator.js');
const { _resetBreakersForTest, BreakerOpenError, runEnginesParallel } = await import(
  '../../../src/search/core/engine-base.js'
);

const QUERY = 'postgres jsonb_set nested key';

function onTopic(engine: string, host: string, count = 5): RawSearchResult[] {
  return Array.from({ length: count }, (_, k) => k + 1).map((i) => ({
    title: `Postgres jsonb_set nested key update ${i}`,
    url: `https://${host}/q/${i}/postgres-jsonb-set-nested-key`,
    snippet: 'How to update a nested key with jsonb_set in Postgres.',
    relevance_score: 1,
    engine,
  }));
}

function entry(name: string, results: RawSearchResult[], delayMs = 0, extra: Partial<EngineEntry> = {}): EngineEntry {
  return {
    engine: {
      name,
      search: vi.fn(() => new Promise<RawSearchResult[]>((resolve) => setTimeout(() => resolve(results), delayMs))),
    },
    quality: 'medium',
    ...extra,
  };
}

function failing(name: string, delayMs = 0): EngineEntry {
  return {
    engine: {
      name,
      search: vi.fn(
        () => new Promise<RawSearchResult[]>((_, reject) => setTimeout(() => reject(new Error(`${name} returned 403`)), delayMs)),
      ),
    },
    quality: 'medium',
  };
}

function resting(name: string): EngineEntry {
  return {
    engine: { name, search: vi.fn(async () => Promise.reject(new BreakerOpenError(name, 60_000))) },
    quality: 'medium',
  };
}

function hanging(name: string, extra: Partial<EngineEntry> = {}): EngineEntry {
  return { engine: { name, search: vi.fn(() => new Promise<RawSearchResult[]>(() => {})) }, quality: 'medium', ...extra };
}

/** Run to completion on fake time. */
async function timed<T>(work: Promise<T>): Promise<{ out: T; elapsed: number }> {
  const start = Date.now();
  let out: T | undefined;
  let done = false;
  void work.then((v) => {
    out = v;
    done = true;
  });
  for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(10);
  if (!done) throw new Error('search did not settle within 4s of fake time');
  return { out: out as T, elapsed: Date.now() - start };
}

// Fake-clock time each engine was first asked, recorded by recordAsk.
const askedAt = new Map<string, number>();
function startedAt(e: EngineEntry, t0: number): number | undefined {
  const at = askedAt.get(e.engine.name);
  return at === undefined ? undefined : at - t0;
}
function recordAsk(e: EngineEntry): EngineEntry {
  const inner = e.engine.search;
  const search = vi.fn((...args: Parameters<typeof inner>) => {
    if (!askedAt.has(e.engine.name)) askedAt.set(e.engine.name, Date.now());
    return inner(...args);
  });
  return { ...e, engine: { ...e.engine, search } };
}

beforeEach(() => {
  vi.useFakeTimers();
  _resetBreakersForTest();
  askedAt.clear();
  for (const k of Object.keys(verticalState) as (keyof typeof verticalState)[]) verticalState[k] = [];
});
afterEach(() => {
  vi.useRealTimers();
  _resetBreakersForTest();
});

describe('reserve engines in the pool runner', () => {
  const HEDGE = 500;
  const SOFT = 2_000;

  it('start once the first engines are slow, and their answers are kept', async () => {
    const first = [recordAsk(hanging('slow-a')), recordAsk(hanging('slow-b'))];
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example'), 100));
    const t0 = Date.now();
    const { out, elapsed } = await timed(
      runEnginesParallel(first, QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: HEDGE }),
    );
    expect(startedAt(reserve, t0)).toBe(HEDGE);
    const got = out.find((o: EngineOutcome) => o.engine === 'reserve');
    expect(got).toMatchObject({ ok: true });
    expect(got?.results).toHaveLength(5);
    // One deadline: the pool still ends at its soft deadline, not hedge + a fresh budget.
    expect(elapsed).toBeLessThanOrEqual(SOFT + 20);
  });

  it('start as soon as fewer than half the first engines can still return results', async () => {
    // One failed and one rested: only one of three can still answer, below half.
    const first = [failing('refused', 50), resting('resting'), hanging('slow')];
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example'), 100));
    const t0 = Date.now();
    await timed(runEnginesParallel(first, QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: HEDGE }));
    expect(startedAt(reserve, t0)).toBeLessThanOrEqual(60);
  });

  it('count an empty set as failing', async () => {
    const first = [entry('empty-a', [], 50), entry('empty-b', [], 50), hanging('slow')];
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example')));
    const t0 = Date.now();
    await timed(runEnginesParallel(first, QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: 10_000 }));
    expect(startedAt(reserve, t0)).toBeLessThanOrEqual(60);
  });

  it('never start once the soft deadline has passed', async () => {
    // Both first engines time out at the deadline, which is also a failure.
    const first = [hanging('slow-a'), hanging('slow-b')];
    const reserve = entry('reserve', onTopic('reserve', 'r.example'));
    const { out } = await timed(
      runEnginesParallel(first, QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: 10_000 }),
    );
    expect(reserve.engine.search).not.toHaveBeenCalled();
    expect(out.map((o: EngineOutcome) => o.engine)).toEqual(['slow-a', 'slow-b']);
  });

  it('do not start while at least half the first engines can still answer', async () => {
    // One empty of three: two can still return results, so no failure trigger.
    const first = [entry('empty', [], 50), entry('slow-a', onTopic('a', 'a.example'), 800), entry('slow-b', onTopic('b', 'b.example'), 800)];
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example')));
    const t0 = Date.now();
    await timed(runEnginesParallel(first, QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: 10_000 }));
    expect(startedAt(reserve, t0)).toBeUndefined();
  });

  it('do not start when the first engines answer in time, and the pool does not wait for the hedge', async () => {
    const first = [entry('a', onTopic('a', 'a.example'), 100), entry('b', onTopic('b', 'b.example'), 200)];
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example')));
    const { out, elapsed } = await timed(
      runEnginesParallel(first, QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: HEDGE }),
    );
    expect(reserve.engine.search).not.toHaveBeenCalled();
    expect(out.map((o: EngineOutcome) => o.engine)).toEqual(['a', 'b']);
    expect(elapsed).toBeLessThan(HEDGE);
  });

  it('do not start once the pool already has enough', async () => {
    const first = [entry('a', onTopic('a', 'a.example'), 100), hanging('slow')];
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example')));
    await timed(
      runEnginesParallel(first, QUERY, undefined, {
        softDeadlineMs: SOFT,
        reserves: [reserve],
        hedgeMs: HEDGE,
        enough: (settled) => settled.some((o) => o.ok),
        graceMs: 1_000,
      }),
    );
    expect(reserve.engine.search).not.toHaveBeenCalled();
  });

  it('get only what is left of the pool deadline', async () => {
    const first = [hanging('slow-a'), hanging('slow-b')];
    const reserve = hanging('reserve');
    const { out, elapsed } = await timed(
      runEnginesParallel(first, QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: HEDGE }),
    );
    expect(out.find((o: EngineOutcome) => o.engine === 'reserve')).toMatchObject({ ok: false, timedOut: true });
    expect(elapsed).toBeLessThanOrEqual(SOFT + 20);
    // A paced request must still be sent early enough to answer inside what is left.
    const opts = (reserve.engine.search as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(opts.deadlineAt).toBeLessThanOrEqual(Date.now() - elapsed + SOFT);
  });

  it('turn a reserve that throws before it answers into a failed outcome', async () => {
    const throwsAtOnce: EngineEntry = {
      engine: {
        name: 'broken',
        search: vi.fn(() => {
          throw new Error('broken engine');
        }),
      },
    };
    const { out } = await timed(
      runEnginesParallel([hanging('slow')], QUERY, undefined, { softDeadlineMs: SOFT, reserves: [throwsAtOnce], hedgeMs: HEDGE }),
    );
    expect(out.find((o: EngineOutcome) => o.engine === 'broken')).toMatchObject({ ok: false, error: 'broken engine' });
  });

  it('start at once when every engine is a reserve', async () => {
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example')));
    const t0 = Date.now();
    const { out } = await timed(runEnginesParallel([], QUERY, undefined, { softDeadlineMs: SOFT, reserves: [reserve], hedgeMs: HEDGE }));
    expect(startedAt(reserve, t0)).toBe(0);
    expect(out.map((o: EngineOutcome) => o.engine)).toEqual(['reserve']);
  });
});

describe('reserve engines in a search', () => {
  it('a roster reserve stays out of a search whose engines answer in time', async () => {
    const reserve = entry('reserve', onTopic('reserve', 'r.example'), 0, { reserve: true });
    verticalState.general = [entry('bing', onTopic('bing', 'a.example'), 100), entry('wikipedia', onTopic('wikipedia', 'b.example'), 150), reserve];
    const { out } = await timed(runV1Search({ query: QUERY }));
    expect(reserve.engine.search).not.toHaveBeenCalled();
    expect(out.outcomes.map((o: EngineOutcome) => o.engine)).not.toContain('reserve');
  });

  it('a roster reserve fills a failing pool inside the first dispatch, with no second wave', async () => {
    const bing = failing('bing', 50);
    const wiki = resting('wikipedia');
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example'), 100, { reserve: true }));
    verticalState.general = [bing, wiki, reserve];
    const t0 = Date.now();
    const { out, elapsed } = await timed(runV1Search({ query: QUERY }));
    expect(startedAt(reserve, t0)).toBeLessThan(RESERVE_HEDGE_MS);
    expect(out.results.some((r) => r.url.startsWith('https://r.example/'))).toBe(true);
    expect(out.enginesUsed).toEqual(['reserve']);
    // Each engine is asked once: nothing re-asks the rested or refused engine.
    expect(bing.engine.search).toHaveBeenCalledTimes(1);
    expect(wiki.engine.search).toHaveBeenCalledTimes(1);
    expect(elapsed).toBeLessThan(RESERVE_HEDGE_MS);
  });

  it('a slow pool starts its roster reserve at the hedge time', async () => {
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example'), 100, { reserve: true }));
    verticalState.general = [hanging('bing'), entry('wikipedia', onTopic('wikipedia', 'b.example'), 100), reserve];
    const t0 = Date.now();
    const { out } = await timed(runV1Search({ query: QUERY }));
    expect(startedAt(reserve, t0)).toBe(RESERVE_HEDGE_MS);
    expect(out.enginesUsed).toContain('reserve');
  });

  it('a reserve that gives nothing does not count against the pool', async () => {
    // One of two first engines answers: 1 of 2 is not a collapse. A reserve
    // that started for the slow one and failed must not turn it into one.
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 100),
      hanging('wikipedia'),
      { ...failing('reserve', 50), reserve: true },
    ];
    const { out } = await timed(runV1Search({ query: QUERY }));
    expect(out.outcomes.map((o: EngineOutcome) => o.engine)).toContain('reserve');
    expect(out.pool_degraded?.reasons).not.toContain('pool_collapsed');
    expect(out.pool_degraded?.total).toBe(2);
  });

  it('a reserve that gives nothing stays out of the total after a starvation backfill', async () => {
    // hn answers with one result, lobsters hangs, the reserve starts at the
    // hedge and fails; the general backfill adds bing. Three engines count.
    verticalState.news = [
      entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1)),
      hanging('lobsters'),
      { ...failing('news-reserve', 50), reserve: true },
    ];
    verticalState.general = [entry('bing', onTopic('bing', 'a.example'))];
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(out.outcomes.map((o: EngineOutcome) => o.engine)).toContain('news-reserve');
    expect(out.pool_degraded?.reasons).toContain('starvation_redispatch');
    expect(out.pool_degraded?.total).toBe(3);
  });

  it('a reserve that gives nothing stays out of the total after the general fallback', async () => {
    // The news pool returns nothing, so the search falls back to general,
    // whose own total is 2. Only hn is added from the news pool.
    verticalState.news = [entry('hn-algolia', [], 20), { ...failing('news-reserve', 20), reserve: true }];
    verticalState.general = [entry('bing', onTopic('bing', 'a.example')), entry('wikipedia', [])];
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(out.vertical).toBe('general');
    expect(out.outcomes.map((o: EngineOutcome) => o.engine)).toContain('news-reserve');
    expect(out.pool_degraded?.total).toBe(3);
  });

  it('a pool of only reserves counts them as the pool', async () => {
    // Nothing else could answer, so a reserve that gave nothing usable is a
    // collapsed pool of one, not an empty one.
    const junk = ['Best lasagna recipe', 'Cheap flights to Lisbon', 'Garden furniture sale', 'Celebrity gossip'].map(
      (title, i) => ({ title, url: `https://junk.example/${i}`, snippet: title, relevance_score: 1, engine: 'reserve' }),
    );
    verticalState.general = [entry('reserve', junk, 0, { reserve: true })];
    const { out } = await timed(runV1Search({ query: QUERY }));
    expect(out.results).toHaveLength(0);
    expect(out.pool_degraded).toMatchObject({ healthy: 0, total: 1 });
    expect(out.pool_degraded?.reasons).toContain('pool_collapsed');
  });

  it('a general reserve stays out of the starvation backfill', async () => {
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1))];
    const general = entry('bing', onTopic('bing', 'a.example'));
    const reserve = entry('reserve', onTopic('reserve', 'r.example'), 0, { reserve: true });
    verticalState.general = [general, reserve];
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(out.pool_degraded?.reasons).toContain('starvation_redispatch');
    expect(general.engine.search).toHaveBeenCalledTimes(1);
    expect(reserve.engine.search).not.toHaveBeenCalled();
  });

  it('a reserve the caller names runs in the first dispatch', async () => {
    const reserve = recordAsk(entry('reserve', onTopic('reserve', 'r.example'), 0, { reserve: true }));
    const bing = entry('bing', onTopic('bing', 'a.example'));
    verticalState.general = [bing, entry('wikipedia', onTopic('wikipedia', 'b.example')), reserve];
    const t0 = Date.now();
    await timed(runV1Search({ query: QUERY, engineFilter: ['bing', 'reserve'] }));
    expect(bing.engine.search).toHaveBeenCalledTimes(1);
    expect(startedAt(reserve, t0)).toBe(0);
  });
});
