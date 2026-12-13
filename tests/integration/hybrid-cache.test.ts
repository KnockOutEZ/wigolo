import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as providers from '../../src/providers/search-provider.js';
import { executeSearch } from '../../src/repl/commands/search.js';
import { parseLine } from '../../src/repl/parser.js';
import { BackendStatus } from '../../src/server/backend-status.js';
import { cacheSearchResults } from '../../src/cache/store.js';
import { legacyCacheKey } from '../../src/search/legacy/searxng-orchestrator.js';
import { expandIfSingle, normalizeQueries } from '../../src/search/multi-query.js';
import { closeDatabase, initDatabase } from '../../src/cache/db.js';
import type { SearchContext, SearchProvider } from '../../src/providers/search-provider.js';
import * as offQuery from '../../src/search/core/off-query.js';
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

beforeEach(() => { initDatabase(':memory:'); });
afterEach(() => closeDatabase());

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

it.each([
  ['unrelated', ['Pastries', 'Croissants', 'Brioche']],
  ['relevant', ['Tidal power', 'Tidal energy', 'Energy from tides']],
] as const)('returns %s fallback pages because hybrid bypasses ranked refusal', async (_, titles) => {
  const pages = unrelated.map((page, i) => ({ ...page, title: titles[i] }));
  const result = await payload(hybrid, { query: 'tidal energy', force_refresh: true }, [], {
    ...ctx, engines: [{ name: 'docs', search: async () => pages }],
  });
  expect(result.status).toBe('ok');
  expect(result.fallback_signal).toBeTruthy();
  expect(result.results.map(page => page.title)).toEqual(titles);
});

it.each(['tidal energy', 'rust'])('reuses standalone %s pages because hybrid fallback shares the cache', async query => {
  const pages = ['Basics', 'Examples', 'Reference'].map((topic, i) => ({
    ...guides[i], title: `${query} ${topic}`, snippet: '',
  }));
  const search = vi.fn(async (term: string) => term === query + ' guide' ? pages : []);
  const context = { ...ctx, engines: [{ name: 'docs', search }] };
  const fresh = await payload(new LegacySearxngProvider(), { query, force_refresh: true }, [], context);
  expect(fresh.results).toHaveLength(3);
  search.mockClear();
  search.mockResolvedValue([]);
  const hit = await payload(hybrid, { query }, [], context);
  expect(hit).toMatchObject({
    status: 'ok', results: fresh.results.map(({ url, title }) => ({ url, title, cached: true })),
  });
  expect(search).not.toHaveBeenCalled();
});

it('caches direct fallback pages because a rewrite returning the same URLs did not admit them alone', async () => {
  const search = vi.fn(async () => unrelated);
  const context = { ...ctx, engines: [{ name: 'docs', search }] };
  const query = 'rust';
  await payload(hybrid, { query, force_refresh: true }, [], context);
  search.mockClear();
  const hit = await payload(hybrid, { query }, [], context);
  expect(hit.results).toMatchObject(unrelated.map(({ url }) => ({ url, cached: true })));
  expect(search).not.toHaveBeenCalled();
});

