import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RawSearchResult, SearchResultItem } from '../../../../src/types.js';
import { initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import { buildSearchCacheKey, cacheSearchResults } from '../../../../src/cache/store.js';
import { getConfig } from '../../../../src/config.js';

const runV1Search = vi.fn();
vi.mock('../../../../src/search/core/orchestrator.js', () => ({ runV1Search }));

const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');

// WHY: reading result pages costs a browser start, several page loads and up
// to 50,000 characters on every search. Most agents only need title, URL and
// snippet to decide what to open next, so a search with default arguments
// must not touch the router at all. Page text is opt-in via include_content.

function dispatch(): { results: RawSearchResult[]; enginesUsed: string[]; outcomes: []; degraded: boolean } {
  return {
    results: [
      { title: 'A', url: 'https://a.example/doc', snippet: 'alpha snippet', relevance_score: 1, engine: 'e1' },
      { title: 'B', url: 'https://b.example/doc', snippet: 'beta snippet', relevance_score: 0.9, engine: 'e1' },
    ],
    enginesUsed: ['e1'],
    outcomes: [],
    degraded: false,
  };
}

const PAGE_TEXT = 'Full page body text that only a page read can produce.';
const PAGE_BODY = Array.from({ length: 12 }, (_, i) => `<p>${PAGE_TEXT} Paragraph ${i} adds enough prose for the content extractor to keep it.</p>`).join('');

function spyRouter() {
  const fetch = vi.fn(async (url: string) => ({
    url,
    finalUrl: url,
    html: `<html><head><title>T</title></head><body><article><h1>T</h1>${PAGE_BODY}</article></body></html>`,
    contentType: 'text/html',
    statusCode: 200,
    method: 'http' as const,
    headers: {},
  }));
  const prewarmBrowser = vi.fn(async () => {});
  return { fetch, prewarmBrowser };
}

describe('search does not read result pages by default', () => {
  beforeEach(() => {
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(dispatch());
  });

  it('a default search starts no browser and fetches no result page', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'default search no page read' },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    expect(router.prewarmBrowser).not.toHaveBeenCalled();
    expect(router.fetch).not.toHaveBeenCalled();
    if (!r.ok) return;
    expect(r.data.results.map((x) => x.url)).toEqual(['https://a.example/doc', 'https://b.example/doc']);
    for (const item of r.data.results) {
      expect(item.title).toBeTruthy();
      expect(item.snippet).toBeTruthy();
      expect(item.markdown_content).toBeUndefined();
    }
    expect(r.data.fetch_time_ms).toBe(0);
  });

  // WHY: answer synthesis writes from page text; with snippets alone the
  // answer gets thin. An answer format keeps reading pages unless the caller
  // turns it off.
  it('format: answer still reads pages by default, and include_content: false turns that off', async () => {
    const router = spyRouter();
    await new CoreSearchProvider().search({ query: 'answer reads pages', format: 'answer' }, { router } as never);
    expect(router.fetch).toHaveBeenCalled();

    const off = spyRouter();
    await new CoreSearchProvider().search(
      { query: 'answer without pages', format: 'answer', include_content: false },
      { router: off } as never,
    );
    expect(off.fetch).not.toHaveBeenCalled();
  });

  it('include_content: true still reads the pages and returns their text', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'opt in page read', include_content: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    expect(router.fetch).toHaveBeenCalled();
    if (!r.ok) return;
    // Page text reaches the caller as evidence excerpts (or markdown_content
    // with include_full_markdown); either way it is in the response.
    expect(JSON.stringify(r.data)).toContain(PAGE_TEXT);
  });

  // WHY: include_full_markdown asks for each result's full body. Returning no
  // body because include_content was left unset silently breaks that request.
  it('include_full_markdown: true reads the pages and returns their full text', async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'full markdown reads pages', include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    expect(router.fetch).toHaveBeenCalled();
    if (!r.ok) return;
    expect(r.data.results[0].markdown_content).toContain(PAGE_TEXT);
  });

  // WHY: deep depth promises the most enrichment a search can give, and that
  // includes the result pages.
  it("search_depth: 'deep' reads the pages", async () => {
    const router = spyRouter();
    const r = await new CoreSearchProvider().search(
      { query: 'deep depth reads pages', search_depth: 'deep' },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    expect(router.fetch).toHaveBeenCalled();
    if (!r.ok) return;
    expect(JSON.stringify(r.data)).toContain(PAGE_TEXT);
  });

  it('an explicit include_content: false wins over include_full_markdown and deep', async () => {
    const router = spyRouter();
    await new CoreSearchProvider().search(
      { query: 'explicit off wins', include_full_markdown: true, search_depth: 'deep', include_content: false },
      { router } as never,
    );
    expect(router.fetch).not.toHaveBeenCalled();
  });
});

