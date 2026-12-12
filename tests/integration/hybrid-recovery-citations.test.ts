import { applyRequestedCitations } from '../../src/search/evidence.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cacheSearchResults } from '../../src/cache/store.js';
import { isOffQuerySet } from '../../src/search/core/off-query.js';
import * as rerank from '../../src/search/core/context-rank.js';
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
vi.mock('../../src/search/content-fetch.js', () => ({
  fetchContentForResults: async (pages: SearchResultItem[]) => {
    for (const page of pages) page.markdown_content = body;
  },
}));

const query = 'vue composition api';
const answer = 'Vue provides the Composition API.';
const body = 'The full Vue guide describes how to use the Composition API in a component.';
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
  samplingServer: {
    getClientCapabilities: () => ({ sampling: {} }),
    createMessage: async () => ({ model: 'test', content: { type: 'text', text: answer } }),
  },
};

async function payload(provider: SearchProvider, input: SearchInput, corePages: RawSearchResult[], context = ctx) {
  runV1Search.mockResolvedValue({
    results: corePages, enginesUsed: ['docs'], degraded: false,
    outcomes: [{ engine: 'docs', ok: true, results: corePages, latencyMs: 1 }],
  });
  const result = await provider.search(input, context);
  if (!result.ok) throw new Error(result.error_reason);
  return JSON.parse(buildSearchContentBlocks(input, result.data)[0].text) as SearchOutput & { stream?: string };
}

beforeAll(() => { initDatabase(':memory:'); });
afterAll(() => closeDatabase());

const core = new CoreSearchProvider();
const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());

it('keeps both ranked lists because only their fused top three contain two Vue guides', async () => {
  const ranked = [unrelated[0], guides[0], unrelated[1]];
  const fallback = [guides[2], { ...unrelated[1], url: 'https://example.com/pizza' }, unrelated[2]];
  const provider = new HybridSearchProvider(core, {
    name: 'searxng',
    search: async () => ({
      ok: true, data: { query, results: fallback, engines_used: ['docs'], total_time_ms: 1 },
    }),
  });
  const input = { query, max_results: 3, agent_context: { text: 'Vue guides' }, force_refresh: true };
  const dispatched = [...guides, ...unrelated];
  const rank = vi.spyOn(rerank, 'applyContextRank').mockResolvedValue(ranked);
  try {
    const result = await payload(provider, input, dispatched);
    expect(result.results.map(({ url, relevance_score }) => [url, relevance_score])).toEqual([
      [unrelated[0].url, 1],
      [guides[2].url, 1],
      [guides[0].url, (1 / 62) / (1 / 61)],
    ]);
    expect(await payload(core, { ...input, force_refresh: false }, dispatched)).toMatchObject({
      status: 'failed', reason: 'off_query', results: [],
    });
  } finally {
    rank.mockRestore();
  }
});

it('links newly requested citations to passages when the response has evidence alone', async () => {
  const output = await payload(core, { query, read: 1, force_refresh: true }, guides);
  delete output.citations;
  applyRequestedCitations('json', output);
  expect(output.evidence?.length).toBeGreaterThan(0);
  const passage = output.evidence![0];
  expect(output.citations).toContainEqual(expect.objectContaining({
    url: passage.url, citation_id: passage.citation_id,
  }));
});

it('recovers through fallback because a successful engine can lose all relevant pages from the ranked top three', async () => {
  const dispatched = [...guides.slice(0, 2), ...unrelated];
  const ranked = [...unrelated, ...guides.slice(0, 2)].map(page => ({ ...page, relevance_score: 0.8 }));
  expect(isOffQuerySet(query, dispatched)).toBe(false);
  expect(isOffQuerySet(query, ranked)).toBe(true);
  const rank = vi.spyOn(rerank, 'applyContextRank').mockResolvedValueOnce(ranked);
  try {
    const input = { query, agent_context: { text: 'Vue guides' }, include_engine_outcomes: true, force_refresh: true };
    const recovered = await payload(hybrid, input, dispatched);
    expect(rank).toHaveBeenCalled();
    expect(recovered).toMatchObject({
      status: 'ok', fallback_signal: 'all_engines_failed',
      results: [guides[0], guides[1], ...unrelated, guides[2]].map(({ url }) => ({ url })),
    });
  } finally {
    rank.mockRestore();
  }
});