describe.each(['core', 'hybrid'])('%s CLI search', mode => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    { why: 'two caller matches cannot vouch for fishing', titles: ['useState examples', 'useState reference'], refused: false },
    { why: 'dropping fishing cannot exempt bread from ranked refusal', titles: ['Sourdough', 'Brioche'], refused: true },
  ])('checks the fresh response before a shared cache hit because $why', async ({ titles, refused }) => {
    const direct = titles.map((title, i) => ({ ...unrelated[i], title }));
    const fishing = { ...unrelated[2], title: 'Fishing hook guide', snippet: 'Fishing tackle and bait' };
    const dispatch = (results: RawSearchResult[]) => ({ results, enginesUsed: ['docs'], degraded: false });
    runV1Search.mockReset().mockResolvedValueOnce(dispatch(direct)).mockResolvedValueOnce(dispatch([fishing]));
    vi.spyOn(providers, 'getSearchProvider').mockResolvedValueOnce(mode === 'core' ? core : hybrid)
      .mockResolvedValue(core);
    const search = () => executeSearch(parseLine('search useState'), { ...ctx, engines: [], backendStatus: new BackendStatus() });
    const live = await search();
    expect(runV1Search.mock.calls.map(([input]) => input.query)).toEqual(['useState', 'usestate React hook']);
    if (mode === 'hybrid') {
      expect(live.results.map(page => page.title)).toEqual([titles[0], fishing.title, titles[1]]);
    } else if (refused) {
      expect(live).toMatchObject({ status: 'failed', reason: 'off_query', results: [] });
    } else {
      expect(live.results.map(page => page.title)).toEqual(titles);
    }

    const fresh = { ...unrelated[0], title: 'New useState tutorial' };
    runV1Search.mockClear().mockResolvedValue(dispatch([fresh]));
    const standalone = await search();
    if (mode === 'hybrid' || !refused) {
      expect(runV1Search).not.toHaveBeenCalled();
      expect(standalone.results).toMatchObject([titles[0], fishing.title, titles[1]].map(title => ({ title, cached: true })));
    } else {
      expect(runV1Search).toHaveBeenCalled();
      expect(standalone.results.map(page => page.title)).toEqual([fresh.title]);
    }
  });
});

it('keeps a legacy rewrite hit only because the direct query returned the same URL', async () => {
  const [shared, rewriteOnly] = unrelated.map(page => ({ ...page, title: page.title + ' guide' }));
  const search = vi.fn(async (term: string) => {
    if (term === 'rust') return [shared];
    if (term === 'rust guide') return [shared, rewriteOnly];
    return [];
  });
  const result = await new LegacySearxngProvider().search({ query: 'rust', force_refresh: true }, {
    ...ctx, engines: [{ name: 'docs', search }],
  });
  expect(search.mock.calls.map(([term]) => term)).toEqual(expect.arrayContaining(['rust', 'rust guide']));
  expect(result).toMatchObject({ ok: true, data: { results: [{ url: shared.url }] } });
});

it('rejects bread guides because only the generated suffix matches', async () => {
  const pages = unrelated.map(page => ({ ...page, title: page.title + ' guide' }));
  const search = vi.fn(async (term: string) => term === 'rust guide' ? pages : []);
  const result = await new LegacySearxngProvider().search({ query: 'rust', force_refresh: true }, {
    ...ctx, engines: [{ name: 'docs', search }],
  });
  expect(search.mock.calls.map(([term]) => term)).toContain('rust guide');
  expect(result).toMatchObject({ ok: false, error: 'no_results' });
});

const vueQuery = 'vue 2 vs vue 3 composition api';
const dottedVue = vueQuery.replace('vs', 'vs.');
const vueFrame = `Search results for ${vueQuery}`;
it.each([
  vueQuery, `${vueQuery}→`, `←${vueQuery}→`, `→${vueQuery}`, `${vueQuery}|Page 1`,
  `Search results for | ${vueQuery}`, `Search results for: → ${vueQuery}`, `${vueQuery} | Filters`,
  `${vueFrame} — Clear filters`, `Search results for ${dottedVue}`, `Search results in ${vueQuery}`,
  `All results for ${vueQuery}`, `${vueFrame} | Sort by relevance`, `Showing results for ${vueQuery} | Filters`,
  `${vueFrame} | Showing 1 to 10 of 200`, `${vueFrame} | Sign in`,
  `${vueFrame}. Bake until the crust is golden brown.`,
].map(snippet => ({ query: vueQuery, snippet })).concat([
  { query: dottedVue, snippet: `Search results for ${dottedVue}` },
  { query: dottedVue, snippet: vueFrame },
]))('rejects "$snippet" for "$query" on both reads because the MDN pages only echo the subject', async ({ query, snippet }) => {
  const pages = [
    ['CompositionEvent: locale property', 'API/CompositionEvent/locale'],
    ['Performance Monitoring: RUM vs. synthetic monitoring', 'Performance/Guides/Rum-vs-Synthetic'],
    ['Performance best practices', 'Performance/Guides/Fundamentals'],
  ].map(([title, path], i) => ({
    title, url: `https://developer.mozilla.org/en-US/docs/Web/${path}`, snippet, engine: 'mdn', relevance_score: 1 - i / 10,
  }));
  const input = { query, max_results: 3 };
  const refusal = { status: 'failed', reason: 'off_query', results: [] };
  expect(await payload(core, { ...input, force_refresh: true }, pages)).toMatchObject(refusal);
  runV1Search.mockClear();
  expect(await payload(core, input, [])).toMatchObject(refusal);
  expect(await payload(core, input, [], { ...ctx, deferResultFilter: true })).toMatchObject({
    results: pages.map(({ url }) => ({ url, snippet, cached: true })),
  });
  expect(runV1Search).not.toHaveBeenCalled();
});

