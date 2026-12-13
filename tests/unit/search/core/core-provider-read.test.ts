import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RawSearchResult, SearchResultItem } from '../../../../src/types.js';
import { initDatabase, closeDatabase, getDatabase } from '../../../../src/cache/db.js';
import { buildSearchCacheKey, cacheSearchResults, getCachedContent } from '../../../../src/cache/store.js';
import { getConfig, resetConfig } from '../../../../src/config.js';
import { getExtractProvider } from '../../../../src/providers/extract-provider.js';
import { coerceFlags } from '../../../../src/cli/flag-bridge.js';

// These page-read fixtures use query labels as cache keys and return the same five pages.
vi.mock('../../../../src/search/core/off-query.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../../src/search/core/off-query.js')>(),
  isOffQuerySet: () => false,
}));

const runV1Search = vi.fn();
vi.mock('../../../../src/search/core/orchestrator.js', () => ({ runV1Search }));

const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');

// WHY: page reading is off by default, and the old switch read every result
// page (up to 20) or none. An agent that needs the text of the top two results
// must be able to ask for exactly two page loads, and the cost of reading must
// stay inside the search deadline.

const URLS = Array.from({ length: 5 }, (_, i) => `https://r${i}.example/doc`);

function dispatch(): { results: RawSearchResult[]; enginesUsed: string[]; outcomes: []; degraded: boolean } {
  return {
    results: URLS.map((url, i) => ({
      title: `Result ${i}`,
      url,
      snippet: `snippet for result ${i}`,
      relevance_score: 1 - i * 0.05,
      engine: 'e1',
    })),
    enginesUsed: ['e1'],
    outcomes: [],
    degraded: false,
  };
}

const PAGE_TEXT = 'Full page body text that only a page read can produce.';
const PAGE_BODY = Array.from({ length: 12 }, (_, i) => `<p>${PAGE_TEXT} Paragraph ${i} adds enough prose for the content extractor to keep it.</p>`).join('');

function page(url: string) {
  return {
    url,
    finalUrl: url,
    html: `<html><head><title>T</title></head><body><article><h1>T</h1>${PAGE_BODY}</article></body></html>`,
    contentType: 'text/html',
    statusCode: 200,
    method: 'http' as const,
    headers: {},
  };
}

function spyRouter(hang: (url: string) => boolean = () => false) {
  const fetch = vi.fn((url: string, opts?: { signal?: AbortSignal }) => {
    if (!hang(url)) return Promise.resolve(page(url));
    return new Promise<never>((_resolve, reject) => {
      opts?.signal?.addEventListener('abort', () => reject(opts.signal?.reason));
    });
  });
  const prewarmBrowser = vi.fn(async () => {});
  return { fetch, prewarmBrowser };
}

const fetchedUrls = (router: ReturnType<typeof spyRouter>) => router.fetch.mock.calls.map((c) => c[0]);
const withText = (items: SearchResultItem[]) =>
  items.filter((r) => typeof r.markdown_content === 'string' && r.markdown_content.includes(PAGE_TEXT)).map((r) => r.url);

