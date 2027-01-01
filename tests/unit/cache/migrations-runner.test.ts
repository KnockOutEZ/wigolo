import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, chmodSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { applyMigrations, _resetMigrationGuard } from '../../../src/cache/migrations/runner.js';

describe('applyMigrations', () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    _resetMigrationGuard();
    dir = mkdtempSync(join(tmpdir(), 'wigolo-mig-'));
    dbPath = join(dir, 'cache.db');
  });

  afterEach(() => {
    try { chmodSync(dir, 0o700); } catch { /* ignore */ }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('accepts migrations another process applied after this one read the list', () => {
    // Agents often start several wigolo processes at once on a new or upgraded
    // database. Each reads the list of applied migrations before any has
    // finished; the slower ones must carry on, not stop with a missing schema.
    const slow = new Database(dbPath);
    const fast = new Database(dbPath);
    const prepare = slow.prepare.bind(slow);
    let raced = false;
    slow.prepare = ((sql: string) => {
      const stmt = prepare(sql);
      if (raced || !/^SELECT name FROM schema_migrations$/.test(sql)) return stmt;
      raced = true;
      const rows = stmt.all();
      applyMigrations(fast, { vecLoaded: false });
      return { all: () => rows };
    }) as typeof slow.prepare;

    expect(() => applyMigrations(slow, { vecLoaded: false })).not.toThrow();
    expect(raced).toBe(true);
    const count = slow.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number };
    expect(count.n).toBeGreaterThan(5);
    slow.close();
    fast.close();
  });

  it('applies all non-vec migrations on a writable empty DB', () => {
    const db = new Database(dbPath);
    applyMigrations(db, { vecLoaded: false });

    const applied = (db.prepare('SELECT name FROM schema_migrations ORDER BY name').all() as Array<{ name: string }>)
      .map(r => r.name);

    expect(applied).toContain('002-feed-items');
    expect(applied).toContain('003-crawl-etags');
    expect(applied).toContain('004-watch-jobs');
    expect(applied).toContain('005-tls-routing');
    expect(applied).not.toContain('001-sqlite-vec'); // requiresVec, skipped

    // domain_routing now carries the TLS-impersonation columns.
    const drCols = db.prepare("PRAGMA table_info('domain_routing')").all() as Array<{ name: string }>;
    const drNames = drCols.map((c) => c.name).sort();
    expect(drNames).toContain('prefer_tls_impersonation');
    expect(drNames).toContain('tls_success_count');

    // Watch-jobs table must exist with the documented schema — downstream
    // tools count on these columns being present on day 1.
    const cols = db.prepare("PRAGMA table_info('watch_jobs')").all() as Array<{ name: string }>;
    const colNames = cols.map(c => c.name).sort();
    expect(colNames).toEqual([
      'created_at',
      'id',
      'interval_seconds',
      'last_check_at',
      'last_content_hash',
      'notification',
      'selector',
      'status',
      'url',
    ]);
    db.close();
  });

  it('is idempotent — second call on the same DB does not re-run', () => {
    const db = new Database(dbPath);
    applyMigrations(db, { vecLoaded: false });
    const firstCount = (db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n;

    applyMigrations(db, { vecLoaded: false });
    const secondCount = (db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n;

    expect(secondCount).toBe(firstCount);
    db.close();
  });

  it('on read-only DB, warns once and stops without throwing', () => {
    // Seed a writable empty DB then reopen read-only.
    const seed = new Database(dbPath);
    seed.close();

    const ro = new Database(dbPath, { readonly: true });
    expect(() => applyMigrations(ro, { vecLoaded: false })).not.toThrow();
    ro.close();
  });

  it('after one read-only call, subsequent applyMigrations calls are no-ops in the same process', () => {
    const seed = new Database(dbPath);
    seed.close();

    const ro = new Database(dbPath, { readonly: true });
    applyMigrations(ro, { vecLoaded: false });
    ro.close();

    // Even a fresh writable DB handle should be skipped because the guard tripped.
    const other = mkdtempSync(join(tmpdir(), 'wigolo-mig-other-'));
    const otherDb = new Database(join(other, 'cache.db'));
    applyMigrations(otherDb, { vecLoaded: false });
    // No schema_migrations table since the guard short-circuited.
    const hasTable = otherDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
      .get();
    expect(hasTable).toBeUndefined();
    otherDb.close();
    rmSync(other, { recursive: true, force: true });
  });

  it('migration 005 is idempotent against a domain_routing that already has the columns', () => {
    // Simulate a hand-patched install: domain_routing already has the new columns.
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE domain_routing (
        domain TEXT PRIMARY KEY,
        prefer_playwright INTEGER DEFAULT 0,
        http_failures INTEGER DEFAULT 0,
        last_updated TEXT,
        prefer_tls_impersonation INTEGER DEFAULT 0,
        tls_success_count INTEGER DEFAULT 0
      );
    `);

    expect(() => applyMigrations(db, { vecLoaded: false })).not.toThrow();
    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('005-tls-routing');
    db.close();
  });

  it('migration 007 drops a pre-existing lightpanda_routing table (SP1)', () => {
    // Simulate a pre-SP1 DB that still has the routing telemetry table.
    const db = new Database(dbPath);
    db.exec('CREATE TABLE lightpanda_routing (domain TEXT PRIMARY KEY);');
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='lightpanda_routing'").all(),
    ).toHaveLength(1);

    applyMigrations(db, { vecLoaded: false });

    // After migration the table must be gone, and the migration recorded.
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='lightpanda_routing'").all(),
    ).toHaveLength(0);
    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('007-drop-lp-routing');
    db.close();
  });

  it('migration 007 is a no-op on a fresh DB without lightpanda_routing (SP1)', () => {
    // Fresh DB never had the table; migration must apply cleanly without error.
    const db = new Database(dbPath);
    expect(() => applyMigrations(db, { vecLoaded: false })).not.toThrow();
    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('007-drop-lp-routing');
    db.close();
  });

  it('_resetMigrationGuard clears the read-only flag for the next test', () => {
    const seed = new Database(dbPath);
    seed.close();

    const ro = new Database(dbPath, { readonly: true });
    applyMigrations(ro, { vecLoaded: false });
    ro.close();

    _resetMigrationGuard();

    const fresh = mkdtempSync(join(tmpdir(), 'wigolo-mig-fresh-'));
    const writable = new Database(join(fresh, 'cache.db'));
    applyMigrations(writable, { vecLoaded: false });
    const applied = (writable.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>);
    expect(applied.length).toBeGreaterThan(0);
    writable.close();
    rmSync(fresh, { recursive: true, force: true });
  });

  it('migration 009 adds content_completeness columns to an existing url_cache', () => {
    // url_cache is created inline by initDatabase(), not by the runner — mirror
    // that here so the 009 postStep's table_info guard has a table to ALTER.
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE url_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT UNIQUE NOT NULL,
        normalized_url TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      );
    `);

    applyMigrations(db, { vecLoaded: false });

    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('009-content-completeness');

    const cols = (db.prepare("PRAGMA table_info('url_cache')").all() as Array<{ name: string }>)
      .map((c) => c.name);
    expect(cols).toContain('content_completeness_level');
    expect(cols).toContain('content_completeness_reason');
    expect(cols).toContain('content_completeness_settled_by');
    db.close();
  });

  it('migration 009 is idempotent against a url_cache that already has the columns', () => {
    // Hand-patched install: the completeness columns already exist.
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE url_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT UNIQUE NOT NULL,
        normalized_url TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        content_completeness_level TEXT,
        content_completeness_reason TEXT,
        content_completeness_settled_by TEXT
      );
    `);
    expect(() => applyMigrations(db, { vecLoaded: false })).not.toThrow();
    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('009-content-completeness');
    db.close();
  });

  it('migration 009 is a no-op on a bare runner DB with no url_cache table', () => {
    // The runner-only harness never creates url_cache; the guarded postStep
    // must apply cleanly (recorded, no throw) rather than ALTER a missing table.
    const db = new Database(dbPath);
    expect(() => applyMigrations(db, { vecLoaded: false })).not.toThrow();
    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('009-content-completeness');
    db.close();
  });

  it('migration 011 indexes url_cache.content_hash when the column exists', () => {
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE url_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT UNIQUE NOT NULL,
        normalized_url TEXT NOT NULL,
        content_hash TEXT,
        fetched_at TEXT NOT NULL
      );
    `);

    applyMigrations(db, { vecLoaded: false });

    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('011-url-cache-content-hash-index');

    const indexes = db.prepare("PRAGMA index_list('url_cache')").all() as Array<{
      name: string;
      unique: number;
    }>;
    const hashIdx = indexes.find((i) => i.name === 'idx_url_cache_content_hash');
    expect(hashIdx).toBeDefined();
    expect(hashIdx!.unique).toBe(0);

    const indexedCols = (
      db.prepare("PRAGMA index_info('idx_url_cache_content_hash')").all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(indexedCols).toEqual(['content_hash']);
    db.close();
  });

  it('migration 011 is a no-op when url_cache or content_hash is absent', () => {
    const db = new Database(dbPath);
    expect(() => applyMigrations(db, { vecLoaded: false })).not.toThrow();
    const applied = (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>)
      .map((r) => r.name);
    expect(applied).toContain('011-url-cache-content-hash-index');
    db.close();
  });
});
