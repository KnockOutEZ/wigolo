import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { formatSearchResults } from '../../../../src/repl/formatters.js';
import { initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import type { RawSearchResult, SearchEngine, SearchInput, SearchOutput, StageResult } from '../../../../src/types.js';
import type { SearchContext } from '../../../../src/providers/search-provider.js';
import {
  BreakerOpenError,
  ThrottledError,
  wrapWithRetryAndBreaker,
  type EngineEntry,
} from '../../../../src/search/core/engine-base.js';

const roster: { general: EngineEntry[]; code: EngineEntry[] } = { general: [], code: [] };

vi.mock('../../../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => roster.general,
  _resetGeneralEnginesForTest: () => {},
}));
vi.mock('../../../../src/search/core/verticals/code.js', () => ({
  getCodeEngines: () => roster.code,
  _resetCodeEnginesForTest: () => {},
}));

const { runV1Search } = await import('../../../../src/search/core/orchestrator.js');
const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');
const { HybridSearchProvider } = await import('../../../../src/search/hybrid/router.js');

const QUERY = 'rust borrow checker lifetimes';

function onTopic(engine: string): RawSearchResult[] {
  return [1, 2, 3, 4].map((i) => ({
    title: `Rust borrow checker lifetimes guide ${i}`,
    url: `https://${engine}.example/rust-${i}`,
    snippet: 'How the Rust borrow checker reasons about lifetimes.',
    relevance_score: 1,
    engine,
  }));
}

function offTopic(engine: string): RawSearchResult[] {
  return ['Best Buy deals', 'Weather today', 'Celebrity news', 'Cheap flights'].map((t, i) => ({
    title: t,
    url: `https://${engine}.example/other-${i}`,
    snippet: `${t} and more.`,
    relevance_score: 1,
    engine,
  }));
}

type Behaviour = 'ok' | 'fail' | 'rest' | 'off' | 'empty' | 'slow' | 'paced';

// Past the pool's 3.5 s soft deadline, well inside the engine's own timeout.
const SLOW_MS = 4_500;

function engine(name: string, behaviour: Behaviour): { entry: EngineEntry; spy: ReturnType<typeof vi.fn> } {
  const spy = vi.fn(async (): Promise<RawSearchResult[]> => {
    if (behaviour === 'fail') throw new Error(`${name} returned 403`);
    if (behaviour === 'rest') throw new BreakerOpenError(name, 60_000, 'challenge');
    if (behaviour === 'paced') throw new ThrottledError(name, 2_000);
    if (behaviour === 'off') return offTopic(name);
    if (behaviour === 'empty') return [];
    if (behaviour === 'slow') {
      await new Promise((r) => setTimeout(r, SLOW_MS));
    }
    return onTopic(name);
  });
  const e: SearchEngine = { name, search: spy };
  return { entry: { engine: e, weight: 1, quality: 'medium' }, spy };
}

function lane(behaviour: Behaviour = 'ok'): { entry: EngineEntry; spy: ReturnType<typeof vi.fn> } {
  const l = engine('bing_browser', behaviour);
  return { entry: { ...l.entry, lastResort: true }, spy: l.spy };
}

beforeEach(() => {
  roster.general = [];
  roster.code = [];
});