it.each([
  ['rust', 'In Rust 1.80, LazyLock is stable.'],
  ['python', 'In Python 3.12, f-strings support comments.'],
  ['python', 'In Python 3.12, type parameters use square brackets.'],
  ['python', 'For Python 3.12, use the new syntax.'],
  ['rust', 'Rust in 2024'],
  ['C# features', 'Use C# for managed applications'],
  ['mountain lion', 'The mountain lion is a large wild cat native to the Americas'],
  ['python', 'Python 3.12'], ['rust', 'Rust 1.80'], ['python', 'Python 3.13.1'], ['rust', 'Rust 2024'],
  ['mountain lion', 'Mountain lion populations inhabit forests'],
  ['rust', 'Rust prevents data races through ownership.'], ['python 3', 'Python 3 introduces new syntax.'],
])('keeps %s fresh and cached because "%s" identifies the subject', async (query, snippet) => {
  const pages = ['Release notes', 'Changelog', 'Installation guide'].map((title, i) => ({
    ...unrelated[i], title, snippet,
  }));
  const expected = pages.map(({ title }) => ({ title, snippet }));
  expect(await payload(core, { query, force_refresh: true }, pages)).toMatchObject({ results: expected });
  runV1Search.mockClear();
  expect(await payload(core, { query }, [])).toMatchObject({
    results: expected.map(page => ({ ...page, cached: true })),
  });
  expect(runV1Search).not.toHaveBeenCalled();
});

it.each([
  ['café', 'Search results for cafe\u0301'],
  ['cafe\u0301', 'Search results for café'],
  ['vue composition api', 'Search results for vue composition api →'],
  ['useState', 'Search results for usestate React hook'],
  ['useState', 'Search results for usestate React hook | Page 1'],
  ['rust', 'Search results for rust | Page 1'],
])('refuses "%s" fresh and cached because "%s" cannot establish relevance', async (query, snippet) => {
  const pages = unrelated.map(page => ({ ...page, snippet }));
  const refusal = { status: 'failed', reason: 'off_query', results: [] };
  expect(await payload(core, { query, force_refresh: true }, pages)).toMatchObject(refusal);
  runV1Search.mockClear();
  expect(await payload(core, { query }, [])).toMatchObject(refusal);
  expect(await payload(hybrid, { query }, [])).toMatchObject({
    results: pages.map(({ url }) => ({ url, snippet, cached: true })),
  });
  expect(runV1Search).not.toHaveBeenCalled();
});

it('keeps separate caller matches on both reads because panther habitat covers two of four terms', async () => {
  const query = ['cougar', 'panther habitat range diet'];
  const pages = ['cougar', 'panther habitat', 'wildlife'].map((snippet, i) => ({
    ...unrelated[i], title: 'Field guide', snippet,
  }));
  expect((await payload(core, { query, force_refresh: true }, pages)).results).toHaveLength(3);
  runV1Search.mockClear();
  expect((await payload(core, { query }, [])).results).toMatchObject(pages.map(({ snippet }) => ({ snippet, cached: true })));
  expect(runV1Search).not.toHaveBeenCalled();
});

