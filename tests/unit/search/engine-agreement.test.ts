// Early return on agreement between independent engines, and one hard deadline
// per search call.
//
// WHY: a search used to wait for every engine up to the pool deadline, even
// when good results had arrived in the first second. Once two engines that draw
// on DIFFERENT upstream indexes both return on-topic sets, waiting for the rest
// buys little, so the search returns after a short grace period. Two engines
// that share an index (DuckDuckGo serves Bing's) agreeing proves nothing, so
// they must not end the wait. A set that matches only one word of the query is
// not on-topic enough to count. Separately, retry waves used to stack their own
// deadlines, so one search could run for many seconds: every wave now shares
// one deadline per call. Deterministic: scripted engines, fake timers.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RawSearchResult } from '../../../src/types.js';
import type { EngineEntry } from '../../../src/search/core/engine-base.js';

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

const { runV1Search, AGREEMENT_GRACE_MS } = await import(
  '../../../src/search/core/orchestrator.js'
);
const { _resetBreakersForTest, BreakerOpenError, SEARCH_ENGINE_DEADLINE_MS, runEnginesParallel, wrapWithRetryAndBreaker, isEngineChronicallyUnhealthy } =
  await import('../../../src/search/core/engine-base.js');
const { engineFamily, independentAgreement } = await import('../../../src/search/core/engine-families.js');
const { isOffQuerySet, isStrictOnTopicSet } = await import('../../../src/search/core/off-query.js');
const { CoreSearchProvider } = await import('../../../src/search/core/core-provider.js');
const { computeSearchStatus } = await import('../../../src/search/status.js');
const { resetConfig } = await import('../../../src/config.js');

const CTX = { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never };

const QUERY = 'postgres jsonb_set nested key';

// Five per engine: two agreeing engines fill the default ten results, so
// agreement alone decides whether a wave ends early.
function onTopic(engine: string, host: string, count = 5): RawSearchResult[] {
  return Array.from({ length: count }, (_, k) => k + 1).map((i) => ({
    title: `Postgres jsonb_set nested key update ${i}`,
    url: `https://${host}/q/${i}/postgres-jsonb-set-nested-key`,
    snippet: 'How to update a nested key with jsonb_set in Postgres.',
    relevance_score: 1,
    engine,
  }));
}

// Each result carries one query word: on-topic for the lenient set check, not
// for agreement.
function oneWordSet(engine: string): RawSearchResult[] {
  return [
    { title: 'Set (mathematics)', url: 'https://wiki.example/set', snippet: 'A set is a collection.', relevance_score: 1, engine },
    { title: 'Key (lock)', url: 'https://wiki.example/key', snippet: 'A key opens a lock.', relevance_score: 1, engine },
    { title: 'Download Postgres', url: 'https://dl.example/postgres', snippet: 'Installers.', relevance_score: 1, engine },
  ];
}

const flowerPages = (engine: string, host: string) => [1, 2, 3].map((i) => ({
  title: `Flower delivery Moscow ${i}`,
  url: `https://${host}/${i}/доставка-цветов-москва`,
  snippet: 'Order flowers online.',
  relevance_score: 1,
  engine,
}));

function entry(name: string, results: RawSearchResult[], delayMs = 0): EngineEntry {
  return {
    engine: {
      name,
      search: vi.fn(
        () => new Promise<RawSearchResult[]>((resolve) => setTimeout(() => resolve(results), delayMs)),
      ),
    },
    quality: 'medium',
  };
}

function hanging(name: string): EngineEntry {
  return { engine: { name, search: vi.fn(() => new Promise<RawSearchResult[]>(() => {})) }, quality: 'medium' };
}

async function timed<T>(work: Promise<T>): Promise<{ out: T; elapsed: number }> {
  const start = Date.now();
  let out: T | undefined;
  let done = false;
  void work.then((v) => {
    out = v;
    done = true;
  });
  for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(50);
  if (!done) throw new Error('search did not settle within 20s of fake time');
  return { out: out as T, elapsed: Date.now() - start };
}

