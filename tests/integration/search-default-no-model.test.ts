import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchEngine, RawSearchResult, SearchOutput } from '../../src/types.js';
import type { EngineEntry } from '../../src/search/core/engine-base.js';

// Why: the default search must rank without a model. Loading the reranker or
// the embedding model costs a download, memory and seconds on every search, so
// a default call must never reach either provider factory, even with the
// shipped reranker setting ('onnx') in force. The one exception is a pool only
// one engine answered (#966), which may use a reranker already on disk; when it
// is not on disk, that search only looks for the file.

// Capture even module-scope destructuring and nested APIs such as realpathSync.native.
const modelFiles: string[] = [];
const roots = ['transformers', 'fastembed'].map(dir => resolve(process.env.WIGOLO_DATA_DIR!, dir));

function inspect(args: unknown[]) {
  for (const arg of args) {
    const value = Buffer.isBuffer(arg) ? arg.toString()
      : arg instanceof URL && arg.protocol === 'file:' ? fileURLToPath(arg) : arg;
    if (typeof value !== 'string') continue;
    const path = resolve(value);
    if (roots.some(root => path === root || path.startsWith(root + sep))) modelFiles.push(path);
  }
}

const fsGuard: ProxyHandler<object> = {
  get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver);
    return typeof value === 'function' || key === 'default' || key === 'promises'
      ? new Proxy(value, fsGuard) : value;
  },
  apply(target, receiver, args) {
    inspect(args);
    return Reflect.apply(target as Function, receiver, args);
  },
  construct(target, args, newTarget) {
    inspect(args);
    return Reflect.construct(target as Function, args, newTarget);
  },
};
vi.mock('node:fs', async (original) => new Proxy(await original<typeof import('node:fs')>(), fsGuard));
vi.mock('node:fs/promises', async (original) => new Proxy(await original<typeof import('node:fs/promises')>(), fsGuard));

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
const modelImports: string[] = [];
const rerankCacheDir = vi.fn();

function expectNoModelAccess() {
  expect(modelFiles).toEqual([]);
  expect(modelImports).toEqual([]);
  expect(rerankCacheDir).not.toHaveBeenCalled();
  expect(getRerankProvider).not.toHaveBeenCalled();
  expect(getEmbedProvider).not.toHaveBeenCalled();
}

const getEmbedProvider = vi.fn(async () => {
  throw new Error('embedding model must not load on a default search');
});
vi.mock('../../src/providers/embed-provider.js', () => ({ getEmbedProvider }));

vi.mock('../../src/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/config.js')>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), reranker }) };
});

vi.mock('../../src/search/validator.js', () => ({ validateLinks: async (items: unknown[]) => items }));
let CoreSearchProvider: typeof import('../../src/search/core/core-provider.js').CoreSearchProvider;

function result(engine: string, url: string, title: string): RawSearchResult {
  return { title, url, snippet: `${title} explained`, relevance_score: 1, engine };
}
function entry(name: string, results: RawSearchResult[]): EngineEntry {
  const engine: SearchEngine = { name, search: vi.fn(async () => results) };
  return { engine };
}
const ctx = { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never };

