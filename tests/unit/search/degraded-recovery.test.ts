// Degraded-dispatch recovery wave and opt-in engines.
//
// WHY: when the PRIMARY dispatch wave leaves the pool degraded below a floor
// (healthy engines < half the roster), the orchestrator runs ONE recovery wave
// that retries primary engines whose breaker was open (skipped) — recovery
// happens WITHIN the burst instead of waiting out the full cooldown.
//
// Opt-in engines (an engine that refuses most keyless calls) must never join
// a default search: not in the primary wave and not in any retry wave. The
// unhealthy pool is exactly when they used to be pulled in, and exactly when
// they waste the most time. Naming one in search_engines still dispatches it.
// Deterministic — scripted engine mocks, no live network.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../../src/types.js';
import type { EngineEntry } from '../../../src/search/core/engine-base.js';

const verticalState: {
  general: EngineEntry[];
  news: EngineEntry[];
  code: EngineEntry[];
  docs: EngineEntry[];
  papers: EngineEntry[];
  images: EngineEntry[];
} = { general: [], news: [], code: [], docs: [], papers: [], images: [] };

vi.mock('../../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => {
    verticalState.general = [];
  },
}));
vi.mock('../../../src/search/core/verticals/news.js', () => ({
  getNewsEngines: () => verticalState.news,
  _resetNewsEnginesForTest: () => {
    verticalState.news = [];
  },
}));
vi.mock('../../../src/search/core/verticals/code.js', () => ({
  getCodeEngines: () => verticalState.code,
  _resetCodeEnginesForTest: () => {
    verticalState.code = [];
  },
}));
vi.mock('../../../src/search/core/verticals/docs.js', () => ({
  getDocsEngines: () => verticalState.docs,
  _resetDocsEnginesForTest: () => {
    verticalState.docs = [];
  },
}));
vi.mock('../../../src/search/core/verticals/papers.js', () => ({
  getPapersEngines: () => verticalState.papers,
  _resetPapersEnginesForTest: () => {
    verticalState.papers = [];
  },
}));
vi.mock('../../../src/search/core/verticals/images.js', () => ({
  getImageEngines: () => verticalState.images,
  _resetImageEnginesForTest: () => {
    verticalState.images = [];
  },
}));

const { runV1Search } = await import('../../../src/search/core/orchestrator.js');
const { _resetBreakersForTest, BreakerOpenError } = await import('../../../src/search/core/engine-base.js');

function makeResult(engineName: string, url: string): RawSearchResult {
  return { title: `T ${url}`, url, snippet: 'S', relevance_score: 1, engine: engineName };
}

function healthyEntry(name: string, results: RawSearchResult[], extra: Partial<EngineEntry> = {}): EngineEntry {
  return {
    engine: { name, search: vi.fn(async (_q: string, _o?: SearchEngineOptions) => results) },
    quality: 'medium',
    ...extra,
  };
}

function emptyEntry(name: string, extra: Partial<EngineEntry> = {}): EngineEntry {
  return {
    engine: { name, search: vi.fn(async () => []) },
    quality: 'medium',
    ...extra,
  };
}

function optInEntry(name: string, results: RawSearchResult[]): EngineEntry {
  const spy = vi.fn(async (_q: string, _o?: SearchEngineOptions) => results);
  return { engine: { name, search: spy }, quality: 'low', secondary: true, optIn: true };
}

// Breaker open on the first (primary) call, healthy on the retry.
function trippedThenHealthyEntry(name: string, results: RawSearchResult[]): EngineEntry {
  const search = vi
    .fn(async (_q: string, _o?: SearchEngineOptions) => results)
    .mockRejectedValueOnce(new BreakerOpenError(name, 1000));
  return { engine: { name, search }, quality: 'medium' };
}

