import { HybridSearchProvider } from '../../../../src/search/hybrid/router.js';
import { dispatchQuery } from '../../../../src/search/dispatch.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import {
  buildSearchCacheKey,
  cacheSearchResults,
} from '../../../../src/cache/store.js';
import type {
  SearchInput,
  SearchResultItem,
} from '../../../../src/types.js';
import type { SearchContext } from '../../../../src/providers/search-provider.js';
import { getConfig } from '../../../../src/config.js';

vi.mock('../../../../src/search/core/orchestrator.js', () => ({
  runV1Search: vi.fn().mockResolvedValue({
    vertical: 'general',
    results: [],
    enginesUsed: [],
    outcomes: [],
    degraded: true,
  }),
}));

const { CoreSearchProvider } = await import(
  '../../../../src/search/core/core-provider.js'
);

function mockCtx(): SearchContext {
  return {};
}

const cachedItems: SearchResultItem[] = [
  { title: 'Next docs', url: 'https://nextjs.org/docs/app', snippet: 's1', relevance_score: 1 },
  { title: 'Next blog', url: 'https://nextjs.org/blog/next-15', snippet: 's2', relevance_score: 0.9 },
  { title: 'React docs', url: 'https://react.dev/learn', snippet: 's3', relevance_score: 0.85 },
  { title: 'Vue guide', url: 'https://vuejs.org/guide', snippet: 's4', relevance_score: 0.8 },
  { title: 'Brand', url: 'https://www.next.co.uk/', snippet: 's5', relevance_score: 0.7 },
];