beforeEach(async () => {
  // A deep search must not prime the module cache for a later default search.
  vi.resetModules();
  modelFiles.length = modelImports.length = 0;
  rerankCacheDir.mockClear();
  vi.doMock('../../src/providers/rerank-cache.js', async (importOriginal) => {
    modelImports.push('rerank-cache');
    const { rerankModelFiles } = await importOriginal<typeof import('../../src/providers/rerank-cache.js')>();
    return { rerankCacheDir, rerankModelFiles };
  });
  vi.doMock('../../src/providers/rerank-provider.js', () => {
    modelImports.push('rerank-provider');
    return { getRerankProvider };
  });
  vi.doMock('../../src/search/reranker/transformers-rerank-provider.js', () => {
    modelImports.push('local reranker');
    return {};
  });
  reranker = 'onnx';
  getRerankProvider.mockClear();
  getEmbedProvider.mockClear();
  ({ CoreSearchProvider } = await import('../../src/search/core/core-provider.js'));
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
    expectNoModelAccess();
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results.length).toBeGreaterThan(0);
    expect(out.data.ranking_path).toBe('standard');
    for (const r of out.data.results) {
      expect(r.evidence_score?.components.cross_encoder).toBeUndefined();
    }
  });

  it('an explicit balanced search never loads a model either', async () => {
    const out = await new CoreSearchProvider().search(
      { query: 'reciprocal rank fusion nomodelq balanced', search_depth: 'balanced', force_refresh: true },
      ctx,
    );
    expectNoModelAccess();
    expect(out.ok).toBe(true);
  });

  it('a pool one engine answered looks for the reranker on disk but loads nothing when it is absent', async () => {
    verticalState.general = [verticalState.general[0]];
    const out = await new CoreSearchProvider().search({ query: 'reciprocal rank fusion nomodelq single', force_refresh: true }, ctx);
    expect(out.ok && out.data.results.length).toBeGreaterThan(0);
    expect(modelImports).toEqual(['rerank-cache']);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(getEmbedProvider).not.toHaveBeenCalled();
    expect(out.ok && out.data.ranking_path).toBe('standard');
  });

  it('deep applies model scores, so opening the provider alone is insufficient', async () => {
    const out = await new CoreSearchProvider().search(
      { query: 'reciprocal rank fusion nomodelq deep', search_depth: 'deep', include_content: false, force_refresh: true },
      ctx,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(getRerankProvider).toHaveBeenCalled();
    expect(out.data.results[0].evidence_score?.components.cross_encoder).toBeDefined();
    expect(out.data.ranking_path).toBe('ml');
  });

  it('reports the actual fallback when deep cannot load the model', async () => {
    getRerankProvider.mockRejectedValueOnce(new Error('offline'));
    const out = await new CoreSearchProvider().search(
      { query: 'rank fusion nomodelq', search_depth: 'deep', read: 0, force_refresh: true }, ctx,
    );
    expect(getRerankProvider).toHaveBeenCalled();
    expect(out.ok && out.data.ranking_path).toBe('standard');
  });

  it.each([undefined, 'balanced'] as const)('navigation must not hide the only evidence when depth is %s', async (search_depth) => {
    const query = 'rank fusion';
    const nav = '[Rank fusion](https://example.com/rank/fusion) [Fusion](https://example.com/fusion)';
    const excerpt = 'Reciprocal rank fusion combines several ordered lists using the position of each result.';
    const markdown_content = [nav, '## Method', excerpt].join('\n\n');
    const results = [{ ...result('bing', 'https://a.example', query), markdown_content }];
    const output: SearchOutput = { results, query, engines_used: ['bing'], total_time_ms: 1 };
    const { applyEvidenceDefault } = await import('../../src/search/evidence.js');
    await applyEvidenceDefault({ query, read: 1, search_depth }, output, results, query);
    expect(output.evidence).toMatchObject([{
      excerpt,
      section_heading: 'Method',
      source_span: { start: markdown_content.indexOf(excerpt), end: markdown_content.length },
    }]);
    expectNoModelAccess();
  });

  it('reading pages must not silently opt into passage reranking', async () => {
    const query = 'rank fusion nomodelq';
    const results = [{ ...result('bing', 'https://a.example', query), markdown_content: 'Rank fusion explained. '.repeat(30) }];
    const output = { results, query, engines_used: ['bing'], total_time_ms: 1 };
    const { applyEvidenceDefault } = await import('../../src/search/evidence.js');
    await applyEvidenceDefault({ query, read: 1, include_full_markdown: true }, output, results, query);
    expect(getRerankProvider).not.toHaveBeenCalled();
    await applyEvidenceDefault({ query, read: 1, search_depth: 'deep' }, output, results, query);
    expect(getRerankProvider).toHaveBeenCalled();
  });

  it('switching search backends must not opt into the model or reuse a deep ranking', async () => {
    const query = 'rank fusion nomodelq';
    const input = { query, read: 0, force_refresh: true } as const;
    const context = { ...ctx, engines: verticalState.general.map(e => e.engine) };
    const { runSearxngSearch, legacyCacheKey } = await import('../../src/search/legacy/searxng-orchestrator.js');
    const standard = await runSearxngSearch(input, context);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(standard.ok && standard.data.ranking_path).toBe('standard');
    const deep = { ...input, search_depth: 'deep' as const };
    expect(legacyCacheKey(query, deep, 'default')).not.toBe(legacyCacheKey(query, input, 'default'));
    const ranked = await runSearxngSearch(deep, context);
    expect(getRerankProvider).toHaveBeenCalled();
    expect(ranked.ok && ranked.data.ranking_path).toBe('ml');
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

  const keywords = { query };
  const guided = { query, objective: 'Find rainforest habitat and diet.' };
  const keywordOrder = [[cars, 0.375], [cats, 0.125]];
  const guidedOrder = [...keywordOrder].reverse();

  it.each([
    { first: keywords, second: guided, fresh: keywordOrder, cached: guidedOrder, order: 'keywords first' },
    { first: guided, second: keywords, fresh: guidedOrder, cached: keywordOrder, order: 'objective first' },
  ])('shares keyword results because only response order depends on the objective ($order)', async ({ first, second, fresh, cached }) => {
    const { initDatabase, closeDatabase } = await import('../../src/cache/db.js');
    initDatabase(':memory:');
    try {
      const provider = new CoreSearchProvider();
      const search = vi.mocked(verticalState.general[0].engine.search);
      const initial = await provider.search(first, ctx);
      if (!initial.ok) throw new Error(initial.error_reason);
      expect(initial.data.results.map(r => [r.url, r.relevance_score])).toEqual(fresh);

      search.mockResolvedValue([]);
      const hit = await provider.search(second, ctx);
      if (!hit.ok) throw new Error(hit.error_reason);
      expect(hit.data.results.map(r => [r.url, r.relevance_score])).toEqual(cached);
      expect(hit.data.ranking_path).toBe('cache');
      expect(search.mock.calls.map(([q]) => q)).toEqual([query]);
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
