import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RawSearchResult, SearchResultItem } from '../../../../src/types.js';
import { initDatabase, closeDatabase, getDatabase } from '../../../../src/cache/db.js';

vi.mock('../../../../src/search/core/off-query.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../../src/search/core/off-query.js')>(),
  isOffQuerySet: () => false,
}));

const runV1Search = vi.fn();
vi.mock('../../../../src/search/core/orchestrator.js', () => ({ runV1Search }));

const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');
const { readObjectiveTargets } = await import('../../../../src/search/objective-reads.js');

// WHY: with an objective the response lists results in objective order. A
// caller asking for read: N expects the pages it sees first to be the pages
// that were read; reading the keyword leaders instead hands back an unread
// first result. The search cache row must still hold the keyword-order reads
// so a later keyword call (and main's readers of the row) see what main wrote.

const URLS = Array.from({ length: 5 }, (_, i) => `https://r${i}.example/doc`);
const OBJECTIVE = 'Find zebra migration routes.';
// Result 3 is the only one about zebra migration, so the objective ranks it first.
const SNIPPETS = URLS.map((_, i) => (i === 3 ? 'zebra migration routes across the plains' : `snippet for result ${i}`));

function dispatch(): { results: RawSearchResult[]; enginesUsed: string[]; outcomes: []; degraded: boolean } {
  return {
    results: URLS.map((url, i) => ({
      title: `Result ${i}`,
      url,
      snippet: SNIPPETS[i],
      relevance_score: 1 - i * 0.05,
      engine: 'e1',
    })),
    enginesUsed: ['e1'],
    outcomes: [],
    degraded: false,
  };
}

const textFor = (url: string) => `Body of ${url} that only a page read can produce.`;
const page = (url: string) => ({
  url,
  finalUrl: url,
  html: `<html><head><title>T</title></head><body><article><h1>T</h1>${
    Array.from({ length: 12 }, (_, i) => `<p>${textFor(url)} Paragraph ${i} adds enough prose for the extractor.</p>`).join('')
  }</article></body></html>`,
  contentType: 'text/html',
  statusCode: 200,
  method: 'http' as const,
  headers: {},
});

function spyRouter() {
  return { fetch: vi.fn((url: string) => Promise.resolve(page(url))), prewarmBrowser: vi.fn(async () => {}) };
}

const fetched = (router: ReturnType<typeof spyRouter>) => router.fetch.mock.calls.map((c) => c[0]).sort();
const withText = (items: SearchResultItem[]) =>
  items.filter((r) => typeof r.markdown_content === 'string' && r.markdown_content.length > 0).map((r) => r.url);
const searchRows = () =>
  (getDatabase().prepare('SELECT query, results, engines_used FROM search_cache ORDER BY query').all() as Array<Record<string, string>>);

