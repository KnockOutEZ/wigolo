import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchEngine, RawSearchResult } from '../../src/types.js';
import type { EngineEntry } from '../../src/search/core/engine-base.js';
import logits from '../fixtures/search/cross-encoder-logits.json';
import {
  ads, answerPools, controls, decoyPairs, namedSubjectPools, retailPool, reviewProbes, type Row,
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
const { rerankModelFiles } = await import('../../src/providers/rerank-cache.js');
const { _resetSingleEngineJudgeForTest, REJECT_LOGIT, removalCandidate, judgeableQuery, listingIntent } = await import('../../src/search/core/single-engine-judge.js');
const { rerankInputText } = await import('../../src/search/core/rerank-fold.js');
const { getConfig } = await import('../../src/config.js');

const modelFiles = rerankModelFiles(getConfig().dataDir);
const installModel = (files = modelFiles) => {
  for (const file of files) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'weights');
  }
};
const removeModel = () => { for (const file of modelFiles) rmSync(file, { force: true }); };
const logitOf = (query: string, [url, title, snippet]: Row) => recorded[query][rerankInputText(title, snippet, url)];
const commercial = ([url, title, snippet]: Row) => removalCandidate({ url, title, snippet });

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
  _resetSingleEngineJudgeForTest();
  installModel();
  replay.mockClear();
  getRerankProvider.mockClear();
  _resetBreakersForTest();
});
afterEach(removeModel);

// The only pages the check may remove: a retail URL the model rejects, on a host
// that does not carry a query word. Every other page stays where model-free ranking puts it.
const removable = (query: string, row: Row) => commercial(row) && logitOf(query, row) < REJECT_LOGIT;
async function expectMainMinusRemovable(query: string, rows: Row[], limit?: number) {
  const gone = rows.filter(row => removable(query, row)).map(([url]) => url);
  const after = urls(await search(query, rows, limit));
  expect(after.filter(url => gone.includes(url))).toEqual([]);
  expect(after.filter(url => !gone.includes(url))).toEqual(
    urls(await main(query, rows, rows.length)).filter(url => !gone.includes(url)).slice(0, after.length));
  return after;
}

