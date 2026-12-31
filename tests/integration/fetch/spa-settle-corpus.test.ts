import { ownBrowserProcesses, requireBrowser } from '../browser-process.js';
import { vi, inject, describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as settle from '../../../src/fetch/settle.js';
import type { Page } from 'playwright';
import { CONTENT_METRICS_SOURCE, DOM_VERDICT_SOURCE, HYDRATION_PROBE_SOURCE } from '../../../src/fetch/hydration-probe.js';
import { BrowserPool } from '../../../src/fetch/browser-pool.js';
import { SmartRouter, type BrowserPoolInterface, type HttpClient } from '../../../src/fetch/router.js';
import { httpFetch } from '../../../src/fetch/http-client.js';
import { handleFetch } from '../../../src/tools/fetch.js';
import { initDatabase, closeDatabase } from '../../../src/cache/db.js';
import { resetConfig } from '../../../src/config.js';
import { publicNamesFor } from '../../helpers/outbound-origin.js';
import { startCorpusServer, type CorpusServer } from './spa-settle-corpus/server.js';
import { ARTICLE_MARKER, NAV_MARKER } from './spa-settle-corpus/fixtures.js';

ownBrowserProcesses();

let srv: CorpusServer;
let names: Awaited<ReturnType<typeof publicNamesFor>> | undefined;
let pool: BrowserPool;

beforeAll(async () => {
  if (inject('browserSkipReason')) return;
  srv = await startCorpusServer();
  // A public page uses the pooled context these tests control.
  names = await publicNamesFor(Number(new URL(srv.baseUrl).port));
});
afterAll(async () => {
  await names?.close();
  await srv?.close();
});
beforeEach(requireBrowser);
beforeEach(() => {
  process.env.PLAYWRIGHT_NAV_TIMEOUT_MS = '10000';
  process.env.PLAYWRIGHT_LOAD_TIMEOUT_MS = '5000';
  resetConfig();
  pool = new BrowserPool();
});
afterEach(async () => {
  await pool?.shutdown();
});

function observeCapture(page: Page, route: string, probeAt: number) {
  const navigate = page.goto.bind(page);
  let ready!: () => void;
  const navigated = new Promise<void>(resolve => { ready = resolve; });
  const goto = vi.spyOn(page, 'goto').mockImplementation(async (...args) => {
    const response = await navigate(...args);
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    ready();
    return response;
  });

  // Network idle is measured outside the page clock. Keep the real request
  // and charge its slice (or the delayed mount) to the shared deadline.
  const network = vi.fn(page.waitForLoadState.bind(page));
  const idle = vi.spyOn(page, 'waitForLoadState');
  if (route !== 'never-idle') {
    idle.mockImplementationOnce((...args) =>
      network(...args).finally(() => new Promise<void>(resolve => setTimeout(resolve, probeAt))),
    );
  }
  const probe = vi.spyOn(page, 'waitForFunction');
  // The remote browser times polling in real seconds. At a controlled mount
  // the actual predicate must already be true before any more time passes.
  if (route !== 'nav-shell') {
    probe.mockImplementationOnce(async source => {
      const result = await page.evaluateHandle(source);
      if (await result.jsonValue() !== true) throw new Error('Not hydrated at the controlled deadline');
      return result;
    });
  }
  const sleep = vi.spyOn(page, 'waitForTimeout').mockImplementation(ms =>
    new Promise(resolve => setTimeout(resolve, ms)),
  );
  const capture = vi.spyOn(page, 'content');
  const evaluate = vi.spyOn(page, 'evaluate');
  const close = vi.spyOn(page, 'close');

  // Drain only real protocol reads and cleanup. A shell's probe stays
  // pending until the budget wins. Never await the fetch or an extra wait.
  const io = [network, capture, close, ...(route === 'nav-shell' ? [] : [probe])];
  async function drain() {
    let count = 0;
    for (;;) {
      await new Promise<void>(resolve => setImmediate(resolve));
      const calls: unknown[] = io.flatMap(spy => spy.mock.results.map(result => result.value));
      evaluate.mock.calls.forEach(([source], i) => {
        if (source === DOM_VERDICT_SOURCE || source === CONTENT_METRICS_SOURCE) {
          calls.push(evaluate.mock.results[i].value);
        }
      });
      if (calls.length === count) return;
      count = calls.length;
      await Promise.allSettled(calls);
    }
  }
  return { page, navigated, goto, idle, probe, sleep, capture, drain };
}

describe('SPA settle corpus (real browser)', () => {
  it.each([
    { route: 'delayed?ms=300', mount: 300 },
    { route: 'delayed?ms=1500', mount: 1500 },
    { route: 'delayed?ms=5000', mount: 5000 },
    { route: 'nav-shell', mount: 0 },
    { route: 'never-idle', mount: 0 },
    { route: 'instant', mount: 0 },
    { route: 'ticker', mount: 0 },
  ])('captures $route after one settle without extra waits', async ({ route, mount }) => {
    const shell = route === 'nav-shell';
    const idleMs = route === 'never-idle' ? 2000 : 500;
    const probeAt = mount || idleMs;
    const ctx = await pool.acquire();
    await ctx.clock.install({ time: 0 });
    await ctx.clock.pauseAt(60_000);
    const settling = vi.spyOn(settle, 'settlePage');
    const observed = ctx.waitForEvent('page').then(page => observeCapture(page, route, probeAt));

    pool.release(ctx);

    try {
      const fetch = pool.fetchWithBrowser(`http://corpus.example.test/${route}`);
      const { page, navigated, goto, idle, probe, sleep, capture, drain } = await observed;
      await Promise.race([navigated, fetch]);
      await drain();
      async function advance(ms: number) {
        await ctx.clock.runFor(ms);
        await vi.advanceTimersByTimeAsync(ms);
        await drain();
      }
      if (mount) {
        await advance(mount - 1);
        expect(await page.locator('article').count()).toBe(0);
        expect(await page.evaluate(HYDRATION_PROBE_SOURCE)).toBe(false);
        await advance(1);
      } else {
        await advance(idleMs);
      }
      if (shell) {
        // An early budget timer returns the same shell and label as a full wait.
        const beforeWait = capture.mock.calls.length;
        for (let left = 6000 - idleMs - 1; left > 0; left -= settle.STABILITY_TICK_MS) {
          await advance(Math.min(left, settle.STABILITY_TICK_MS));
        }
        expect(capture).toHaveBeenCalledTimes(beforeWait);
        await advance(1);
      }

      const pending = Symbol('capture still pending at settle deadline');
      const r = await Promise.race([fetch, Promise.resolve(pending)]);
      if (typeof r === 'symbol') throw new Error(String(r));
      expect(settling).toHaveBeenCalledTimes(1);
      expect(idle.mock.calls).toEqual([['networkidle', { timeout: 2000 }]]);
      expect(probe).toHaveBeenCalledTimes(1);
      expect(probe).toHaveBeenCalledWith(HYDRATION_PROBE_SOURCE, undefined, { timeout: 6000 - probeAt });
      expect(sleep).not.toHaveBeenCalled();
      expect(goto).toHaveBeenCalledBefore(settling);
      expect(settling).toHaveBeenCalledBefore(idle);
      expect(idle).toHaveBeenCalledBefore(probe);
      expect(capture.mock.invocationCallOrder.at(-1)).toBeGreaterThan(probe.mock.invocationCallOrder[0]);
      expect(r.html).toContain(shell ? NAV_MARKER : ARTICLE_MARKER);
      expect(r.contentCompleteness).toMatchObject(shell
        ? { level: 'shell', settled_by: 'budget' }
        : { level: 'full', settled_by: 'probe' });
    } finally {
      vi.useRealTimers();
      settling.mockRestore();
    }
  }, 30000);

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
    if (inject('browserSkipReason')) return;
    hfSrv = await startCorpusServer();
  });
  afterAll(async () => {
    await hfSrv?.close();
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
    await hfPool?.shutdown();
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