describe('engine families', () => {
  it('counts engines that share an upstream index as one family', () => {
    expect(engineFamily('duckduckgo')).toBe(engineFamily('bing'));
    expect(engineFamily('bing_news')).toBe(engineFamily('bing'));
    expect(engineFamily('ddg-image')).toBe(engineFamily('bing'));
    expect(engineFamily('brave-image')).toBe(engineFamily('brave'));
  });

  it('gives every other engine, plugins included, a family of its own', () => {
    expect(engineFamily('wikipedia')).not.toBe(engineFamily('bing'));
    expect(engineFamily('brave')).not.toBe(engineFamily('bing'));
    expect(engineFamily('mwmbl')).not.toBe(engineFamily('wikipedia'));
    expect(engineFamily('my-plugin')).toBe('my-plugin');
  });
});

describe('strict on-topic set reading', () => {
  it('refuses a set that matches only one query word per result', () => {
    expect(isStrictOnTopicSet('ERROR: permission denied for schema public', [
      { title: 'Error - Definition and Meaning', url: 'https://dict.example/error', snippet: '', relevance_score: 1, engine: 'x' },
      { title: 'ERROR | English meaning', url: 'https://dictionary.example/error', snippet: '', relevance_score: 1, engine: 'x' },
      { title: 'Error synonyms', url: 'https://thesaurus.example/error', snippet: '', relevance_score: 1, engine: 'x' },
    ])).toBe(false);
    expect(isStrictOnTopicSet('java CompletableFuture thenCompose vs thenApply', [
      { title: 'Download Java', url: 'https://java.example/download', snippet: '', relevance_score: 1, engine: 'x' },
      { title: 'Java | Oracle', url: 'https://oracle.example/java', snippet: '', relevance_score: 1, engine: 'x' },
      { title: 'Java (island)', url: 'https://wiki.example/java', snippet: '', relevance_score: 1, engine: 'x' },
    ])).toBe(false);
    expect(isStrictOnTopicSet(QUERY, oneWordSet('x'))).toBe(false);
  });

  it('accepts a set whose top results carry most of the query', () => {
    expect(isStrictOnTopicSet(QUERY, onTopic('x', 'a.example'))).toBe(true);
  });

  it('needs two of the top three, not one', () => {
    const [hit] = onTopic('x', 'a.example');
    const miss = oneWordSet('x');
    expect(isStrictOnTopicSet(QUERY, [hit, miss[0], miss[1]])).toBe(false);
    expect(isStrictOnTopicSet(QUERY, [miss[0], miss[1], hit, hit])).toBe(false);
  });

  it('needs two query words per result when the query has two or more', () => {
    // Three Postgres install pages share one word with 'postgres jsonb'; none
    // is about jsonb, so they must not end the wait.
    const install = [1, 2, 3].map((i) => ({
      title: `Install Postgres ${i}`, url: `https://pg${i}.example/install-postgres`, snippet: '', relevance_score: 1, engine: 'x',
    }));
    expect(isStrictOnTopicSet('postgres jsonb', install)).toBe(false);
    expect(isStrictOnTopicSet('postgres', install)).toBe(true);
  });

  it('does not judge a set too small to read', () => {
    expect(isStrictOnTopicSet(QUERY, onTopic('x', 'a.example').slice(0, 2))).toBe(false);
  });

  it('needs two strict sets from two families to call it agreement', () => {
    const ok = (engine: string, results: RawSearchResult[]) => ({ engine, ok: true, results, latencyMs: 1 });
    expect(independentAgreement(QUERY, [ok('bing', onTopic('bing', 'a.example')), ok('wikipedia', onTopic('wikipedia', 'b.example'))])).toBe(true);
    expect(independentAgreement(QUERY, [ok('bing', onTopic('bing', 'a.example')), ok('duckduckgo', onTopic('duckduckgo', 'b.example'))])).toBe(false);
    expect(independentAgreement(QUERY, [ok('bing', onTopic('bing', 'a.example')), ok('wikipedia', oneWordSet('wikipedia'))])).toBe(false);
    expect(independentAgreement(QUERY, [ok('bing', onTopic('bing', 'a.example')), { ...ok('wikipedia', onTopic('wikipedia', 'b.example')), ok: false }])).toBe(false);
  });

  it('does not count a set the off-query guard will drop', () => {
    // The query words sit only in the URLs; titles and snippets are in another
    // script. The strict reading passes, the off-query guard drops the set, so
    // agreeing on it would cut an engine for results the search throws away.
    const q = 'доставка цветов москва';
    const ok = (engine: string, results: RawSearchResult[]) => ({ engine, ok: true, results, latencyMs: 1 });
    expect(isStrictOnTopicSet(q, flowerPages('bing', 'a.example'))).toBe(true);
    expect(isOffQuerySet(q, flowerPages('bing', 'a.example'))).toBe(true);
    expect(independentAgreement(q, [ok('bing', flowerPages('bing', 'a.example')), ok('wikipedia', flowerPages('wikipedia', 'b.example'))])).toBe(false);
  });
});

