import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { closeDatabase, initDatabase } from '../../../src/cache/db.js';

// Agents often start several wigolo processes at once. On a new database they
// all try to switch it to write-ahead logging, and SQLite answers "busy" at
// once for that switch, without waiting for its usual timeout.
describe('initDatabase while another process opens the same new database', () => {
  let dir: string | undefined;

  const failWalSwitch = (times: number, code: string): (() => number) => {
    const real = Database.prototype.pragma;
    let calls = 0;
    vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (this: Database.Database, sql, options) {
      if (sql.startsWith('journal_mode') && calls++ < times) {
        throw new Database.SqliteError('database is locked', code);
      }
      return real.call(this, sql, options);
    });
    return () => calls;
  };

  const open = (): Database.Database => {
    dir = mkdtempSync(join(tmpdir(), 'wigolo-open-'));
    return initDatabase(join(dir, 'cache.db'));
  };

  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('waits for the other process instead of failing the command', () => {
    const calls = failWalSwitch(3, 'SQLITE_BUSY');
    const db = open();
    expect(calls()).toBe(4);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
  });

  it('still reports an error that waiting cannot fix', () => {
    const calls = failWalSwitch(Infinity, 'SQLITE_CORRUPT');
    const close = vi.spyOn(Database.prototype, 'close');
    expect(open).toThrow(/database is locked/);
    expect(calls()).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
