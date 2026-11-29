// Sweep of the repository's existing recorded search sets: the off-query check
// must drop none of them (they are correct results for their queries).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { RawSearchResult } from '../../../../src/types.js';
import { isOffQuerySet } from '../../../../src/search/core/off-query.js';
import { BingEngine } from '../../../../src/search/engines/bing.js';
import { DuckDuckGoEngine } from '../../../../src/search/engines/duckduckgo.js';

const read = (p: string) => readFileSync(p, 'utf-8');

function benchmarkSets(): Array<{ id: string; query: string; set: RawSearchResult[] }> {
  const queries = JSON.parse(read('benchmarks/search/fixtures/queries.json')).queries as Array<{
    id: string;
    query: string;
  }>;
  const judgments = JSON.parse(read('benchmarks/search/fixtures/relevance.json')).judgments as Array<{
    queryId: string;
    url: string;
    grade: number;
  }>;
  return queries.map((q) => ({
    id: q.id,
    query: q.query,
    // URL-only sets: the strictest input, no title or snippet to rescue them.
    set: judgments
      .filter((j) => j.queryId === q.id && j.grade >= 2)
      .map((j) => ({ title: '', snippet: '', url: j.url, relevance_score: 1, engine: 'bench' })),
  }));
}

describe('off-query check over existing fixtures', () => {
  it('drops none of the recorded engine pages', () => {
    const searx = JSON.parse(read('tests/fixtures/search/searxng-response.json'));
    const searxSet: RawSearchResult[] = searx.results.map(
      (x: { title: string; url: string; content?: string }) => ({
        title: x.title,
        url: x.url,
        snippet: x.content ?? '',
        relevance_score: 1,
        engine: 'searxng',
      }),
    );
    const ddg = new DuckDuckGoEngine().parseResults(read('tests/fixtures/search/duckduckgo-results.html'), 10);
    const bing = new BingEngine().parseResults(read('tests/fixtures/search/bing-results.html'), 10);
    expect(searxSet.length).toBeGreaterThanOrEqual(3);
    expect(ddg.length).toBeGreaterThanOrEqual(3);
    expect(isOffQuerySet(searx.query, searxSet)).toBe(false);
    expect(isOffQuerySet('react learn', ddg)).toBe(false);
    expect(isOffQuerySet('react', bing)).toBe(false);
  });

  it('drops none of the benchmark relevance sets', () => {
    const sets = benchmarkSets();
    const judged = sets.filter((s) => s.set.length >= 3);
    expect(judged.length).toBeGreaterThan(0);
    expect(judged.filter((s) => isOffQuerySet(s.query, s.set)).map((s) => s.id)).toEqual([]);
  });
});
