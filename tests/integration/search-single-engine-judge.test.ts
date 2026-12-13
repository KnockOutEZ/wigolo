import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchEngine, RawSearchResult } from '../../src/types.js';
import type { EngineEntry } from '../../src/search/core/engine-base.js';
import logits from '../fixtures/search/cross-encoder-logits.json';
import {
  ads, answerPools, controls, decoyPairs, namedSubjectPools, type Row,
} from '../fixtures/search/single-engine-pools.js';

// Why: with one engine answering, default ranking has no cross-engine agreement
// to tell an answer from a shopping page that repeats the question's generic
// words. The local cross-encoder judges those pools, replayed here from logits
// it really produced (cross-encoder-logits.json), so tests run without a model.

const verticalState: { general: EngineEntry[] } = { general: [] };
vi.mock('../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => { verticalState.general = []; },
}));

let reranker: 'none' | 'onnx' = 'onnx';
vi.mock('../../src/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/config.js')>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), reranker }) };
});

const recorded = logits as Record<string, Record<string, number>>;
const replay = vi.fn(async (query: string, candidates: { id: string; text: string }[]) =>
  candidates.map(({ id, text }) => {
    const score = recorded[query]?.[text];
    if (score === undefined) throw new Error(`no recorded logit for ${JSON.stringify([query, text])}; re-record the fixture`);
    return { id, score };
  }));
let providerFails = false;
const getRerankProvider = vi.fn(async () => {
  if (providerFails) throw new Error('Reranker model not downloaded');
  return { modelId: 'replay', rerank: replay };
});
vi.mock('../../src/providers/rerank-provider.js', () => ({ getRerankProvider }));

const floor = await import('../../src/search/core/score-floor.js');
const { CoreSearchProvider } = await import('../../src/search/core/core-provider.js');
const { _resetBreakersForTest } = await import('../../src/search/core/engine-base.js');
const { rerankModelFile } = await import('../../src/providers/rerank-cache.js');
const { getConfig } = await import('../../src/config.js');

const modelFile = rerankModelFile(getConfig().dataDir);
const installModel = () => {
  mkdirSync(dirname(modelFile), { recursive: true });
  writeFileSync(modelFile, 'weights');
};

function engine(name: string, rows: Row[]): SearchEngine {
  return {
    name,
    search: vi.fn(async (): Promise<RawSearchResult[]> =>
      rows.map(([url, title, snippet]) => ({ url, title, snippet, relevance_score: 1, engine: name }))),
  };
}

// One engine answers; the others time out or return nothing.
function singleEngine(rows: Row[]): EngineEntry[] {
  const down: SearchEngine = { name: 'duckduckgo', search: vi.fn(async () => { throw new Error('duckduckgo timed out'); }) };
  return [{ engine: engine('bing', rows) }, { engine: down }, { engine: engine('wikipedia', []) }];
}

const ctx = { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never };

async function search(query: string, rows: Row[], limit?: number, engines = singleEngine(rows)) {
  verticalState.general = engines;
  const out = await new CoreSearchProvider().search({ query, max_results: limit, category: 'general', force_refresh: true }, ctx);
  if (!out.ok) throw new Error(out.error_reason);
  return out.data;
}

// The same search with the model unavailable: today's model-free behaviour.
async function main(query: string, rows: Row[], limit?: number, engines?: EngineEntry[]) {
  const before = reranker;
  reranker = 'none';
  try {
    return await search(query, rows, limit, engines);
  } finally {
    reranker = before;
  }
}

const urls = (data: { results: Array<{ url: string }> }) => data.results.map(r => r.url);

beforeEach(() => {
  reranker = 'onnx';
  providerFails = false;
  installModel();
  replay.mockClear();
  getRerankProvider.mockClear();
  _resetBreakersForTest();
});
afterEach(() => rmSync(modelFile, { force: true }));

describe('named subjects in single-engine pools (#962)', () => {
  it.each(namedSubjectPools)('keeps only the page that carries the whole name for $id', async ({ query, rows, answer }) => {
    const before = urls(await main(query, rows, 3));
    const after = urls(await search(query, rows, 3));
    // Model-free ranking gives slots to pages that share only generic words.
    expect(before.filter(url => url !== rows[answer][0]).length).toBeGreaterThan(0);
    expect(after).toEqual([rows[answer][0]]);
  });

  it('recovers the Motavita answer that model-free ranking ranks below three shopping pages', async () => {
    const { query, rows, answer } = namedSubjectPools.find(p => p.id === 'motavita')!;
    expect(urls(await main(query, rows, 3))).not.toContain(rows[answer][0]);
    expect(urls(await search(query, rows, 3))).toContain(rows[answer][0]);
  });

  it.each(decoyPairs.filter(d => d.kind === 'generic'))(
    'keeps the answer and drops a page sharing only generic words: $decoy.1 for $query', async ({ query, answer, decoy }) => {
      for (const rows of [[decoy, answer], [answer, decoy]]) {
        expect(urls(await main(query, rows, 2))).toContain(decoy[0]);
        expect(urls(await search(query, rows, 2))).toEqual([answer[0]]);
      }
    });

  it.each(decoyPairs.filter(d => d.kind === 'named'))(
    'never moves a partial or split name ahead of model-free ranking: $decoy.1 for $query', async ({ query, answer, decoy }) => {
      for (const rows of [[decoy, answer], [answer, decoy]]) {
        for (const limit of [1, 2]) {
          const before = urls(await main(query, rows, limit));
          const after = urls(await search(query, rows, limit));
          // Only removals: every page kept is one model-free ranking already showed, in the same order.
          expect(after).toEqual(before.filter(url => after.includes(url)));
          if (before.includes(answer[0])) expect(after).toContain(answer[0]);
        }
      }
    });
});

