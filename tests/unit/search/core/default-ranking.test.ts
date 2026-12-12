import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchEngine, RawSearchResult } from '../../../../src/types.js';
import type { EngineEntry } from '../../../../src/search/core/engine-base.js';

// Why: two engines that serve results from the same upstream index are one
// opinion, not two. If both votes counted, a URL the shared index ranks second
// would beat an independent engine's first pick purely because the index was
// asked twice. Engines from different indexes agreeing is real corroboration
// and must still add up.

const verticalState: { general: EngineEntry[] } = { general: [] };
vi.mock('../../../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => { verticalState.general = []; },
}));

const { runV1Search } = await import('../../../../src/search/core/orchestrator.js');
const { _resetBreakersForTest } = await import('../../../../src/search/core/engine-base.js');
const { engineFamily } = await import('../../../../src/search/core/engine-families.js');

function result(engine: string, url: string): RawSearchResult {
  return { title: 'family fusion page', url, snippet: 'family fusion page', relevance_score: 1, engine };
}
function entry(name: string, urls: string[]): EngineEntry {
  const engine: SearchEngine = { name, search: vi.fn(async () => urls.map((u) => result(name, u))) };
  return { engine };
}

beforeEach(() => {
  verticalState.general = [];
  _resetBreakersForTest();
});

describe('engineFamily', () => {
  it('maps engines that serve the same index to one family', () => {
    expect(engineFamily('duckduckgo')).toBe(engineFamily('bing'));
    expect(engineFamily('bing_news')).toBe(engineFamily('bing'));
    expect(engineFamily('ddg-image')).toBe(engineFamily('bing'));
  });

  it('MUST-NOT-FIRE: independent indexes and unknown engines stay their own family', () => {
    expect(engineFamily('brave')).not.toBe(engineFamily('bing'));
    expect(engineFamily('wikipedia')).not.toBe(engineFamily('bing'));
    expect(engineFamily('mojeek')).not.toBe(engineFamily('bing'));
    expect(engineFamily('some-plugin')).toBe('some-plugin');
  });
});

describe('fusion counts a shared-index family as one vote', () => {
  it('two engines on one index agreeing on a URL do not lift it over a first-place pick', async () => {
    verticalState.general = [
      entry('bing', ['https://first.example/a', 'https://shared.example/x']),
      entry('duckduckgo', ['https://other.example/b', 'https://shared.example/x']),
    ];
    const out = await runV1Search({ query: 'family fusion page' });
    const urls = out.results.map((r) => r.url);
    expect(urls.indexOf('https://shared.example/x')).toBeGreaterThan(urls.indexOf('https://first.example/a'));
    expect(urls.indexOf('https://shared.example/x')).toBeGreaterThan(urls.indexOf('https://other.example/b'));
  });

  it('MUST-NOT-FIRE: engines on different indexes agreeing still add up and win', async () => {
    verticalState.general = [
      entry('bing', ['https://first.example/a', 'https://shared.example/x']),
      entry('wikipedia', ['https://other.example/b', 'https://shared.example/x']),
    ];
    const out = await runV1Search({ query: 'family fusion page' });
    expect(out.results[0].url).toBe('https://shared.example/x');
  });

  it('MUST-NOT-FIRE: a family vote keeps its best rank, not its worst', async () => {
    // bing ranks x third; duckduckgo ranks it first. The family vote is the
    // rank-1 contribution, so x beats bing's rank-2 pick. Keeping bing's
    // (first-seen) rank-3 vote instead would put x below it.
    verticalState.general = [
      entry('bing', ['https://a.example/1', 'https://b.example/2', 'https://shared.example/x']),
      entry('duckduckgo', ['https://shared.example/x', 'https://c.example/3']),
    ];
    const out = await runV1Search({ query: 'family fusion page' });
    const urls = out.results.map((r) => r.url);
    expect(urls.indexOf('https://shared.example/x')).toBeLessThan(urls.indexOf('https://b.example/2'));
    const x = out.results.find((r) => r.url === 'https://shared.example/x');
    expect(x?.evidence_score?.components.engine_consensus).toBe(2);
  });
});