describe('CoreSearchProvider — cache key + post-lookup re-filter (sub-ticket 2.3)', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });
  afterEach(() => {
    closeDatabase();
  });

  it('a cache row stored without include_domains does NOT serve a request that supplies include_domains', async () => {
    cacheSearchResults(buildSearchCacheKey('next.js'), cachedItems, ['bing']);

    const provider = new CoreSearchProvider();
    const input: SearchInput = {
      query: 'next.js',
      include_domains: ['nextjs.org'],
      include_content: false,
    };
    const result = await provider.search(input, mockCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Because the cache key for the new request includes the filter and the
    // stored row does not, the provider must miss cache and dispatch fresh.
    // The mock orchestrator returns no engines, so engines_used is empty.
    expect(result.data.engines_used).toEqual([]);
    expect(result.data.results.length).toBe(0);
  });

  it('a request with include_domains serves the matching-filtered cache row only', async () => {
    const filteredItems: SearchResultItem[] = cachedItems.filter((r) =>
      r.url.includes('nextjs.org'),
    );
    cacheSearchResults(
      buildSearchCacheKey('next.js', { include_domains: ['nextjs.org'], search_depth: 'balanced', reranker: getConfig().reranker }),
      filteredItems,
      ['bing'],
    );

    const provider = new CoreSearchProvider();
    const input: SearchInput = {
      query: 'next.js',
      include_domains: ['nextjs.org'],
      include_content: false,
    };
    const result = await provider.search(input, mockCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.results.length).toBe(2);
    for (const r of result.data.results) {
      expect(r.url).toMatch(/nextjs\.org/);
    }
  });

  it('cache hit re-applies max_results even if the stored row is longer', async () => {
    // Stored row was written without an explicit max_results, so it contains
    // all five results. The new request asks for 2.
    cacheSearchResults(buildSearchCacheKey('next.js'), cachedItems, ['bing']);

    const provider = new CoreSearchProvider();
    const input: SearchInput = {
      query: 'next.js',
      max_results: 2,
      include_content: false,
    };
    const result = await provider.search(input, mockCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Because cache key includes max_results, the stored row (no max_results)
    // is a miss for this request. Fresh dispatch → empty.
    expect(result.data.results.length).toBe(0);
  });

  it('cache hit on the same filter key re-applies include_domains as defence-in-depth', async () => {
    // Edge case: the cache row was written with the right filter key but its
    // payload includes off-domain results (e.g. older code wrote the row
    // before the filter was added). Post-lookup re-filter must still apply.
    cacheSearchResults(
      buildSearchCacheKey('next.js', { include_domains: ['nextjs.org'], search_depth: 'balanced', reranker: getConfig().reranker }),
      cachedItems,
      ['bing'],
    );

    const provider = new CoreSearchProvider();
    const input: SearchInput = {
      query: 'next.js',
      include_domains: ['nextjs.org'],
      include_content: false,
    };
    const result = await provider.search(input, mockCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const r of result.data.results) {
      expect(r.url).toMatch(/nextjs\.org/);
    }
  });

  it('remembers the album dispatch across cache reads without exposing it in JSON', async () => {
    const query = ['The Who discography', 'The Who'];
    const pages = ['Tommy', 'Quadrophenia', "Who's Next"].map((title, i) => ({
      ...cachedItems[i], title, [dispatchQuery]: i === 0 ? query : query[1],
    }));
    cacheSearchResults(
      buildSearchCacheKey(query.join(' | '), { search_depth: 'ultra-fast', reranker: getConfig().reranker }),
      pages, ['bing'],
    );
    const result = await new CoreSearchProvider().search({ query, search_depth: 'ultra-fast' }, mockCtx());
    if (!result.ok) throw new Error(result.error_reason);
    expect(result.data.results.map(page => page.title)).toEqual(pages.map(page => page.title));
    expect(result.data.results.map(page => page[dispatchQuery])).toEqual(pages.map(page => page[dispatchQuery]));
    expect(JSON.stringify(result.data.results)).not.toContain('The Who');
  });

  it.each(['core', 'hybrid'])('%s keeps albums from an older row because their caller variant is unknown', async mode => {
    const query = ['The Who discography', 'The Who'];
    const titles = ['Tommy', 'Quadrophenia', "Who's Next"];
    cacheSearchResults(
      buildSearchCacheKey(query.join(' | '), { search_depth: 'ultra-fast', reranker: getConfig().reranker }),
      titles.map((title, i) => ({ ...cachedItems[i], title })), ['bing'],
    );
    const core = new CoreSearchProvider();
    const provider = mode === 'core' ? core : new HybridSearchProvider(core, {
      name: 'searxng',
      search: async () => ({
        ok: true, data: { query: query[0], results: [], engines_used: [], total_time_ms: 1 },
      }),
    });
    const out = await provider.search({ query, search_depth: 'ultra-fast' }, mockCtx());
    expect(out).toMatchObject({ ok: true, data: { results: titles.map(title => ({ title, cached: true })) } });
  });

  it('refuses unrelated pages when the original and two rewrites each contributed only one page', async () => {
    const query = 'tidal energy';
    const sources = [query, 'tidal energy guide', 'tidal energy tutorial'];
    cacheSearchResults(
      buildSearchCacheKey(query, { search_depth: 'ultra-fast', reranker: getConfig().reranker }),
      ['Sourdough', 'Brioche', 'Focaccia'].map((title, i) => ({
        ...cachedItems[i], title, [dispatchQuery]: sources[i],
      })), ['bing'],
    );
    expect(await new CoreSearchProvider().search({ query, search_depth: 'ultra-fast' }, mockCtx()))
      .toMatchObject({ ok: true, data: { status: 'failed', reason: 'off_query', results: [] } });
  });

  it('refuses cached bread because spacing and case cannot split one caller group', async () => {
    const query = ['Tidal Energy', 'Puma'];
    const sources = ['Tidal Energy', ' tidal  energy ', 'TIDAL ENERGY'];
    cacheSearchResults(
      buildSearchCacheKey(query.join(' | '), { search_depth: 'ultra-fast', reranker: getConfig().reranker }),
      ['Sourdough', 'Brioche', 'Focaccia'].map((title, i) => ({
        ...cachedItems[i], title, [dispatchQuery]: sources[i],
      })), ['bing'],
    );
    expect(await new CoreSearchProvider().search({ query, search_depth: 'ultra-fast' }, mockCtx()))
      .toMatchObject({ ok: true, data: { status: 'failed', reason: 'off_query', results: [] } });
  });

  it('refuses an off-topic ranked set when the row identifies its dispatch', async () => {
    const query = 'vue 2 vs vue 3 composition api';
    cacheSearchResults(
      buildSearchCacheKey(query, { search_depth: 'ultra-fast', reranker: getConfig().reranker }),
      cachedItems.map(page => ({ ...page, [dispatchQuery]: query })),
      ['bing'],
    );
    expect(await new CoreSearchProvider().search({ query, search_depth: 'ultra-fast' }, mockCtx()))
      .toMatchObject({ ok: true, data: { status: 'failed', reason: 'off_query', results: [] } });
  });

  it('cache hit re-applies max_results as defence-in-depth when payload is longer', async () => {
    cacheSearchResults(
      buildSearchCacheKey('next.js', { max_results: 2, search_depth: 'balanced', reranker: getConfig().reranker }),
      cachedItems,
      ['bing'],
    );

    const provider = new CoreSearchProvider();
    const input: SearchInput = {
      query: 'next.js',
      max_results: 2,
      include_content: false,
    };
    const result = await provider.search(input, mockCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.results.length).toBe(2);
  });
});