describe.each([0, 1])('fallback recovery with read: %i', (read) => {
  describe.each(['json', 'anthropic_tags'] as const)('%s citations', (citation_format) => {
    it.each(['list', 'answer', 'stream_answer'] as const)(
      'lets callers verify the same sources as core for format %s, even without numbered answer markers',
      async (mode) => {
        const format = mode === 'list' ? undefined : mode;
        const input = { query, read, format, citation_format, include_full_markdown: true, force_refresh: true };
        const direct = await payload(core, input, guides);
        const recovered = await payload(hybrid, input, []);
        expect(recovered).toMatchObject({ status: 'ok', fallback_signal: 'all_engines_failed' });
        expect(direct.citations?.map(c => c.url)).toEqual(guides.map(page => page.url));
        expect(recovered.citations).toEqual(direct.citations);
        if (citation_format === 'anthropic_tags') expect(direct.citations_xml?.match(/<source /g)).toHaveLength(3);
        expect(recovered.citations_xml).toEqual(direct.citations_xml);
        expect(recovered.evidence).toEqual(direct.evidence);
        expect(recovered.results.map(page => page.markdown_content)).toEqual([read ? body : undefined, undefined, undefined]);
        if (format === 'answer') expect(recovered.answer).toBe(answer);
        if (format === 'stream_answer') expect(recovered.stream).toBe(answer);
      },
    );
  });
});

it('lets a caller resolve every recovered citation ID to a passage from its source', async () => {
  const recovered = await payload(hybrid, { query, read: 1, citation_format: 'json', force_refresh: true }, []);
  expect(recovered.citations).toHaveLength(3);
  for (const citation of recovered.citations!) {
    expect(citation.citation_id).toBeTruthy();
    expect(recovered.evidence).toContainEqual(expect.objectContaining({ citation_id: citation.citation_id, url: citation.url }));
  }
});

it('keeps citations and passages traceable to the pages that survive the hybrid result limit', async () => {
  const fallback = new LegacySearxngProvider();
  const extra = { ...guides[2], url: 'https://vuejs.org/guide/forms', relevance_score: 0.4 };
  const overfull = new HybridSearchProvider(core, {
    name: fallback.name,
    search: (input, context) => fallback.search({ ...input, max_results: 4 }, {
      ...context, engines: [{ name: 'docs', search: async () => [...guides, extra] }],
    }),
  });
  const recovered = await payload(overfull, {
    query, read: 1, max_results: 3, citation_format: 'anthropic_tags', force_refresh: true,
  }, []);
  const kept = guides.map(page => page.url);
  expect(recovered.results.map(page => page.url)).toEqual(kept);
  expect(recovered.citations?.map(c => c.url)).toEqual(kept);
  expect(recovered.evidence?.map(passage => passage.url)).toEqual(kept);
  expect(recovered.citations_xml?.match(/<source /g)).toHaveLength(3);
  expect(recovered.citations_xml).not.toContain(extra.url);
});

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

it('caches fallback pages independently when core refuses its own pages', async () => {
  const query = ['rust'];
  const context = { ...ctx, engines: [{ name: 'docs', search: async () => unrelated }] };
  const results = unrelated.map(({ url }) => ({ url }));
  expect(await payload(hybrid, { query, force_refresh: true }, unrelated, context)).toMatchObject({ status: 'ok', results });
  expect(await payload(hybrid, { query }, [], context)).toMatchObject({
    status: 'ok', results: results.map(page => ({ ...page, cached: true })),
  });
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