describe('search read: N', () => {
  beforeEach(() => {
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(dispatch());
  });

  it('read: 2 loads the top two pages and returns page text for those two only', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'read two pages', read: 2, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results).toHaveLength(5);
    expect(fetchedUrls(router).sort()).toEqual([URLS[0], URLS[1]]);
    expect(withText(r.data.results)).toEqual([URLS[0], URLS[1]]);
  });

  // Evidence for an unread result can still come from its engine snippet; only
  // page text is bounded by read.
  it('read: 2 takes page-text evidence only from the two pages it read', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search({ query: 'read two evidence', read: 2 }, { router } as never);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).toHaveBeenCalledTimes(2);
    const fromPages = (r.data.evidence ?? []).filter((e) => e.excerpt.includes(PAGE_TEXT));
    expect(fromPages.length).toBeGreaterThan(0);
    for (const e of fromPages) expect([URLS[0], URLS[1]]).toContain(e.url);
    expect(r.data.notice).toBeUndefined();
  });

  // WHY: read also bounds the reads that an answer format or deep depth would
  // otherwise make across every result.
  it('read bounds the page reads of deep depth, and read: 0 turns them off', async () => {
    const deep = spyRouter();
    await new CoreSearchProvider().search({ query: 'deep read one', search_depth: 'deep', read: 1 }, { router: deep } as never);
    expect(fetchedUrls(deep)).toEqual([URLS[0]]);

    const off = spyRouter();
    await new CoreSearchProvider().search(
      { query: 'full markdown deep read zero', search_depth: 'deep', include_full_markdown: true, read: 0 },
      { router: off } as never,
    );
    expect(off.fetch).not.toHaveBeenCalled();
    expect(off.prewarmBrowser).not.toHaveBeenCalled();
  });

  it.each([4, 20, -1, 1.5])('read: %s is refused with a clear message and reads nothing', async (n) => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search({ query: 'bad read', read: n }, { router } as never);

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe('invalid_input');
    expect(r.error_reason).toMatch(/read must be a whole number from 0 to 3/);
    expect(r.error_reason).toContain(String(n));
    expect(router.fetch).not.toHaveBeenCalled();
    expect(runV1Search).not.toHaveBeenCalled();
  });

  // WHY: read: 2 means the top two pages. A page that fails stays unread and
  // marked; a lower result is not read in its place.
  it('read: 2 does not replace a failed page with a lower result', async () => {
    const router = spyRouter();
    router.fetch.mockImplementation((url: string) =>
      url === URLS[0] ? Promise.reject(new Error('http 500')) : Promise.resolve(page(url)));

    const r = await new CoreSearchProvider().search(
      { query: 'read two first fails', read: 2, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(fetchedUrls(router).sort()).toEqual([URLS[0], URLS[1]]);
    expect(withText(r.data.results)).toEqual([URLS[1]]);
    expect(r.data.results[0].fetch_failed).toBeTruthy();
  });

  // WHY: a JSON caller can send any value; the refusal must not throw while
  // describing it.
  it('an object-valued read is refused, not thrown', async () => {
    const r = await new CoreSearchProvider().search(
      { query: 'object read', read: { toString: null } as unknown as number },
      { router: spyRouter() } as never,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe('invalid_input');
    expect(r.error_reason).toContain('got object');
  });

  // WHY: many clients send null for an option they leave unset. Refusing it as
  // "got object" blames the caller for a value they never chose.
  it('read: null is treated as unset', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'null read', read: null as unknown as number },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
  });

  it('read: null leaves an implied read in place', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'null read implied', read: null as unknown as number, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).toHaveBeenCalledTimes(5);
  });

  // WHY: the refusal echoes the value; a hostile megabyte string must not be
  // copied back into the reply.
  it('a huge non-numeric read is refused without echoing it whole', async () => {
    const r = await new CoreSearchProvider().search(
      { query: 'hostile read', read: 'x'.repeat(1_000_000) as unknown as number },
      { router: spyRouter() } as never,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error_reason.length).toBeLessThan(200);
  });

  // WHY: include_content stays for one release so existing callers keep working,
  // but it must stop reading every result and must tell the caller to move.
  it('include_content: true reads three pages and says it is deprecated', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'legacy include content', include_content: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(fetchedUrls(router).sort()).toEqual([URLS[0], URLS[1], URLS[2]]);
    expect(r.data.notice).toMatch(/include_content is deprecated.*read/);
  });

  // WHY: --no-content is meant to keep working, so its input must turn reading
  // off without the deprecation notice include_content draws.
  it('the CLI --no-content input reads nothing and adds no deprecation notice', async () => {
    const router = spyRouter();
    const { input: flags } = coerceFlags('search', { 'no-content': 'true' });
    const r = await new CoreSearchProvider().search(
      { query: 'cli no content', include_full_markdown: true, ...flags },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(r.data.notice ?? '').not.toMatch(/deprecated/);
  });

  it('include_content: false reads nothing and says it is deprecated', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'legacy include content off', include_full_markdown: true, include_content: false },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(r.data.notice).toMatch(/include_content is deprecated/);
  });
});

// WHY: a page read must never hold the search past its deadline. When the
// deadline arrives the caller gets what was read, and every page that was not
// read says so instead of silently looking like a snippet-only result.
describe('read stops at the search deadline', () => {
  const saved = { ...process.env };
  afterEach(() => {
    vi.useRealTimers();
    process.env = { ...saved };
    resetConfig();
  });
  beforeEach(async () => {
    // A cold module import must finish before the stage clock can advance.
    await getExtractProvider();
    vi.useFakeTimers();
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(dispatch());
  });

  it('a page still loading at the deadline is marked not read; the read page keeps its text', async () => {
    process.env.SEARCH_STAGE_BUDGET_BALANCED_MS = '300';
    resetConfig();
    const router = spyRouter((url) => url === URLS[1]);

    const search = new CoreSearchProvider().search(
      { query: 'deadline one hangs', read: 2, include_full_markdown: true },
      { router } as never,
    );
    const settled = vi.fn();
    void search.then(settled);
    await vi.advanceTimersByTimeAsync(299);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    const r = await search;

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [first, second] = r.data.results;
    expect(first.markdown_content).toContain(PAGE_TEXT);
    expect(first.fetch_failed).toBeUndefined();
    expect(second.fetch_failed).toBe('stage_timeout');
    expect(second.markdown_content ?? '').not.toContain(PAGE_TEXT);
  });

  it('a browser start that outlasts the search deadline does not hold the search', async () => {
    process.env.SEARCH_TOTAL_TIMEOUT_MS = '400';
    process.env.SEARCH_STAGE_BUDGET_BALANCED_MS = '60000';
    resetConfig();
    const router = spyRouter();
    router.prewarmBrowser.mockImplementation(() => new Promise<void>(() => {}));

    const search = new CoreSearchProvider().search({ query: 'deadline prewarm hangs', read: 2 }, { router } as never);
    const settled = vi.fn();
    void search.then(settled);
    await vi.advanceTimersByTimeAsync(399);
    expect(router.prewarmBrowser).toHaveBeenCalledOnce();
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    const r = await search;

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(r.data.results[0].fetch_failed).toBe('total_timeout');
    expect(r.data.results[1].fetch_failed).toBe('total_timeout');
    expect(r.data.results[2].fetch_failed).toBeUndefined();
  });
});

describe('read when the engines used up the deadline', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetConfig();
  });

  // WHY: a browser started with no time left to use it only keeps the process
  // busy after the reply.
  it('starts no browser and marks the pages not read', async () => {
    process.env.SEARCH_TOTAL_TIMEOUT_MS = '50';
    resetConfig();
    runV1Search.mockReset();
    runV1Search.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(dispatch()), 120)));
    const router = spyRouter();

    const r = await new CoreSearchProvider().search({ query: 'deadline spent by engines', read: 2 }, { router } as never);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.prewarmBrowser).not.toHaveBeenCalled();
    expect(router.fetch).not.toHaveBeenCalled();
    expect(r.data.results[0].fetch_failed).toBe('total_timeout');
  });
});