// WHY: without page text the reply size is driven by the result count. The
// documented default is five results; returning every survivor (up to ten)
// doubled a default reply. An explicit max_results still wins.
describe('default result count caps the default reply', () => {
  const many = (n: number) => ({
    results: Array.from({ length: n }, (_, i) => ({
      title: `Result ${i}`, url: `https://r${i}.example/doc`, snippet: `snippet ${i}`, relevance_score: 1 - i * 0.05, engine: 'e1',
    })),
    enginesUsed: ['e1'], outcomes: [], degraded: false,
  });

  beforeEach(() => {
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(many(10));
  });

  it('a default search returns at most five results', async () => {
    const r = await new CoreSearchProvider().search({ query: 'many results default' }, {} as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results).toHaveLength(5);
    expect(r.data.results[0].url).toBe('https://r0.example/doc');
  });

  it('an explicit max_results returns more than five', async () => {
    const r = await new CoreSearchProvider().search({ query: 'many results explicit', max_results: 8 }, {} as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results).toHaveLength(8);
  });
});

// WHY: the search cache key does not include include_content, so one cache row
// serves both kinds of call. A default call must not hand back page text a
// previous include_content call stored, and an include_content call must not
// be answered by a row that holds no page text.
describe('search cache respects whether page text was asked for', () => {
  const key = (q: string) => buildSearchCacheKey(q, { search_depth: 'balanced', reranker: getConfig().reranker });

  beforeEach(() => {
    initDatabase(':memory:');
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(dispatch());
  });
  afterEach(() => {
    closeDatabase();
  });

  it('a default search served from a row that holds page text returns no page text', async () => {
    const withText: SearchResultItem[] = [
      { title: 'A', url: 'https://a.example/doc', snippet: 'alpha snippet', relevance_score: 1, markdown_content: PAGE_TEXT, content_truncated: true },
    ];
    cacheSearchResults(key('cached with text'), withText, ['e1']);
    const router = spyRouter();

    const r = await new CoreSearchProvider().search({ query: 'cached with text' }, { router } as never);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results[0].cached).toBe(true);
    expect(JSON.stringify(r.data)).not.toContain(PAGE_TEXT);
    expect(r.data.results[0].content_truncated).toBeUndefined();
    expect(router.fetch).not.toHaveBeenCalled();
  });

  it('include_full_markdown: true is not answered by a row that holds no page text', async () => {
    cacheSearchResults(key('cached snippets for full markdown'), [
      { title: 'A', url: 'https://a.example/doc', snippet: 'alpha snippet', relevance_score: 1 },
    ], ['e1']);
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached snippets for full markdown', include_full_markdown: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).toHaveBeenCalled();
    expect(r.data.results[0].markdown_content).toContain(PAGE_TEXT);
  });

  it('include_content: true is not answered by a row that holds no page text', async () => {
    const snippetsOnly: SearchResultItem[] = [
      { title: 'A', url: 'https://a.example/doc', snippet: 'alpha snippet', relevance_score: 1 },
    ];
    cacheSearchResults(key('cached snippets only'), snippetsOnly, ['e1']);
    const router = spyRouter();

    const r = await new CoreSearchProvider().search(
      { query: 'cached snippets only', include_content: true },
      { router } as never,
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).toHaveBeenCalled();
    expect(JSON.stringify(r.data)).toContain(PAGE_TEXT);
  });
});

