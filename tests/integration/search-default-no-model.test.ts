import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchEngine, RawSearchResult } from '../../src/types.js';
import type { EngineEntry } from '../../src/search/core/engine-base.js';

// Why: the default search must rank without a model. Loading the reranker or
// the embedding model costs a download, memory and seconds on every search, so
// a default call must never reach either provider factory, even with the
// shipped reranker setting ('onnx') in force.

let reranker = 'onnx';
const verticalState: { general: EngineEntry[] } = { general: [] };
vi.mock('../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => { verticalState.general = []; },
}));

const getRerankProvider = vi.fn(async () => ({
  modelId: 'test',
  rerank: async (_q: string, cands: { id: string; text: string }[]) =>
    cands.map((c, i) => ({ id: c.id, score: -i })),
}));
vi.mock('../../src/providers/rerank-provider.js', () => ({ getRerankProvider }));

const getEmbedProvider = vi.fn(async () => {
  throw new Error('embedding model must not load on a default search');
});
vi.mock('../../src/providers/embed-provider.js', () => ({ getEmbedProvider }));

vi.mock('../../src/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/config.js')>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), reranker }) };
});

const { CoreSearchProvider } = await import('../../src/search/core/core-provider.js');
const { _resetBreakersForTest } = await import('../../src/search/core/engine-base.js');

function result(engine: string, url: string, title: string): RawSearchResult {
  return { title, url, snippet: `${title} explained`, relevance_score: 1, engine };
}
function entry(name: string, results: RawSearchResult[]): EngineEntry {
  const engine: SearchEngine = { name, search: vi.fn(async () => results) };
  return { engine };
}
const ctx = { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never };

beforeEach(() => {
  reranker = 'onnx';
  getRerankProvider.mockClear();
  getEmbedProvider.mockClear();
  _resetBreakersForTest();
  verticalState.general = [
    entry('bing', [
      result('bing', 'https://a.example/rrf', 'reciprocal rank fusion nomodelq'),
      result('bing', 'https://b.example/rrf', 'rank fusion methods nomodelq'),
    ]),
    entry('wikipedia', [result('wikipedia', 'https://c.example/rrf', 'fusion of rankings nomodelq')]),
  ];
});

describe('default search ranks without a model', () => {
  it('a default search (no depth given) never loads the reranker or embedding model', async () => {
    const out = await new CoreSearchProvider().search({ query: 'reciprocal rank fusion nomodelq', force_refresh: true }, ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results.length).toBeGreaterThan(0);
    for (const r of out.data.results) {
      expect(r.evidence_score?.components.cross_encoder).toBeUndefined();
    }
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(getEmbedProvider).not.toHaveBeenCalled();
  });

  it('an explicit balanced search never loads a model either', async () => {
    const out = await new CoreSearchProvider().search(
      { query: 'reciprocal rank fusion nomodelq balanced', search_depth: 'balanced', force_refresh: true },
      ctx,
    );
    expect(out.ok).toBe(true);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(getEmbedProvider).not.toHaveBeenCalled();
  });

  it('deep still reranks with the model (the model path stays reachable until it is made opt-in)', async () => {
    const out = await new CoreSearchProvider().search(
      { query: 'reciprocal rank fusion nomodelq deep', search_depth: 'deep', include_content: false, force_refresh: true },
      ctx,
    );
    expect(out.ok).toBe(true);
    expect(getRerankProvider).toHaveBeenCalled();
  });
});

