import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RawSearchResult } from '../../../../src/types.js';

const runV1Search = vi.fn();
vi.mock('../../../../src/search/core/orchestrator.js', () => ({ runV1Search }));
vi.mock('../../../../src/search/content-fetch.js', () => ({ fetchContentForResults: vi.fn(async () => {}) }));

const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');
const { SEARCH_ENGINE_DEADLINE_MS } = await import('../../../../src/search/core/engine-base.js');

function dispatch(url: string): { results: RawSearchResult[]; enginesUsed: string[]; outcomes: []; degraded: boolean } {
  return {
    results: [{ title: url, url, snippet: 's', relevance_score: 1, engine: 'e1' }],
    enginesUsed: ['e1'], outcomes: [], degraded: false,
  };
}

describe('core-provider rare-term variant dispatch', () => {
  beforeEach(() => { runV1Search.mockReset(); });

  it('fires ONE extra quoted-phrase dispatch for a compound-term query', async () => {
    runV1Search.mockResolvedValue(dispatch('https://a.com'));
    const provider = new CoreSearchProvider();
    await provider.search(
      { query: 'sqlite-vec vec0 knn', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(runV1Search).toHaveBeenCalledTimes(2); // primary + 1 variant
    const variantArg = runV1Search.mock.calls[1][0].query as string;
    expect(variantArg).toContain('"sqlite-vec"');
  });

  it('does NOT fire a variant for a plain query', async () => {
    runV1Search.mockResolvedValue(dispatch('https://a.com'));
    const provider = new CoreSearchProvider();
    await provider.search(
      { query: 'best coffee maker', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(runV1Search).toHaveBeenCalledTimes(1);
  });

  it('sends one rewrite when a query qualifies for several: the entity rewrite before the compound quote', async () => {
    runV1Search.mockResolvedValue(dispatch('https://a.com'));
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'Phoenix framework sqlite-vec deployment', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(runV1Search.mock.calls.map((c) => c[0].query)).toEqual([
      'Phoenix framework sqlite-vec deployment',
      '"Phoenix" framework sqlite-vec deployment',
    ]);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.query_understanding?.rewrites).toEqual(['"Phoenix" framework sqlite-vec deployment']);
  });

  it('gives the query and its rewrite the same deadline so their waits cannot stack', async () => {
    runV1Search.mockResolvedValue(dispatch('https://a.com'));
    const before = Date.now();
    await new CoreSearchProvider().search(
      { query: 'sqlite-vec vec0 knn', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    const after = Date.now();
    const deadlines = runV1Search.mock.calls.map((c) => c[0].deadlineAt as number | undefined);
    expect(deadlines).toHaveLength(2);
    expect(typeof deadlines[0]).toBe('number');
    expect(deadlines[1]).toBe(deadlines[0]);
    expect(deadlines[0]!).toBeGreaterThanOrEqual(before + SEARCH_ENGINE_DEADLINE_MS);
    expect(deadlines[0]!).toBeLessThanOrEqual(after + SEARCH_ENGINE_DEADLINE_MS);
  });

  it('does not search again when the first dispatch finds little', async () => {
    runV1Search.mockResolvedValue({ results: [], enginesUsed: ['e1'], outcomes: [], degraded: false });
    await new CoreSearchProvider().search(
      { query: 'k8s pods', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(runV1Search).toHaveBeenCalledTimes(1);
  });

  it('adds no rewrite to a caller who passed their own query variants', async () => {
    runV1Search.mockResolvedValue(dispatch('https://a.com'));
    await new CoreSearchProvider().search(
      { query: ['sqlite-vec vec0 knn', 'sqlite vector search'], search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(runV1Search.mock.calls.map((c) => c[0].query)).toEqual(['sqlite-vec vec0 knn', 'sqlite vector search']);
  });

  it('adds no rewrite to an image search', async () => {
    runV1Search.mockResolvedValue(dispatch('https://a.com'));
    await new CoreSearchProvider().search(
      { query: 'sqlite-vec vec0 knn', category: 'images', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(runV1Search).toHaveBeenCalledTimes(1);
  });
});