describe('the lexical score reads the URL', () => {
  it('a result whose address names the query outranks one that does not, other signals equal', async () => {
    const page = (url: string): RawSearchResult => ({ title: 'Overview', url, snippet: 'project page', relevance_score: 1, engine: 'bing' });
    verticalState.general = [
      { engine: { name: 'bing', search: vi.fn(async () => [page('https://example.dev/home'), page('https://example.dev/sqlite-vec')]) } },
    ];
    const out = await runV1Search({ query: 'sqlite vec' });
    expect(out.results[0].url).toBe('https://example.dev/sqlite-vec');
    expect(out.results[0].evidence_score?.components.lexical_alignment).toBe(1);
  });
});

describe('the per-site cap runs before the orchestrator cuts its list', () => {
  it('a site that fills the first N slots does not push every other site past the cut', async () => {
    const page = (url: string): RawSearchResult => ({ title: 'cap page', url, snippet: new URL(url).hostname.split('.')[0], relevance_score: 1, engine: 'bing' });
    const urls = [...Array.from({ length: 8 }, (_, i) => `https://big.example/${i}`), 'https://small.example/a', 'https://other.example/b'];
    verticalState.general = [{ engine: { name: 'bing', search: vi.fn(async () => urls.map(page)) } }];
    const out = await runV1Search({ query: 'cap page', callerQueries: ['cap page small', 'cap page other'], maxResults: 5 });
    const got = out.results.map((r) => r.url);
    expect(got).toHaveLength(5);
    expect(got).toContain('https://small.example/a');
    expect(got).toContain('https://other.example/b');
    expect(got.filter((u) => u.startsWith('https://big.example/'))).toHaveLength(3);
  });

  it('MUST-NOT-FIRE: a single-site answer still fills the cut', async () => {
    const page = (url: string): RawSearchResult => ({ title: 'cap page', url, snippet: 'cap page', relevance_score: 1, engine: 'bing' });
    verticalState.general = [{ engine: { name: 'bing', search: vi.fn(async () => Array.from({ length: 8 }, (_, i) => page(`https://big.example/${i}`))) } }];
    const out = await runV1Search({ query: 'cap page', maxResults: 5 });
    expect(out.results.map((r) => r.url)).toEqual([0, 1, 2, 3, 4].map((i) => `https://big.example/${i}`));
  });
});

describe('the per-site cap runs after the relevance threshold', () => {
  it('results the threshold removes do not take slots from a qualifying result', async () => {
    const { resetConfig } = await import('../../../../src/config.js');
    const prev = process.env.WIGOLO_RELEVANCE_THRESHOLD;
    process.env.WIGOLO_RELEVANCE_THRESHOLD = '0.6';
    resetConfig();
    try {
      const page = (url: string, title: string): RawSearchResult => ({ title, url, snippet: title, relevance_score: 1, engine: 'bing' });
      verticalState.general = [{ engine: { name: 'bing', search: vi.fn(async () => [
        page('https://big.example/1', 'threshold cap page'),
        page('https://big.example/2', 'threshold cap page'),
        page('https://big.example/3', 'threshold cap page'),
        page('https://small.example/1', 'unrelated'),
        page('https://small.example/2', 'unrelated'),
        page('https://small.example/3', 'unrelated'),
      ]) } }];
      const out = await runV1Search({ query: 'threshold cap page', callerQueries: ['unrelated'], maxResults: 3 });
      expect(out.results.map((r) => r.url)).toEqual(['https://big.example/1', 'https://big.example/2', 'https://big.example/3']);
    } finally {
      if (prev === undefined) delete process.env.WIGOLO_RELEVANCE_THRESHOLD;
      else process.env.WIGOLO_RELEVANCE_THRESHOLD = prev;
      resetConfig();
    }
  });
});

it('keeps separate votes, text-only scores and the original cut for non-default searches', async () => {
  const urls = ['https://a.test/1', 'https://a.test/2', 'https://a.test/3', 'https://b.test/bonus'];
  verticalState.general = [entry('bing', urls), entry('duckduckgo', ['https://c.test/1', urls[1]])];
  const { results } = await runV1Search({ query: 'family fusion page bonus', defaultRanking: false });
  expect(results[0].url).toBe(urls[1]);
  expect(results.find((r) => r.url === urls[3])?.evidence_score?.components.lexical_alignment).toBe(0.75);
  verticalState.general = [entry('bing', urls)];
  const cut = await runV1Search({ query: 'family fusion page', maxResults: 3, defaultRanking: false });
  expect(cut.results.map((r) => r.url)).toEqual(urls.slice(0, 3));
});
