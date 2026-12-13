import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfig } from '../../../../src/config.js';
import { initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import { LegacySearxngProvider } from '../../../../src/search/legacy/searxng-provider.js';
import type { SmartRouter } from '../../../../src/fetch/router.js';
import type { RawSearchResult, SearchEngine } from '../../../../src/types.js';

vi.mock('../../../../src/search/validator.js', () => ({
  validateLinks: async <T>(results: T[]) => results,
}));

const hits: RawSearchResult[] = [1, 2, 3, 4, 5].map((n) => ({
  title: `Rust ownership guide ${n}`,
  url: `https://example${n}.com/rust-ownership`,
  snippet: 'Rust ownership and borrowing explained',
  relevance_score: 0.95 - n * 0.05,
  engine: 'bing',
}));

// WHY: the legacy backend takes the same search arguments as the default one,
// so read: N must bound its page loads, refuse the same values, and the
// deprecated include_content must say so there too.
describe('legacy search read: N', () => {
  let dir: string;
  const savedDataDir = process.env.WIGOLO_DATA_DIR;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wigolo-814-'));
    process.env.WIGOLO_DATA_DIR = dir;
    resetConfig();
    initDatabase(join(dir, 'wigolo.db'));
  });

  afterEach(() => {
    vi.useRealTimers();
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
    if (savedDataDir === undefined) delete process.env.WIGOLO_DATA_DIR;
    else process.env.WIGOLO_DATA_DIR = savedDataDir;
    resetConfig();
  });

  const engines = (): SearchEngine[] => [{ name: 'bing', search: vi.fn(async () => hits) } as SearchEngine];
  const body = Array.from({ length: 12 }, (_, i) => `<p>Ownership moves values between bindings; paragraph ${i} explains borrowing rules.</p>`).join('');
  const routerSpy = () => ({
    fetch: vi.fn(async (url: string) => ({
      url, finalUrl: url, contentType: 'text/html', statusCode: 200, method: 'http' as const, headers: {},
      html: `<html><head><title>T</title></head><body><article><h1>T</h1>${body}</article></body></html>`,
    })),
  });
  const ctx = (router: ReturnType<typeof routerSpy>) => ({ engines: engines(), router: router as unknown as SmartRouter });

  it.each(['default', 'cache'] as const)('reads the objective leader in %s mode so evidence follows display order', async mode => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const router = routerSpy();
    const fetchPage = routerSpy().fetch;
    router.fetch.mockImplementation(async url => {
      vi.setSystemTime(Date.now() + 123);
      return fetchPage(url);
    });
    const pages = hits.map((hit, i) => i === 1 ? { ...hit, snippet: 'Rust ownership lifetimes' } : hit);
    const out = await new LegacySearxngProvider().search(
      { query: 'rust ownership', objective: 'lifetimes', read: 1, mode },
      { ...ctx(router), engines: [{ name: 'bing', search: async () => pages }] },
    );
    if (!out.ok) throw new Error(out.error_reason);
    expect(out.data.results[0].url).toBe(hits[1].url);
    expect(router.fetch.mock.calls.map(([url]) => url)).toEqual([hits[1].url]);
    expect(out.data).toMatchObject({ fetch_time_ms: 123, total_time_ms: 123, response_time_ms: 123 });
  });

  it('read: 1 asks the router for one page', async () => {
    const router = routerSpy();
    const r = await new LegacySearxngProvider().search({ query: 'rust ownership read one', read: 1 }, ctx(router));
    expect(r.ok).toBe(true);
    expect(router.fetch).toHaveBeenCalledTimes(1);
  });

  // A single query with mode: 'cache' is not expanded into variants and takes
  // the single-query path, which has its own page-read call.
  it('read: 1 asks the router for one page on the single-query path', async () => {
    const router = routerSpy();
    const r = await new LegacySearxngProvider().search(
      { query: 'rust ownership read one cache mode', read: 1, mode: 'cache' },
      ctx(router),
    );
    expect(r.ok).toBe(true);
    expect(router.fetch).toHaveBeenCalledTimes(1);
  });

  it('read: 2 does not read a lower result in place of a failed page', async () => {
    const router = { fetch: vi.fn(async () => { throw new Error('http 500'); }) };
    const r = await new LegacySearxngProvider().search(
      { query: 'rust ownership read two failing', read: 2 },
      { engines: engines(), router: router as unknown as SmartRouter },
    );
    expect(r.ok).toBe(true);
    expect(router.fetch).toHaveBeenCalledTimes(2);
  });

  it('read: 2 does not read a lower result in place of a failed page on the single-query path', async () => {
    const router = { fetch: vi.fn(async () => { throw new Error('http 500'); }) };
    const r = await new LegacySearxngProvider().search(
      { query: 'rust ownership read two failing cache mode', read: 2, mode: 'cache' },
      { engines: engines(), router: router as unknown as SmartRouter },
    );
    expect(r.ok).toBe(true);
    expect(router.fetch).toHaveBeenCalledTimes(2);
  });

  it('read: 4 is refused before any engine runs', async () => {
    const router = routerSpy();
    const c = ctx(router);
    const r = await new LegacySearxngProvider().search({ query: 'rust ownership read four', read: 4 }, c);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe('invalid_input');
    expect(r.error_reason).toMatch(/read must be a whole number from 0 to 3/);
    expect(c.engines[0].search).not.toHaveBeenCalled();
  });

  it('include_content: true reads three pages and says it is deprecated', async () => {
    const router = routerSpy();
    const r = await new LegacySearxngProvider().search(
      { query: 'rust ownership legacy include', include_content: true },
      ctx(router),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(router.fetch).toHaveBeenCalledTimes(3);
    expect(r.data.notice).toMatch(/include_content is deprecated/);
  });
});
