import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfig } from '../../../../src/config.js';
import { initDatabase, closeDatabase, getDatabase } from '../../../../src/cache/db.js';
import { runSearxngSearch } from '../../../../src/search/legacy/searxng-orchestrator.js';
import type { SmartRouter } from '../../../../src/fetch/router.js';
import type { RawSearchResult, SearchEngine, SearchInput } from '../../../../src/types.js';

// Link validation probes the network; the fixtures' hosts do not exist.
vi.mock('../../../../src/search/validator.js', () => ({
  validateLinks: async <T>(results: T[]) => results,
}));

const hit = (n: number): RawSearchResult => ({
  title: `Rust ownership guide ${n}`,
  url: `https://example${n}.com/rust-ownership`,
  snippet: 'Rust ownership and borrowing explained',
  relevance_score: 0.9 - n * 0.1,
  engine: 'bing',
});

const router = {} as SmartRouter;

function searchCacheRows(): number {
  const row = getDatabase().prepare('SELECT COUNT(*) AS n FROM search_cache').get() as { n: number };
  return row.n;
}

// #769: a zero-result run (every engine failed, format=answer) was written to the
// search cache. The next identical query was then served that entry as a clean
// "empty / no_results" success instead of re-running the engines, hiding the failure.
describe('legacy search: zero-result runs are not cached', () => {
  let dir: string;
  const savedDataDir = process.env.WIGOLO_DATA_DIR;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wigolo-769-'));
    process.env.WIGOLO_DATA_DIR = dir;
    resetConfig();
    initDatabase(join(dir, 'wigolo.db'));
  });

  afterEach(() => {
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
    if (savedDataDir === undefined) delete process.env.WIGOLO_DATA_DIR;
    else process.env.WIGOLO_DATA_DIR = savedDataDir;
    resetConfig();
  });

  const paths: Array<[string, Pick<SearchInput, 'query' | 'mode'>]> = [
    ['multi query', { query: ['rust ownership', 'rust borrowing'] }],
    ['single query', { query: 'rust ownership borrowing', mode: 'cache' }],
  ];

  it.each(paths)('WHY: %s — a failed zero-result run leaves no entry and the next query hits the engines', async (_label, q) => {
    const search = vi.fn(async (): Promise<RawSearchResult[]> => { throw new Error('HTTP 503'); });
    const engines = [{ name: 'bing', search } as SearchEngine];

    const first = await runSearxngSearch({ ...q, include_content: false, format: 'answer' }, { engines, router });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.results).toEqual([]);
    expect(searchCacheRows()).toBe(0);

    const callsAfterFirst = search.mock.calls.length;
    const second = await runSearxngSearch({ ...q, include_content: false }, { engines, router });
    expect(search.mock.calls.length).toBeGreaterThan(callsAfterFirst);
    // Without a poisoned entry the failure surfaces as an error, not "empty".
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error).toBe('no_results');
    expect(second.error_reason).toContain('HTTP 503');
  });

  it.each(paths)('%s — a run with results is still cached and served from cache', async (_label, q) => {
    const search = vi.fn(async (): Promise<RawSearchResult[]> => [hit(1), hit(2)]);
    const engines = [{ name: 'bing', search } as SearchEngine];

    const first = await runSearxngSearch({ ...q, include_content: false, max_results: 2 }, { engines, router });
    expect(first.ok).toBe(true);
    expect(searchCacheRows()).toBe(1);

    const callsAfterFirst = search.mock.calls.length;
    const second = await runSearxngSearch({ ...q, include_content: false, max_results: 2 }, { engines, router });
    expect(search.mock.calls.length).toBe(callsAfterFirst);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.results.length).toBeGreaterThan(0);
    expect(second.data.results.every((r) => r.cached === true)).toBe(true);
  });
});