describe('commercial pages in single-engine pools (#966)', () => {
  it('rejects the #848 harness shopping pages without losing an answer source', async () => {
    const spy = vi.spyOn(floor, 'applyScoreFloor');
    const counts = { answers: [0, 0], ads: [0, 0], decoys: [0, 0], total: { answers: 0, ads: 0, decoys: 0 } };
    async function admitted(run: typeof search, query: string, rows: Row[], targets: Row[], limit = rows.length) {
      spy.mockClear();
      await run(query, rows, limit);
      const { kept } = spy.mock.results[0].value as { kept: RawSearchResult[] };
      const wanted = new Set(targets.map(([url]) => url));
      return kept.filter(r => wanted.has(r.url)).length;
    }
    try {
      for (const { query, rows, target } of answerPools()) {
        counts.answers[0] += await admitted(main, query, rows, [rows[target]]);
        counts.answers[1] += await admitted(search, query, rows, [rows[target]]);
        counts.ads[0] += await admitted(main, query, [...rows, ...ads], ads);
        counts.ads[1] += await admitted(search, query, [...rows, ...ads], ads);
        counts.total.answers += 1;
        counts.total.ads += ads.length;
      }
      for (const { query, rows, limit, decoy } of controls) {
        counts.decoys[0] += await admitted(main, query, rows, [rows[decoy]], limit);
        counts.decoys[1] += await admitted(search, query, rows, [rows[decoy]], limit);
        counts.total.decoys += 1;
      }
    } finally {
      spy.mockRestore();
    }
    expect(counts.total).toEqual({ answers: 14, ads: 210, decoys: 35 });
    expect(counts.answers).toEqual([14, 14]);
    expect(counts.ads).toEqual([210, 0]);
    // The seven left are the error-code controls, which stay with the error-token damp.
    expect(counts.decoys).toEqual([32, 7]);
  });

  it('drops shopping pages that repeat generic words even when the engine ranks them first', async () => {
    const { query, rows, answer } = namedSubjectPools.find(p => p.id === 'yasir-naqvi')!;
    const before = urls(await main(query, rows));
    const after = urls(await search(query, rows));
    expect(before).toContain(rows[answer][0]);
    expect(before.filter(url => url.includes('rentals') || url.includes('homes') || url.includes('shop'))).not.toEqual([]);
    expect(after).toEqual([rows[answer][0]]);
  });
});

describe('when the check runs', () => {
  const { query, rows } = namedSubjectPools[0];

  it('leaves a pool several engines answered to model-free ranking, at no added cost', async () => {
    const engines = [{ engine: engine('bing', rows) }, { engine: engine('mojeek', rows.slice(0, 3)) }];
    const data = await search(query, rows, 3, engines);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(urls(data)).toEqual(urls(await main(query, rows, 3, engines)));
  });

  it('behaves as model-free ranking when the model is not on disk, without starting a download', async () => {
    rmSync(modelFile, { force: true });
    expect(urls(await search(query, rows, 3))).toEqual(urls(await main(query, rows, 3)));
    expect(getRerankProvider).not.toHaveBeenCalled();
  });

  it('behaves as model-free ranking when the reranker is switched off', async () => {
    reranker = 'none';
    const data = await search(query, rows, 3);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(urls(data)).not.toContain(rows[3][0]);
  });

  it('behaves as model-free ranking when the model fails to load', async () => {
    providerFails = true;
    expect(urls(await search(query, rows, 3))).toEqual(urls(await main(query, rows, 3)));
    expect(getRerankProvider).toHaveBeenCalled();
  });

  it('leaves error queries to the error-token damp, which already handles them', async () => {
    const pages: Row[] = [
      ['https://shop.example/deals', 'Best Buy deals', 'Save on electronics'],
      ['https://nodejs.org/api/esm.html', 'Fix ERR_MODULE_NOT_FOUND in node', 'Node import package resolution'],
    ];
    await search('ERR_MODULE_NOT_FOUND node import package', pages);
    expect(getRerankProvider).not.toHaveBeenCalled();
  });

  it('does not run for a fast search, which skips ranking work for latency', async () => {
    verticalState.general = singleEngine(rows);
    await new CoreSearchProvider().search({ query, max_results: 3, search_depth: 'fast', force_refresh: true }, ctx);
    expect(getRerankProvider).not.toHaveBeenCalled();
  });
});