describe('core search: read follows objective ordering', () => {
  beforeEach(() => {
    initDatabase(':memory:');
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(dispatch());
  });
  afterEach(() => closeDatabase());

  it('read: 1 reads the objective leader, so the first displayed result is a read page', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'objective read one', read: 1, objective: OBJECTIVE, include_full_markdown: true },
      { router } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(r.data.results[0].url).toBe(URLS[3]);
    expect(r.data.results[0].markdown_content).toContain(textFor(URLS[3]));
    // read: 1 is one read in the reply: the keyword leader's text is not shown.
    expect(withText(r.data.results)).toEqual([URLS[3]]);
    // The keyword leader is still read so the cache row matches main.
    expect(fetched(router)).toEqual([URLS[0], URLS[3]].sort());
  });

  it('takes page-text evidence from the objective leader without include_full_markdown', async () => {
    const r = await new CoreSearchProvider().search(
      { query: 'objective read evidence', read: 1, objective: OBJECTIVE },
      { router: spyRouter() } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(r.data.results[0].url).toBe(URLS[3]);
    const fromPages = (r.data.evidence ?? []).filter((e) => e.excerpt.includes('only a page read'));
    expect(fromPages.map((e) => e.url)).toContain(URLS[3]);
    for (const e of fromPages) expect(e.url).toBe(URLS[3]);
  });

  it('the deprecated include_content: true reads the objective top three like read: 3', async () => {
    const r = await new CoreSearchProvider().search(
      { query: 'objective include content', include_content: true, objective: OBJECTIVE, include_full_markdown: true },
      { router: spyRouter() } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(r.data.results[0].url).toBe(URLS[3]);
    expect(withText(r.data.results).sort()).toEqual(r.data.results.slice(0, 3).map((x) => x.url).sort());
  });

  it('a cache hit also shows the objective leader read, without a new engine search', async () => {
    const provider = new CoreSearchProvider();
    await provider.search({ query: 'objective cached', read: 1 }, { router: spyRouter() } as never);
    runV1Search.mockClear();
    const router = spyRouter();
    const r = await provider.search(
      { query: 'objective cached', read: 1, objective: OBJECTIVE, include_full_markdown: true },
      { router } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(runV1Search).not.toHaveBeenCalled();
    expect(r.data.results[0]).toMatchObject({ url: URLS[3], cached: true });
    expect(withText(r.data.results)).toEqual([URLS[3]]);
    expect(fetched(router)).toEqual([URLS[3]]);
  });

  it('writes the same search row with and without an objective', async () => {
    const rowsFor = async (objective?: string) => {
      initDatabase(':memory:');
      await new CoreSearchProvider().search(
        { query: 'objective row', read: 2, force_refresh: true, ...(objective && { objective }) },
        { router: spyRouter() } as never,
      );
      const rows = searchRows();
      closeDatabase();
      return rows;
    };
    const plain = await rowsFor();
    const guided = await rowsFor(OBJECTIVE);
    expect(plain).toHaveLength(1);
    expect(guided).toEqual(plain);
    // The row holds the keyword-order reads.
    expect(withText(JSON.parse(plain[0].results))).toEqual([URLS[0], URLS[1]]);
    initDatabase(':memory:');
  });

  it('keeps read: N total page text inside max_total_chars', async () => {
    const r = await new CoreSearchProvider().search(
      { query: 'objective budget', read: 2, objective: OBJECTIVE, include_full_markdown: true, max_total_chars: 300 },
      { router: spyRouter() } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(r.data.results[0].url).toBe(URLS[3]);
    expect(r.data.results[0].markdown_content?.length).toBeGreaterThan(0);
    const total = r.data.results.reduce((n, x) => n + (x.markdown_content?.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(300);
  });

  it.each([
    { label: 'no objective', objective: undefined },
    { label: 'a blank objective', objective: '   ' },
  ])('with $label, results and reads match the keyword-order search', async ({ objective }) => {
    const plainRouter = spyRouter();
    const plain = await new CoreSearchProvider().search(
      { query: 'keyword reads', read: 2, include_full_markdown: true, force_refresh: true },
      { router: plainRouter } as never,
    );
    const router = spyRouter();
    const other = await new CoreSearchProvider().search(
      { query: 'keyword reads', read: 2, include_full_markdown: true, force_refresh: true, objective },
      { router } as never,
    );
    if (!plain.ok || !other.ok) throw new Error('search failed');
    expect(fetched(router)).toEqual([URLS[0], URLS[1]]);
    expect(fetched(router)).toEqual(fetched(plainRouter));
    const strip = (items: SearchResultItem[]) => items.map(({ url, markdown_content, relevance_score }) => ({ url, markdown_content, relevance_score }));
    expect(strip(other.data.results)).toEqual(strip(plain.data.results));
  });

  it('does not read again when the objective leaves the keyword leaders on top', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'objective agrees', read: 1, objective: 'Find result 0 snippet.', include_full_markdown: true },
      { router } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(r.data.results[0].url).toBe(URLS[0]);
    expect(fetched(router)).toEqual([URLS[0]]);
  });


  // WHY: main returns evidence from the keyword page it read. A promoted page
  // that fails must not leave the reply with less page text than main gives.
  it('keeps the keyword-read text when the promoted read fails', async () => {
    const router = spyRouter();
    router.fetch.mockImplementation((url: string) =>
      url === URLS[3] ? Promise.reject(new Error('boom 500')) : Promise.resolve(page(url)));
    const r = await new CoreSearchProvider().search(
      { query: 'objective read fails', read: 1, objective: OBJECTIVE },
      { router } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(r.data.results[0]).toMatchObject({ url: URLS[3], fetch_failed: expect.any(String) });
    const fromPages = (r.data.evidence ?? []).filter((e) => e.excerpt.includes('only a page read'));
    expect(fromPages.map((e) => e.url)).toContain(URLS[0]);
  });

  // WHY: page loads share a small browser pool. A promoted read that starts
  // first can starve the keyword-order read, and that read fills the cache row.
  it('starts the promoted read only after the keyword read has finished', async () => {
    const router = spyRouter();
    let keywordDone = false;
    let promotedStartedEarly = false;
    router.fetch.mockImplementation(async (url: string) => {
      if (url === URLS[3]) promotedStartedEarly = !keywordDone;
      if (url === URLS[0]) {
        await new Promise((res) => setTimeout(res, 50));
        keywordDone = true;
      }
      return page(url);
    });
    const r = await new CoreSearchProvider().search(
      { query: 'objective after keyword', read: 1, objective: OBJECTIVE, include_full_markdown: true },
      { router } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(promotedStartedEarly).toBe(false);
    expect(withText(r.data.results)).toEqual([URLS[3]]);
  });

  it('omits the text of a target the budget leaves no room for', async () => {
    const r = await new CoreSearchProvider().search(
      { query: 'objective zero room', read: 2, objective: OBJECTIVE, include_full_markdown: true, max_total_chars: 100 },
      { router: spyRouter() } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    const second = r.data.results[1];
    expect(second.content_truncated).toBe(true);
    expect('markdown_content' in second).toBe(false);
  });

  it('caps the reply at N reads even with no page reader', async () => {
    const rows: SearchResultItem[] = URLS.map((url, i) => ({
      title: `Result ${i}`, url, snippet: SNIPPETS[i], relevance_score: 1, markdown_content: i < 3 ? textFor(url) : undefined,
    }));
    const { items } = await readObjectiveTargets(
      { query: 'q', read: 1, objective: OBJECTIVE }, rows, undefined,
      { contentMaxChars: 1000, maxTotalChars: 1000, fetchTimeoutMs: 10, totalDeadline: Date.now() + 1000, forceRefresh: false },
      new Map(),
    );
    expect(items.filter((r) => r.markdown_content !== undefined)).toHaveLength(1);
  });

  // Documented in the search description: max_results keeps keyword order.
  it('cannot bring in a result past max_results, so the objective only reorders the kept results', async () => {
    const r = await new CoreSearchProvider().search(
      { query: 'objective limit', max_results: 2, read: 1, objective: OBJECTIVE, include_full_markdown: true },
      { router: spyRouter() } as never,
    );
    if (!r.ok) throw new Error(r.error_reason);
    expect(r.data.results.map((x) => x.url).sort()).toEqual([URLS[0], URLS[1]]);
    expect(r.data.results.map((x) => x.url)).not.toContain(URLS[3]);
    expect(withText(r.data.results)).toEqual([r.data.results[0].url]);
  });

  it('cache-only depth reads nothing for the objective', async () => {
    const provider = new CoreSearchProvider();
    await provider.search({ query: 'objective ultra', read: 1, search_depth: 'ultra-fast' }, { router: spyRouter() } as never);
    const router = spyRouter();
    await provider.search(
      { query: 'objective ultra', read: 1, objective: OBJECTIVE, search_depth: 'ultra-fast' },
      { router } as never,
    );
    expect(router.fetch).not.toHaveBeenCalled();
  });
});
