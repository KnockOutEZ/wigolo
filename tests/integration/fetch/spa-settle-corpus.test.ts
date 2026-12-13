import { ownBrowserProcesses } from '../browser-process.js';
import { vi, describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as settle from '../../../src/fetch/settle.js';
import { HYDRATION_PROBE_SOURCE } from '../../../src/fetch/hydration-probe.js';
import { BrowserPool } from '../../../src/fetch/browser-pool.js';
import { SmartRouter, type BrowserPoolInterface, type HttpClient } from '../../../src/fetch/router.js';
import { httpFetch } from '../../../src/fetch/http-client.js';
import { handleFetch } from '../../../src/tools/fetch.js';
import { initDatabase, closeDatabase } from '../../../src/cache/db.js';
import { resetConfig } from '../../../src/config.js';
import { startCorpusServer, type CorpusServer } from './spa-settle-corpus/server.js';
import { ARTICLE_MARKER, NAV_MARKER } from './spa-settle-corpus/fixtures.js';

ownBrowserProcesses();

let srv: CorpusServer;
let pool: BrowserPool;

beforeAll(async () => {
  srv = await startCorpusServer();
});
afterAll(async () => {
  await srv.close();
});
beforeEach(() => {
  process.env.PLAYWRIGHT_NAV_TIMEOUT_MS = '10000';
  process.env.PLAYWRIGHT_LOAD_TIMEOUT_MS = '5000';
  resetConfig();
  pool = new BrowserPool();
});
afterEach(async () => {
  await pool.shutdown();
});

describe('SPA settle corpus (real browser)', () => {
  it.each([300, 1500, 5000])('waits past network idle for a delayed article (%ims)', async (delay) => {
    const ctx = await pool.acquire();
    await ctx.clock.install({ time: 0 });
    await ctx.clock.pauseAt(60_000);
    pool.release(ctx);

    const url = `${srv.baseUrl}/delayed?ms=${delay}`;
    // Charge the page's virtual mount time against the pool's real settle deadline.
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);

    const mounted = ctx.waitForEvent('page').then(async page => {
      const probe = vi.spyOn(page, 'waitForFunction');
      const wait = page.waitForLoadState.bind(page);
      const mount = page.waitForURL(url, { waitUntil: 'networkidle' }).then(async () => {
        await ctx.clock.fastForward(delay - 1);
        expect(await page.locator('article').count()).toBe(0);
        await ctx.clock.fastForward(1);
        await ctx.clock.resume();
      });
      vi.spyOn(page, 'waitForLoadState').mockImplementationOnce((state, options) =>
        wait(state, options).finally(async () => {
          await mount;
          now.mockReturnValue(start + delay);
        }),
      );
      await mount;
      return probe;
    });
    const [r, probe] = await Promise.all([pool.fetchWithBrowser(url), mounted]).finally(() => now.mockRestore());
    expect(probe).toHaveBeenCalledWith(HYDRATION_PROBE_SOURCE, undefined, { timeout: 6000 - delay });
    expect(r.html).toContain(ARTICLE_MARKER);
    expect(r.contentCompleteness?.settled_by).toBe('probe');
  }, 30000);

  it.each(['nav-shell', 'never-idle', 'instant', 'ticker'])(
    'captures %s after one settle without extra waits',
    async (route) => {
      const ctx = await pool.acquire();
      const observed = ctx.waitForEvent('page').then(page => ({
        goto: vi.spyOn(page, 'goto'),
        idle: vi.spyOn(page, 'waitForLoadState'),
        probe: vi.spyOn(page, 'waitForFunction'),
        sleep: vi.spyOn(page, 'waitForTimeout'),
        capture: vi.spyOn(page, 'content'),
      }));
      pool.release(ctx);

      // A correct verdict can still be followed by a redundant wait before capture.
      const settling = vi.spyOn(settle, 'settlePage');
      try {
        const r = await pool.fetchWithBrowser(`${srv.baseUrl}/${route}`);
        const { goto, idle, probe, sleep, capture } = await observed;
        expect(settling).toHaveBeenCalledTimes(1);
        expect(idle.mock.calls).toEqual([['networkidle', { timeout: 2000 }]]);
        expect(probe).toHaveBeenCalledTimes(1);
        expect(probe).toHaveBeenCalledWith(HYDRATION_PROBE_SOURCE, undefined, {
          timeout: expect.any(Number),
        });
        const timeout = probe.mock.calls[0][2]?.timeout;
        expect(timeout).toBeGreaterThan(0);
        expect(timeout).toBeLessThanOrEqual(6000);
        expect(sleep).not.toHaveBeenCalled();
        expect(goto).toHaveBeenCalledBefore(settling);
        expect(settling).toHaveBeenCalledBefore(idle);
        expect(idle).toHaveBeenCalledBefore(probe);
        // The pool also reads HTML before settling to check for a challenge.
        expect(capture.mock.invocationCallOrder.at(-1)).toBeGreaterThan(probe.mock.invocationCallOrder[0]);

        const shell = route === 'nav-shell';
        expect(r.html).toContain(shell ? NAV_MARKER : ARTICLE_MARKER);
        expect(r.contentCompleteness).toMatchObject(shell
          ? { level: 'shell', settled_by: 'budget' }
          : { level: 'full', settled_by: 'probe' });
      } finally {
        settling.mockRestore();
      }
    },
    30000,
  );

  it('code-heavy docs page captures pre/code content', async () => {
    const r = await pool.fetchWithBrowser(`${srv.baseUrl}/code-docs`);
    expect(r.html).toContain(ARTICLE_MARKER);
  }, 30000);
});