it('keeps guide because core does not generate that word for rust', async () => {
  const input = { query: 'rust' };
  const snippet = 'Search results for rust guide | Page 1';
  const pages = unrelated.map(page => ({ ...page, snippet }));
  const fresh = await payload(core, { ...input, force_refresh: true }, pages);
  expect(fresh.results.map(page => page.snippet)).toEqual([snippet, snippet, snippet]);
  expect((await payload(core, input, [])).results).toMatchObject(pages.map(({ url }) => ({ url, snippet, cached: true })));
});

it('checks generated words on a cache hit because React hook is absent from the caller', async () => {
  const input = { query: 'useState' };
  const pages = unrelated.map(page => ({ ...page, snippet: 'Search results for useState React hook|Page 1' }));
  const written = await payload(core, { ...input, force_refresh: true }, pages, { ...ctx, deferResultFilter: true });
  expect(written.results).toHaveLength(3);
  runV1Search.mockClear();
  expect(await payload(core, input, [])).toMatchObject({ status: 'failed', reason: 'off_query', results: [] });
  expect(runV1Search).not.toHaveBeenCalled();
});

it('remembers a scientific name below the cutoff only until the cached row is replaced', async () => {
  const input = { query: 'mountain lion', max_results: 3 };
  const titles = ['Puma concolor', 'Puma concolor range', 'Puma concolor diet'];
  const pages = [...titles, 'Mountain lion (scientific name: Puma concolor)'].map((title, i) => ({
    ...unrelated[0], title, url: `https://wildlife.example/${i}`, snippet: `Search results for ${input.query}`, relevance_score: 1 - i / 10,
  }));
  const fresh = await payload(core, { ...input, force_refresh: true }, pages);
  expect(fresh.results.map(page => page.title)).toEqual(titles);
  expect((await payload(core, input, [])).results).toMatchObject(titles.map(title => ({ title, cached: true })));
  await payload(core, { ...input, force_refresh: true }, pages.slice(0, 3));
  expect(await payload(core, input, [])).toMatchObject({ reason: 'off_query', results: [] });
});

it('serves the checked order from storage because a repeat search should need no dispatch', async () => {
  const input = { query: 'vue composition api cache', max_results: 3 };
  const check = vi.spyOn(offQuery, 'isOffQuerySet');
  const fresh = await payload(core, { ...input, force_refresh: true }, guides);
  expect(check).toHaveBeenCalledWith([input.query], expect.arrayContaining(
    guides.map(({ url }) => expect.objectContaining({ url })),
  ));
  check.mockRestore();
  expect(fresh).toMatchObject({ status: 'ok', results: guides.map(({ url }) => ({ url })) });
  runV1Search.mockClear();
  const hit = await payload(core, input, []);
  expect(runV1Search).not.toHaveBeenCalled();
  expect(hit.results).toMatchObject(fresh.results.map(page => ({ ...page, cached: true })));
});

it('keeps exact substring hits because the ranked check requires api as a whole word', async () => {
  const pages = unrelated.map(page => ({ ...page, snippet: 'Rising capital costs' }));
  expect(offQuery.isOffQuerySet('api', pages.map(offQuery.withRankedSnippet))).toBe(true);
  const result = await payload(core, { query: 'api', exact_match: true, force_refresh: true }, pages);
  expect(result).toMatchObject({ status: 'ok', results: pages.map(({ url }) => ({ url })) });
});

it.each(['core', 'hybrid'])('%s preserves exact matches because the phrase filter already verified them', async mode => {
  const pages = unrelated.map(page => ({ ...page, snippet: 'Generating tidal energy from ocean currents' }));
  const result = await payload(mode === 'core' ? core : hybrid,
    { query: 'tidal energy', exact_match: true, force_refresh: true }, pages);
  expect(runV1Search).toHaveBeenLastCalledWith(expect.objectContaining({ exactMatch: true }), { rawResults: true });
  expect(result).toMatchObject({ status: 'ok', results: pages.map(({ url }) => ({ url })) });
});

