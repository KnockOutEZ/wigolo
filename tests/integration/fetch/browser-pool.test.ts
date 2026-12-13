import { ownBrowserProcesses, requireBrowser } from '../browser-process.js';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { resetConfig } from '../../../src/config.js';
import { BrowserPool } from '../../../src/fetch/browser-pool.js';

ownBrowserProcesses();

function startServer(handler: http.RequestListener): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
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

describe('BrowserPool', () => {
  let pool: BrowserPool;

  beforeEach(() => {
    resetConfig();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (pool) {
      await pool.shutdown();
    }
  });

  describe('acquire()', () => {
    beforeEach(requireBrowser);
    it('returns a browser context', async () => {
      process.env.MAX_BROWSERS = '3';
      resetConfig();
      pool = new BrowserPool();

      const ctx = await pool.acquire();
      expect(ctx).toBeDefined();
      expect(typeof ctx.newPage).toBe('function');

      pool.release(ctx);
    }, 30000);

    it('returns same context after release (pool reuse)', async () => {
      process.env.MAX_BROWSERS = '3';
      resetConfig();
      pool = new BrowserPool();

      const ctx1 = await pool.acquire();
      pool.release(ctx1);

      const ctx2 = await pool.acquire();
      expect(ctx2).toBe(ctx1);

      pool.release(ctx2);
    }, 30000);
  });

  describe('release()', () => {
    beforeEach(requireBrowser);
    it('returns context to pool for reuse', async () => {
      process.env.MAX_BROWSERS = '3';
      resetConfig();
      pool = new BrowserPool();

      const ctx = await pool.acquire();
      pool.release(ctx);

      const reused = await pool.acquire();
      expect(reused).toBe(ctx);
      pool.release(reused);
    }, 30000);
  });

  describe('MAX_BROWSERS limit', () => {
    beforeEach(requireBrowser);
    it('queues 3rd acquire when max=2 until one is released', async () => {
      process.env.MAX_BROWSERS = '2';
      resetConfig();
      pool = new BrowserPool();

      const ctx1 = await pool.acquire();
      const ctx2 = await pool.acquire();

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const resolved = vi.fn();
      const pending = pool.acquire().then(ctx => {
        resolved(ctx);
        return ctx;
      });
      await vi.advanceTimersByTimeAsync(200);
      vi.useRealTimers();
      expect(resolved).not.toHaveBeenCalled();
      // The third request must already be queued before we free a slot.
      expect(pool['pools'].get('chromium')!.waitQueue).toHaveLength(1);
      pool.release(ctx1);
      const ctx3 = await pending;
      expect(resolved).toHaveBeenCalledTimes(1);
      expect(ctx3).toBe(ctx1);

      pool.release(ctx2);
      pool.release(ctx3);
    }, 30000);
  });

  describe('idle timeout', () => {
    beforeEach(requireBrowser);
    it('closes idle context after timeout elapses', async () => {
      process.env.MAX_BROWSERS = '3';
      vi.stubEnv('BROWSER_IDLE_TIMEOUT', '100');
      resetConfig();
      pool = new BrowserPool();

      const ctx = await pool.acquire();
      const closed = ctx.waitForEvent('close');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      pool.release(ctx);
      vi.advanceTimersByTime(99);
      expect(pool.getStats()[0].pooledCount).toBe(1);
      vi.advanceTimersByTime(1);
      vi.useRealTimers();
      await closed;
      expect(ctx.browser()).toBeDefined();
      expect(pool.getStats()[0]).toMatchObject({ activeCount: 0, pooledCount: 0 });
    }, 30000);
  });

  describe('fetchWithBrowser()', () => {
    beforeEach(requireBrowser);
    let server: http.Server;

    afterEach(async () => {
      if (server) await closeServer(server);
    });

    it('navigates to a URL and returns HTML content', async () => {
      process.env.MAX_BROWSERS = '3';
      process.env.PLAYWRIGHT_NAV_TIMEOUT_MS = '10000';
      process.env.PLAYWRIGHT_LOAD_TIMEOUT_MS = '15000';
      resetConfig();

      server = await startServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><head><title>Test Page</title></head><body><p>Hello browser</p></body></html>');
      });

      pool = new BrowserPool();
      const url = `http://127.0.0.1:${getPort(server)}/`;
      const result = await pool.fetchWithBrowser(url);

      expect(result.url).toBe(url);
      expect(result.html).toContain('Hello browser');
      expect(result.method).toBe('browser');
      expect(result.statusCode).toBe(200);
      expect(result.finalUrl).toBeTruthy();
    }, 30000);

    it('returns content type and headers', async () => {
      process.env.MAX_BROWSERS = '3';
      resetConfig();

      server = await startServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-custom': 'value' });
        res.end('<html><body>content</body></html>');
      });

      pool = new BrowserPool();
      const url = `http://127.0.0.1:${getPort(server)}/`;
      const result = await pool.fetchWithBrowser(url);

      expect(result.contentType).toContain('text/html');
      expect(result.headers).toBeDefined();
    }, 30000);

    it('sends the storage state cookies, and only on that fetch (#526)', async () => {
      process.env.MAX_BROWSERS = '3';
      resetConfig();

      server = await startServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<html><body><p id="cookie">cookie=[${req.headers.cookie ?? ''}]</p></body></html>`);
      });
      const dir = mkdtempSync(join(tmpdir(), 'wigolo-auth-'));
      const statePath = join(dir, 'state.json');
      writeFileSync(statePath, JSON.stringify({
        cookies: [{
          name: 'session', value: 'abc123', domain: '127.0.0.1', path: '/',
          expires: -1, httpOnly: true, secure: false, sameSite: 'Lax',
        }],
        origins: [],
      }));

      try {
        pool = new BrowserPool();
        const url = `http://127.0.0.1:${getPort(server)}/`;
        const authed = await pool.fetchWithBrowser(url, { storageStatePath: statePath });
        expect(authed.html).toContain('cookie=[session=abc123]');

        const anonymous = await pool.fetchWithBrowser(url);
        expect(anonymous.html).toContain('cookie=[]');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 30000);
  });

  describe('shutdown()', () => {
    beforeEach(requireBrowser);
    it('closes all contexts and the browser', async () => {
      process.env.MAX_BROWSERS = '3';
      resetConfig();
      pool = new BrowserPool();

      const ctx1 = await pool.acquire();
      const ctx2 = await pool.acquire();
      pool.release(ctx1);

      const closed = [ctx1.waitForEvent('close'), ctx2.waitForEvent('close')];
      await pool.shutdown();
      await Promise.all(closed);
      expect(ctx1.browser()?.isConnected()).toBe(false);
    }, 30000);

    it('is safe to call multiple times', async () => {
      process.env.MAX_BROWSERS = '3';
      resetConfig();
      pool = new BrowserPool();

      await pool.acquire().then((ctx) => pool.release(ctx));

      await pool.shutdown();
      await expect(pool.shutdown()).resolves.not.toThrow();

      pool = null as unknown as BrowserPool;
    }, 30000);
  });

  describe('browser type parameter', () => {
    it('accepts a browserType parameter in constructor', () => {
      pool = new BrowserPool({ browserType: 'chromium' });
      expect(pool).toBeDefined();
    });

    it('defaults to chromium when no browserType specified', async test => {
      requireBrowser(test);
      pool = new BrowserPool();
      const ctx = await pool.acquire();
      expect(ctx).toBeDefined();
      pool.release(ctx);
    }, 30000);

    it('defaults to chromium when empty options passed', () => {
      pool = new BrowserPool({});
      expect(pool).toBeDefined();
    });

    it('defaults to chromium when browserType is undefined', () => {
      pool = new BrowserPool({ browserType: undefined });
      expect(pool).toBeDefined();
    });

    it('accepts firefox as browser type', () => {
      pool = new BrowserPool({ browserType: 'firefox' });
      expect(pool).toBeDefined();
    });

    it('accepts webkit as browser type', () => {
      pool = new BrowserPool({ browserType: 'webkit' });
      expect(pool).toBeDefined();
    });

    it('accepts chromium as browser type explicitly', () => {
      pool = new BrowserPool({ browserType: 'chromium' });
      expect(pool).toBeDefined();
    });

    it('launches chromium browser and fetches page (default type)', async test => {
      requireBrowser(test);
      process.env.MAX_BROWSERS = '3';
      process.env.PLAYWRIGHT_NAV_TIMEOUT_MS = '10000';
      process.env.PLAYWRIGHT_LOAD_TIMEOUT_MS = '15000';
      resetConfig();

      const testServer = await startServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><body><p>Chromium test</p></body></html>');
      });

      pool = new BrowserPool({ browserType: 'chromium' });
      const url = `http://127.0.0.1:${getPort(testServer)}/`;
      const result = await pool.fetchWithBrowser(url);

      expect(result.html).toContain('Chromium test');
      expect(result.method).toBe('browser');

      await closeServer(testServer);
    }, 30000);

    it('pool acquire/release cycle works with explicit chromium type', async test => {
      requireBrowser(test);
      process.env.MAX_BROWSERS = '2';
      resetConfig();

      pool = new BrowserPool({ browserType: 'chromium' });
      const ctx1 = await pool.acquire();
      pool.release(ctx1);
      const ctx2 = await pool.acquire();
      expect(ctx2).toBe(ctx1);
      pool.release(ctx2);
    }, 30000);

    it('shutdown works regardless of browser type', async test => {
      requireBrowser(test);
      pool = new BrowserPool({ browserType: 'chromium' });
      const ctx = await pool.acquire();
      pool.release(ctx);
      await pool.shutdown();
      await pool.shutdown();
      pool = null as unknown as BrowserPool;
    }, 30000);
  });
});