// WHY: one cache row serves calls with different read counts. A read: 1 call
// served from a row that holds text for five pages must still return one.
describe('read on a cached row', () => {
  const key = (q: string) => buildSearchCacheKey(q, { search_depth: 'balanced', reranker: getConfig().reranker });

  beforeEach(() => {
    initDatabase(':memory:');
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(dispatch());
  });
  afterEach(() => {
    closeDatabase();
  });

  const rows = () => getDatabase().prepare('SELECT * FROM search_cache ORDER BY query_hash').all();
  function restart() {
    closeDatabase();
    initDatabase(':memory:');
  }
  afterEach(() => { vi.useRealTimers(); });

  it.each(['?utm_source=docs', '?utm_medium=email', '?utm_campaign=promo', '/', '?id=99'])(
    'reads the exact promoted URL %s because normalized URLs can have different bodies',
    async suffix => {
      const batch = dispatch();
      const base = 'https://jaguar.example/item';
      const habitat = base + suffix;
      batch.results[0].url = base;
      batch.results[1].url = habitat;
      batch.results[1].snippet = 'Jaguar habitat';
      runV1Search.mockResolvedValue(batch);
      const provider = new CoreSearchProvider();
      const router = spyRouter();
      router.fetch.mockImplementation(async url => ({
        ...page(url), html: page(url).html.replaceAll(PAGE_TEXT, url === base ? 'Car manual' : 'Wild cats'),
      }));
      const input = { query: 'jaguar', read: 1, include_full_markdown: true };
      await provider.search(input, { router } as never);
      expect(fetchedUrls(router)).toEqual([base]);
      router.fetch.mockClear();
      const out = await provider.search({ ...input, objective: 'habitat' }, { router } as never);
      if (!out.ok) throw new Error(out.error_reason);
      expect(out.data.results[0]).toMatchObject({ url: habitat, markdown_content: expect.stringContaining('Wild cats') });
      expect(fetchedUrls(router)).toEqual([habitat]);
    },
  );

  it.each([{ read: 1 }, { read: 2 }])('reads only $read Jaguar pages because the objective decides who spends the budget', async ({ read }) => {
    const batch = dispatch();
    batch.results[1].snippet = 'Jaguar habitat';
    runV1Search.mockResolvedValue(batch);
    const router = spyRouter();
    const out = await new CoreSearchProvider().search({
      query: 'jaguar', objective: 'habitat', read, max_total_chars: 250, force_refresh: true, include_full_markdown: true,
    }, { router } as never);
    if (!out.ok) throw new Error(out.error_reason);
    expect(fetchedUrls(router)).toEqual([URLS[1], URLS[0]].slice(0, read));
    expect(out.data.results[0].markdown_content).toHaveLength(250);
  });

  it.each(['utm_source=docs', 'utm_medium=email', 'id=99'])(
    'keeps exact outcomes for %s because the second URL ran out of budget',
    async variant => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const batch = dispatch();
      batch.results[1].url = URLS[0] + '?' + variant;
      runV1Search.mockResolvedValue(batch);
      const provider = new CoreSearchProvider();
      const input = { query: 'apple', read: 2, max_total_chars: 250, include_full_markdown: true };
      async function sequence(objective?: string) {
        const router = spyRouter();
        const first = await provider.search({ ...input, objective }, { router } as never);
        if (!first.ok) throw new Error(first.error_reason);
        const warm = rows();
        expect(first.data.results.slice(0, 2).map(r => r.url)).toEqual([URLS[0], batch.results[1].url]);
        expect(first.data.results[0].markdown_content?.length ?? 0).toBe(250);
        expect(first.data.results[1].markdown_content).toBeUndefined();
        expect(first.data.results[1].content_truncated).toBe(true);
        router.fetch.mockRejectedValue(new Error('offline'));
        const hit = await provider.search(input, { router } as never);
        if (!hit.ok) throw new Error(hit.error_reason);
        expect(hit.data.results[0].markdown_content).toHaveLength(250);
        return [warm, rows()];
      }
      const expected = await sequence();
      restart();
      expect(await sequence('apple')).toEqual(expected);
    },
  );

  it('keeps a same-second refresh because a late guided cache hit owns only its response', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const batch = dispatch();
    batch.results[1].snippet = 'habitat';
    const provider = new CoreSearchProvider();
    const input = { query: 'result', max_results: 3, read: 1, include_full_markdown: true };
    async function sequence(guided: boolean) {
      runV1Search.mockResolvedValue(batch);
      const router = spyRouter();
      await provider.search(input, { router } as never);
      const warm = rows();
      const refresh = async () => {
        const reversed = dispatch();
        reversed.results.forEach((item, i) => { item.url = URLS[2 - i] ?? item.url; });
        runV1Search.mockResolvedValue(reversed);
        await provider.search({ ...input, force_refresh: true }, { router: spyRouter() } as never);
      };
      if (guided) router.fetch.mockImplementationOnce(async url => {
        await refresh();
        return page(url);
      });
      const hit = await provider.search({ ...input, objective: guided ? 'habitat' : undefined }, { router } as never);
      if (!hit.ok) throw new Error(hit.error_reason);
      expect(hit.data.ranking_path).toBe('cache');
      if (!guided) await refresh();
      const refreshed = rows();
      const final = await provider.search(input, { router } as never);
      if (!final.ok) throw new Error(final.error_reason);
      expect(final.data.results.map(r => r.url)).toEqual(URLS.slice(0, 3).reverse());
      return [warm, refreshed, rows()];
    }
    const expected = await sequence(false);
    restart();
    expect(await sequence(true)).toEqual(expected);
  });

  it.each([{ include_content: true }, { read: 3 }])('orders %o because the objective can promote the fourth result', async options => {
    const batch = dispatch();
    batch.results[3].snippet = 'rainforest habitat';
    runV1Search.mockResolvedValue(batch);
    const router = spyRouter();
    const provider = new CoreSearchProvider();
    const input = { query: 'result', ...options, objective: 'habitat' };
    await provider.search({ ...input, read: 0 }, { router } as never);
    expect(router.fetch).not.toHaveBeenCalled();
    await provider.search(input, { router } as never);
    expect(fetchedUrls(router)).toEqual([URLS[3], URLS[0], URLS[1]]);
  });

  it('preserves search expiry because a new page read does not refresh the ranking', async () => {
    const provider = new CoreSearchProvider();
    const router = spyRouter();
    const batch = dispatch();
    batch.results[1].snippet = 'habitat';
    runV1Search.mockResolvedValue(batch);
    await provider.search({ query: 'result', read: 1 }, { router } as never);
    router.fetch.mockClear();
    const db = getDatabase();
    db.prepare("UPDATE search_cache SET searched_at = datetime('now', '-1 hour'), expires_at = datetime('now', '+1 minute')").run();
    const times = db.prepare('SELECT searched_at, expires_at FROM search_cache');
    const before = times.get();
    expect(before).toBeDefined();
    await provider.search({ query: 'result', read: 1, objective: 'habitat' }, { router } as never);
    expect(fetchedUrls(router)).toEqual([URLS[1]]);
    expect(times.get()).toEqual(before);
  });

  it.each([
    { read: 2, max_total_chars: 250, expected: 250, remaining: 0 },
    { read: 3, max_total_chars: undefined, expected: 30_000, remaining: 20_000 },
  ])('restores $expected characters because a promoted page spent the keyword leader’s budget', async ({
    read, max_total_chars, expected, remaining,
  }) => {
    const batch = dispatch();
    batch.results[1].snippet = 'rainforest habitat';
    runV1Search.mockResolvedValue(batch);
    const provider = new CoreSearchProvider();
    const router = spyRouter();
    router.fetch.mockImplementation(async url => ({
      ...page(url), html: '<article><p>' + (url + ' Long page text. ').repeat(2000) + '</p></article>',
    }));
    const input = { query: 'result', max_results: 3, include_full_markdown: true, max_total_chars };
    vi.useFakeTimers({ toFake: ['Date'] });
    await provider.search({ ...input, read }, { router } as never);
    const warm = rows();
    await provider.search({ ...input, read: 1 }, { router } as never);
    const repeated = rows();
    restart();
    const guided = await provider.search({ ...input, read, objective: 'habitat' }, { router } as never);
    if (!guided.ok) throw new Error(guided.error_reason);
    expect.soft(rows()).toEqual(warm);
    expect(guided.data.results[0].url).toBe(URLS[1]);
    expect(guided.data.results[0].markdown_content).toContain(URLS[1]);
    expect(guided.data.results[1]).toMatchObject({ url: URLS[0], content_truncated: true });
    expect(guided.data.results[1].markdown_content?.length ?? 0).toBe(remaining);

    runV1Search.mockClear().mockResolvedValue({ ...batch, results: [] });
    router.fetch.mockClear().mockRejectedValue(new Error('offline'));
    const plain = await provider.search({ ...input, read: 1 }, { router } as never);
    if (!plain.ok) throw new Error(plain.error_reason);
    expect.soft(rows()).toEqual(repeated);
    expect(plain.data.results).toHaveLength(3);
    expect(runV1Search).not.toHaveBeenCalled();
    expect.soft(fetchedUrls(router)).toEqual([]);
    expect(plain.data.results[0].url).toBe(URLS[0]);
    expect(plain.data.results[0].markdown_content).toContain(URLS[0]);
    expect(plain.data.results[0].markdown_content?.length ?? 0).toBe(expected);
  });

  it.each([250, 50_000])('keeps truncated text offline because a failed read cannot improve the %i character budget', async max_total_chars => {
    const batch = dispatch();
    batch.results[1].snippet = 'rainforest habitat';
    runV1Search.mockResolvedValue(batch);
    const provider = new CoreSearchProvider();
    const router = spyRouter();
    const html = '<article><p>' + 'Long page text. '.repeat(2000) + '</p></article>';
    router.fetch.mockImplementation(async url => ({ ...page(url), html }));
    const input = { query: 'result', include_full_markdown: true, max_total_chars };
    const guided = { ...input, read: 2, objective: 'habitat' };
    const first = await provider.search(guided, { router } as never);
    if (!first.ok) throw new Error(first.error_reason);
    router.fetch.mockClear().mockRejectedValue(new Error('offline'));
    runV1Search.mockClear();
    const repeat = await provider.search(max_total_chars === 250 ? guided : { ...input, read: 1 }, { router } as never);
    if (!repeat.ok) throw new Error(repeat.error_reason);
    const leader = repeat.data.results[0];
    expect(leader.markdown_content).toHaveLength(max_total_chars === 250 ? 250 : 30_000);
    expect(!!leader.content_truncated).toBe(max_total_chars === 250);
    expect(leader.fetch_failed).toBeUndefined();
    expect(runV1Search).not.toHaveBeenCalled();
    expect(fetchedUrls(router)).toEqual([]);
  });

  it('ignores a cached browser shell because the requested page never finished loading', async () => {
    const router = spyRouter();
    const provider = new CoreSearchProvider();
    const input = { query: 'result', read: 1, include_full_markdown: true };
    await provider.search(input, { router } as never);
    getDatabase().prepare("UPDATE url_cache SET content_completeness_level = 'shell'").run();
    await provider.search({ ...input, read: 0, force_refresh: true }, { router } as never);
    router.fetch.mockClear();
    await provider.search({ ...input, objective: 'result' }, { router } as never);
    expect(fetchedUrls(router)).toEqual([URLS[0]]);
  });

  it('retains partial text when the page cache expires because a failed refresh cannot improve it', async () => {
    const batch = dispatch();
    batch.results[1].snippet = 'rainforest habitat';
    runV1Search.mockResolvedValue(batch);
    const router = spyRouter();
    const provider = new CoreSearchProvider();
    const input = { query: 'result', read: 2, include_full_markdown: true, max_total_chars: 1800 };
    const first = await provider.search(input, { router } as never);
    if (!first.ok) throw new Error(first.error_reason);
    const partial = first.data.results[1];
    expect(partial.content_truncated).toBe(true);
    expect(partial.markdown_content).toBeTruthy();
    getDatabase().prepare("UPDATE url_cache SET expires_at = datetime('now', '-1 hour')").run();
    router.fetch.mockClear().mockRejectedValue(new Error('offline'));
    const next = await provider.search({ ...input, objective: 'habitat', read: 1 }, { router } as never);
    if (!next.ok) throw new Error(next.error_reason);
    expect(fetchedUrls(router)).toEqual([URLS[1]]);
    expect(next.data.results[0]).toMatchObject({ markdown_content: partial.markdown_content, content_truncated: true });
    expect(next.data.results[0].fetch_failed).toBeUndefined();
  });

  it('refetches a promoted page because the previous leader consumed its text budget', async () => {
    const batch = dispatch();
    batch.results[1].snippet = 'rainforest habitat';
    runV1Search.mockResolvedValue(batch);
    const provider = new CoreSearchProvider();
    const router = spyRouter();
    const input = { query: 'result', include_full_markdown: true, max_total_chars: 250 };
    await provider.search({ ...input, read: 2 }, { router } as never);
    const out = await provider.search({ ...input, read: 1, objective: 'habitat' }, { router } as never);
    if (!out.ok) throw new Error(out.error_reason);
    expect(withText(out.data.results)).toEqual([URLS[1]]);
  });

  it('reads the first displayed page because the objective reorders only the keyword selection', async () => {
    const batch = dispatch();
    batch.results[1].snippet = 'rainforest habitat';
    batch.results[2].snippet = 'rainforest habitat and diet';
    runV1Search.mockResolvedValue(batch);
    const provider = new CoreSearchProvider();
    const router = spyRouter();
    const input = { query: 'result', max_results: 2, read: 1, include_full_markdown: true, max_total_chars: 250 };
    const guided = { ...input, objective: 'rainforest habitat and diet' };

    const plain = await provider.search(input, { router } as never);
    if (!plain.ok) throw new Error(plain.error_reason);
    expect(plain.data.results.map(r => r.url)).toEqual([URLS[0], URLS[1]]);
    expect(withText(plain.data.results)).toEqual([URLS[0]]);
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await provider.search(guided, { router } as never);
      if (!out.ok) throw new Error(out.error_reason);
      expect(out.data.ranking_path).toBe('cache');
      expect(out.data.results.map(r => r.url)).toEqual([URLS[1], URLS[0]]);
      expect(withText(out.data.results)).toEqual([URLS[1]]);
      expect(out.data.results[0].markdown_content).toHaveLength(250);
    }
    expect(getCachedContent(URLS[1])?.markdown.length).toBeGreaterThan(250);
    expect(fetchedUrls(router)).toEqual([URLS[0], URLS[1]]);
  });

  // WHY: a row written by a read: 2 call holds text for two pages. A read: 3
  // call served from it would silently return two pages and leave the third
  // neither read nor marked.
  it('a row with text for fewer than read pages is not served; the pages are read', async () => {
    cacheSearchResults(
      key('cached two texts'),
      URLS.map((url, i) => ({ title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05, ...(i < 2 ? { markdown_content: PAGE_TEXT } : {}) })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached two texts', read: 3, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).toHaveBeenCalledTimes(3);
    expect(withText(r.data.results)).toEqual([URLS[0], URLS[1], URLS[2]]);
  });

  it('a row whose top pages hold text or a failed read is served without reading', async () => {
    cacheSearchResults(
      key('cached text and failure'),
      URLS.map((url, i) => ({
        title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05,
        ...(i === 0 ? { markdown_content: PAGE_TEXT } : i === 1 ? { fetch_failed: 'http 404' } : {}),
      })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached text and failure', read: 2, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(r.data.results[1].fetch_failed).toBe('http 404');
  });

  // WHY: a timeout says the call ran out of time, not that the page is broken.
  // Serving it from the cache would hand every later call the same timeout
  // (and, with the snippet fallback, the snippet posing as page text).
  it.each([
    ['stage_timeout', { fetch_failed: 'stage_timeout', markdown_content: 's1', content_from_snippet: true }],
    ['total_timeout', { fetch_failed: 'total_timeout' }],
    ['timeout', { fetch_failed: 'timeout' }],
  ])('a row whose top page timed out (%s) is not served; the pages are read again', async (_flag, marker) => {
    cacheSearchResults(
      key('cached timeout'),
      URLS.map((url, i) => ({
        title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05,
        ...(i === 0 ? { markdown_content: PAGE_TEXT } : i === 1 ? marker : {}),
      })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached timeout', read: 2, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(fetchedUrls(router).sort()).toEqual([URLS[0], URLS[1]]);
    expect(withText(r.data.results)).toEqual([URLS[0], URLS[1]]);
    expect(r.data.results[1].fetch_failed).toBeUndefined();
  });

  // WHY: a page that loaded but whose extractor found no text was read; reading
  // it again gives the same empty text. Treating it as unread made every repeat
  // of that search skip the cache and search the engines again.
  it('a row whose top page loaded with empty text is served without searching again', async () => {
    cacheSearchResults(
      key('cached empty text'),
      URLS.map((url, i) => ({
        title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05,
        ...(i === 0 ? { markdown_content: '' } : i === 1 ? { markdown_content: PAGE_TEXT } : {}),
      })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached empty text', read: 2 },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(runV1Search).not.toHaveBeenCalled();
    expect(router.fetch).not.toHaveBeenCalled();
    expect(r.data.results[0].cached).toBe(true);
  });

  // WHY: empty text counts as a finished read only when the page loaded. A page
  // that timed out with empty text keeps the timeout rule and is read again.
  it.each([
    ['timeout', { fetch_failed: 'timeout', markdown_content: '' }],
    ['stage_timeout', { fetch_failed: 'stage_timeout', markdown_content: '' }],
    ['total_timeout', { fetch_failed: 'total_timeout', markdown_content: '' }],
  ])('a row whose top page timed out (%s) with empty text is not served', async (_flag, marker) => {
    cacheSearchResults(
      key('cached empty timeout'),
      URLS.map((url, i) => ({
        title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05,
        ...(i === 0 ? marker : i === 1 ? { markdown_content: PAGE_TEXT } : {}),
      })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached empty timeout', read: 2 },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(runV1Search).toHaveBeenCalledTimes(1);
    expect(fetchedUrls(router).sort()).toEqual([URLS[0], URLS[1]]);
  });

  // WHY: the same gap end to end. The first call reads a page that loads but
  // holds nothing the extractor keeps; the repeat call must come from the cache.
  it('a repeat read: N call is served from the cache when a read page had no text', async () => {
    const router = {
      fetch: vi.fn((url: string) =>
        Promise.resolve(url === URLS[0] ? { ...page(url), html: '<html><head></head><body></body></html>' } : page(url)),
      ),
      prewarmBrowser: vi.fn(async () => {}),
    };

    const first = await new CoreSearchProvider().search({ query: 'repeat empty page', read: 2, include_full_markdown: true }, { router } as never);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.results[0].fetch_failed).toBeUndefined();
    expect(first.data.results[0].markdown_content).toBe('');
    expect(runV1Search).toHaveBeenCalledTimes(1);
    expect(router.fetch).toHaveBeenCalledTimes(2);

    const second = await new CoreSearchProvider().search({ query: 'repeat empty page', read: 2, include_full_markdown: true }, { router } as never);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(runV1Search).toHaveBeenCalledTimes(1);
    expect(router.fetch).toHaveBeenCalledTimes(2);
    expect(second.data.results[0].cached).toBe(true);
    expect(withText(second.data.results)).toEqual([URLS[1]]);
  });

  // WHY: a page behind a bot check was never read. Stored as empty text it
  // passed as a read page and the cache served it for the row's lifetime with
  // nothing to tell the caller it was blocked. Both calls must say so.
  it('a page blocked by a bot check carries fetch_failed, also when served from the cache', async () => {
    const router = {
      fetch: vi.fn((url: string) =>
        Promise.resolve(
          url === URLS[0]
            ? { error: 'blocked_by_challenge', error_reason: 'bot check', stage: 'fetch', solve_method: null }
            : page(url),
        ),
      ),
      prewarmBrowser: vi.fn(async () => {}),
    };
    const input = { query: 'repeat blocked page', read: 2, include_full_markdown: true };

    const first = await new CoreSearchProvider().search(input, { router } as never);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.results[0].fetch_failed).toBe('blocked_by_challenge');
    expect(first.data.results[0].markdown_content).toBeUndefined();
    expect(withText(first.data.results)).toEqual([URLS[1]]);

    const second = await new CoreSearchProvider().search(input, { router } as never);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.results[0].cached).toBe(true);
    expect(second.data.results[0].fetch_failed).toBe('blocked_by_challenge');
    expect(second.data.results[0].markdown_content).toBeUndefined();
    // A failure of the page itself is a finished read: the repeat loads nothing.
    expect(runV1Search).toHaveBeenCalledTimes(1);
    expect(router.fetch).toHaveBeenCalledTimes(2);
  });

  // WHY: a missing or unready browser engine is a fault of this machine, not
  // the page, and it goes away once the engine is installed. Caching it as a
  // finished read handed every repeat of the search the same failure for the
  // row's lifetime, even after the install finished.
  it.each([
    ['browser_engine_unavailable', 'browser engine not ready'],
    ['playwright_not_installed', 'browser engine not installed'],
  ])('a page that failed with %s is read again on the repeat call', async (flag, reason) => {
    let engineReady = false;
    const router = {
      fetch: vi.fn((url: string) =>
        Promise.resolve(
          url === URLS[0] && !engineReady ? { error: flag, error_reason: reason, stage: 'fetch' } : page(url),
        ),
      ),
      prewarmBrowser: vi.fn(async () => {}),
    };
    const input = { query: `repeat ${flag}`, read: 2, include_full_markdown: true };

    const first = await new CoreSearchProvider().search(input, { router } as never);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.results[0].fetch_failed).toBe(flag);
    expect(router.fetch).toHaveBeenCalledTimes(2);

    engineReady = true;
    const second = await new CoreSearchProvider().search(input, { router } as never);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(fetchedUrls(router).slice(2).sort()).toEqual([URLS[0], URLS[1]]);
    expect(second.data.results[0].fetch_failed).toBeUndefined();
    expect(withText(second.data.results)).toEqual([URLS[0], URLS[1]]);
  });

  // WHY: rows written before this rule carry the machine failure as a settled
  // read. They must not be served either.
  it.each([
    ['browser_engine_unavailable', 'cached engine unavailable'],
    ['playwright_not_installed', 'cached engine not installed'],
    // A read cut short by a server stop says nothing about the page either.
    ['shutting_down', 'cached shutdown'],
  ])(
    'a cached row whose top page failed with %s is not served; the pages are read again',
    async (flag, query) => {
      cacheSearchResults(
        key(query),
        URLS.map((url, i) => ({
          title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05,
          ...(i === 0 ? { fetch_failed: flag } : i === 1 ? { markdown_content: PAGE_TEXT } : {}),
        })),
        ['e1'],
      );
      const router = spyRouter();

      const r = await new CoreSearchProvider().search(
        { query, read: 2, include_full_markdown: true },
        { router } as never,
      );

      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(runV1Search).toHaveBeenCalledTimes(1);
      expect(fetchedUrls(router).sort()).toEqual([URLS[0], URLS[1]]);
      expect(r.data.results[0].fetch_failed).toBeUndefined();
      expect(withText(r.data.results)).toEqual([URLS[0], URLS[1]]);
    },
  );

  // WHY: a cache hit must answer the same as the call that filled the row. When
  // every page read had no text, the repeat still has to build the evidence
  // shape (citations) instead of dropping it because no body is non-empty.
  it('a repeat call where every read page had no text keeps the first call citations', async () => {
    const router = {
      fetch: vi.fn((url: string) =>
        Promise.resolve({ ...page(url), html: '<html><head></head><body></body></html>' }),
      ),
      prewarmBrowser: vi.fn(async () => {}),
    };
    const input = { query: 'repeat all empty', read: 1 };

    const first = await new CoreSearchProvider().search(input, { router } as never);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(router.fetch).toHaveBeenCalledTimes(1);
    expect(first.data.citations?.length ?? 0).toBeGreaterThan(0);

    const second = await new CoreSearchProvider().search(input, { router } as never);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(runV1Search).toHaveBeenCalledTimes(1);
    expect(router.fetch).toHaveBeenCalledTimes(1);
    expect(second.data.results[0].cached).toBe(true);
    expect(second.data.citations).toEqual(first.data.citations);
    expect(second.data.evidence).toEqual(first.data.evidence);
  });

  // WHY: a page whose body the char budget dropped was read; reading it again
  // would give the same result, so the row must be served.
  it('a row whose top page was cut by the char budget is served without reading', async () => {
    cacheSearchResults(
      key('cached truncated'),
      URLS.map((url, i) => ({
        title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05,
        ...(i === 0 ? { markdown_content: PAGE_TEXT } : i === 1 ? { content_truncated: true } : {}),
      })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached truncated', read: 2, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(r.data.results[1].content_truncated).toBe(true);
  });

  // WHY: a row a read: N call wrote holds text for N pages. An answer-format or
  // include_full_markdown call reads every result, so serving it that row would
  // quietly return N bodies instead of five, marked cached, with no notice.
  it.each([1, 3])('a row a read: %s call wrote does not answer a later implied read', async (n) => {
    const first = spyRouter();
    await new CoreSearchProvider().search({ query: 'read then implied', read: n }, { router: first } as never);
    expect(first.fetch).toHaveBeenCalledTimes(n);

    const second = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'read then implied', include_full_markdown: true },
      { router: second } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(second.fetch).toHaveBeenCalledTimes(5);
    expect(withText(r.data.results)).toEqual(URLS);
  });

  // WHY: ultra-fast never reads pages. Served a row that a read: 1 call wrote,
  // it returns the one body it has and says the others were not cached,
  // instead of claiming every result is snippet-only or saying nothing.
  it('ultra-fast serves a partly read row with its bodies and a notice', async () => {
    cacheSearchResults(
      buildSearchCacheKey('cached partial ultra', { search_depth: 'ultra-fast', reranker: getConfig().reranker }),
      URLS.map((url, i) => ({ title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05, ...(i === 0 ? { markdown_content: PAGE_TEXT } : {}) })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached partial ultra', search_depth: 'ultra-fast', include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(withText(r.data.results)).toEqual([URLS[0]]);
    expect(r.data.notice).toMatch(/page text was not cached for every page this call reads; results without it carry snippets only/);
  });

  // WHY: the implied read's own row (every page read) must still answer it.
  it('an implied read is served from a row where every page was read', async () => {
    cacheSearchResults(
      key('cached all read'),
      URLS.map((url, i) => ({ title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05, markdown_content: PAGE_TEXT })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached all read', include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(withText(r.data.results)).toEqual(URLS);
  });

  // WHY: implied reads with max_fetches keep backup pages. A row where result 1
  // failed and results 2 and 3 were read must return both bodies from the cache.
  it('an implied read served from the cache keeps its backup bodies', async () => {
    cacheSearchResults(
      key('cached backup bodies'),
      URLS.map((url, i) => ({
        title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05,
        ...(i === 0 ? { fetch_failed: 'http 500' } : i < 3 ? { markdown_content: PAGE_TEXT } : {}),
      })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached backup bodies', include_full_markdown: true, max_fetches: 2 },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).not.toHaveBeenCalled();
    expect(withText(r.data.results)).toEqual([URLS[1], URLS[2]]);
  });

  // WHY: the size limits a call sets shape the page text stored in the row.
  // A capped call served from a row an uncapped call wrote got whole pages
  // (the 30,000 + 20,000 split read callers cap to avoid), and an uncapped
  // call served from a capped row got cut pages. Each call must get pages cut
  // to its own limits.
  describe('page text follows the size limits of the call served', () => {
    const LONG_BODY = Array.from(
      { length: 120 },
      (_, i) => `<p>${PAGE_TEXT} Paragraph ${i} carries prose so the page is long enough to cut.</p>`,
    ).join('');
    const longRouter = () => ({
      fetch: vi.fn((url: string) =>
        Promise.resolve({ ...page(url), html: `<html><head><title>T</title></head><body><article><h1>T</h1>${LONG_BODY}</article></body></html>` }),
      ),
      prewarmBrowser: vi.fn(async () => {}),
    });
    const pageLengths = (items: SearchResultItem[]) => items.slice(0, 2).map((r) => r.markdown_content?.length ?? 0);

    it.each([
      ['max_content_chars', { max_content_chars: 2000 }],
      ['content_max_chars', { content_max_chars: 2000 }],
      ['max_total_chars', { max_total_chars: 4000 }],
    ] as const)('a call with %s is not served the uncut pages of an earlier call', async (_name, limit) => {
      const router = longRouter();
      const query = { query: `cut pages ${_name}`, read: 2, include_full_markdown: true };

      const uncut = await new CoreSearchProvider().search(query, { router } as never);
      expect(uncut.ok).toBe(true);
      if (!uncut.ok) return;
      for (const n of pageLengths(uncut.data.results)) expect(n).toBeGreaterThan(5000);

      const cut = await new CoreSearchProvider().search({ ...query, ...limit }, { router } as never);
      expect(cut.ok).toBe(true);
      if (!cut.ok) return;
      expect(cut.data.results[0].cached).toBeUndefined();
      const lengths = pageLengths(cut.data.results);
      expect(lengths[0]).toBeGreaterThan(0);
      // A 4,000 budget is used up by the first long page.
      if ('max_total_chars' in limit) expect(lengths[0] + lengths[1]).toBeLessThanOrEqual(4000);
      else for (const n of lengths) expect(n).toBeLessThanOrEqual(2000 + '\n\n[... content truncated]'.length);

      // The capped row must not serve the uncapped call either.
      const again = await new CoreSearchProvider().search(query, { router } as never);
      expect(again.ok).toBe(true);
      if (!again.ok) return;
      expect(again.data.results[0].cached).toBe(true);
      expect(pageLengths(again.data.results)).toEqual(pageLengths(uncut.data.results));
    });

    // WHY: a call that reads no pages returns no page text, so its limits
    // change nothing it gets back and must not cost it the cached row.
    it('a call that reads no pages is served from the cache whatever its limits', async () => {
      const router = longRouter();
      await new CoreSearchProvider().search({ query: 'cut pages no read', read: 2, include_full_markdown: true }, { router } as never);

      const r = await new CoreSearchProvider().search(
        { query: 'cut pages no read', read: 0, max_content_chars: 2000, content_max_chars: 2000, max_total_chars: 4000 },
        { router } as never,
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(runV1Search).toHaveBeenCalledTimes(1);
      expect(r.data.results[0].cached).toBe(true);
      expect(r.data.results.every((x) => x.markdown_content === undefined)).toBe(true);
    });

    it('a repeat call with the same limit is served from the cache', async () => {
      const router = longRouter();
      const query = { query: 'cut pages repeat', read: 2, include_full_markdown: true, max_content_chars: 2000 };

      const first = await new CoreSearchProvider().search(query, { router } as never);
      const second = await new CoreSearchProvider().search(query, { router } as never);
      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(router.fetch).toHaveBeenCalledTimes(2);
      expect(runV1Search).toHaveBeenCalledTimes(1);
      expect(second.data.results[0].cached).toBe(true);
      expect(pageLengths(second.data.results)).toEqual(pageLengths(first.data.results));
      for (const n of pageLengths(second.data.results)) {
        expect(n).toBeGreaterThan(0);
        expect(n).toBeLessThanOrEqual(2000 + '\n\n[... content truncated]'.length);
      }
    });
  });

  it('returns page text for no more than read pages', async () => {
    cacheSearchResults(
      key('cached five texts'),
      URLS.map((url, i) => ({ title: `R${i}`, url, snippet: `s${i}`, relevance_score: 1 - i * 0.05, markdown_content: PAGE_TEXT })),
      ['e1'],
    );
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached five texts', read: 1, include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results.every((x) => x.cached)).toBe(true);
    expect(router.fetch).not.toHaveBeenCalled();
    expect(withText(r.data.results)).toEqual([URLS[0]]);
  });
});
