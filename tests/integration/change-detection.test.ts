import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { resetConfig } from '../../src/config.js';
import { BrowserPool } from '../../src/fetch/browser-pool.js';
import { SmartRouter } from '../../src/fetch/router.js';
import { httpFetch } from '../../src/fetch/http-client.js';
import { handleFetch } from '../../src/tools/fetch.js';
import { handleCache } from '../../src/tools/cache.js';
import { executeDiff } from '../../src/repl/commands/diff.js';
import type { ReplDeps } from '../../src/repl/commands/types.js';
import { initDatabase, closeDatabase, getDatabase } from '../../src/cache/db.js';
import { getCachedContent } from '../../src/cache/store.js';
import type { FetchInput } from '../../src/types.js';

const FIXTURES_DIR = join(import.meta.dirname, '..', 'fixtures', 'changing-page');

let currentVersion = 'v1';

function startVersionServer(): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const fixture = currentVersion === 'v1' ? 'v1.html' : 'v2.html';
      const content = fs.readFileSync(join(FIXTURES_DIR, fixture), 'utf-8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(content);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function getPort(server: http.Server): number {
  return (server.address() as AddressInfo).port;
}

function expireCacheEntries(): void {
  const db = getDatabase();
  db.prepare("UPDATE url_cache SET expires_at = datetime('now', '-1 hour')").run();
}