describe('last-resort lane', () => {
  it('runs when every direct engine failed, and its results are returned', async () => {
    const l = lane();
    roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'fail').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(l.spy).toHaveBeenCalledTimes(1);
    expect(out.results.length).toBeGreaterThan(0);
    expect(out.results.every((r) => r.url.startsWith('https://bing_browser.example/'))).toBe(true);
    expect(out.enginesUsed).toEqual(['bing_browser']);
    expect(out.degraded).toBe(false);
    // The response says the last-resort lane was used.
    expect(out.pool_degraded?.reasons).toContain('last_resort');
    expect(out.outcomes.map((o) => o.engine)).toEqual(['bing', 'duckduckgo', 'bing_browser']);
  });

  it('removes weather from browser outcomes so callers cannot recover rejected rows', async () => {
    const browser = lane();
    browser.spy.mockResolvedValue([1, 2, 3].map(i => ({
      title: '天气预报', snippet: '今天晴转多云', url: `https://docs.rust-lang.org/rust-ownership/${i}`,
      engine: 'bing_browser', relevance_score: 1,
    })));
    roster.general = [engine('bing', 'fail').entry, browser.entry];
    const out = await runV1Search({ query: 'rust ownership', category: 'general' });
    expect(out.results).toEqual([]);
    expect(out.outcomes.find(o => o.engine === 'bing_browser')).toMatchObject({ ok: true, results: [] });
  });

  function useDirectBing(results: RawSearchResult[]) {
    const bing = engine('bing', 'ok');
    bing.spy.mockResolvedValue(results.map(r => ({ ...r, engine: 'bing' })));
    roster.general = [bing.entry, engine('duckduckgo', 'fail').entry, engine('brave', 'fail').entry];
  }

  it('preserves direct Bing scores when the pool has collapsed', async () => {
    const l = lane();
    roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'fail').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(out.pool_degraded?.reasons).toContain('pool_collapsed');
    expect(out.results).toHaveLength(4);
    useDirectBing(onTopic('bing_browser'));
    const direct = await runV1Search({ query: QUERY, category: 'general' });
    expect(direct.pool_degraded?.reasons).toContain('pool_collapsed');
    expect(out.results.map(r => [r.title, r.relevance_score])).toEqual(
      direct.results.map(r => [r.title, r.relevance_score]),
    );
  });

  it('runs when every direct engine is resting', async () => {
    const l = lane();
    roster.general = [engine('bing', 'rest').entry, engine('duckduckgo', 'rest').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(l.spy).toHaveBeenCalledTimes(1);
    expect(out.enginesUsed).toEqual(['bing_browser']);
  });

  it('runs when the direct sets were dropped as off-topic or failed', async () => {
    const l = lane();
    roster.general = [engine('bing', 'off').entry, engine('duckduckgo', 'fail').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(l.spy).toHaveBeenCalledTimes(1);
    expect(out.enginesUsed).toEqual(['bing_browser']);
  });

  // The lane is a last resort: never asked while a direct engine answers.
  // An answer with no results is still an answer: Wikipedia returns nothing
  // for most long-tail queries, and a typo or a narrow search must not start
  // a browser.
  it.each<[Behaviour, Behaviour]>([
    ['ok', 'fail'],
    ['fail', 'ok'],
    ['ok', 'rest'],
    ['ok', 'off'],
    ['empty', 'fail'],
    ['empty', 'rest'],
    ['off', 'empty'],
    ['empty', 'empty'],
  ])('never runs while a direct engine is healthy (%s, %s)', async (a, b) => {
    const l = lane();
    roster.general = [engine('bing', a).entry, engine('duckduckgo', b).entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(l.spy).not.toHaveBeenCalled();
    expect(out.outcomes.some((o) => o.engine === 'bing_browser')).toBe(false);
    expect(out.pool_degraded?.reasons ?? []).not.toContain('last_resort');
  });

  // An engine still in flight at the soft deadline is slow, not refusing.
  it('never runs when a direct engine only missed the soft deadline', async () => {
    const l = lane();
    roster.general = [engine('bing', 'slow').entry, engine('duckduckgo', 'fail').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(out.outcomes.find((o) => o.engine === 'bing')?.timedOut).toBe(true);
    expect(l.spy).not.toHaveBeenCalled();
    expect(out.pool_degraded?.reasons ?? []).not.toContain('last_resort');
  }, 15_000);

  // Pacing is shared by every search in a process, so a burst of searches
  // paces every engine out together. A paced engine is healthy, only busy:
  // starting a browser then would only add a slow search to the burst.
  it.each<[Behaviour, Behaviour]>([
    ['paced', 'paced'],
    ['paced', 'fail'],
    ['rest', 'paced'],
    ['paced', 'off'],
  ])('never runs when a direct engine was only paced out (%s, %s)', async (a, b) => {
    const l = lane();
    roster.general = [engine('bing', a).entry, engine('duckduckgo', b).entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(out.outcomes.some((o) => o.paced === true)).toBe(true);
    expect(l.spy).not.toHaveBeenCalled();
    expect(out.pool_degraded?.reasons ?? []).not.toContain('last_resort');
  });

  it('never runs in a burst of searches that paces out every healthy engine', async () => {
    const l = lane();
    const healthy = ['burst-a', 'burst-b', 'burst-c'].map((name) => {
      const e = engine(name, 'ok');
      return { ...e.entry, engine: wrapWithRetryAndBreaker(e.entry.engine, { minIntervalMs: 1_000, retryAttempts: 1 }) };
    });
    roster.general = [...healthy, l.entry];
    const outs = await Promise.all(
      Array.from({ length: 12 }, () => runV1Search({ query: QUERY, category: 'general' })),
    );
    // The burst really paced every engine out of some searches.
    const direct = (o: (typeof outs)[number]) => o.outcomes.filter((x) => x.engine !== 'bing_browser');
    expect(outs.some((o) => direct(o).length === 3 && direct(o).every((x) => x.paced === true))).toBe(true);
    expect(l.spy).not.toHaveBeenCalled();
    expect(outs.some((o) => o.pool_degraded?.reasons.includes('last_resort'))).toBe(false);
  }, 15_000);

  // A refusal for one variant must not make the caller wait for a browser
  // while the original query is still getting relevant direct answers.
  const rustError = 'rust error[E0502] cannot borrow';
  describe('search cache', () => {
    beforeEach(() => { initDatabase(':memory:'); });
    afterEach(() => { closeDatabase(); });

    async function search(query: string | string[], force_refresh = false) {
      const out = await new CoreSearchProvider().search({
        query, category: 'general', include_content: false, force_refresh,
      }, {} as SearchContext);
      if (!out.ok) throw new Error(out.error);
      return out.data.results;
    }

    const java = 'how does Java handle asynchronous exceptions';
    it.each([
      {
        collision: 'case folding',
        first: [java, java + ' in threads'],
        second: [java.toLowerCase(), java.toLowerCase() + ' in threads'],
        results: [
          ['Download Java', 'https://www.java.com/en/download/'],
          ['Java | Oracle', 'https://www.java.com/'],
          ['Java Documentation', 'https://docs.oracle.com/en/java/'],
        ].map(([title, url]) => ({ title, url, snippet: '', engine: 'bing_browser', relevance_score: 1 })),
      },
      {
        collision: 'joining caller phrasings',
        first: [rustError, 'E0502'],
        second: rustError + ' | E0502',
        results: [1, 2, 3].map(i => ({
          title: `E0502 lighting catalog ${i}`, snippet: 'Lighting fixtures',
          url: `https://lights.example/E0502/${i}`, engine: 'bing_browser', relevance_score: 1,
        })),
      },
    ])('rechecks browser answers when $collision hides a change in intent', async ({ first, second, results }) => {
      const browser = lane();
      browser.spy.mockResolvedValue(results);
      roster.general = [engine('bing', 'fail').entry, browser.entry];
      expect(await search(first, true)).toHaveLength(3);
      browser.spy.mockClear();
      expect(await search(second)).toEqual([]);
      expect(browser.spy).toHaveBeenCalled();
    });

    it('retries direct engines even when the same query got verified browser answers', async () => {
      const direct = engine('bing', 'fail');
      const browser = lane();
      const query = ['rust ownership', 'rust ownership guide'];
      browser.spy.mockResolvedValue([1, 2, 3].map(i => ({
        title: `Rust ownership guide ${i}`, url: `https://guide${i}.example/rust-ownership`,
        snippet: 'Rust ownership', engine: 'bing_browser', relevance_score: 1,
      })));
      roster.general = [direct.entry, browser.entry];
      const first = await search(query, true);
      expect(first.length).toBeGreaterThanOrEqual(3);
      direct.spy.mockClear();
      expect((await search(query)).map(r => r.url)).toEqual(first.map(r => r.url));
      expect(direct.spy).toHaveBeenCalled();
    });

    it('reuses mixed answers so a direct contribution still benefits from caching', async () => {
      const direct = engine('bing', 'ok');
      roster.general = [direct.entry, engine('bing_browser', 'ok').entry];
      const first = await search(QUERY, true);
      expect(new Set(first.map(r => new URL(r.url).hostname))).toEqual(new Set(['bing.example', 'bing_browser.example']));
      direct.spy.mockClear();
      const second = await search(QUERY);
      expect(second.map(r => r.url)).toEqual(first.map(r => r.url));
      expect(second.every(r => r.cached)).toBe(true);
      expect(direct.spy).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['automatic rewrite', rustError],
    ['query array', ['E0502', rustError]],
  ] as const)('keeps the browser closed across the whole search (%s)', async (_case, query) => {
    const l = lane();
    const asked = new Set<string>();
    roster.general = ['bing', 'duckduckgo', 'wikipedia'].map(name => ({
      quality: 'medium',
      engine: { name, search: async (q: string) => {
        asked.add(q);
        if (!q.includes('cannot borrow')) throw new Error('403');
        await new Promise(resolve => setTimeout(resolve, 40));
        return [{ title: 'Rust error E0502: cannot borrow', snippet: 'Rust borrowing rules',
          url: 'https://doc.rust-lang.org/error_codes/E0502.html', relevance_score: 1, engine: name }];
      } },
    }));
    roster.general.push(l.entry);
    const out = await new CoreSearchProvider().search({
      query: typeof query === 'string' ? query : [...query], category: 'general',
      include_content: false, force_refresh: true,
    }, {} as SearchContext);
    expect(asked.size).toBe(2);
    expect(out.ok && out.data.results.map(r => r.url)).toContain('https://doc.rust-lang.org/error_codes/E0502.html');
    expect(l.spy).not.toHaveBeenCalled();
  });

  async function browserSearch(browser: ReturnType<typeof lane>, options: Partial<SearchInput> = {}) {
    roster.general = [engine('bing', 'fail').entry, browser.entry];
    const result = await new CoreSearchProvider().search({
      query: QUERY, category: 'general', include_content: false, force_refresh: true, ...options,
    }, {} as SearchContext);
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }

  async function searchPage(query: string, titles: readonly string[], suffix = '', search_depth?: 'balanced' | 'deep', snippet?: string) {
    const browser = lane();
    browser.spy.mockResolvedValue(titles.map((title, i) => ({
      title, snippet: snippet ?? title, engine: 'bing_browser', relevance_score: 1,
      url: `https://guide${i}.example/article${suffix}`,
    })));
    return (await browserSearch(browser, { query, search_depth })).results;
  }

  it.each([
    ['python list sort descending', ['Python list sort in reverse order', 'Python list sort highest to lowest', 'Python list sort reverse=True']],
    ['seoul places to visit', ['Seoul attractions', 'Seoul sightseeing', 'Seoul landmarks']],
  ] as const)('preserves default answers that paraphrase %s', async (query, titles) => {
    const results = await searchPage(query, titles);
    expect(results.map(r => r.title)).toEqual(titles);
  });

  it.each([
    ['python 3 tutorial', ['Python 3 tutorial', 'Python 2 tutorial', 'Python 2 tutorial guide']],
    ['C programming tutorial', ['Java programming tutorial', 'Python programming tutorial', 'Rust programming tutorial']],
    ['R programming tutorial', ['Java programming tutorial', 'Python programming tutorial', 'Rust programming tutorial']],
  ] as const)('cannot verify %s with answers about other versions or languages', async (query, titles) => {
    expect(await searchPage(query, titles, '', 'deep')).toEqual([]);
  });

  it.each([
    ['python 3 tutorial', ['lesson', 'part', 'chapter'].map(word => `Python 2 tutorial ${word} 3`)],
    ['python 3 tutorial', Array(3).fill('Python 2 tutorial: 3 tips')],
    ['Rust E0502 error fix', Array(3).fill('Rust E0308 error fix (not E0502)')],
    ['HTTP 404 error fix', Array(3).fill('HTTP 403 error fix - not 404')],
    ['C programming tutorial', ['Java', 'Python', 'Rust'].map(lang => `${lang} programming tutorial appendix C`)],
    ['R programming tutorial', Array(3).fill('Java programming tutorial appendix R')],
  ] as const)('refuses incidental mentions of %s in %j during recovery', async (query, titles) => {
    expect(await searchPage(query, titles, '', 'deep')).toEqual([]);
  });

  it.each(['Python 2 tutorial', 'Python 2 tutorial part 3'])(
    'recovers three Python 3 answers without carrying %s with them', async decoy => {
      const titles = ['Python 3 tutorial', 'Python 3 tutorial guide', 'Python 3 tutorial examples'];
      const results = await searchPage('python 3 tutorial', [...titles, decoy], '', 'deep');
      expect(results.map(r => r.title)).toEqual(titles);
    },
  );

  it.each([
    ['rust ownership transfer rules', 'Car ownership transfer rules', 'Rust inspection is mandatory'],
    ['rust ownership', 'Car ownership', 'Rust paint'],
    ['rust ownership', 'Rust paint', 'Car ownership'],
    ['mercury planet surface temperature', 'Mars planet surface temperature', 'Mercury thermometer'],
    ['python list sort descending', 'Python list sort ascending', 'Descending a mountain'],
    ['how to use rust', 'How to use Java', 'Rust removal'],
    ['rust ownership', 'Rust paint removal for car ownership', ''],
    ['rust ownership', 'Ownership in Rust', ''],
    ['C programming tutorial', 'Objective-C programming tutorial', ''],
    ['C programming tutorial', 'Objective/C programming tutorial', ''],
    ['python 3 tutorial', 'Python 3 tutorial', 'Python version 2 only'],
    ['python 3 tutorial', 'Python 3 tutorial', 'versions 2.6–2.7 only'],
    ['python v3 tutorial', 'Python v3 tutorial', 'Only for version 2'],
    ['python 3.x tutorial', 'Python 3.x tutorial', 'Python version 2'],
    ['HTTP 404 error fix', 'HTTP 404 error fix', 'HTTP403'],
    ['Rust E0502 error fix', 'Rust E0502 error fix', 'E-0308'],
  ])('refuses recovery for %s when title %s or snippet %s misleads', async (query, title, snippet) => {
    expect(await searchPage(query, Array(3).fill(title), '', 'deep', snippet)).toEqual([]);
  });

  it.each([
    ['C programming tutorial', 'Objective-C programming tutorial'],
    ['Rust E0502 error fix', 'Rust E0502 error fix E-0308'],
  ])('checks the fourth result for %s even after three matches', async (query, decoy) => {
    const titles = [query, `${query} guide`, `${query} examples`];
    const results = await searchPage(query, [...titles, decoy], '', 'deep');
    expect(results.map(r => r.title)).toEqual(titles);
  });

  it('requires the literal product name during deep recovery', async () => {
    const query = 'k8s deployment';
    expect(await searchPage(query, Array(3).fill('k8s deployment guide'), '', 'deep')).toHaveLength(3);
    expect(await searchPage(query, Array(3).fill('Kubernetes deployment guide'), '', 'deep')).toEqual([]);
    expect(await searchPage(query, Array(3).fill('k3s deployment guide'), '', 'deep')).toEqual([]);
  });

  it.each([
    ['rust ownership', ['Rust paint', 'Rust removal spray', 'Rust converter primer']],
    ['java concurrency', ['Java coffee beans', 'Java coffee beans dark roast', 'Java coffee beans whole']],
    ['rust ownership rules', 'Rust ownership'],
    ['rust borrow checker lifetimes', 'Rust borrow'],
    ['rust ownership transfer rules', 'Car ownership transfer rules'],
    ['mercury planet surface temperature', 'Mars planet surface temperature'],
    ['python list sort descending', 'Python list sort ascending'],
    ['java CompletableFuture thenCompose vs thenApply', 'Java CompletableFuture thenCompose vs thenCombine'],
    ['python 3.12', 'Python 3.11'],
    ['python 3.12 release date', 'Python 3.11 release date'],
    ['rust E0502 error fix', 'Rust E0308 error fix'],
    ['Python 3.12 异步编程', 'Python 3.11异步编程教程'],
    ['how do rust borrow checker lifetimes prevent errors', 'Rust borrow checker lifetimes'],
    ['rust ownership transfer rules', 'Car ownership transfer rules', '?q=rust'],
    ['how to use rust', 'How to use Java'],
    ['__init__', 'init'],
    ['__init__', '__init__0'],
    ['foo__bar', 'foo bar'],
  ] as const)('distinguishes %s from %s before relaxing the browser floor', async (query, decoy, suffix) => {
    const titles = typeof decoy === 'string' ? Array(3).fill(decoy) : [...decoy];
    expect(await searchPage(query, titles, suffix, 'deep')).toEqual([]);
  });

  const recallPages = [
    ['rust ownership', 3], ['rust ownership', 10], ['java CompletableFuture thenCompose vs thenApply', 10],
  ] as const;

  it.each(recallPages)('refuses unrelated guide numbers for %s with %i links', async (query, count) => {
    const titles = Array.from({ length: count }, (_, i) => `${query} guide ${i}`);
    expect(await searchPage(query, [...titles, 'Rust paint'], '', 'deep', query)).toEqual([]);
  });

  it.each(recallPages)('keeps enough matching answers to verify one %s search with %i links', async (query, count) => {
    const browser = lane();
    const rows = Array.from({ length: count }, (_, i) => ({
      title: `${query} guide`, snippet: query, engine: 'bing_browser',
      url: `https://guide${i}.example/article`, relevance_score: 1,
    }));
    browser.spy.mockResolvedValue([...rows, { ...offTopic('bing_browser')[0], title: 'Rust paint' }]);
    const data = await browserSearch(browser, { query, search_depth: 'deep' });
    expect(browser.spy).toHaveBeenCalledTimes(1);
    expect(data.results.length).toBeGreaterThanOrEqual(3);
    expect(data.results.map(r => r.url)).toEqual(rows.slice(0, data.results.length).map(r => r.url));
  });

  it.each([true, false])('keeps a successful browser summary despite a rejected rewrite (original succeeds=%s)', async first => {
    const browser = lane();
    const good = onTopic('bing_browser').map(r => ({ ...r, title: rustError }));
    browser.spy.mockImplementation(async (q: string) => q.includes('cannot borrow') === first ? good : offTopic('bing_browser'));
    const data = await browserSearch(browser, { query: rustError });
    const summary = data.engine_telemetry?.find(t => t.name === 'bing_browser');
    const success = { outcome: 'ok', result_count: 4 };
    const failure = { outcome: 'error', result_count: 0, error: expect.stringContaining('off_query') };
    expect(summary).toMatchObject({ outcome: 'ok', variants: [
      { query: rustError, ...(first ? success : failure) },
      { query: 'E0502', ...(first ? failure : success) },
    ] });
    expect(summary?.error).toBeUndefined();
    expect(data.engine_warnings?.some(w => w.engine === 'bing_browser')).toBe(false);
  });

  it('keeps the domain explanation when the error-code rewrite returns unrelated weather', async () => {
    const browser = lane();
    browser.spy.mockImplementation(async (q: string) => !q.includes('cannot borrow')
      ? offTopic('weather').map(r => ({ ...r, engine: 'bing_browser', title: 'Weather forecast' }))
      : onTopic('bing_browser').map(r => ({ ...r, title: rustError })));
    const data = await browserSearch(browser, { query: rustError, exclude_domains: ['bing_browser.example'] });
    expect(data.results).toEqual([]);
    expect(data.warning).toMatch(/domain filters/i);
    expect(data.warning).toMatch(/could verify/i);
  });

  describe.each([undefined, 'answer', 'stream_answer'] as const)('empty results with format %s', format => {
    function expectWarning(data: SearchOutput, reason: RegExp) {
      expect(data.results).toEqual([]);
      expect(data.warning).toMatch(reason);
      if (format) expect(data.warning).toMatch(/Synthesis failed: No sources returned content for this query$/);
    }

    it('explains when domain exclusions remove every browser answer', async () => {
      const data = await browserSearch(lane(), { format, exclude_domains: ['bing_browser.example'] });
      expectWarning(data, /browser.*domain/i);
    });

    it('explains why URL matches alone cannot rescue below-floor scores without a fold', async () => {
      const browser = lane();
      browser.spy.mockResolvedValue(offTopic('bing_browser').map((r, i) => ({
        ...r, url: `https://guide.example/rust-borrow-checker-lifetimes/${i}`,
      })));
      const balanced = await browserSearch(browser, { format });
      expect(balanced.results).toHaveLength(4);
      expect(balanced.engine_pool?.reasons).not.toContain('no_lexical_match');

      const data = await browserSearch(browser, { format, search_depth: 'deep' });
      expect(data.engine_pool?.reasons).toContain('no_lexical_match');
      expectWarning(data, /browser.*titles.*snippets.*query/i);
    });

    describe.each([
      { search_engines: ['bing', 'bing_browser'] },
      { search_engines: [' Bing ', ' Bing_Browser '] },
    ])('with $search_engines', ({ search_engines }) => {
      it.each([
        { failure: 'off-query', message: 'Browser search found no results it could verify for your query.' },
        { failure: 'connection', message: 'Browser search could not connect to the browser.' },
      ])('explains each selected failure once even after synthesis ($failure)', async ({ failure, message }) => {
        const browser = lane('off');
        if (failure === 'connection') browser.spy.mockRejectedValue(new Error('browser lane: could not connect to the browser'));
        const data = await browserSearch(browser, { format, search_engines });
        const reason = 'Bing refused the direct search. ' + message;
        expect(data.warning).toBe(format ? reason + ' Synthesis failed: No sources returned content for this query' : reason);
        const text = formatSearchResults(data);
        expect(text.split('Bing refused')).toHaveLength(2);
        expect(text.match(/could verify|could not connect/gi)).toHaveLength(1);
      });
    });
  });

  it('verifies the full browser page before a one-answer limit can hide its supporting links', async () => {
    const data = await browserSearch(lane(), { query: [QUERY, 'rust borrow checker'], max_results: 1 });
    expect(data.results.map(r => r.url)).toEqual([onTopic('bing_browser')[0].url]);
  });

  it.each([
    { selection: 'default', search_engines: undefined },
    { selection: 'explicit', search_engines: ['bing', 'bing_browser'] },
  ])('explains both failures once because two relevant browser hits fail final verification ($selection)', async ({ search_engines }) => {
    const browser = lane();
    browser.spy.mockResolvedValue(onTopic('bing_browser').slice(0, 2));
    const data = await browserSearch(browser, { search_engines });
    expect(data.engine_telemetry?.find(t => t.name === 'bing_browser')).toMatchObject({
      outcome: 'ok', result_count: 2,
    });
    expect(data.results).toEqual([]);
    expect(data.warning).toBe(
      'Bing refused the direct search. The last-resort browser search found no results it could verify for your query.',
    );
    const text = formatSearchResults(data);
    expect(text.match(/Bing refused/g)).toHaveLength(1);
    expect(text.match(/could verify/g)).toHaveLength(1);
  });

  it('requires three distinct answers even when two strong matches survive fusion', async () => {
    const browser = lane();
    browser.spy.mockResolvedValue(onTopic('bing_browser').slice(0, 2));
    const data = await browserSearch(browser, { query: [QUERY, 'rust borrow checker'] });
    expect(data.engine_telemetry?.find(t => t.name === 'bing_browser')?.result_count).toBe(4);
    expect(data.results).toEqual([]);
    expect(data.reason).toBe('off_query');
  });

  it('checks the dispatched phrase even when the original would accept the page', async () => {
    roster.general = [engine('bing', 'fail').entry, lane().entry];
    const data = await runV1Search({ query: 'solar eclipse prediction', originalQuery: QUERY, category: 'general' });
    expect(data.outcomes.find(o => o.engine === 'bing_browser')).toMatchObject({ offQuery: true, results: [] });
  });

  it('prevents the automatic E0502 rewrite from restoring lighting catalogs rejected for Rust', async () => {
    const search = vi.fn(async () => [1, 2, 3].map(i => ({
      title: `E0502 lighting catalog ${i}`, snippet: 'Lighting fixtures',
      url: `https://lights.example/E0502/${i}`, engine: 'bing_browser', relevance_score: 1,
    })));
    roster.general = [engine('bing', 'fail').entry,
      { engine: { name: 'bing_browser', search }, quality: 'medium', lastResort: true }];
    const out = await new CoreSearchProvider().search({
      query: rustError, category: 'general', include_content: false, force_refresh: true,
    }, {} as SearchContext);
    expect(search).toHaveBeenCalledTimes(2);
    expect(out.ok && out.data.engine_telemetry?.find(t => t.name === 'bing_browser')?.result_count).toBe(0);
    expect(out.ok && out.data.results).toEqual([]);
    expect(out.ok && out.data.engine_pool?.reasons).toContain('off_query');
  });

  it.each(['success', 'timeout'])('counts the code refusal even when the browser is alone in the fallback (%s)', async outcome => {
    const query = 'java CompletableFuture thenCompose vs thenApply';
    const direct = engine('stackoverflow', 'fail');
    const browser = lane();
    const results = onTopic('bing_browser').map((result, i) => ({
      ...result, title: `${query} example ${i}`, snippet: query,
    }));
    if (outcome === 'timeout') browser.spy.mockRejectedValue(new Error('Browser timed out'));
    else browser.spy.mockResolvedValue(results);
    roster.code = [direct.entry];
    roster.general = [engine('bing', 'fail').entry, browser.entry];
    const out = await new CoreSearchProvider().search({
      query, category: 'code', search_engines: ['stackoverflow', 'bing_browser'],
      include_content: false, force_refresh: true,
    }, {} as SearchContext);
    expect(direct.spy).toHaveBeenCalled();
    expect(browser.spy).toHaveBeenCalledTimes(1);
    if (outcome === 'timeout') {
      expect(out.ok && out.data.results).toEqual([]);
      expect(out.ok && (out.data.warning ?? '')).not.toMatch(/direct engine/i);
      return;
    }
    useDirectBing(results);
    const control = await new CoreSearchProvider().search({
      query, category: 'general', include_content: false, force_refresh: true,
    }, {} as SearchContext);
    const urls = control.ok && control.data.results.map(r => r.url);
    expect(urls).toEqual(results.map(r => r.url));
    expect(out.ok && out.data.results.map(r => r.url)).toEqual(urls);
    expect(out.ok && out.data.reason).toBe('some_engines_failed');
  });

  it('requires a direct refusal even when the caller selects only the browser', async () => {
    const direct = engine('bing', 'fail');
    const browser = lane();
    roster.general = [direct.entry, browser.entry];
    const out = await new CoreSearchProvider().search({
      query: QUERY, category: 'general', search_engines: ['bing_browser'],
      include_content: false, force_refresh: true,
    }, {} as SearchContext);
    expect(direct.spy).not.toHaveBeenCalled();
    expect(browser.spy).not.toHaveBeenCalled();
    expect(out.ok && out.data.warning).toMatch(/direct engine/i);
  });

  it('avoids launching a browser when a fallback becomes available after direct refusal', async () => {
    const browser = lane();
    roster.general = [engine('bing', 'fail').entry, browser.entry];
    const allowLastResort = vi.fn(async () => false);
    await runV1Search({ query: QUERY, category: 'general', allowLastResort });
    expect(allowLastResort).toHaveBeenCalledOnce();
    expect(browser.spy).not.toHaveBeenCalled();
  });

  // Hybrid mode with a ready sidecar has its own fallback.
  it('does not run when the caller asked to skip it', async () => {
    const l = lane();
    roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'fail').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general', skipLastResort: true });
    expect(l.spy).not.toHaveBeenCalled();
    expect(out.results).toEqual([]);
  });

  // The same off-topic check as every engine: a decoy set from the lane is
  // dropped, not returned.
  it('drops an off-topic set from the lane', async () => {
    const l = lane('off');
    roster.general = [engine('bing', 'fail').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    expect(l.spy).toHaveBeenCalledTimes(1);
    expect(out.results).toEqual([]);
    expect(out.outcomes.find((o) => o.engine === 'bing_browser')?.offQuery).toBe(true);
  });

  it('reports the lane failure when it cannot run either', async () => {
    const failing = engine('bing_browser', 'fail');
    roster.general = [engine('bing', 'fail').entry, { ...failing.entry, lastResort: true }];
    const out = await runV1Search({ query: QUERY, category: 'general' });
    const o = out.outcomes.find((x) => x.engine === 'bing_browser');
    expect(o?.ok).toBe(false);
    expect(o?.error).toContain('403');
    expect(out.degraded).toBe(true);
  });

  // A caller who picked engines gets only those.
  it('does not run when the caller named other engines', async () => {
    const l = lane();
    roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'fail').entry, l.entry];
    await runV1Search({ query: QUERY, category: 'general', engineFilter: ['duckduckgo'] });
    expect(l.spy).not.toHaveBeenCalled();
  });

  // A thin vertical that found a little is topped up from the general pool;
  // that top-up is not a last resort and must not start a browser.
  it('is not part of a starved vertical\'s top-up from the general pool', async () => {
    const l = lane();
    const one = engine('github-code', 'ok');
    roster.code = [{ ...one.entry, engine: { name: 'github-code', search: async () => (await one.entry.engine.search('', {})).slice(0, 1) } }];
    const bing = engine('bing', 'ok');
    roster.general = [bing.entry, l.entry];
    await runV1Search({ query: QUERY, category: 'code' });
    expect(bing.spy).toHaveBeenCalled();
    expect(l.spy).not.toHaveBeenCalled();
  });

  it('is not part of the first wave', async () => {
    const l = lane();
    const bing = engine('bing', 'ok');
    roster.general = [bing.entry, l.entry];
    await runV1Search({ query: QUERY, category: 'general' });
    expect(bing.spy).toHaveBeenCalledTimes(1);
    expect(l.spy).not.toHaveBeenCalled();
  });

  // A vertical that comes back empty falls back to the general pool, and the
  // lane runs there.
  it('runs on the general fallback of a vertical that found nothing', async () => {
    const l = lane();
    roster.code = [engine('github-code', 'fail').entry];
    roster.general = [engine('bing', 'fail').entry, l.entry];
    const out = await runV1Search({ query: QUERY, category: 'code' });
    expect(l.spy).toHaveBeenCalledTimes(1);
    expect(out.enginesUsed).toEqual(['bing_browser']);
  });

  // The general fallback is part of the same search: a vertical engine that
  // answered, was slow or was paced out is healthy and keeps the lane shut
  // there too.
  it.each<Behaviour>(['empty', 'paced', 'slow'])(
    'never runs on the general fallback after a vertical engine was healthy (%s)',
    async (codeBehaviour) => {
      const l = lane();
      roster.code = [engine('github-code', codeBehaviour).entry];
      roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'rest').entry, l.entry];
      const out = await runV1Search({ query: QUERY, category: 'code' });
      expect(out.outcomes.some((o) => o.engine === 'bing')).toBe(true);
      expect(l.spy).not.toHaveBeenCalled();
      expect(out.pool_degraded?.reasons ?? []).not.toContain('last_resort');
    },
    15_000,
  );

  // The lane starts a browser, which can take longer than the 7 s every
  // direct engine shares. Without the lane the search returns nothing, so the
  // lane keeps its own 16 s wait instead of the search deadline.
  it('keeps its own wait past the whole-search deadline', async () => {
    const spy = vi.fn(async (): Promise<RawSearchResult[]> => {
      await new Promise((r) => setTimeout(r, 8_500));
      return onTopic('bing_browser');
    });
    roster.general = [
      engine('bing', 'fail').entry,
      engine('duckduckgo', 'fail').entry,
      { engine: { name: 'bing_browser', search: spy }, weight: 1, quality: 'medium', lastResort: true },
    ];
    const started = Date.now();
    const out = await runV1Search({ query: QUERY, category: 'general', deadlineAt: started + 7_000 });
    expect(Date.now() - started).toBeGreaterThan(7_000);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(out.enginesUsed).toEqual(['bing_browser']);
    expect(out.results).toHaveLength(4);
  }, 20_000);

  // search_depth "fast" promises engines only, in about a second. The lane
  // starts a browser and can take 16 s, so a fast search never opens it.
  describe('by search depth', () => {
    const ctx = { engines: [], router: {} } as unknown as SearchContext;

    it('never runs on a fast search, even when every direct engine refused', async () => {
      const l = lane();
      roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'rest').entry, l.entry];
      const out = await new CoreSearchProvider().search(
        { query: QUERY, include_content: false, search_depth: 'fast' },
        ctx,
      );
      expect(l.spy).not.toHaveBeenCalled();
      expect(out.ok && out.data.engines_used).toEqual([]);
    });

    it('still runs on a balanced search when every direct engine refused', async () => {
      const l = lane();
      roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'rest').entry, l.entry];
      const out = await new CoreSearchProvider().search(
        { query: QUERY, include_content: false, search_depth: 'balanced' },
        ctx,
      );
      expect(l.spy).toHaveBeenCalledTimes(1);
      expect(out.ok && out.data.engines_used).toEqual(['bing_browser']);
    });
  });

  // Hybrid mode asks its sidecar when core comes back empty. With the sidecar
  // ready, core must not first spend up to 16 s on the browser lane.
  describe('in hybrid mode', () => {
    const ctx = { engines: [], router: {} } as unknown as SearchContext;

    function sidecar() {
      const search = vi.fn(async (): Promise<StageResult<SearchOutput>> => ({
        ok: true,
        data: {
          results: [{ title: 'Rust lifetimes', url: 'https://sidecar.example/rust', snippet: '', relevance_score: 0.9 }],
          query: QUERY,
          engines_used: ['sidecar'],
          total_time_ms: 1,
        },
      }));
      return { name: 'searxng' as const, search };
    }

    it('skips the lane and asks the ready sidecar', async () => {
      const l = lane();
      roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'fail').entry, l.entry];
      const sx = sidecar();
      const out = await new HybridSearchProvider(new CoreSearchProvider(), sx, true).search(
        { query: QUERY, include_content: false },
        ctx,
      );
      expect(l.spy).not.toHaveBeenCalled();
      expect(sx.search).toHaveBeenCalledTimes(1);
      expect(out.ok && out.data.results.map((r) => r.url)).toEqual(['https://sidecar.example/rust']);
    });

    it('keeps the lane when the sidecar is not available', async () => {
      const l = lane();
      roster.general = [engine('bing', 'fail').entry, engine('duckduckgo', 'fail').entry, l.entry];
      const sx = sidecar();
      const out = await new HybridSearchProvider(new CoreSearchProvider(), sx, false).search(
        { query: QUERY, include_content: false },
        ctx,
      );
      expect(l.spy).toHaveBeenCalledTimes(1);
      expect(sx.search).not.toHaveBeenCalled();
      expect(out.ok && out.data.engines_used).toEqual(['bing_browser']);
    });
  });
});
