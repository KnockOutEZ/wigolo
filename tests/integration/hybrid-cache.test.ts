import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cacheSearchResults } from '../../src/cache/store.js';
import { legacyCacheKey } from '../../src/search/legacy/searxng-orchestrator.js';
import { expandIfSingle, normalizeQueries } from '../../src/search/multi-query.js';
import { closeDatabase, initDatabase } from '../../src/cache/db.js';
import type { SearchContext, SearchProvider } from '../../src/providers/search-provider.js';
import { CoreSearchProvider } from '../../src/search/core/core-provider.js';
import { HybridSearchProvider } from '../../src/search/hybrid/router.js';
import { LegacySearxngProvider } from '../../src/search/legacy/searxng-provider.js';
import { buildSearchContentBlocks } from '../../src/server/search-response.js';
import type { RawSearchResult, SearchInput, SearchOutput, SearchResultItem } from '../../src/types.js';

const runV1Search = vi.hoisted(() => vi.fn());
vi.mock('../../src/integrations/cloud/llm/run.js', () => ({ isLlmConfiguredWithKeyStore: async () => false }));
vi.mock('../../src/search/core/orchestrator.js', () => ({ runV1Search }));
vi.mock('../../src/search/validator.js', () => ({ validateLinks: async (pages: SearchResultItem[]) => pages }));
const query = 'vue composition api';
const guides = ['Setup', 'Lifecycle', 'Reactivity'].map(topic => ({
  url: `https://vuejs.org/guide/${topic.toLowerCase()}`,
  title: `Vue Composition API & ${topic}`,
  snippet: `The Vue guide explains how the Composition API works with ${topic.toLowerCase()} in components.`,
  relevance_score: 1,
  engine: 'docs',
}));
const unrelated = ['bread', 'pizza', 'bagels'].map((food) => ({
  url: `https://example.org/${food}`, title: food, snippet: '', relevance_score: 1, engine: 'docs',
}));
const ctx: SearchContext = {
  engines: [{ name: 'docs', search: async () => guides }],
  router: {} as SearchContext['router'],
};

async function payload(provider: SearchProvider, input: SearchInput, corePages: RawSearchResult[], context = ctx) {
  runV1Search.mockResolvedValue({
    results: corePages, enginesUsed: ['docs'], degraded: false,
    outcomes: [{ engine: 'docs', ok: true, results: corePages, latencyMs: 1 }],
  });
  const result = await provider.search(input, context);
  if (!result.ok) throw new Error(result.error_reason);
  return JSON.parse(buildSearchContentBlocks(input, result.data)[0].text) as SearchOutput;
}

beforeAll(() => { initDatabase(':memory:'); });
afterAll(() => closeDatabase());

const core = new CoreSearchProvider();
const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());

describe('Tunja and Motavita comparison', () => {
  const variant = 'the founding dates of Motavita municipality';
  const query = 'Compare the founding dates of Tunja municipality and ' + variant;
  const pages = [
    ['Wikipedia', 'https://en.wikipedia.org/wiki/Motavita'],
    ['Wikidata', 'https://www.wikidata.org/wiki/Q1577790'],
    ['Reference.org', 'https://reference.org/facts/Motavita/AAk3ge9b'],
  ].map(([site, url], i) => ({
    title: 'Motavita - ' + site, url, snippet: '', engine: 'docs', relevance_score: 1 - i / 10,
  }));
  const context = {
    ...ctx,
    engines: [{ name: 'docs', search: async (term: string) => term.toLowerCase() === variant.toLowerCase() ? pages : [] }],
  };
  const expected = pages.map(({ url }) => ({ url, cached: true }));

  it.each([
    { query: query.toLowerCase() },
    { query: [variant.toLowerCase(), 'puma'] },
  ])('keeps the generated pages because lowercase $query must recover through fallback', async ({ query }) => {
    const result = await payload(hybrid, { query, force_refresh: true }, [], context);
    expect(result).toMatchObject({ status: 'ok', results: pages.map(({ url }) => ({ url })) });
  });

  it('keeps the ranked pages because only the generated Motavita query names their subject alone', async () => {
    const result = await payload(hybrid, { query, force_refresh: true }, [], context);
    expect(result).toMatchObject({ status: 'ok', results: pages.map(({ url }) => ({ url })) });
  });

  it('keeps all three cached pages because main stored no dispatch labels', async () => {
    cacheSearchResults(fallbackKey(query), pages, ['docs']);
    expect(await payload(hybrid, { query }, [])).toMatchObject({ status: 'ok', results: expected });
  });

  it('keeps a lowercase fallback row because capitalization shares the same cache key', async () => {
    const written = await payload(new LegacySearxngProvider(), { query: query.toLowerCase(), force_refresh: true }, [], context);
    expect(written.results.map(page => page.url)).toEqual(pages.map(page => page.url));
    expect(await payload(hybrid, { query }, [])).toMatchObject({ status: 'ok', results: expected });
  });
});

function fallbackKey(query: string | string[]) {
  return legacyCacheKey(normalizeQueries(expandIfSingle(query)), { query }, 'default');
}

it('reuses accepted hybrid results because capitalization shares a fallback cache key', async () => {
  const written = await payload(hybrid, { query, force_refresh: true }, []);
  expect(written.status).toBe('ok');
  const hit = await payload(hybrid, { query: 'Vue Composition API' }, []);
  expect(hit).toMatchObject({ status: 'ok', results: guides.map(({ url }) => ({ url, cached: true })) });
});

it('reuses the core cache because hybrid accepts off-topic pages', async () => {
  const query = ['typescript'];
  const pages = unrelated.map(page => ({ ...page, relevance_score: 0.8 }));
  const results = pages.map(({ url }) => ({ url }));
  expect(await payload(hybrid, { query, force_refresh: true }, pages)).toMatchObject({
    status: 'ok', fallback_signal: null, results,
  });
  runV1Search.mockClear();
  expect(await payload(hybrid, { query }, [])).toMatchObject({
    status: 'ok', fallback_signal: null, results: results.map(page => ({ ...page, cached: true })),
  });
  expect(runV1Search).not.toHaveBeenCalled();
});

function readUntaggedRow(query: string | string[], titles: string[]) {
  cacheSearchResults(
    fallbackKey(query),
    titles.map((title, i) => ({ ...unrelated[i], title })), ['docs'],
  );
  return payload(hybrid, { query }, []);
}

it.each([{ query: ['rust'] }, { query: 'rust' }])('keeps cached bread for $query because main returned these pages', async ({ query }) => {
  const titles = ['Sourdough', 'Focaccia', 'Brioche'];
  const result = await readUntaggedRow(query, titles);
  expect(result).toMatchObject({ status: 'ok', results: titles.map(title => ({ title, cached: true })) });
});

it('keeps cached albums because either caller query could have supplied them', async () => {
  const titles = ['Tommy', 'Quadrophenia', "Who's Next"];
  const result = await readUntaggedRow(['The Who discography', 'The Who'], titles);
  expect(result.results).toMatchObject(titles.map(title => ({ title, cached: true })));
});
