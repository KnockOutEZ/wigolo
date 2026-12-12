import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { initDatabase, closeDatabase } from '../../../src/cache/db.js';
import Database from 'better-sqlite3';

describe('database', () => {
  let db: Database.Database;

  afterEach(() => {
    closeDatabase();
  });

  it('lets every opener use script flags when several processes upgrade the same cache', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wigolo-upgrade-'));
    const path = join(dir, 'cache.db');
    const children: ChildProcess[] = [];
    try {
      const seed = initDatabase(path);
      seed.exec(`
        ALTER TABLE search_cache DROP COLUMN script_flags;
        DELETE FROM schema_migrations WHERE name = '011-search-script-flags';
      `);
      closeDatabase();

      const open = `
        import { initDatabase, closeDatabase } from './src/cache/db.ts';
        process.once('message', path => {
          const db = initDatabase(path);
          db.prepare('SELECT script_flags FROM search_cache').all();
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