describe('search objective', () => {
  const cars = 'https://a.example/item';
  const cats = 'https://b.example/item';
  const query = 'jaguar';

  beforeEach(() => {
    verticalState.general = [entry('bing', [
      { ...result('bing', cars, 'Jaguar guide'), snippet: 'Luxury cars and motors' },
      { ...result('bing', cats, 'Jaguar guide'), snippet: 'Rainforest habitat and diet' },
    ])];
  });

  it('keeps neutral fold scores because keyword callers supply no objective', async () => {
    const out = await new CoreSearchProvider().search({ query, force_refresh: true }, ctx);
    if (!out.ok) throw new Error(out.error_reason);
    expect(JSON.stringify(out.data.results.map(r => [r.url, r.relevance_score]))).toBe(
      JSON.stringify([[cars, 0.375], [cats, 0.125]]),
    );
  });

  it('uses snippet matches to disambiguate cached keywords without sending the goal to engines', async () => {
    const { initDatabase, closeDatabase } = await import('../../src/cache/db.js');
    initDatabase(':memory:');
    try {
      const provider = new CoreSearchProvider();
      const plain = await provider.search({ query }, ctx);
      if (!plain.ok) throw new Error(plain.error_reason);
      expect(plain.data.results.map(r => r.url)).toEqual([cars, cats]);
      const out = await provider.search({ query, objective: 'Find rainforest habitat and diet.' }, ctx);
      if (!out.ok) throw new Error(out.error_reason);
      expect(out.data.results.map(r => [r.url, r.relevance_score])).toEqual([
        [cats, 0.125], [cars, 0.375],
      ]);
      expect(vi.mocked(verticalState.general[0].engine.search).mock.calls.map(([q]) => q)).toEqual([query, query]);
      expect(getRerankProvider).not.toHaveBeenCalled();
      expect(getEmbedProvider).not.toHaveBeenCalled();
    } finally {
      closeDatabase();
    }
  });
});

const moduleQuery = 'ERR_MODULE_NOT_FOUND node import package';

function matchingDocs(query: string, alternative: string, path = '', prefix = '') {
  reranker = 'none';
  const docs = [1, 2, 3].map((i) => `https://docs.example/${path}${prefix}${i}`);
  verticalState.general = ['bing', 'brave'].map((engine) => entry(engine, [
    ...docs.map((url, i) => result(engine, url, `${query} ${prefix}${i + 1}`)),
    ...[1, 2].map((i) => result(engine, `https://${engine}${i}.example/about`, `${alternative} ${i}`)),
  ]));
  return docs;
}

describe.each(['garden herb tutorial', 'node import package tutorial'])('with %s alternatives', (alternative) => {
  describe.each([
    { query: moduleQuery },
    { query: 'ERR_PACKAGE_PATH_NOT_EXPORTED node import package' },
    { query: moduleQuery.toLowerCase() },
    { query: [moduleQuery, `${moduleQuery} fix`] },
  ])('for $query', ({ query }) => {
    it.each([3, 4, 5, 6])('keeps all three exact matches ahead of weaker sites at limit %i', async (max_results) => {
      const docs = matchingDocs(typeof query === 'string' ? query : query[0], alternative);
      const out = await new CoreSearchProvider().search({ query, category: 'general', max_results, force_refresh: true }, ctx);
      if (!out.ok) throw new Error('search failed');
      expect(out.data.results.slice(0, 3).map((r) => r.url)).toEqual(docs);
    });
  });
});

describe.each([
  [moduleQuery, 'ERR_PACKAGE_NOT_FOUND node module import package'],
  [moduleQuery.toLowerCase(), 'err_package_not_found node module import package'],
  ['ERR_PACKAGE_NOT_FOUND node import package', moduleQuery],
  ['Python 3 migration guide', 'Python 2 migration guide'],
  ['Vue 3 migration guide', 'Vue 2 migration guide'],
])('for %s against %s', (query, alternative) => {
  it.each([3, 4, 5, 6])('keeps the three exact hits first at limit %i', async (max_results) => {
    const docs = matchingDocs(query, alternative);
    const out = await new CoreSearchProvider().search({ query, category: 'general', max_results, force_refresh: true }, ctx);
    if (!out.ok) throw new Error('search failed');
    expect(out.data.results.slice(0, 3).map((r) => r.url)).toEqual(docs);
  });
});

it('keeps fusion order when another site ties the exact error match', async () => {
  const docs = matchingDocs(moduleQuery, moduleQuery);
  const out = await new CoreSearchProvider().search({ query: moduleQuery, max_results: 3, force_refresh: true }, ctx);
  if (!out.ok) throw new Error('search failed');
  const urls = out.data.results.map((r) => r.url);
  expect(urls).toEqual(docs);
});

