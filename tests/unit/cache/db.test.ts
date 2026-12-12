import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { initDatabase, closeDatabase } from '../../../src/cache/db.js';
import { MIGRATIONS, _resetMigrationGuard } from '../../../src/cache/migrations/runner.js';
import { CoreSearchProvider } from '../../../src/search/core/core-provider.js';
import { LegacySearxngProvider } from '../../../src/search/legacy/searxng-provider.js';
import { getConfig } from '../../../src/config.js';
import { buildSearchCacheKey, cacheSearchResults, getCachedSearchResults } from '../../../src/cache/store.js';
import Database from 'better-sqlite3';

vi.mock('better-sqlite3', { spy: true });
const search = vi.hoisted(() => vi.fn(async () => []));
vi.mock('../../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => [{ engine: { name: 'duckduckgo', search }, quality: 'medium' }],
}));

describe('database', () => {
  let db: Database.Database;

  afterEach(() => {
    closeDatabase();
  });

  function seedMainCache(path: string) {
    const later = MIGRATIONS.splice(10);
    try {
      const seed = initDatabase(path);
      seed.prepare(`
        INSERT INTO search_cache (query, query_hash, results, engines_used)
        VALUES ('guide', ?, '[{"title":"Cached guide"}]', '["bing"]')
      `).run(createHash('sha256').update('guide').digest('hex'));
      const search_engines = ['duckduckgo'];
      const results = [{ title: 'TaskGroup 使用指南', url: 'https://docs.example/taskgroup', snippet: '', relevance_score: 1 }];
      const query = 'asyncio taskgroup';
      cacheSearchResults(buildSearchCacheKey(query, {
        search_engines, search_depth: 'fast', reranker: getConfig().reranker,
      }), results, search_engines);
      cacheSearchResults(buildSearchCacheKey(JSON.stringify([query]), {
        search_engines, mode: 'default',
      }), results, search_engines);
    } finally {
      MIGRATIONS.push(...later);
      closeDatabase();
    }
  }

  it.each(['read-only', 'locked'])('serves a %s cache because reading main’s results requires no upgrade', async mode => {
    const dir = mkdtempSync(join(tmpdir(), 'wigolo-main-'));
    const path = join(dir, 'cache.db');
    let writer: Database.Database | undefined;
    try {
      seedMainCache(path);
      if (mode === 'locked') {
        writer = new Database(path);
        writer.exec('BEGIN IMMEDIATE');
      }
      const reader = new Database(path, { readonly: mode === 'read-only', timeout: 50 });
      vi.mocked(Database).mockImplementationOnce(function () { return reader; });
      initDatabase(path);
      expect(getCachedSearchResults('guide')?.results).toEqual([{ title: 'Cached guide' }]);
      search.mockClear();
      const ctx = { engines: [{ name: 'duckduckgo', search }], router: {} as never };
      for (const provider of [new LegacySearxngProvider(), new CoreSearchProvider()]) {
        const out = await provider.search({
          query: ['asyncio taskgroup'], search_engines: ['duckduckgo'], search_depth: 'fast', include_content: false,
        }, ctx);
        expect.soft(out.ok && out.data.results).toMatchObject([{ title: 'TaskGroup 使用指南', cached: true }]);
      }
      expect(search).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      closeDatabase();
      writer?.close();
      _resetMigrationGuard();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lets concurrent openers read the same existing cache without an upgrade', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wigolo-upgrade-'));
    const path = join(dir, 'cache.db');
    const children: ChildProcess[] = [];
    try {
      seedMainCache(path);
      const open = `
        import { initDatabase, closeDatabase } from './src/cache/db.ts';
        import { getCachedSearchResults } from './src/cache/store.ts';
        process.once('message', path => {
          initDatabase(path);
          if (getCachedSearchResults('guide')?.results[0]?.title !== 'Cached guide') throw Error('cache miss');
          closeDatabase();
          process.disconnect();
        });
        process.send('ready');
      `;
      const count = 8;
      const ready = Array.from({ length: count }, () => {
        const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', open], {
          stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        });
        children.push(child);
        return once(child, 'message');
      });
      await Promise.all(ready);
      const opens = children.map(async child => {
        let stderr = '';
        child.stderr?.on('data', chunk => { stderr += chunk; });
        const done = once(child, 'close');
        child.send(path);
        const [code] = await done;
        return code === 0 ? '' : stderr || 'child failed';
      });
      expect(await Promise.all(opens)).toEqual(Array(count).fill(''));
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 9000);

  it('creates all tables in-memory', () => {
    db = initDatabase(':memory:');
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).all() as { name: string }[];
    const names = tables.map(t => t.name);
    expect(names).toContain('url_cache');
    expect(names).toContain('search_cache');
    expect(names).toContain('domain_routing');
    expect(names).toContain('domain_boilerplate');
  });

  it('creates FTS5 virtual table', () => {
    db = initDatabase(':memory:');
    const vtables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='url_cache_fts'"
    ).all();
    expect(vtables.length).toBe(1);
  });

  it('creates triggers for FTS sync', () => {
    db = initDatabase(':memory:');
    const triggers = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='trigger'"
    ).all() as { name: string }[];
    const names = triggers.map(t => t.name);
    expect(names).toContain('url_cache_ai');
    expect(names).toContain('url_cache_ad');
    expect(names).toContain('url_cache_au');
  });

  it('is idempotent (can init twice)', () => {
    db = initDatabase(':memory:');
    expect(() => initDatabase(':memory:')).not.toThrow();
  });

  describe('browser routing table removal (SP1)', () => {
    it('does not create the removed browser-routing telemetry table on init', () => {
      db = initDatabase(':memory:');
      const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='lightpanda_routing'"
      ).all();
      // SP1: removed the alternative-browser routing table from the schema.
      expect(tables).toHaveLength(0);
    });
  });
});
