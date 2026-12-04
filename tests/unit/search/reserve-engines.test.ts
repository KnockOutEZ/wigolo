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

  it('a reserve that never started is not scored as an engine that ran', async () => {
    // The broad form of bing runs as a fill; the roster reserve never starts.
    // The page bing returns in both forms is still one engine's vote. Scored
    // under the unstarted reserve's name, it would count as two engines.
    const page = 'https://docs.example.org/q/1/postgres-jsonb-set-nested-key';
    const bing: EngineEntry = {
      engine: {
        name: 'bing',
        search: vi.fn(async (q: string) => (q.includes('site:') ? onTopic('bing', 'docs.example.org', 1) : onTopic('bing', 'docs.example.org', 4))),
      },
      quality: 'medium',
    };
    verticalState.general = [bing, entry('reserve', onTopic('reserve', 'docs.example.org'), 0, { reserve: true })];
    const { out } = await timed(runV1Search({ query: QUERY, includeDomains: ['example.org'] }));
    expect(verticalState.general[1].engine.search).not.toHaveBeenCalled();
    expect(out.results.find((r) => r.url === page)?.evidence_score?.components.engine_consensus).toBe(1);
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

describe('the pool runner after its first engines are in', () => {
  it('keeps the first answers when the fill check throws, at the hedge, on a later answer or at the end', async () => {
    // WHY: the hedge check runs in a timer callback, where a throw would be
    // uncaught and take the process down.
    const fill = vi.fn(() => {
      throw new Error('bad fill');
    });
    const { out } = await timed(
      runEnginesParallel([entry('a', onTopic('a', 'a.example'), 800)], QUERY, undefined, { softDeadlineMs: 2_000, hedgeMs: 500, fill }),
    );
    expect(fill).toHaveBeenCalledTimes(3);
    expect(out.map((o: EngineOutcome) => [o.engine, o.ok])).toEqual([['a', true]]);
  });

  it('starts no reserve once every first engine has answered', async () => {
    // WHY: an engine started after the pool returned is a request nobody reads.
    const reserve = entry('reserve', onTopic('reserve', 'r.example'));
    await timed(
      runEnginesParallel([entry('a', onTopic('a', 'a.example'), 100)], QUERY, undefined, {
        softDeadlineMs: 2_000,
        reserves: [reserve],
        hedgeMs: 500,
      }),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reserve.engine.search).not.toHaveBeenCalled();
  });
});

// The broad and general-pool engines that used to run in waves after the first
// one now start inside it, as fill engines, and share its one deadline.
//
// WHY: a site-scoped search that fell short, or a topic search with too few
// results, waited for the first wave to end and then ran a second wave under
// its own budget. A first engine that hung to the pool deadline made the
// search pay for both waves back to back.
describe('fill engines in a search', () => {
  const POOL_DEADLINE_MS = 3_500;
  const SITE_QUERY = { query: QUERY, includeDomains: ['example.org'] };

  const broadAskedAt = new Map<string, number>();
  beforeEach(() => broadAskedAt.clear());
  function siteAware(name: string, scoped: number, broad: number, scopedDelayMs = 0): EngineEntry {
    return recordAsk({
      engine: {
        name,
        search: vi.fn((q: string) => {
          if (q.includes('site:')) {
            return new Promise<RawSearchResult[]>((resolve) =>
              setTimeout(() => resolve(onTopic(name, `${name}.example.org`, scoped)), scopedDelayMs),
            );
          }
          broadAskedAt.set(name, Date.now());
          return Promise.resolve(onTopic(name, `${name}.example.org`, broad).map((r) => ({ ...r, url: `${r.url}/broad` })));
        }),
      },
      quality: 'medium',
    });
  }
  const broadAsks = (e: EngineEntry): number =>
    (e.engine.search as ReturnType<typeof vi.fn>).mock.calls.filter(([q]) => !String(q).includes('site:')).length;

  it('a site-scoped search that falls short gets the broad engines inside the deadline', async () => {
    const bing = siteAware('bing', 1, 4);
    verticalState.general = [bing, hanging('wikipedia')];
    const { out, elapsed } = await timed(runV1Search(SITE_QUERY));
    expect(broadAsks(bing)).toBe(1);
    expect(out.results.filter((r) => r.url.endsWith('/broad'))).toHaveLength(4);
    // Old shape: the broad wave started only once wikipedia timed out at the
    // pool deadline, then ran under a budget of its own.
    expect(elapsed).toBeLessThanOrEqual(POOL_DEADLINE_MS + 20);
  });

  it('a site-scoped search whose engines all answered short gets the broad engines at once', async () => {
    const bing = siteAware('bing', 1, 4, 100);
    verticalState.general = [bing];
    const { out, elapsed } = await timed(runV1Search(SITE_QUERY));
    expect(broadAsks(bing)).toBe(1);
    expect(out.results).toHaveLength(5);
    expect(elapsed).toBeLessThan(RESERVE_HEDGE_MS);
  });

  it('a site-scoped search that fills its page asks no broad engine', async () => {
    const bing = siteAware('bing', 10, 4, 100);
    verticalState.general = [bing];
    await timed(runV1Search(SITE_QUERY));
    expect(broadAsks(bing)).toBe(0);
  });

  it('a topic search with too few results gets the general pool inside the deadline', async () => {
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1)), hanging('lobsters')];
    const bing = recordAsk(entry('bing', onTopic('bing', 'a.example')));
    verticalState.general = [bing];
    const t0 = Date.now();
    const { out, elapsed } = await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(startedAt(bing, t0)).toBe(RESERVE_HEDGE_MS);
    expect(out.vertical).toBe('news');
    expect(out.enginesUsed).toContain('bing');
    expect(out.pool_degraded?.reasons).toContain('starvation_redispatch');
    expect(elapsed).toBeLessThanOrEqual(POOL_DEADLINE_MS + 20);
  });

  it('a topic search whose engines all answered short gets the general pool at once', async () => {
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1), 100)];
    const bing = recordAsk(entry('bing', onTopic('bing', 'a.example')));
    verticalState.general = [bing];
    const t0 = Date.now();
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(startedAt(bing, t0)).toBe(100);
    expect(out.enginesUsed).toEqual(['hn-algolia', 'bing']);
  });

  it('a broad form that finds nothing more is not an engine dropping out of the pool', async () => {
    verticalState.general = [siteAware('bing', 1, 0), siteAware('wikipedia', 1, 0)];
    const { out } = await timed(runV1Search(SITE_QUERY));
    expect(out.results).toHaveLength(2);
    expect(out.pool_degraded).toBeUndefined();
  });

  it('a site-scoped pool of only reserves gets their broad forms', async () => {
    const reserve = siteAware('reserve', 1, 4);
    verticalState.general = [{ ...reserve, reserve: true }];
    const { out } = await timed(runV1Search(SITE_QUERY));
    expect(broadAsks(reserve)).toBe(1);
    expect(out.results).toHaveLength(5);
  });

  it('an image search with too few results asks no general engine', async () => {
    // A caller who asked for images must not get web pages mixed in.
    verticalState.images = [entry('images-a', onTopic('images-a', 'i.example', 1))];
    const bing = entry('bing', onTopic('bing', 'a.example'));
    verticalState.general = [bing];
    await timed(runV1Search({ query: QUERY, category: 'images' }));
    expect(bing.engine.search).not.toHaveBeenCalled();
  });

  it('general answers do not hide a topic pool whose own engines went dark', async () => {
    // WHY: the collapse signal says the topic's engines failed; the general
    // pool filling in does not make them healthy again.
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1)), failing('lobsters', 50), failing('devto', 50)];
    verticalState.general = [entry('bing', onTopic('bing', 'a.example'))];
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(out.enginesUsed).toContain('bing');
    expect(out.pool_degraded?.reasons).toEqual(['starvation_redispatch', 'pool_collapsed']);
  });

  it('a topic answer that lands after the hedge still starts the general pool', async () => {
    // At the hedge nothing has answered; hn's one result at 1.6 s is the
    // first sign the pool is short, with 1.9 s of the deadline left.
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1), 1_600), hanging('lobsters')];
    const bing = recordAsk(entry('bing', onTopic('bing', 'a.example')));
    verticalState.general = [bing];
    const t0 = Date.now();
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(startedAt(bing, t0)).toBe(1_600);
    expect(out.enginesUsed).toContain('bing');
  });

  it('a topic result outside the date window that the search still keeps counts as a result', async () => {
    // The only result is older than the window; the search keeps it rather
    // than return nothing, so the pool is starved, not empty.
    const old = onTopic('hn-algolia', 'n.example', 1).map((r) => ({ ...r, published_date: '2026-11-01T00:00:00Z' }));
    verticalState.news = [entry('hn-algolia', old, 100)];
    const bing = entry('bing', onTopic('bing', 'a.example'));
    verticalState.general = [bing];
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news', fromDate: '2026-12-01' }));
    expect(bing.engine.search).toHaveBeenCalledTimes(1);
    expect(out.vertical).toBe('news');
  });

  it('a topic search with enough results asks no general engine', async () => {
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 3), 100)];
    const bing = entry('bing', onTopic('bing', 'a.example'));
    verticalState.general = [bing];
    await timed(runV1Search({ query: QUERY, category: 'news', maxResults: 3 }));
    expect(bing.engine.search).not.toHaveBeenCalled();
  });

  it('a general engine the topic pool already asked is not asked again', async () => {
    // WHY: the same query to the same engine returns the same page; asking
    // twice only spends a request against that engine's rate limit.
    const ddg = entry('duckduckgo', onTopic('duckduckgo', 'd.example', 1));
    verticalState.news = [ddg];
    const bing = entry('bing', onTopic('bing', 'a.example'));
    verticalState.general = [{ ...entry('duckduckgo', onTopic('duckduckgo', 'd.example')) }, bing];
    await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(ddg.engine.search).toHaveBeenCalledTimes(1);
    expect(verticalState.general[0].engine.search).not.toHaveBeenCalled();
    expect(bing.engine.search).toHaveBeenCalledTimes(1);
  });

  it('asks each broad form once, however often the pool looks short', async () => {
    // Short at the hedge, and short again once wikipedia answers empty at 2 s
    // with 1.5 s still left.
    const bing = siteAware('bing', 1, 4);
    verticalState.general = [bing, entry('wikipedia', [], 2_000)];
    await timed(runV1Search(SITE_QUERY));
    expect(broadAsks(bing)).toBe(1);
  });

  it('a failing site-scoped pool gets the broad engines before the hedge', async () => {
    const bing = siteAware('bing', 1, 4);
    // Three of five refuse at 50 ms: fewer than half can still answer, while
    // mojeek is still out, so neither the hedge nor the last answer started it.
    verticalState.general = [bing, failing('wikipedia', 50), failing('brave', 50), failing('qwant', 50), hanging('mojeek')];
    const t0 = Date.now();
    await timed(runV1Search(SITE_QUERY));
    expect(broadAsks(bing)).toBe(1);
    expect(broadAskedAt.get('bing')! - t0).toBe(50);
  });

  it('starts no fill engine with too little of the pool deadline left to answer', async () => {
    // hn answers at 2.7 s: short, with 0.8 s of the pool deadline left. A
    // fill request then would be cut off before it could answer.
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1), 2_700)];
    const bing = entry('bing', onTopic('bing', 'a.example'));
    verticalState.general = [bing];
    await timed(runV1Search({ query: QUERY, category: 'news' }));
    expect(bing.engine.search).not.toHaveBeenCalled();
  });
});