describe('runV1Search early return on agreement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
    for (const k of Object.keys(verticalState) as Array<keyof typeof verticalState>) verticalState[k] = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  describe('excluded Cyrillic text leaves only URL matches', () => {
    const query = 'доставка цветов москва';
    const kept = ['bing', 'wikipedia'].map((engine) => ({
      engine, ok: true, latencyMs: 200, results: flowerPages(engine, `${engine}.example`),
    }));

    function search() {
      verticalState.general = kept.map(({ engine, results }) =>
        entry(engine, [{ ...results[0], title: query, url: 'https://excluded.example/flowers' }, ...results], 200),
      );
      const russian = flowerPages('duckduckgo', 'ru.example').map((page, i) => ({
        ...page, title: `${query} ${i}`, snippet: 'Заказать букет с доставкой.',
      }));
      verticalState.general.push(entry('duckduckgo', russian, 1_100));
      return timed(runV1Search({ query, excludeDomains: ['excluded.example'], maxResults: 5 }));
    }

    it('waits for Russian pages because the excluded domain supplied the only Cyrillic text', async () => {
      const { out, elapsed } = await search();
      expect(elapsed).toBe(1_100);
      expect(out.results.slice(0, 5).filter((r) => r.url.includes('ru.example'))).toHaveLength(2);
    });

    it('matches main’s agreement decision on the evidence left after exclusion', async () => {
      const expected = independentAgreement(query, kept);
      expect(expected).toBe(false);
      const { out } = await search();
      const slow = out.outcomes.find((o) => o.engine === 'duckduckgo');
      expect(slow?.notAwaited ?? false).toBe(expected);
    });
  });

  it('returns after the grace period once two independent engines agree', async () => {
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 200),
      entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
      entry('slow-own-index', onTopic('slow-own-index', 'c.example'), 3_000),
    ];
    const { out, elapsed } = await timed(runV1Search({ query: QUERY }));

    // Agreement lands at 300 ms; the grace for stragglers is short, so the
    // call ends well before the slow engine would have answered.
    expect(elapsed).toBeLessThan(700);
    const slow = out.outcomes.find((o) => o.engine === 'slow-own-index');
    expect(slow).toMatchObject({ ok: false, notAwaited: true, results: [] });
    expect(slow?.timedOut).toBeUndefined();
    expect(out.results.length).toBeGreaterThan(0);
    // A straggler left behind on agreement is not an unhealthy pool.
    expect(out.pool_degraded?.reasons ?? []).not.toContain('pool_collapsed');
    expect(out.pool_degraded?.reasons ?? []).not.toContain('thin_pool');
  });

  it('still takes a straggler that answers inside the grace period', async () => {
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 200),
      entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
      // Answers 200 ms after the two agreeing engines: inside the grace period.
      entry('quick-straggler', onTopic('quick-straggler', 'c.example'), 500),
    ];
    const { out } = await timed(runV1Search({ query: QUERY }));
    expect(out.outcomes.find((o) => o.engine === 'quick-straggler')).toMatchObject({ ok: true });
    expect(out.results.some((r) => r.url.includes('c.example'))).toBe(true);
  });

  it('waits for the full pool when no two engines agree', async () => {
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 200),
      entry('wikipedia', oneWordSet('wikipedia'), 300),
      entry('slow-own-index', onTopic('slow-own-index', 'c.example'), 3_000),
    ];
    // Eight results are already in hand, more than asked for: only the missing
    // agreement keeps the wave waiting.
    const { out, elapsed } = await timed(runV1Search({ query: QUERY, maxResults: 5 }));

    expect(elapsed).toBeGreaterThanOrEqual(3_000);
    expect(out.outcomes.find((o) => o.engine === 'slow-own-index')).toMatchObject({ ok: true });
    expect(out.results.some((r) => r.url.includes('c.example'))).toBe(true);
  });

  it('does not return early when the two agreeing engines share an index', async () => {
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 200),
      entry('duckduckgo', onTopic('duckduckgo', 'b.example'), 300),
      entry('wikipedia', onTopic('wikipedia', 'c.example'), 3_000),
    ];
    const { out, elapsed } = await timed(runV1Search({ query: QUERY }));

    expect(elapsed).toBeGreaterThanOrEqual(3_000);
    expect(out.outcomes.find((o) => o.engine === 'wikipedia')).toMatchObject({ ok: true });
  });

  // Agreement on results the domain filter will drop must not cut the one
  // engine whose results the caller can keep.
  it.each([
    ['include_domains', { includeDomains: ['c.example'] }],
    ['exclude_domains', { excludeDomains: ['a.example', 'b.example'] }],
  ])('does not count results that %s will drop', async (_name, filters) => {
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 200),
      entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
      entry('slow-own-index', onTopic('slow-own-index', 'c.example'), 2_000),
    ];
    const { out } = await timed(runV1Search({ query: QUERY, ...filters }));

    expect(out.outcomes.find((o) => o.engine === 'slow-own-index')).toMatchObject({ ok: true });
    expect(out.results.length).toBeGreaterThan(0);
    expect(out.results.every((r) => r.url.includes('c.example'))).toBe(true);
  });

  // A set with every query word but not the phrase is dropped by exact_match.
  it('does not count sets without the exact phrase in an exact_match search', async () => {
    const wordsOnly = (engine: string, host: string): RawSearchResult[] =>
      [1, 2, 3].map((i) => ({
        title: `Nested key ${i} with Postgres jsonb_set`, url: `https://${host}/a/${i}`, snippet: 'Update one field.', relevance_score: 1, engine,
      }));
    verticalState.general = [
      entry('bing', wordsOnly('bing', 'a.example'), 200),
      entry('wikipedia', wordsOnly('wikipedia', 'b.example'), 300),
      entry('slow-own-index', onTopic('slow-own-index', 'c.example'), 2_000),
    ];
    // Six word-matching results cover the five asked for: only the phrase test
    // keeps them from agreeing.
    const { out } = await timed(runV1Search({ query: QUERY, exactMatch: true, maxResults: 5 }));

    expect(out.outcomes.find((o) => o.engine === 'slow-own-index')).toMatchObject({ ok: true });
    expect(out.results.some((r) => r.url.includes('c.example'))).toBe(true);
  });

  // Results dated outside the caller's window are dropped once fresher ones exist.
  it('does not count sets dated outside the requested window', async () => {
    const dated = (results: RawSearchResult[], date: string) => results.map((r) => ({ ...r, published_date: date }));
    verticalState.general = [
      entry('bing', dated(onTopic('bing', 'a.example'), '2020-01-01'), 200),
      entry('wikipedia', dated(onTopic('wikipedia', 'b.example'), '2020-01-01'), 300),
      entry('slow-own-index', dated(onTopic('slow-own-index', 'c.example'), '2026-06-01'), 2_000),
    ];
    const { out } = await timed(runV1Search({ query: QUERY, fromDate: '2026-01-01' }));

    expect(out.outcomes.find((o) => o.engine === 'slow-own-index')).toMatchObject({ ok: true });
    expect(out.results.some((r) => r.url.includes('c.example'))).toBe(true);
  });

  // An engine left behind on agreement is in no pool-health total.
  describe('pool totals leave out an engine left behind', () => {
    const empty = (name: string): EngineEntry => entry(name, [], 50);
    const resting = (name: string): EngineEntry => ({
      engine: { name, search: vi.fn(async () => { throw new BreakerOpenError(name, 60_000); }) },
      quality: 'medium',
    });

    it('in a thin pool', async () => {
      verticalState.general = [
        entry('bing', onTopic('bing', 'a.example'), 200),
        entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
        empty('empty-own-index'),
        hanging('slow-own-index'),
      ];
      const { out } = await timed(runV1Search({ query: QUERY }));
      expect(out.pool_degraded).toMatchObject({ healthy: 2, total: 3, reasons: ['thin_pool'] });
    });

    it('in a collapsed pool', async () => {
      verticalState.general = [
        entry('bing', onTopic('bing', 'a.example'), 200),
        entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
        empty('empty-a'),
        empty('empty-b'),
        empty('empty-c'),
        hanging('slow-own-index'),
      ];
      const { out } = await timed(runV1Search({ query: QUERY }));
      expect(out.pool_degraded).toMatchObject({ healthy: 2, total: 5, reasons: ['pool_collapsed'] });
    });

    it('with resting engines, each asked and counted once', async () => {
      const rested = [resting('resting-a'), resting('resting-b'), resting('resting-c')];
      verticalState.general = [
        entry('bing', onTopic('bing', 'a.example'), 200),
        entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
        ...rested,
        hanging('slow-own-index'),
      ];
      const { out } = await timed(runV1Search({ query: QUERY }));
      expect(out.pool_degraded).toMatchObject({ healthy: 2, total: 5, reasons: ['pool_collapsed'] });
      for (const r of rested) expect(r.engine.search).toHaveBeenCalledTimes(1);
    });
  });

  // Agreement says the sets are on-topic, not that there are enough of them.
  // Engines still out are what would fill the rest of the list.
  describe('waits while the kept results fall short of what was asked for', () => {
    const codePool = (): EngineEntry[] => [
      entry('stackoverflow', onTopic('stackoverflow', 'so.example', 3), 200),
      entry('crates-io', onTopic('crates-io', 'crates.example', 3), 300),
      entry('github-code', onTopic('github-code', 'gh.example', 10), 1_500),
    ];

    it.each([
      [20, 16],
      [undefined, 10],
    ])('max results %s', async (maxResults, expected) => {
      verticalState.code = codePool();
      const { out, elapsed } = await timed(runV1Search({ query: QUERY, category: 'code', maxResults }));

      expect(out.outcomes.find((o) => o.engine === 'github-code')).toMatchObject({ ok: true });
      expect(out.results).toHaveLength(expected);
      expect(elapsed).toBeGreaterThanOrEqual(1_500);
    });

    it('still returns early once the agreeing engines cover it', async () => {
      verticalState.code = codePool();
      const { out, elapsed } = await timed(runV1Search({ query: QUERY, category: 'code', maxResults: 6 }));

      expect(out.outcomes.find((o) => o.engine === 'github-code')).toMatchObject({ notAwaited: true });
      expect(out.results).toHaveLength(6);
      expect(elapsed).toBeLessThan(1_500);
    });
  });

  // The pool's health is judged on the engines the wave waited for.
  it('does not call the pool collapsed when the engines left behind outnumber the agreeing ones', async () => {
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 200),
      entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
      hanging('slow-a'),
      hanging('slow-b'),
      hanging('slow-c'),
    ];
    const { out } = await timed(runV1Search({ query: QUERY }));

    expect(out.outcomes.filter((o) => o.notAwaited)).toHaveLength(3);
    expect(out.pool_degraded).toBeUndefined();
  });

  it('leaves an engine cut in the starvation backfill out of the pool total', async () => {
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'n.example', 1), 100)];
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 200),
      entry('wikipedia', onTopic('wikipedia', 'b.example'), 300),
      hanging('slow-own-index'),
    ];
    const { out } = await timed(runV1Search({ query: QUERY, category: 'news' }));

    expect(out.outcomes.find((o) => o.engine === 'slow-own-index')).toMatchObject({ notAwaited: true });
    expect(out.pool_degraded).toMatchObject({ healthy: 3, total: 3 });
    expect(out.pool_degraded?.reasons).toContain('starvation_redispatch');
  });

  it('leaves an engine cut in a vertical out of the total once it falls back to general', async () => {
    // A threshold above the top normalised score drops every result, so the
    // code vertical comes back empty and falls back to a thin general pool.
    process.env.WIGOLO_RELEVANCE_THRESHOLD = '1.5';
    resetConfig();
    try {
      verticalState.code = [
        entry('stackoverflow', onTopic('stackoverflow', 'so.example'), 200),
        entry('crates-io', onTopic('crates-io', 'crates.example'), 300),
        hanging('github-code'),
      ];
      verticalState.general = [entry('bing', onTopic('bing', 'a.example'), 100), entry('wikipedia', [], 50)];
      const { out } = await timed(runV1Search({ query: QUERY, category: 'code' }));

      expect(out.outcomes.find((o) => o.engine === 'github-code')).toMatchObject({ notAwaited: true });
      // Two general engines plus the two code engines the vertical waited for.
      expect(out.pool_degraded).toMatchObject({ total: 4 });
    } finally {
      delete process.env.WIGOLO_RELEVANCE_THRESHOLD;
      resetConfig();
    }
  });

  it('does not count a set the off-query guard drops before the domain filter runs', async () => {
    // 3 on-topic results inside 16 (under a fifth), led by junk from a site the
    // caller excludes. The guard drops the whole set; filtered, it would agree.
    const buried = (engine: string, host: string): RawSearchResult[] => {
      const junk = (i: number) => ({
        title: `Cheap flights deal ${i}`, url: `https://junk.example/deal/${i}`, snippet: 'Book now.', relevance_score: 1, engine,
      });
      return [junk(1), junk(2), junk(3), ...onTopic(engine, host, 3), ...Array.from({ length: 10 }, (_, i) => junk(i + 4))];
    };
    verticalState.general = [
      entry('bing', buried('bing', 'a.example'), 200),
      entry('wikipedia', buried('wikipedia', 'b.example'), 300),
      entry('slow-own-index', onTopic('slow-own-index', 'c.example'), 2_000),
    ];
    const { out } = await timed(runV1Search({ query: QUERY, excludeDomains: ['junk.example'], maxResults: 5 }));

    expect(out.outcomes.find((o) => o.engine === 'slow-own-index')).toMatchObject({ ok: true });
    expect(out.results.some((r) => r.url.includes('c.example'))).toBe(true);
  });
});