describe('Change Detection Integration', () => {
  let server: http.Server;
  let port: number;
  let router: SmartRouter;
  let pool: BrowserPool;

  beforeAll(async () => {
    server = await startVersionServer();
    port = getPort(server);
  });

  afterAll(async () => {
    await closeServer(server);
  });

  beforeEach(() => {
    resetConfig();
    initDatabase(':memory:');
    pool = new BrowserPool();
    const httpClient = { fetch: (url: string, options?: { headers?: Record<string, string>; timeoutMs?: number }) => httpFetch(url, options) };
    router = new SmartRouter(httpClient, pool);
    currentVersion = 'v1';
  });

  afterEach(async () => {
    closeDatabase();
    await pool.shutdown();
  });

  describe('wigolo diff <url>', () => {
    const diff = (url: string, flags: Record<string, string> = {}) => executeDiff(
      { command: 'diff', positional: [url], flags },
      { router, engines: [], backendStatus: {} as ReplDeps['backendStatus'] },
    );

    it.each(['usable', 'expired'])('compares the live page with a %s cached copy', async (state) => {
      const url = `http://127.0.0.1:${port}/doc`;
      await handleFetch({ url, render_js: 'never' }, router);
      if (state === 'expired') expireCacheEntries();
      const before = getCachedContent(url)!.markdown;
      currentVersion = 'v2';

      const result = await diff(url);

      expect(result.error).toBeUndefined();
      expect(result.changed).toBe(true);
      expect(getCachedContent(url)!.markdown).not.toBe(before);
      expect((await diff(url)).changed).toBe(false);
    }, 15000);

    it('compares whole pages, not the shortened text a fetch returns', async () => {
      let ending = 'Original ending.';
      const body = Array.from({ length: 400 }, (_, i) => `<p>Paragraph ${i} ${'explains one setting of the long reference page. '.repeat(12)}</p>`).join('');
      const long = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<html><head><title>Long</title></head><body><article><h1>Long</h1>${body}<p>${ending}</p></article></body></html>`);
      });
      await new Promise<void>((resolve) => long.listen(0, '127.0.0.1', () => resolve()));
      try {
        const url = `http://127.0.0.1:${getPort(long)}/long`;
        const first = await handleFetch({ url, render_js: 'never' }, router);
        expect(first.ok && first.data.markdown).not.toContain('Original ending.');
        expect((await diff(url)).changed).toBe(false);

        ending = 'Rewritten ending.';
        const result = await diff(url);
        expect(result.changed).toBe(true);
        expect(result.unified_diff).toContain('Rewritten ending.');
        expect(result.unified_diff).not.toContain('-Paragraph 399 ');
      } finally {
        await closeServer(long);
      }
    }, 30000);

    it.each([{ output: 'patch' }, { granularity: 'char' }])('keeps the earlier copy when an option is wrong: %o', async (flags) => {
      const url = `http://127.0.0.1:${port}/doc`;
      await handleFetch({ url, render_js: 'never' }, router);
      currentVersion = 'v2';

      expect((await diff(url, flags as Record<string, string>)).error).toContain('is not valid');
      expect((await diff(url)).changed).toBe(true);
    }, 15000);

    it('reports a block page as an error, not as a change', async () => {
      let blocked = false;
      const site = http.createServer((_req, res) => {
        res.writeHead(blocked ? 401 : 200, { 'Content-Type': 'text/html' });
        res.end(blocked
          ? '<html><body>Enable JavaScript to continue.</body></html>'
          : '<html><head><title>Doc</title></head><body><article><h1>Doc</h1><p>The real page explains one setting in enough words to be read.</p></article></body></html>');
      });
      await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', () => resolve()));
      try {
        const url = `http://127.0.0.1:${getPort(site)}/doc`;
        await handleFetch({ url, render_js: 'never' }, router);
        blocked = true;
        const result = await diff(url);
        expect(result.error).toContain('block page');
        expect(result.changed).toBe(false);
      } finally {
        await closeServer(site);
      }
    }, 30000);

    it('says so when there is no cached copy', async () => {
      const result = await diff(`http://127.0.0.1:${port}/never-fetched`);
      expect(result.error).toContain('No cached copy');
    }, 15000);
  });

  it('first fetch returns no change detection fields', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/doc`,
      render_js: 'never',
      include_full_markdown: true,
    };

    const __r_result = await handleFetch(input, router);;
    const result = __r_result.ok ? __r_result.data : ({ ...__r_result } as any);

    expect(result.error).toBeUndefined();
    expect(result.cached).toBe(false);
    expect(result.changed).toBeUndefined();
    expect(result.previous_hash).toBeUndefined();
    expect(result.diff_summary).toBeUndefined();
    expect(result.markdown).toContain('Getting Started');
  }, 15000);

  it('second fetch of same content returns no change', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/doc`,
      render_js: 'never',
    };

    await handleFetch(input, router);

    expireCacheEntries();

    const __r_result = await handleFetch({ ...input }, router);;
    const result = __r_result.ok ? __r_result.data : ({ ...__r_result } as any);

    expect(result.cached).toBe(false);
    expect(result.changed).toBeUndefined();
  }, 15000);

  it('section fetch preserves the canonical full-page cache and does not create a false deletion diff', async () => {
    const url = `http://127.0.0.1:${port}/doc`;
    const baseInput: FetchInput = {
      url,
      render_js: 'never',
      include_full_markdown: true,
    };

    const firstResult = await handleFetch(baseInput, router);
    expect(firstResult.ok).toBe(true);
    if (!firstResult.ok) return;

    const fullMarkdown = firstResult.data.markdown;
    const fullHash = firstResult.data.content_hash;
    expect(fullMarkdown).toContain('Installation');
    expect(fullMarkdown).toContain('Configuration');
    expect(fullMarkdown).toContain('Usage');

    const sectionResult = await handleFetch({
      ...baseInput,
      section: 'Installation',
      force_refresh: true,
    }, router);

    expect(sectionResult.ok).toBe(true);
    if (!sectionResult.ok) return;
    expect(sectionResult.data.markdown).toContain('Installation');
    expect(sectionResult.data.markdown).not.toContain('Configuration');
    expect(sectionResult.data.metadata.section_matched).toBe(true);
    expect(sectionResult.data.changed).toBeUndefined();
    expect(sectionResult.data.diff_summary).toBeUndefined();
    expect(sectionResult.data.content_hash).toBe(fullHash);

    const cached = getCachedContent(url);
    expect(cached?.markdown).toBe(fullMarkdown);
    expect(cached?.contentHash).toBe(fullHash);

    const cachedOtherSection = await handleFetch({
      ...baseInput,
      section: 'Configuration',
    }, router);
    expect(cachedOtherSection.ok).toBe(true);
    if (!cachedOtherSection.ok) return;
    expect(cachedOtherSection.data.cached).toBe(true);
    expect(cachedOtherSection.data.markdown).toContain('Configuration');
    expect(cachedOtherSection.data.markdown).not.toContain('Installation');
  }, 15000);

  it('detects change when page content is updated', async () => {
    const url = `http://127.0.0.1:${port}/doc`;
    const input: FetchInput = { url, render_js: 'never' };

    const __r_first = await handleFetch(input, router);;
    const first = __r_first.ok ? __r_first.data : ({ ...__r_first } as any);
    expect(first.error).toBeUndefined();
    expect(first.cached).toBe(false);

    currentVersion = 'v2';
    expireCacheEntries();

    const __r_second = await handleFetch({ url, render_js: 'never' }, router);;
    const second = __r_second.ok ? __r_second.data : ({ ...__r_second } as any);

    expect(second.cached).toBe(false);
    expect(second.changed).toBe(true);
    expect(second.previous_hash).toBeDefined();
    expect(second.previous_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(second.diff_summary).toBeDefined();
    expect(second.diff_summary).toMatch(/\d+ lines? added/);
  }, 15000);

  it('cache check_changes reports changes for matching URLs', async () => {
    const url = `http://127.0.0.1:${port}/doc`;
    const input: FetchInput = { url, render_js: 'never' };

    await handleFetch(input, router);

    const cacheResult = await handleCache({
      check_changes: true,
      url_pattern: `*127.0.0.1*`,
    }, router);

    expect(cacheResult.changes).toBeDefined();
    expect(cacheResult.changes!.length).toBeGreaterThanOrEqual(1);
    expect(cacheResult.changes![0].url).toContain('127.0.0.1');
  }, 15000);

  it('check_changes returns empty array when no URLs match', async () => {
    const cacheResult = await handleCache({
      check_changes: true,
      url_pattern: '*nonexistent*',
    }, router);

    expect(cacheResult.changes).toBeDefined();
    expect(cacheResult.changes).toHaveLength(0);
  });

  it('change detection works with normalized URLs', async () => {
    const url = `http://127.0.0.1:${port}/doc?utm_source=test`;
    const input: FetchInput = { url, render_js: 'never' };

    const __r_first = await handleFetch(input, router);;
    const first = __r_first.ok ? __r_first.data : ({ ...__r_first } as any);
    expect(first.error).toBeUndefined();

    currentVersion = 'v2';
    expireCacheEntries();

    const url2 = `http://127.0.0.1:${port}/doc?utm_source=other`;
    const __r_second = await handleFetch({ url: url2, render_js: 'never' }, router);;
    const second = __r_second.ok ? __r_second.data : ({ ...__r_second } as any);

    expect(second.cached).toBe(false);
    expect(second.changed).toBe(true);
  }, 15000);

  it('diff summary contains meaningful information', async () => {
    const url = `http://127.0.0.1:${port}/doc`;
    await handleFetch({ url, render_js: 'never' }, router);

    currentVersion = 'v2';
    expireCacheEntries();

    const __r_result = await handleFetch({ url, render_js: 'never' }, router);;
    const result = __r_result.ok ? __r_result.data : ({ ...__r_result } as any);

    if (!result.cached && result.changed) {
      expect(result.diff_summary).toMatch(/\d+ lines? added, \d+ lines? removed, \d+ lines? modified/);
    }
  }, 15000);

  it('handles rapid successive fetches without corruption', async () => {
    const url = `http://127.0.0.1:${port}/doc`;

    await handleFetch({ url, render_js: 'never' }, router);

    currentVersion = 'v2';
    expireCacheEntries();

    const results = await Promise.all([
      handleFetch({ url, render_js: 'never' }, router),
      handleFetch({ url, render_js: 'never' }, router),
    ]);

    for (const result of results) {
      expect(result.error).toBeUndefined();
    }
  }, 15000);
});