describe('named subjects in single-engine pools (#962)', () => {
  it.each(namedSubjectPools)('removes only rejected candidates and keeps the full-name answer in $id', async ({ query, rows, answer }) => {
    for (const limit of [3, rows.length]) {
      const before = urls(await main(query, rows, limit));
      const after = await expectMainMinusRemovable(query, rows, limit);
      if (before.includes(rows[answer][0])) expect(after).toContain(rows[answer][0]);
    }
  });

  it('recovers the Motavita answer at limit 3, which model-free ranking ranks below hotels, jobs and tours pages', async () => {
    const { query, rows, answer } = namedSubjectPools.find(p => p.id === 'motavita')!;
    expect(urls(await main(query, rows, 3))).not.toContain(rows[answer][0]);
    // The tours page scores -0.77, above the cut, so it stays beside the answer.
    expect(urls(await search(query, rows, 3))).toEqual([rows[2][0], rows[answer][0]]);
  });

  it('drops the Yasir Naqvi pool\'s rentals, homes, shop and flights pages and keeps the full-name answer', async () => {
    const { query, rows, answer } = namedSubjectPools.find(p => p.id === 'yasir-naqvi')!;
    const listings = rows.slice(0, 4).map(([url]) => url);
    expect(rows.filter(row => commercial(row)).map(([url]) => url)).toEqual(listings);
    expect(urls(await main(query, rows, rows.length))).toEqual(expect.arrayContaining(listings));
    const after = urls(await search(query, rows, rows.length));
    expect(after.filter(url => listings.includes(url))).toEqual([]);
    expect(after).toContain(rows[answer][0]);
  });

  // The same hotels page is the answer to a hotel query and off-topic for a history question.
  it('keeps a hotels-host page for a hotel query and removes it for the Motavita question', async () => {
    const motavita = namedSubjectPools.find(p => p.id === 'motavita')!;
    const hotel = motavita.rows[0];
    const hotelRows: Row[] = [
      hotel,
      ['https://www.guide.example/where-to-stay-boyaca', 'Where to stay in Boyacá, Colombia: hotels', 'Hotels in Villa de Leyva, Tunja and Paipa.'],
      motavita.rows[3],
    ];
    const hotelQuery = 'hotels in boyacá colombia';
    expect(urls(await search(hotelQuery, hotelRows))).toEqual(urls(await main(hotelQuery, hotelRows)));
    expect(urls(await search(hotelQuery, hotelRows))).toContain(hotel[0]);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(urls(await main(motavita.query, motavita.rows, motavita.rows.length))).toContain(hotel[0]);
    expect(urls(await search(motavita.query, motavita.rows, motavita.rows.length))).not.toContain(hotel[0]);
  });

  it.each(decoyPairs.filter(d => d.kind === 'generic' && commercial(d.decoy)))(
    'keeps the answer and drops a shopping page sharing only generic words: $decoy.1 for $query', async ({ query, answer, decoy }) => {
      for (const rows of [[decoy, answer], [answer, decoy]]) {
        expect(urls(await main(query, rows, 2))).toContain(decoy[0]);
        expect(urls(await search(query, rows, 2))).toEqual([answer[0]]);
      }
    });

  // A page without commercial evidence stays where model-free ranking puts it,
  // however low the model scores it: forum threads score just as low.
  it.each(decoyPairs.filter(d => d.kind === 'generic' && !commercial(d.decoy)))(
    'leaves a generic-word page without commercial evidence to model-free ranking: $decoy.1 for $query', async ({ query, answer, decoy }) => {
      for (const rows of [[decoy, answer], [answer, decoy]]) {
        for (const limit of [1, 2]) expect(urls(await search(query, rows, limit))).toEqual(urls(await main(query, rows, limit)));
        // #962 does not need these removed: the named answer already leads.
        expect(urls(await search(query, rows, 1))).toEqual([answer[0]]);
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
    // The one left, "Berrien Springs homes for sale" (logit -1.44), names the question's subject.
    expect(counts.ads).toEqual([210, 1]);
    // Left: the seven error-code controls, which stay with the error-token damp, and the 24
    // "Windows installation services for your home" controls (home.example/services, no
    // snippet), which show no commercial evidence. Removed: the four shop.example pages.
    expect(counts.decoys).toEqual([32, 31]);
  });

  it('removes retail search, product and marketplace pages that share only generic words, keeping both answers', async () => {
    const { query, rows, retail } = retailPool;
    for (const ordered of [rows, [...rows].reverse()]) {
      const before = urls(await main(query, ordered, ordered.length));
      const after = await expectMainMinusRemovable(query, ordered, ordered.length);
      expect(before.filter(url => retail.includes(url))).toHaveLength(3);
      expect(after.filter(url => retail.includes(url))).toEqual([]);
      expect(after).toEqual(before.filter(url => !retail.includes(url)));
      expect(after).toHaveLength(2);
    }
  });
});

describe('review probes: canonical docs, downloads and forums stay as model-free ranking returns them', () => {
  it.each(reviewProbes)('$id', async ({ query, rows, removed = [] }) => {
    for (const limit of [rows.length, 5, undefined]) {
      const before = urls(await main(query, rows, limit));
      if (limit) expect(before).toHaveLength(Math.min(rows.length, limit));
      expect(urls(await search(query, rows, limit))).toEqual(before.filter(url => !removed.includes(url)));
    }
  });

  it('keeps forum, issue and listing pages the model scores below the cut', async () => {
    for (const id of [
      'fan-after-update-threads', 'keyboard-subreddit', 'ingress-issue', 'steam-deck-price-thread', 'rtx-upgrade-threads',
      'steam-refund-thread', 'europe-flights-thread', 'rust-job-listings', 'austin-house-listings', 'brooklyn-rental-listings',
    ]) {
      const { query, rows, removed = [] } = reviewProbes.find(p => p.id === id)!;
      const low = rows.filter(row => logitOf(query, row) < REJECT_LOGIT && !removed.includes(row[0]));
      expect(low.length, id).toBeGreaterThan(0);
      const kept = urls(await search(query, rows, rows.length));
      for (const [url] of low) expect(kept, url).toContain(url);
    }
  });

  it('holds each review row back for a stated reason: no commercial evidence, a discussion page, or a listing query', async () => {
    const listing = ['europe-flights-thread', 'rust-job-listings', 'austin-house-listings', 'brooklyn-rental-listings'];
    for (const { id, query, rows, removed = [] } of reviewProbes) {
      const candidates = rows.filter(row => commercial(row)).map(([url]) => url);
      if (listing.includes(id)) {
        expect(judgeableQuery([query]), id).toBe(false);
        expect(listingIntent(query), id).toBe(true);
      } else {
        expect(candidates, id).toEqual(removed);
      }
    }
    getRerankProvider.mockClear();
    for (const id of listing) {
      const { query, rows } = reviewProbes.find(p => p.id === id)!;
      await search(query, rows);
    }
    expect(getRerankProvider).not.toHaveBeenCalled();
  });

  it('removes the store search page the model rejects beside the community it keeps', async () => {
    const { query, rows, removed } = reviewProbes.find(p => p.id === 'keyboard-subreddit')!;
    expect(urls(await main(query, rows))).toContain(removed![0]);
    expect(urls(await search(query, rows))).not.toContain(removed![0]);
  });

  it('keeps the docs page although the model scores it as low as a shopping page, because its host names the subject', async () => {
    const { query, rows } = reviewProbes.find(p => p.id === 'requests-timeout')!;
    expect(logitOf(query, rows[1])).toBeLessThan(-9);
    expect(urls(await search(query, rows))).toContain(rows[1][0]);
  });

  it('skips non-English queries without calling the model', async () => {
    for (const id of ['node-download-es', 'python-install-fr']) {
      const { query, rows } = reviewProbes.find(p => p.id === id)!;
      await search(query, rows);
    }
    expect(getRerankProvider).not.toHaveBeenCalled();
  });
});

describe('when the check runs', () => {
  const { query, rows } = retailPool;

  it('changes this pool when it runs, so the cases below that equal model-free ranking show the check was skipped', async () => {
    expect(urls(await search(query, rows, 3))).not.toEqual(urls(await main(query, rows, 3)));
  });

  it('leaves a pool several engines answered to model-free ranking, at no added cost', async () => {
    const engines = [{ engine: engine('bing', rows) }, { engine: engine('mojeek', rows.slice(0, 3)) }];
    const data = await search(query, rows, 3, engines);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(urls(data)).toEqual(urls(await main(query, rows, 3, engines)));
  });

  it('behaves as model-free ranking when any model file is missing, without starting a download', async () => {
    for (const missing of modelFiles) {
      removeModel();
      installModel(modelFiles.filter(f => f !== missing));
      expect(urls(await search(query, rows, 3))).toEqual(urls(await main(query, rows, 3)));
    }
    expect(getRerankProvider).not.toHaveBeenCalled();
  });

  it('loads the model from local files only', async () => {
    await search(query, rows, 3);
    expect(getRerankProvider).toHaveBeenCalledWith({ localOnly: true });
  });

  it('behaves as model-free ranking when the reranker is switched off', async () => {
    reranker = 'none';
    const data = await search(query, rows, 3);
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(urls(data)).toEqual(urls(await main(query, rows, 3)));
  });

  it('behaves as model-free ranking when the model fails to load, and does not retry it on later searches', async () => {
    providerFails = true;
    expect(urls(await search(query, rows, 3))).toEqual(urls(await main(query, rows, 3)));
    expect(getRerankProvider).toHaveBeenCalledTimes(1);
    providerFails = false;
    await search(query, rows, 3);
    expect(getRerankProvider).toHaveBeenCalledTimes(1);
  });

  it('leaves an array of phrasings to model-free ranking', async () => {
    verticalState.general = singleEngine(rows);
    await new CoreSearchProvider().search({ query: [query, 'cloud backup encryption'], max_results: 3, force_refresh: true }, ctx);
    expect(getRerankProvider).not.toHaveBeenCalled();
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