describe('runEnginesParallel agreement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  it('does not count an answer that came after its engine was already dropped', async () => {
    // A chronically failing engine gets a 1s budget, so its answer at 1.5s is
    // not used. Counting it would end the wait on results nobody kept.
    const chronic = 'late-own-index';
    const failing = wrapWithRetryAndBreaker({ name: chronic, search: async () => { throw new Error('down'); } }, { retryAttempts: 1 });
    for (let i = 0; i < 3; i++) {
      const p = failing.search('q').catch(() => {});
      await vi.runAllTimersAsync();
      await p;
    }
    vi.advanceTimersByTime(600_000);
    expect(isEngineChronicallyUnhealthy(chronic)).toBe(true);

    const run = runEnginesParallel(
      [
        entry('bing', onTopic('bing', 'a.example'), 100),
        entry(chronic, onTopic(chronic, 'b.example'), 1_500),
        entry('slow-own-index', onTopic('slow-own-index', 'c.example'), 3_000),
      ],
      QUERY,
      {},
      { softDeadlineMs: 5_000, chronicSoftDeadlineMs: 1_000, enough: (s) => independentAgreement(QUERY, s), graceMs: AGREEMENT_GRACE_MS },
    );
    const { out } = await timed(run);
    expect(out.find((o) => o.engine === chronic)).toMatchObject({ timedOut: true });
    expect(out.find((o) => o.engine === 'slow-own-index')).toMatchObject({ ok: true });
  });

  it('does not send a request still waiting for its paced slot once the pool stops waiting', async () => {
    // The engine's last request went out just now, so its next slot is 2 s
    // away. The pool stops waiting at about 0.5 s; sending at 2 s would put a
    // request on the engine for a search that has already returned.
    const inner = vi.fn(async () => onTopic('paced-own-index', 'p.example'));
    const paced = wrapWithRetryAndBreaker({ name: 'paced-own-index', search: inner }, { minIntervalMs: 2_000 });
    await paced.search(QUERY);
    expect(inner).toHaveBeenCalledTimes(1);

    const run = runEnginesParallel(
      [
        entry('bing', onTopic('bing', 'a.example'), 100),
        entry('wikipedia', onTopic('wikipedia', 'b.example'), 200),
        { engine: paced, quality: 'medium' },
      ],
      QUERY,
      {},
      { softDeadlineMs: 5_000, enough: (s) => independentAgreement(QUERY, s), graceMs: AGREEMENT_GRACE_MS },
    );
    const { out, elapsed } = await timed(run);
    expect(elapsed).toBeLessThan(1_000);
    expect(out.find((o) => o.engine === 'paced-own-index')).toMatchObject({ notAwaited: true });

    await vi.advanceTimersByTimeAsync(5_000);
    expect(inner).toHaveBeenCalledTimes(1);
  });
});