describe.each([
  ['Python 3 migration guide', 'Python 3 migration-guide', '', 'Python 2 migration guide'],
  ['Vue 3 migration guide', 'Vue 3 migration-guide', '', 'Vue 2 migration guide'],
  ['Python 3 migration guide', 'Python 3', 'migration-guide/', 'Python 2 migration guide'],
  ['Vue 3 migration guide', 'Vue 3', 'migration-guide/', 'Vue 2 migration guide'],
  [moduleQuery, 'ERR_MODULE_NOT_FOUND', 'node-import-package/', 'ERR_PACKAGE_NOT_FOUND node import package'],
  ['Python 3 migration guide', 'Python', 'python-3-migration-guide/', 'Python 2 migration guide'],
  ['Vue 3 migration guide', 'Vue', 'vue-3-migration-guide/', 'Vue 2 migration guide'],
  ['Python 3 migration guide', 'Python 3', 'migration-guide-2025/', 'Python 2 migration guide'],
  ['Python 3 migration guide', 'Python 3', 'migration-guide-v2/', 'Python 2 migration guide'],
  ['Python 3 migration guide', 'Python 3', 'migration_guide/', 'Python 2 migration guide'],
  ['Python 3 migration guide', 'Python 3 MIGRATION-GUIDE', '', 'Python 2 migration guide'],
  [moduleQuery, 'ERR_MODULE_NOT_FOUND', 'node-import-package-2025/', 'ERR_PACKAGE_NOT_FOUND node import package'],
  [moduleQuery.toLowerCase(), 'err_module_not_found', 'node-import-package-2025/', 'err_package_not_found node import package'],
])('for %s in title "%s" and path /%s', checkTopThree);

describe.each([
  ['Python 3.12.0 migration guide', 'Python 3.12.0 migration', '', 'Python 1!3.12.0 migration guide'],
  ['ENOENT node file fix', 'ENOENT node file', '', 'ENOENT_EXTRA node file fix'],
  ['eai-again node dns fix', 'eai-again node dns', '', 'eai-fail node dns fix try again'],
  ['R programming guide', 'R programming', '', 'C programming guide'],
  ['Python 3.12.0 migration guide', 'Python 3.12.0 migration', '', 'Python 3.12.0rc1 migration guide'],
  ['Python 3.12.0 migration guide', 'Python 3.12.0 migration', '', 'Python 3.12.0.rc1 migration guide'],
  ['Python 3.12.0 migration guide', 'Python 3.12.0 migration', '', 'Python 3.12.0.dev1 migration guide'],
  ['Python 3.12.0 migration guide', 'Python 3.12.0 migration', '', 'Python 3.12.0.post1 migration guide'],
  ['EAI_AGAIN node dns fix', 'EAI_AGAIN node dns', '', 'EAI_FAIL node dns fix try again'],
  ['ORA-00942 Oracle table fix', 'ORA-00942 Oracle table', '', 'ORA-01031 Oracle table fix 00942'],
  ['Python 3 migration guide', 'Python3 migration guide', '', 'Python 2 migration guide'],
  ['Python 3 migration guide', 'Python v3 migration', '', 'Python 2 migration guide'],
  ['Python 3 migration guide', 'Python 3 migration', '', 'Python 2.3 migration guide'],
  ['Python 3 migration guide', 'Python 3 migration', '', 'Python 3.11 migration guide'],
  [moduleQuery, 'ERR_MODULE_NOT_FOUND', 'node18.0-import2.0-package/', 'ERR_PACKAGE_NOT_FOUND node import package'],
])('for %s in title "%s" and path /%s against %s', (query, title, path, alternative) => checkTopThree(query, title, path, alternative, 'doc'));

function checkTopThree(query: string, title: string, path: string, alternative: string, prefix = '') {
  it.each([3, 4, 5, 6])('keeps the top three when a different site lacks a query term at limit %i', async (max_results) => {
    const docs = matchingDocs(title, alternative, path, prefix);
    const out = await new CoreSearchProvider().search({ query, category: 'general', max_results, force_refresh: true }, ctx);
    if (!out.ok) throw new Error('search failed');
    expect(out.data.results.slice(0, 3).map((r) => r.url)).toEqual(docs);
  });
}