it.each([
  { query: 'rust', titles: ['Sourdough', 'Rust ownership', 'Brioche'] },
  { query: 'python', titles: ['Bread guide', 'Python guide', 'Pizza guide'] },
])('shares all $query pages because hybrid and standalone use the same cache key', async ({ query, titles }) => {
  const pages = titles.map((title, i) => ({ ...unrelated[i], title }));
  const search = vi.fn(async (q: string) => q === query + ' guide' ? pages : []);
  const context = { ...ctx, engines: [{ name: 'docs', search }] };
  const fallback = await payload(hybrid, { query, force_refresh: true }, [], context);
  expect(fallback.results.map(page => page.title)).toEqual(titles);
  search.mockClear();
  const standalone = await payload(new LegacySearxngProvider(), { query }, [], context);
  expect(search).not.toHaveBeenCalled();
  expect(standalone.results).toMatchObject(titles.map(title => ({ title, cached: true })));
});

it.each(['auto', 'explicit'])('preserves all cached rows after a fresh %s query because both forms share a key', async first => {
  const explicit = expandIfSingle('rust');
  const titles = ['Sourdough', 'Rust ownership', 'Brioche'];
  const pages = titles.map((title, i) => ({ ...unrelated[i], title }));
  const search = vi.fn(async (term: string) => term === 'rust guide' ? pages : []);
  const context = { ...ctx, engines: [{ name: 'docs', search }] };
  const provider = new LegacySearxngProvider();
  const [write, read] = first === 'auto' ? ['rust', explicit] : [explicit, 'rust'];
  const fresh = await payload(provider, { query: write, force_refresh: true }, [], context);
  search.mockClear();
  const hit = await payload(provider, { query: read }, [], context);
  const repeat = await payload(provider, { query: write }, [], context);
  expect(repeat.results).toEqual(hit.results);
  expect(search).not.toHaveBeenCalled();
  expect(hit.results).toMatchObject(pages.map(({ title, url }) => ({ title, url, cached: true })));
  expect(fresh.results.map(page => page.title)).toEqual(first === 'auto' ? [titles[1]] : titles);
});

it('keeps the brand fallback and fused cutoff because the objective only orders accepted results', async () => {
  const brand = 'https://apple.com/item';
  const fruit = 'https://fruit.example/item';
  const pages = [
    { ...guides[0], url: brand, title: 'Apple phones tablets and computers', snippet: 'Apple products' },
    { ...guides[1], url: 'https://b.example/item', title: 'Apple guide', snippet: 'Apple orchard cultivation' },
  ];
  const fallback = new LegacySearxngProvider();
  const calls = vi.spyOn(fallback, 'search');
  const provider = new HybridSearchProvider(core, fallback);
  const search = async () => [
    { ...guides[0], url: fruit, title: 'Apple orchard cultivation advice', snippet: 'Growing apple trees' },
  ];
  const context = { ...ctx, engines: [{ name: 'docs', search }] };
  const input = { query: 'apple', max_results: 2, force_refresh: true };
  const plain = await payload(provider, input, pages, context);
  expect(plain.fallback_signal).toBe('brand_collision_suspect');
  expect(calls).toHaveBeenCalledTimes(1);
  expect(plain.results.map(r => r.url)).toEqual([brand, fruit]);

  calls.mockClear();
  const objective = 'Find apple orchard cultivation advice.';
  const guided = await payload(provider, { ...input, objective }, pages, context);
  expect(guided.fallback_signal).toBe(plain.fallback_signal);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(new Set(guided.results.map(r => r.url))).toEqual(new Set(plain.results.map(r => r.url)));
  expect(guided.results.map(r => r.url)).toEqual([fruit, brand]);
});