describe('runV1Search hard deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
    for (const k of Object.keys(verticalState) as Array<keyof typeof verticalState>) verticalState[k] = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  it('never runs past one deadline, however many waves the search would start', async () => {
    // Every engine hangs. A site-scoped papers search starts its engines and
    // their broad forms, then falls back to general, which does the same.
    // Each dispatch alone may wait for the pool budget; together they used to stack.
    verticalState.papers = [hanging('arxiv'), hanging('openalex')];
    verticalState.general = [hanging('bing'), hanging('wikipedia')];
    const { out, elapsed } = await timed(
      runV1Search({ query: QUERY, category: 'papers', includeDomains: ['example.org'] }),
    );

    expect(elapsed).toBeLessThanOrEqual(SEARCH_ENGINE_DEADLINE_MS);
    // The four waves at the 3.5s pool budget would have stacked to 14s.
    expect(elapsed).toBeLessThan(14_000);
    expect(out.results).toEqual([]);
  });

  it('starts no engine once the caller deadline has passed', async () => {
    const bing = entry('bing', onTopic('bing', 'a.example'));
    verticalState.general = [bing];
    const { out, elapsed } = await timed(runV1Search({ query: QUERY, deadlineAt: Date.now() + 100 }));

    expect(bing.engine.search).not.toHaveBeenCalled();
    expect(elapsed).toBeLessThan(100);
    expect(out.degraded).toBe(true);
  });

  it('starts no starvation backfill with too little time left to answer', async () => {
    verticalState.news = [entry('hn-algolia', onTopic('hn-algolia', 'a.example').slice(0, 1), 3_200)];
    const bing = entry('bing', onTopic('bing', 'b.example'));
    verticalState.general = [bing];
    await timed(runV1Search({ query: QUERY, category: 'news', deadlineAt: Date.now() + 4_000 }));
    expect(bing.engine.search).not.toHaveBeenCalled();
  });

  it('starts no broad site-scope engine with too little time left to answer', async () => {
    // At the hedge 0.9 s of the 2.4 s deadline is left, and less once bing is in.
    const bing = entry('bing', [], 2_300);
    verticalState.general = [bing];
    await timed(runV1Search({ query: QUERY, includeDomains: ['example.org'], deadlineAt: Date.now() + 2_400 }));
    expect(bing.engine.search).toHaveBeenCalledTimes(1);
  });

  it('shares the caller deadline with a fallback wave instead of starting a fresh one', async () => {
    verticalState.papers = [hanging('arxiv')];
    const bing = hanging('bing');
    verticalState.general = [bing];
    const deadlineAt = Date.now() + 2_000;
    const { elapsed } = await timed(runV1Search({ query: QUERY, category: 'papers', deadlineAt }));

    // The papers wave used the whole 2s, so the general fallback never starts.
    expect(elapsed).toBeLessThanOrEqual(2_000);
    expect(bing.engine.search).not.toHaveBeenCalled();
  });
});

