import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfig } from '../../../../src/config.js';
import { initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import { cacheSearchResults } from '../../../../src/cache/store.js';
import { runSearxngSearch } from '../../../../src/search/legacy/searxng-orchestrator.js';
import type { SmartRouter } from '../../../../src/fetch/router.js';
import type { RawSearchResult, SearchEngine, SearchInput } from '../../../../src/types.js';

// Link validation probes the network; the fixtures' hosts do not exist.
vi.mock('../../../../src/search/validator.js', () => ({
  validateLinks: async <T>(results: T[]) => results,
}));

const hit = (engine: string, n = 1): RawSearchResult => ({
  title: `Rust ownership guide from ${engine} ${n}`,
  url: `https://${engine}${n}.example.com/rust-ownership`,
  snippet: 'Rust ownership and borrowing explained',
  relevance_score: 0.9 - n * 0.01,
  engine,
});

type MockEngine = SearchEngine & { search: ReturnType<typeof vi.fn> };

function engine(name: string, impl?: (query: string) => Promise<RawSearchResult[]>): MockEngine {
  return { name, search: vi.fn(impl ?? (async () => [hit(name)])) } as MockEngine;
}

const router = { fetch: vi.fn(async () => { throw new Error('no page reads in this test'); }) } as unknown as SmartRouter;

const hosts = (r: Awaited<ReturnType<typeof runSearxngSearch>>): string[] =>
  r.ok ? r.data.results.map((x) => new URL(x.url).hostname).sort() : [];

// WHY: since a default legacy search stopped reading pages it takes the
// cache-hit path. A stored set is only a valid answer for a request that would
// have produced the same set, so the key has to carry everything that shapes it.
describe('legacy search cache key', () => {
  let dir: string;
  const savedDataDir = process.env.WIGOLO_DATA_DIR;
  const savedVariants = process.env.WIGOLO_QUERY_EXPAND_VARIANTS;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wigolo-832-'));
    process.env.WIGOLO_DATA_DIR = dir;
    resetConfig();
    initDatabase(join(dir, 'wigolo.db'));
  });

  afterEach(() => {
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
    if (savedDataDir === undefined) delete process.env.WIGOLO_DATA_DIR;
    else process.env.WIGOLO_DATA_DIR = savedDataDir;
    if (savedVariants === undefined) delete process.env.WIGOLO_QUERY_EXPAND_VARIANTS;
    else process.env.WIGOLO_QUERY_EXPAND_VARIANTS = savedVariants;
    resetConfig();
  });

  // mode: "cache" asks only the first engine, so its set is smaller than a
  // default search's. Serving it to a default search hides the other engines.
  it.each([
    ['multi query', ['rust ownership', 'rust borrowing']],
    ['single query', 'rust ownership borrowing'],
  ] as const)('a mode "cache" set does not answer a later default search (%s)', async (_label, query) => {
    if (typeof query === 'string') process.env.WIGOLO_QUERY_EXPAND_VARIANTS = '1';
    const first = [engine('bing'), engine('duckduckgo')];
    const reduced = await runSearxngSearch({ query: query as string | string[], mode: 'cache' }, { engines: first, router });
    expect(hosts(reduced)).toEqual(['bing1.example.com']);
    expect(first[1].search).not.toHaveBeenCalled();

    const second = [engine('bing'), engine('duckduckgo')];
    const full = await runSearxngSearch({ query: query as string | string[] }, { engines: second, router });
    expect(second[1].search).toHaveBeenCalled();
    expect(hosts(full)).toEqual(['bing1.example.com', 'duckduckgo1.example.com']);
    expect(full.ok && full.data.results.some((x) => x.cached)).toBe(false);
  });

  it('a search_engines-restricted set does not answer a later unrestricted search', async () => {
    const first = [engine('bing'), engine('duckduckgo')];
    const restricted = await runSearxngSearch(
      { query: ['rust ownership'], search_engines: ['bing'] },
      { engines: first, router },
    );
    expect(hosts(restricted)).toEqual(['bing1.example.com']);

    const second = [engine('bing'), engine('duckduckgo')];
    const full = await runSearxngSearch({ query: ['rust ownership'] }, { engines: second, router });
    expect(second[1].search).toHaveBeenCalled();
    expect(hosts(full)).toEqual(['bing1.example.com', 'duckduckgo1.example.com']);
  });

  it('the order of search_engines does not split the cache entry', async () => {
    const first = [engine('bing'), engine('duckduckgo'), engine('brave')];
    await runSearxngSearch({ query: ['rust ownership'], search_engines: ['bing', 'brave'] }, { engines: first, router });
    const second = [engine('bing'), engine('duckduckgo'), engine('brave')];
    const again = await runSearxngSearch(
      { query: ['rust ownership'], search_engines: ['brave', 'bing'] },
      { engines: second, router },
    );
    expect(second.some((e) => e.search.mock.calls.length > 0)).toBe(false);
    expect(again.ok && again.data.results.every((x) => x.cached)).toBe(true);
  });

  // A list of queries and one string that happens to contain " | " are
  // different requests; the joined text must not make them share an entry.
  it.each([
    ['mode "cache"', 'cache' as const, undefined],
    ['default mode, one query variant', undefined, '1'],
  ])('a multi-query list and the " | "-joined string do not share an entry (%s)', async (_label, mode, variants) => {
    if (variants) process.env.WIGOLO_QUERY_EXPAND_VARIANTS = variants;
    const listEngines = [engine('bing', async () => [hit('list')])];
    const list = await runSearxngSearch({ query: ['rust', 'go'], mode }, { engines: listEngines, router });
    expect(hosts(list)).toEqual(['list1.example.com']);

    const stringEngines = [engine('bing', async () => [hit('joined')])];
    const joined = await runSearxngSearch({ query: 'rust | go', mode }, { engines: stringEngines, router });
    expect(stringEngines[0].search).toHaveBeenCalled();
    expect(hosts(joined)).toEqual(['joined1.example.com']);
  });

  // In mode "cache" a string takes the single-query path and a list the
  // multi-query path. A string that spells out the list's encoding must still
  // get its own entry.
  it('a string that looks like an encoded list does not share the list\'s entry', async () => {
    const listEngines = [engine('bing', async () => [hit('list')])];
    await runSearxngSearch({ query: ['rust', 'go'], mode: 'cache' }, { engines: listEngines, router });
    const stringEngines = [engine('bing', async () => [hit('literal')])];
    const literal = await runSearxngSearch({ query: '["rust","go"]', mode: 'cache' }, { engines: stringEngines, router });
    expect(hosts(literal)).toEqual(['literal1.example.com']);
  });

  // A set built while an engine failed is incomplete. Serving it later would
  // skip the retry and report status "ok" with no word of the failure.
  it('a partial-failure set is not cached (multi query)', async () => {
    const failing = () => [
      engine('searxng', async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:8888'); }),
      engine('bing'),
    ];
    const first = await runSearxngSearch({ query: ['rust ownership', 'rust borrowing'] }, { engines: failing(), router });
    expect(first.ok && first.data.status).toBe('partial');

    const secondEngines = failing();
    const second = await runSearxngSearch({ query: ['rust ownership', 'rust borrowing'] }, { engines: secondEngines, router });
    expect(secondEngines[1].search).toHaveBeenCalled();
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.results.some((x) => x.cached)).toBe(false);
  });

  // mode "cache" asks one engine. A long string is split into clauses, one
  // request each; when one clause fails, the set is partial.
  it('a partial-failure set is not cached (single query, mode "cache")', async () => {
    const clauseA = `rust ownership ${'and borrowing rules explained '.repeat(4)}`.trim();
    const clauseB = `go generics ${'and type parameter constraints '.repeat(4)}`.trim();
    const query = `${clauseA}; ${clauseB}`;
    expect(query.length).toBeGreaterThan(200);
    const first = engine('bing', async (q) => {
      if (q.startsWith('go generics')) throw new Error('HTTP 503');
      return [hit('bing')];
    });
    const r1 = await runSearxngSearch({ query, mode: 'cache' }, { engines: [first], router });
    expect(first.search).toHaveBeenCalledTimes(2);
    expect(r1.ok && r1.data.status).toBe('partial');

    const second = engine('bing', async () => [hit('retry')]);
    const r2 = await runSearxngSearch({ query, mode: 'cache' }, { engines: [second], router });
    expect(second.search).toHaveBeenCalled();
    expect(r2.ok && r2.data.results.some((x) => x.cached)).toBe(false);
  });

  it('a partial-failure set is retried and still reports the failure on the next call', async () => {
    const failing = () => [
      engine('searxng', async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:8888'); }),
      engine('bing'),
    ];
    const input = (): SearchInput => ({ query: ['rust ownership'] });
    const first = await runSearxngSearch(input(), { engines: failing(), router });
    expect(first.ok && first.data.status).toBe('partial');

    const secondEngines = failing();
    const second = await runSearxngSearch(input(), { engines: secondEngines, router });
    expect(secondEngines[0].search).toHaveBeenCalled();
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.status).toBe('partial');
    expect(second.data.warning ?? '').toMatch(/search engine instance failed/i);
  });

  it('a set from a run where every engine answered is cached', async () => {
    const first = [engine('searxng', async () => [hit('searxng')]), engine('bing')];
    await runSearxngSearch({ query: ['rust ownership'] }, { engines: first, router });
    const second = [engine('searxng', async () => [hit('searxng')]), engine('bing')];
    const again = await runSearxngSearch({ query: ['rust ownership'] }, { engines: second, router });
    expect(second.some((e) => e.search.mock.calls.length > 0)).toBe(false);
    expect(again.ok && again.data.status).toBe('ok');
  });

  // Rows written under the old query-only key carry no record of how they
  // were built. The legacy key always carries its options now, so such a row
  // can never be looked up; it ages out with its TTL.
  it('a row stored under the old query-only key answers no search', async () => {
    for (const q of ['rust ownership', 'rust ownership | rust borrowing']) {
      cacheSearchResults(q, [
        { title: 'Old row', url: 'https://old-row.example.com/', snippet: 'from an older build', relevance_score: 0.99 },
      ], ['old-engine']);
    }
    const calls: Array<[string, SearchInput]> = [
      ['default string', { query: 'rust ownership' }],
      ['default list', { query: ['rust ownership', 'rust borrowing'] }],
      ['cache string', { query: 'rust ownership', mode: 'cache' }],
      ['cache list', { query: ['rust ownership', 'rust borrowing'], mode: 'cache' }],
    ];
    process.env.WIGOLO_QUERY_EXPAND_VARIANTS = '1';
    for (const [label, input] of calls) {
      const r = await runSearxngSearch(input, { engines: [engine('bing')], router });
      expect(r.ok, label).toBe(true);
      if (!r.ok) continue;
      expect(r.data.engines_used, label).not.toContain('old-engine');
      expect(hosts(r), label).toEqual(['bing1.example.com']);
    }
  });

  // The narrower key must not cost the cache its purpose: the same request
  // twice still skips the engines the second time, in every mode.
  it.each([
    ['default string', { query: 'rust ownership' }],
    ['default list', { query: ['rust ownership', 'rust borrowing'] }],
    ['mode "cache" string', { query: 'rust ownership', mode: 'cache' }],
    ['mode "cache" list', { query: ['rust ownership', 'rust borrowing'], mode: 'cache' }],
    ['mode "stealth"', { query: ['rust ownership'], mode: 'stealth' }],
    ['search_engines', { query: ['rust ownership'], search_engines: ['bing'] }],
    ['filters', { query: ['rust ownership'], include_domains: ['bing1.example.com'], max_results: 3 }],
  ] as Array<[string, SearchInput]>)('a repeated identical request hits the cache (%s)', async (_label, input) => {
    const first = [engine('bing'), engine('duckduckgo')];
    const fresh = await runSearxngSearch(structuredClone(input), { engines: first, router });
    expect(fresh.ok).toBe(true);

    const second = [engine('bing'), engine('duckduckgo')];
    const again = await runSearxngSearch(structuredClone(input), { engines: second, router });
    expect(second.some((e) => e.search.mock.calls.length > 0)).toBe(false);
    expect(again.ok).toBe(true);
    if (!again.ok || !fresh.ok) return;
    expect(again.data.results.length).toBeGreaterThan(0);
    expect(again.data.results.every((x) => x.cached)).toBe(true);
    expect(hosts(again)).toEqual(hosts(fresh));
  });
});
