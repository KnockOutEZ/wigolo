import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import promises from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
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

vi.mock('../../src/search/validator.js', () => ({ validateLinks: async (items: unknown[]) => items }));
const { runSearxngSearch, legacyCacheKey } = await import('../../src/search/legacy/searxng-orchestrator.js');
const { applyEvidenceDefault } = await import('../../src/search/evidence.js');
const { getConfig } = await import('../../src/config.js');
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

// A tokenizer probe can bypass both factories. Watch named and default imports.
function watchModelFiles() {
  const roots = ['transformers', 'fastembed'].map(dir => resolve(getConfig().dataDir, dir));
  const hits: string[] = [];
  function inspect(args: unknown[]) {
    for (const arg of args) {
      const value = Buffer.isBuffer(arg) ? arg.toString()
        : arg instanceof URL && arg.protocol === 'file:' ? fileURLToPath(arg) : arg;
      if (typeof value !== 'string') continue;
      const path = resolve(value);
      if (roots.some(root => path === root || path.startsWith(root + sep))) hits.push(path);
    }
  }

  const restore: (() => void)[] = [];
  onTestFinished(() => {
    for (const undo of restore.reverse()) undo();
    syncBuiltinESMExports();
  });
  for (const api of new Set([fs, promises, fs.promises])) {
    for (const [key, fn] of Object.entries(api)) {
      if (typeof fn !== 'function') continue;
      const wrapper = new Proxy(fn, {
        apply(target, receiver, args) {
          inspect(args);
          return Reflect.apply(target, receiver, args);
        },
        construct(target, args, newTarget) {
          inspect(args);
          return Reflect.construct(target, args, newTarget);
        },
      });
      const descriptor = Object.getOwnPropertyDescriptor(api, key)!;
      Object.defineProperty(api, key, { configurable: true, enumerable: true, writable: true, value: wrapper });
      restore.push(() => Object.defineProperty(api, key, descriptor));
    }
  }
  syncBuiltinESMExports();
  return () => hits;
}

describe('default search ranks without a model', () => {
  it('a default search (no depth given) never loads the reranker or embedding model', async () => {
    const modelFiles = watchModelFiles();
    const out = await new CoreSearchProvider().search({ query: 'reciprocal rank fusion nomodelq', force_refresh: true }, ctx);
    expect(modelFiles()).toEqual([]);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results.length).toBeGreaterThan(0);
    expect(out.data.ranking_path).toBe('standard');
    for (const r of out.data.results) {
      expect(r.evidence_score?.components.cross_encoder).toBeUndefined();
    }
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(getEmbedProvider).not.toHaveBeenCalled();
  });

  it('an explicit balanced search never loads a model either', async () => {
    const modelFiles = watchModelFiles();
    const out = await new CoreSearchProvider().search(
      { query: 'reciprocal rank fusion nomodelq balanced', search_depth: 'balanced', force_refresh: true },
      ctx,
    );
    expect(modelFiles()).toEqual([]);
    expect(out.ok).toBe(true);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(getEmbedProvider).not.toHaveBeenCalled();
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

  it('reading pages must not silently opt into passage reranking', async () => {
    const query = 'rank fusion nomodelq';
    const results = [{ ...result('bing', 'https://a.example', query), markdown_content: 'Rank fusion explained. '.repeat(30) }];
    const output = { results, query, engines_used: ['bing'], total_time_ms: 1 };
    await applyEvidenceDefault({ query, read: 1, include_full_markdown: true }, output, results, query);
    expect(getRerankProvider).not.toHaveBeenCalled();
    await applyEvidenceDefault({ query, read: 1, search_depth: 'deep' }, output, results, query);
    expect(getRerankProvider).toHaveBeenCalled();
  });

  it('switching search backends must not opt into the model or reuse a deep ranking', async () => {
    const query = 'rank fusion nomodelq';
    const input = { query, read: 0, force_refresh: true } as const;
    const context = { ...ctx, engines: verticalState.general.map(e => e.engine) };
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

describe.each(['garden herb tutorial', 'node import package tutorial'])('with %s alternatives', (alternative) => {
  it.each([3, 4, 5, 6])('keeps exact error matches ahead of other sites at limit %i', async (max_results) => {
    reranker = 'none';
    const query = 'ERR_MODULE_NOT_FOUND node import package';
    const docs = [1, 2, 3].map((i) => `https://docs.example/${i}`);
    verticalState.general = ['bing', 'brave'].map((engine) => entry(engine, [
      ...docs.map((url, i) => result(engine, url, `${query} ${i + 1}`)),
      ...[1, 2].map((i) => result(engine, `https://${engine}${i}.example/about`, `${alternative} ${i}`)),
    ]));

    const out = await new CoreSearchProvider().search({ query, max_results, force_refresh: true }, ctx);
    if (!out.ok) throw new Error('search failed');
    expect(out.data.results.slice(0, 3).map((r) => r.url)).toEqual(docs);
  });
});