// End-to-end through the REAL handleFetch pipeline (router → browser pool →
// extraction), proving the completeness label threads all the way onto the
// public FetchOutput.content_completeness. render_js:'always' forces the
// browser tier — a static shell would not self-escalate from the HTTP tier.
describe('SPA settle corpus → handleFetch content_completeness', () => {
  let hfSrv: CorpusServer;
  let hfPool: BrowserPool;
  let router: SmartRouter;

  beforeAll(async () => {
    hfSrv = await startCorpusServer();
  });
  afterAll(async () => {
    await hfSrv.close();
  });
  beforeEach(() => {
    process.env.PLAYWRIGHT_NAV_TIMEOUT_MS = '10000';
    process.env.PLAYWRIGHT_LOAD_TIMEOUT_MS = '5000';
    resetConfig();
    initDatabase(':memory:');
    hfPool = new BrowserPool();
    const httpClient: HttpClient = { fetch: (url, options) => httpFetch(url, options) };
    const browserPool: BrowserPoolInterface = {
      fetchWithBrowser: (url, options) => hfPool.fetchWithBrowser(url, options),
    };
    router = new SmartRouter({ httpClient, browserPool, pdfProbe: async () => false });
  });
  afterEach(async () => {
    await hfPool.shutdown();
    closeDatabase();
  });

  it('nav-shell page → content_completeness shell/app_shell (has #root → genuine shell stays excluded)', async () => {
    const r = await handleFetch({ url: `${hfSrv.baseUrl}/nav-shell`, render_js: 'always' }, router);
    const out = r.ok ? r.data : ({ ...r } as never);
    expect(out.content_completeness?.level).toBe('shell');
    expect(out.content_completeness?.reason).toBe('app_shell');
  }, 30000);

  it('instant static page → content_completeness.level === "full"', async () => {
    const r = await handleFetch({ url: `${hfSrv.baseUrl}/instant`, render_js: 'always' }, router);
    const out = r.ok ? r.data : ({ ...r } as never);
    expect(out.content_completeness?.level).toBe('full');
  }, 30000);

  it('thin FRAMELESS page → content_completeness partial/thin_content (NOT shell)', async () => {
    // The refinement: a rendered-but-thin page with no frame (example.com / HN
    // shape) must NOT be labeled shell — it is not an un-rendered shell.
    const r = await handleFetch({ url: `${hfSrv.baseUrl}/thin-frameless`, render_js: 'always' }, router);
    const out = r.ok ? r.data : ({ ...r } as never);
    expect(out.content_completeness?.level).toBe('partial');
    expect(out.content_completeness?.reason).toBe('thin_content');
  }, 30000);
});