describe('degraded-dispatch recovery wave', () => {
  beforeEach(() => {
    verticalState.general = [];
    verticalState.news = [];
    _resetBreakersForTest();
  });

  it('does NOT dispatch an opt-in engine in the primary wave when the pool is healthy', async () => {
    // NEGATIVE / must-not-fire: a healthy pool (>= half the roster returning
    // results) must never trigger recovery, and the opt-in engine's search()
    // is never called.
    const bing = healthyEntry('bing', [
      makeResult('bing', 'https://a.com/1'),
      makeResult('bing', 'https://a.com/2'),
    ]);
    const ddg = healthyEntry('ddg', [
      makeResult('ddg', 'https://b.com/1'),
      makeResult('ddg', 'https://b.com/2'),
    ]);
    const probe = optInEntry('mojeek', [makeResult('mojeek', 'https://probe.com/1')]);
    verticalState.general = [bing, ddg, probe];

    const out = await runV1Search({ query: 'healthy query', maxResults: 10 });

    expect(bing.engine.search).toHaveBeenCalled();
    expect(ddg.engine.search).toHaveBeenCalled();
    // Opt-in engine must stay dark on a healthy pool.
    expect(probe.engine.search).not.toHaveBeenCalled();
    // Its URL must NOT appear in the results.
    expect(out.results.some((r) => r.url === 'https://probe.com/1')).toBe(false);
  });

  it('never dispatches an opt-in engine when the primary pool degrades below floor', async () => {
    // The pool is starved: only ONE of three primary engines returns results
    // (healthy=1/3 < half). The opt-in engine must stay dark anyway.
    const bing = healthyEntry('bing', [makeResult('bing', 'https://only.com/1')]);
    const ddgEmpty = emptyEntry('ddg');
    const wikiEmpty = emptyEntry('wikipedia');
    const mojeek = optInEntry('mojeek', [makeResult('mojeek', 'https://mojeek.com/1')]);
    const marginalia = optInEntry('marginalia', [makeResult('marginalia', 'https://marg.com/1')]);
    verticalState.general = [bing, ddgEmpty, wikiEmpty, mojeek, marginalia];

    const out = await runV1Search({ query: 'starved query', maxResults: 10 });

    expect(out.pool_degraded?.reasons).toContain('pool_collapsed');
    expect(mojeek.engine.search).not.toHaveBeenCalled();
    expect(marginalia.engine.search).not.toHaveBeenCalled();
    expect(out.outcomes.map((o) => o.engine)).not.toContain('mojeek');
    expect(out.outcomes.map((o) => o.engine)).not.toContain('marginalia');
  });

  it('recovers a collapsed pool within the burst by retrying a breaker-skipped engine, not an opt-in one', async () => {
    // Primary: bing healthy, ddg skipped (breaker open), wikipedia empty —
    // 1 of 3 healthy, below the floor. The recovery wave retries ddg only.
    const bing = healthyEntry('bing', [makeResult('bing', 'https://one.com/1')]);
    const ddg = trippedThenHealthyEntry('ddg', [makeResult('ddg', 'https://two.com/1')]);
    const wikiEmpty = emptyEntry('wikipedia');
    const mojeek = optInEntry('mojeek', [makeResult('mojeek', 'https://mojeek.com/1')]);
    verticalState.general = [bing, ddg, wikiEmpty, mojeek];

    const out = await runV1Search({ query: 'burst recovery', maxResults: 10 });

    expect(ddg.engine.search).toHaveBeenCalledTimes(2);
    expect(mojeek.engine.search).not.toHaveBeenCalled();
    expect(out.pool_degraded?.reasons).toContain('degraded_recovery');
    expect(out.results.some((r) => r.url === 'https://two.com/1')).toBe(true);
  });

  it('never dispatches an opt-in engine in the domain backfill wave', async () => {
    // A site-scoped primary wave that falls short of max_results runs a
    // broad backfill wave; it must reuse the default roster only.
    const bing = healthyEntry('bing', [makeResult('bing', 'https://docs.example.com/1')]);
    const mojeek = optInEntry('mojeek', [makeResult('mojeek', 'https://docs.example.com/2')]);
    verticalState.general = [bing, mojeek];

    await runV1Search({ query: 'backfill query', maxResults: 10, includeDomains: ['docs.example.com'] });

    expect(bing.engine.search).toHaveBeenCalledTimes(2);
    expect(mojeek.engine.search).not.toHaveBeenCalled();
  });

  it('never dispatches an opt-in general engine in the starvation backfill or the general fallback', async () => {
    const mojeek = optInEntry('mojeek', [makeResult('mojeek', 'https://mojeek.com/1')]);
    const ddg = healthyEntry('ddg', [makeResult('ddg', 'https://general.com/1')]);
    verticalState.general = [ddg, mojeek];

    // Starved news vertical (1 result < floor) backfills from general.
    verticalState.news = [healthyEntry('hn', [makeResult('hn', 'https://news.com/1')])];
    const starved = await runV1Search({ query: 'starved news query', category: 'news', maxResults: 10 });
    expect(starved.pool_degraded?.reasons).toContain('starvation_redispatch');

    // Empty news vertical falls back to a general search.
    verticalState.news = [emptyEntry('hn')];
    const fallback = await runV1Search({ query: 'empty news query', category: 'news', maxResults: 10 });
    expect(fallback.vertical).toBe('general');

    expect(ddg.engine.search).toHaveBeenCalledTimes(2);
    expect(mojeek.engine.search).not.toHaveBeenCalled();
  });

  it('dispatches an opt-in engine named in search_engines, including in the starvation backfill', async () => {
    const mojeek = optInEntry('mojeek', [makeResult('mojeek', 'https://mojeek.com/1')]);
    const marginalia = optInEntry('marginalia', [makeResult('marginalia', 'https://marg.com/1')]);
    verticalState.general = [healthyEntry('bing', []), mojeek, marginalia];

    const general = await runV1Search({ query: 'named query', engineFilter: ['marginalia'] });
    expect(marginalia.engine.search).toHaveBeenCalledOnce();
    expect(general.enginesUsed).toEqual(['marginalia']);

    verticalState.news = [healthyEntry('hn', [makeResult('hn', 'https://news.com/1')])];
    await runV1Search({ query: 'named news query', category: 'news', engineFilter: ['hn', 'mojeek'] });
    expect(mojeek.engine.search).toHaveBeenCalledOnce();
  });

  it('degraded pool with a weak zero-lexical top is NOT normalised to 1.0 (gate d), recall preserved', async () => {
    // Gate (d) at the orchestrator seam: a degraded pool (1 of 3 healthy) whose
    // lone survivor returns a zero-lexical result must NOT have that result
    // stretched to relevance_score 1.0 by max-normalisation — that is the
    // live-incident ~1.0 mechanism. The orchestrator still RETURNS the result
    // (recall preserved here); the downstream core-provider floor is what
    // empties a purely-zero-lexical degraded pool. Proves the guard damps the
    // score without dropping recall at this layer.
    const survivor = healthyEntry('bing', [
      makeResult('bing', 'https://junk.example/jp'),
    ]);
    const ddgEmpty = emptyEntry('ddg');
    const wikiEmpty = emptyEntry('wikipedia');
    verticalState.general = [survivor, ddgEmpty, wikiEmpty];

    // Query shares NO token with the result's synthetic title/snippet.
    const out = await runV1Search({ query: 'kubernetes ingress controller', maxResults: 10 });
    const junk = out.results.find((r) => r.url === 'https://junk.example/jp');
    expect(junk).toBeDefined();
    // Not manufactured into a 1.0 evidence score on the degraded pool.
    expect(junk!.relevance_score).toBeLessThan(1);
  });

  it('surfaces thin_pool (advisory) when only 2 engines contribute but the pool has NOT collapsed', async () => {
    // WHY: from a datacenter IP several engines are reachable but return zero
    // for a given query, so the pool honestly thins to 1–2 CONTRIBUTING engines
    // WITHOUT falling below the collapse floor. RRF then runs with weak cross-
    // engine voting, which is exactly the band where a single-engine off-topic
    // hit can survive (the reproduced runtime.tv leak). The advisory `thin_pool`
    // reason tells the caller/agent the results came from a thinned pool. Here 2
    // of 5 primary engines contribute (healthy=2 == floor ceil(5/2)=3? no:
    // ceil(5/2)=3, so 2 < 3 would be COLLAPSE) — so we dispatch 4 to keep the
    // floor at 2 and have exactly 2 contributors: floor ceil(4/2)=2, healthy=2,
    // NOT < floor, so not collapsed; healthy <= THIN_POOL_MAX_CONTRIBUTORS(2).
    const bing = healthyEntry('bing', [makeResult('bing', 'https://a.com/1')]);
    const ddg = healthyEntry('ddg', [makeResult('ddg', 'https://b.com/1')]);
    const wikiEmpty = emptyEntry('wikipedia');
    const margEmpty = emptyEntry('marginalia');
    verticalState.general = [bing, ddg, wikiEmpty, margEmpty];

    const out = await runV1Search({ query: 'thin pool query', maxResults: 10 });

    expect(out.pool_degraded?.degraded).toBe(true);
    expect(out.pool_degraded?.reasons).toContain('thin_pool');
    // Must NOT be mislabelled as a collapse — that reason engages the
    // downstream junk-floor emptying gate and must stay reserved for a real
    // collapse.
    expect(out.pool_degraded?.reasons).not.toContain('pool_collapsed');
  });

  it('does NOT surface thin_pool when a healthy pool has one routinely-empty engine (7 of 8 healthy)', async () => {
    // NEGATIVE / must-not-fire: a single routinely-empty engine (Wikipedia
    // returning 0 for a multi-word query) leaves 7 of 8 contributing — an
    // excellent pool. The old `< dispatched` trigger wrongly flagged this on
    // almost every real query; the absolute-contributor threshold must not.
    const entries: EngineEntry[] = [];
    for (let i = 0; i < 7; i++) {
      entries.push(healthyEntry(`e${i}`, [makeResult(`e${i}`, `https://ok${i}.com/1`)]));
    }
    entries.push(emptyEntry('wikipedia'));
    verticalState.general = entries;

    const out = await runV1Search({ query: 'healthy pool one empty engine', maxResults: 10 });

    // 7 contributors is far above the thin threshold: no degraded object, no
    // thin_pool reason.
    expect(out.pool_degraded).toBeUndefined();
  });

  it('does NOT surface thin_pool for a fully-healthy small roster (≤2 engines, all contributing)', async () => {
    // NEGATIVE / must-not-fire for condition (b): a vertical whose entire
    // roster is 2 engines and BOTH return results is at its normal state, not a
    // degradation — even though the absolute contributor count (2) is at the
    // thin threshold. The "some engine dropped out" (`< dispatched`) half of the
    // predicate excludes it. Guards against flagging a small-but-healthy pool.
    const a = healthyEntry('bing', [makeResult('bing', 'https://a.com/1')]);
    const b = healthyEntry('ddg', [makeResult('ddg', 'https://b.com/1')]);
    verticalState.general = [a, b];

    const out = await runV1Search({ query: 'small healthy roster', maxResults: 10 });

    expect(out.pool_degraded).toBeUndefined();
  });

  it('does NOT surface thin_pool when every dispatched engine contributes results', async () => {
    // NEGATIVE / must-not-fire: a fully healthy pool (all dispatched engines
    // returned >= 1 result) is not thin, so no advisory reason and no
    // pool_degraded object at all.
    const bing = healthyEntry('bing', [makeResult('bing', 'https://a.com/1')]);
    const ddg = healthyEntry('ddg', [makeResult('ddg', 'https://b.com/1')]);
    const wiki = healthyEntry('wikipedia', [makeResult('wikipedia', 'https://c.com/1')]);
    verticalState.general = [bing, ddg, wiki];

    const out = await runV1Search({ query: 'fully healthy query', maxResults: 10 });

    expect(out.pool_degraded).toBeUndefined();
  });

  it('a collapsed pool surfaces pool_collapsed and NOT thin_pool (gates stay distinct)', async () => {
    // NEGATIVE for the thin gate: when the pool truly collapses (1 of 3 healthy,
    // below floor), the reason is pool_collapsed — the thin advisory must NOT
    // also fire, so the two bands never blur.
    const bing = healthyEntry('bing', [makeResult('bing', 'https://only.com/1')]);
    const ddgEmpty = emptyEntry('ddg');
    const wikiEmpty = emptyEntry('wikipedia');
    verticalState.general = [bing, ddgEmpty, wikiEmpty];

    const out = await runV1Search({ query: 'kubernetes ingress controller', maxResults: 10 });

    expect(out.pool_degraded?.reasons).toContain('pool_collapsed');
    expect(out.pool_degraded?.reasons).not.toContain('thin_pool');
  });

  it('does NOT re-dispatch good results away when the primary pool is healthy but thin on count', async () => {
    // NEGATIVE: two of two primary engines return results (healthy = 2/2 =
    // 100%). Even though max_results is high, the pool is NOT degraded, so no
    // recovery wave — the opt-in engine stays dark and the good results stand.
    const bing = healthyEntry('bing', [makeResult('bing', 'https://good.com/1')]);
    const ddg = healthyEntry('ddg', [makeResult('ddg', 'https://good.com/2')]);
    const probe = optInEntry('mojeek', [makeResult('mojeek', 'https://noise.com/1')]);
    verticalState.general = [bing, ddg, probe];

    const out = await runV1Search({ query: 'healthy thin query', maxResults: 10 });

    expect(probe.engine.search).not.toHaveBeenCalled();
    expect(out.results.some((r) => r.url === 'https://good.com/1')).toBe(true);
    expect(out.results.some((r) => r.url === 'https://good.com/2')).toBe(true);
    expect(out.results.some((r) => r.url === 'https://noise.com/1')).toBe(false);
  });
});
