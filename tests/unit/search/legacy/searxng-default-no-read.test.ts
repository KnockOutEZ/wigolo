import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfig } from '../../../../src/config.js';
import { initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import { cacheSearchResults } from '../../../../src/cache/store.js';
import { runSearxngSearch, legacyCacheKey } from '../../../../src/search/legacy/searxng-orchestrator.js';
import type { SmartRouter } from '../../../../src/fetch/router.js';
import type { RawSearchResult, SearchEngine } from '../../../../src/types.js';

// Link validation probes the network; the fixtures' hosts do not exist.
vi.mock('../../../../src/search/validator.js', () => ({
  validateLinks: async <T>(results: T[]) => results,
}));

const hits: RawSearchResult[] = [1, 2].map((n) => ({
  title: `Rust ownership guide ${n}`,
  url: `https://example${n}.com/rust-ownership`,
  snippet: 'Rust ownership and borrowing explained',
  relevance_score: 0.9 - n * 0.1,
  engine: 'bing',
}));

// WHY: the legacy backend follows the same rule as the default one. A search
// with default arguments returns title, URL and snippet and never asks the
// router for a result page; include_content: true opts back in.
describe('legacy search does not read result pages by default', () => {
  let dir: string;
  const savedDataDir = process.env.WIGOLO_DATA_DIR;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wigolo-803-'));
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

  const engines = (): SearchEngine[] => [{ name: 'bing', search: vi.fn(async () => hits) } as SearchEngine];
  const routerSpy = () => ({ fetch: vi.fn(async () => { throw new Error('timeout'); }) });

  it('a default search fetches no result page', async () => {
    const router = routerSpy();
    const r = await runSearxngSearch({ query: 'rust ownership borrowing' }, { engines: engines(), router: router as unknown as SmartRouter });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results.length).toBeGreaterThan(0);
    expect(router.fetch).not.toHaveBeenCalled();
    // Evidence and citations come from page text; with no pages read the
    // reply is the result list alone, as on the default backend.
    expect(r.data.evidence).toBeUndefined();
    expect(r.data.citations).toBeUndefined();
  });

  it('include_content: true asks the router for the pages', async () => {
    const router = routerSpy();
    await runSearxngSearch(
      { query: 'rust ownership borrowing pages', include_content: true },
      { engines: engines(), router: router as unknown as SmartRouter },
    );
    expect(router.fetch).toHaveBeenCalled();
  });

  it('an image search does not read pages even with include_content: true', async () => {
    const router = routerSpy();
    await runSearxngSearch(
      { query: 'rust ownership diagram', category: 'images', include_content: true },
      { engines: engines(), router: router as unknown as SmartRouter },
    );
    expect(router.fetch).not.toHaveBeenCalled();
  });

  // WHY: include_full_markdown asks for each result's full body, so it reads
  // the pages even when include_content is left unset.
  it('include_full_markdown: true asks the router for the pages', async () => {
    const router = routerSpy();
    await runSearxngSearch(
      { query: 'rust ownership borrowing bodies', include_full_markdown: true },
      { engines: engines(), router: router as unknown as SmartRouter },
    );
    expect(router.fetch).toHaveBeenCalled();
  });

  // WHY: before, a default search read pages and so never used the cache-hit
  // path; now it does. The cache key carries include_domains, so an unfiltered
  // set stored by an earlier call never answers a domain-scoped one: the scoped
  // call goes to the engines and gets only the domain it asked for.
  it('an unfiltered cached set does not answer an include_domains request', async () => {
    const router = routerSpy() as unknown as SmartRouter;
    await runSearxngSearch({ query: 'rust ownership borrowing' }, { engines: engines(), router });

    const scoped = engines();
    const r = await runSearxngSearch(
      { query: 'rust ownership borrowing', include_domains: ['example2.com'] },
      { engines: scoped, router },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(scoped[0].search).toHaveBeenCalled();
    expect(r.data.results.some((x) => x.cached)).toBe(false);
    expect(r.data.results.map((x) => new URL(x.url).hostname)).toEqual(['example2.com']);
  });

  it('a cache hit without include_content returns no page text', async () => {
    cacheSearchResults(legacyCacheKey('rust ownership cached', { query: 'rust ownership cached', mode: 'cache' }, 'cache'), [
      { ...hits[0], markdown_content: 'PAGE BODY FROM AN EARLIER READ', content_truncated: true },
    ], ['bing']);
    const r = await runSearxngSearch(
      { query: 'rust ownership cached', mode: 'cache' },
      { engines: engines(), router: routerSpy() as unknown as SmartRouter },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results[0].cached).toBe(true);
    expect(JSON.stringify(r.data)).not.toContain('PAGE BODY FROM AN EARLIER READ');
    expect(r.data.results[0].content_truncated).toBeUndefined();
  });

  it('a set stored by a narrower request does not answer a broader one', async () => {
    const router = routerSpy() as unknown as SmartRouter;
    const narrow = await runSearxngSearch({ query: 'rust ownership narrow', max_results: 1 }, { engines: engines(), router });
    expect(narrow.ok && narrow.data.results.length).toBe(1);

    const broad = engines();
    const r = await runSearxngSearch({ query: 'rust ownership narrow' }, { engines: broad, router });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.results.length).toBe(2);

    const scoped = await runSearxngSearch(
      { query: 'rust ownership narrow scoped', include_domains: ['example1.com'] },
      { engines: engines(), router },
    );
    expect(scoped.ok).toBe(true);
    const wide = await runSearxngSearch({ query: 'rust ownership narrow scoped' }, { engines: engines(), router });
    expect(wide.ok).toBe(true);
    if (!wide.ok) return;
    expect(new Set(wide.data.results.map((x) => new URL(x.url).hostname))).toEqual(new Set(['example1.com', 'example2.com']));
  });
});
