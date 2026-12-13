import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  RawSearchResult,
  SearchEngine,
  SearchEngineOptions,
  SearchInput,
} from '../../src/types.js';
import type { EngineEntry } from '../../src/search/core/engine-base.js';
import type { SearchContext } from '../../src/providers/search-provider.js';

// S11c integration test at the CoreSearchProvider boundary.
//
// Memory `feedback_slice_brief_integration_surface` requires a tool-boundary
// integration test for every behavioural change. This file proves that:
//
//   1. tier-based RRF weighting is observable in the final search response,
//   2. cross-engine canonical URL dedup is observable in the final response,
//   3. a sparse first result runs no second search.
//
// Mocks live at the vertical-engine layer so we exercise the full orchestrator
// pipeline (intent → engines → RRF → dedup → rerank → response shape) without
// hitting real HTTP.

type EngineQualityTier = 'high' | 'medium' | 'low';

const verticalState: { general: EngineEntry[] } = { general: [] };

vi.mock('../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => {
    verticalState.general = [];
  },
}));
vi.mock('../../src/search/core/verticals/news.js', () => ({
  getNewsEngines: () => [],
  _resetNewsEnginesForTest: () => {},
}));
vi.mock('../../src/search/core/verticals/code.js', () => ({
  getCodeEngines: () => [],
  _resetCodeEnginesForTest: () => {},
}));
vi.mock('../../src/search/core/verticals/docs.js', () => ({
  getDocsEngines: () => [],
  _resetDocsEnginesForTest: () => {},
}));
vi.mock('../../src/search/core/verticals/papers.js', () => ({
  getPapersEngines: () => [],
  _resetPapersEnginesForTest: () => {},
}));

const { CoreSearchProvider } = await import('../../src/search/core/core-provider.js');
const { initDatabase, closeDatabase } = await import('../../src/cache/db.js');

function makeResult(
  engineName: string,
  url: string,
  title = url,
  snippet = `snippet for ${url}`,
): RawSearchResult {
  return {
    title,
    url,
    snippet,
    relevance_score: 1,
    engine: engineName,
  };
}

function makeEntry(
  name: string,
  results: RawSearchResult[],
  extra: { quality?: EngineQualityTier; weight?: number } = {},
): EngineEntry & { quality?: EngineQualityTier } {
  const engine: SearchEngine = {
    name,
    search: vi.fn(async (_q: string, _opts?: SearchEngineOptions) => results),
  };
  return {
    engine,
    ...(extra.weight !== undefined ? { weight: extra.weight } : {}),
    ...(extra.quality !== undefined ? { quality: extra.quality } : {}),
  };
}

function mockCtx(): SearchContext {
  return {};
}

describe('S11c integration — tool-boundary observable behaviour', () => {
  beforeEach(() => {
    initDatabase(':memory:');
    verticalState.general = [];
  });
  afterEach(() => {
    closeDatabase();
  });

  describe('tier-based RRF weights visible end-to-end', () => {
    it('the high-tier engine result outranks the low-tier engine result in the search response', async () => {
      verticalState.general = [
        makeEntry(
          'low',
          [makeResult('low', 'https://low.test/x', 'low title', 'arbitrary body')],
          { quality: 'low' },
        ),
        makeEntry(
          'high',
          [makeResult('high', 'https://high.test/x', 'high title', 'arbitrary body')],
          { quality: 'high' },
        ),
      ];

      const input: SearchInput = {
        query: 'opaque generic query no lexical signal',
        include_content: false,
      };
      const provider = new CoreSearchProvider();
      const result = await provider.search(input, mockCtx());
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const urls = result.data.results.map((r) => r.url);
      const highIdx = urls.indexOf('https://high.test/x');
      const lowIdx = urls.indexOf('https://low.test/x');
      expect(highIdx).toBeGreaterThanOrEqual(0);
      expect(lowIdx).toBeGreaterThanOrEqual(0);
      expect(highIdx).toBeLessThan(lowIdx);
    });
  });

  describe('a sparse first result runs no second search', () => {
    it('returns what the one dispatch found instead of searching again with an expanded query', async () => {
      // One result for an acronym query used to start a second full search
      // with the acronym spelled out. That search cost a second engine wait.
      const engine: SearchEngine = {
        name: 'mock',
        search: vi.fn(async () => [makeResult('mock', 'https://result.test/a', 'a', 'RAG tutorial body')]),
      };
      verticalState.general = [{ engine }];

      const provider = new CoreSearchProvider();
      const result = await provider.search({ query: 'RAG tutorial overview', include_content: false }, mockCtx());
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(engine.search).toHaveBeenCalledTimes(1);
      expect(result.data.queries_executed).toEqual(['RAG tutorial overview']);
      expect(result.data.query_understanding?.rewrites ?? []).toEqual([]);
      expect(result.data.results.map((r) => r.url)).toEqual(['https://result.test/a']);
    });
  });

  describe('canonical URL dedup visible end-to-end', () => {
    it('utm-tagged and untagged variants merge into one row in the final result list', async () => {
      verticalState.general = [
        makeEntry('a', [
          makeResult('a', 'https://foo.test/x?utm_source=alpha', 'page x', 'RAG tutorial body'),
        ]),
        makeEntry('b', [
          makeResult('b', 'https://foo.test/x', 'page x', 'RAG tutorial body'),
        ]),
      ];

      const input: SearchInput = {
        query: 'foo test bar baz',
        include_content: false,
      };
      const provider = new CoreSearchProvider();
      const result = await provider.search(input, mockCtx());
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const matches = result.data.results.filter((r) => /foo\.test\/x/.test(r.url));
      expect(matches.length).toBe(1);
    });

    it('AMP, mobile, trailing-slash, and protocol variants all merge across engines', async () => {
      verticalState.general = [
        makeEntry('a', [
          makeResult('a', 'https://foo.test/amp/x', 'amp', 'RAG tutorial body'),
        ]),
        makeEntry('b', [
          makeResult('b', 'http://m.foo.test/x/', 'mobile', 'RAG tutorial body'),
        ]),
        makeEntry('c', [
          makeResult('c', 'https://www.foo.test/x', 'desktop', 'RAG tutorial body'),
        ]),
      ];

      const input: SearchInput = {
        query: 'foo test bar baz',
        include_content: false,
      };
      const provider = new CoreSearchProvider();
      const result = await provider.search(input, mockCtx());
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const matches = result.data.results.filter((r) => /foo\.test/.test(r.url));
      expect(matches.length).toBe(1);
    });

    it('distinct paths under the same host stay separate (negative case)', async () => {
      verticalState.general = [
        makeEntry('a', [
          makeResult('a', 'https://foo.test/x', 'x', 'RAG tutorial body'),
          makeResult('a', 'https://foo.test/y', 'y', 'RAG tutorial body'),
        ]),
      ];

      const input: SearchInput = {
        query: 'foo test bar baz',
        include_content: false,
      };
      const provider = new CoreSearchProvider();
      const result = await provider.search(input, mockCtx());
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const xs = result.data.results.filter((r) => r.url.endsWith('/x'));
      const ys = result.data.results.filter((r) => r.url.endsWith('/y'));
      expect(xs.length).toBe(1);
      expect(ys.length).toBe(1);
    });
  });
});