describe('search call: agreement and deadline seen by the caller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetBreakersForTest();
    for (const k of Object.keys(verticalState) as Array<keyof typeof verticalState>) verticalState[k] = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetBreakersForTest();
  });

  it('reports an engine left behind on agreement as not needed, not as a failure', async () => {
    verticalState.general = [
      entry('bing', onTopic('bing', 'a.example'), 100),
      entry('wikipedia', onTopic('wikipedia', 'b.example'), 150),
      hanging('slow-own-index'),
    ];
    const { out } = await timed(new CoreSearchProvider().search({ query: QUERY, include_content: false }, CTX));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const row = out.data.engine_telemetry!.find((e) => e.name === 'slow-own-index');
    expect(row).toMatchObject({ outcome: 'skipped', reason: 'not_needed' });
    expect(out.data.engine_warnings).toEqual([]);
    expect(computeSearchStatus(out.data)).toEqual({ status: 'ok' });
    // Stopping on purpose is not a degraded pool.
    expect(out.data.engine_pool).toEqual({ healthy: 2, total: 2, degraded: false });
  });

  it('lets a real failure in one query outweigh an engine left behind in another', async () => {
    // Query A: two families agree and 'flaky' is left behind. Query B: no
    // agreement, and 'flaky' fails. The engine failed this search, whichever
    // query is merged first, so it must read as failed and warn.
    const B = 'redis stream consumer group';
    const looseB = (engine: string) => B.split(' ').map((w, i) => ({
      title: `${w} overview`, url: `https://loose.example/${i}/${w}`, snippet: '', relevance_score: 1, engine,
    }));
    const byQuery = (name: string, forA: () => Promise<RawSearchResult[]>, forB: () => Promise<RawSearchResult[]>): EngineEntry => ({
      engine: { name, search: vi.fn((q: string) => (q.includes('redis') ? forB() : forA())) },
      quality: 'medium',
    });
    const after = <T,>(ms: number, v: () => T) => new Promise<T>((res) => setTimeout(() => res(v()), ms));
    for (const order of [[QUERY, B], [B, QUERY]]) {
      _resetBreakersForTest();
      verticalState.general = [
        byQuery('bing', () => after(100, () => onTopic('bing', 'a.example')), () => after(100, () => looseB('bing'))),
        byQuery('wikipedia', () => after(150, () => onTopic('wikipedia', 'b.example')), () => after(150, () => looseB('wikipedia'))),
        byQuery('flaky', () => new Promise(() => {}), () => new Promise((_, rej) => setTimeout(() => rej(new Error('HTTP 500')), 200))),
      ];
      const { out } = await timed(new CoreSearchProvider().search({ query: order, include_content: false }, CTX));
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      const row = out.data.engine_telemetry!.find((e) => e.name === 'flaky');
      expect(row?.outcome, `order ${order.join(' | ')}`).toBe('error');
      expect(row?.reason).toBeUndefined();
      expect(row?.error ?? '').not.toMatch(/not awaited/);
      expect(out.data.engine_warnings?.some((w) => w.engine === 'flaky')).toBe(true);
      expect(computeSearchStatus(out.data).status).toBe('partial');
    }
  });

  // Each extra form of the query is another full search. A search sends the
  // query and at most one rewrite, and never a second search after the first.
  const sentForms = (...engines: EngineEntry[]) =>
    new Set(
      engines.flatMap((e) =>
        vi.mocked(e.engine.search).mock.calls.map((c) => String(c[0]).replace(/ \(site:[^)]*\)$/, '').replace(/ site:\S+$/, '')),
      ),
    );

  it('sends the query and one rewrite, even when it qualifies for several', async () => {
    // Qualifies for the entity rewrite, the quoted compound-term rewrite and,
    // finding nothing, the acronym expansion.
    const query = 'Phoenix framework sqlite-vec k8s deployment';
    const bing = entry('bing', [], 100);
    verticalState.general = [bing];
    const { out } = await timed(new CoreSearchProvider().search({ query, include_content: false }, CTX));
    expect([...sentForms(bing)].sort()).toEqual([query, '"Phoenix" framework sqlite-vec k8s deployment'].sort());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.queries_executed).toHaveLength(2);
    expect(out.data.query_understanding?.rewrites).toEqual(['"Phoenix" framework sqlite-vec k8s deployment']);
  });

  it('runs no second search when the first finds little and time is left', async () => {
    // Bing answers 'k8s pods' with nothing in 1 s: 6 s of the deadline is left.
    const bing = entry('bing', [], 1_000);
    verticalState.general = [bing];
    const { out } = await timed(new CoreSearchProvider().search({ query: 'k8s pods', include_content: false }, CTX));
    expect([...sentForms(bing)]).toEqual(['k8s pods']);
    expect(bing.engine.search).toHaveBeenCalledTimes(1);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.queries_executed).toEqual(['k8s pods']);
    expect(out.data.query_understanding?.rewrites ?? []).toEqual([]);
  });

  it('sends a site-scoped query in its two scopes only, with no retry after', async () => {
    // The site-scoped form and its broad form (started at the hedge) answer
    // empty at 2.75 s.
    const bing = entry('bing', [], 2_750);
    verticalState.general = [bing];
    const { elapsed } = await timed(
      new CoreSearchProvider().search({ query: 'k8s pods', include_domains: ['example.org'], include_content: false }, CTX),
    );
    const sent = vi.mocked(bing.engine.search).mock.calls.map((c) => String(c[0]));
    expect(sent).toHaveLength(2);
    expect(sent.some((q) => q.includes('kubernetes'))).toBe(false);
    expect(elapsed).toBeLessThanOrEqual(SEARCH_ENGINE_DEADLINE_MS);
  });

  it('holds the query and its rewrite to one deadline when every engine hangs', async () => {
    // The papers pool and its fallback to general hang for both forms.
    const arxiv = hanging('arxiv');
    const bing = hanging('bing');
    verticalState.papers = [arxiv];
    verticalState.general = [bing];
    const { out, elapsed } = await timed(
      new CoreSearchProvider().search(
        { query: 'Phoenix framework sqlite-vec k8s deployment', category: 'papers', include_content: false },
        CTX,
      ),
    );
    expect(sentForms(arxiv, bing).size).toBe(2);
    expect(out.ok).toBe(true);
    expect(elapsed).toBeLessThanOrEqual(SEARCH_ENGINE_DEADLINE_MS);
  });
});
