// WHY: during a server stop, the shutdown waits for calls in flight to settle
// before it closes the browser and the database. A fetch whose HTTP answer
// arrives in that window and is too thin to use falls back to a browser. If
// that starts one, the stop has to wait for a browser launch, and a browser
// started after (or while) the close ran is left running, which holds the
// event loop open until the forced exit aborts the process.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';

interface FakeBrowser {
  newContext: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

// Each launch() is pending until the test settles it (or settles at once when
// `holdLaunches` is off), and yields its own browser so a leaked one shows up
// as an unclosed browser.
const starts: Array<{ resolve: () => void; browser: FakeBrowser }> = [];
let holdLaunches = false;
// When set, a new page waits for it.
let pageGate: Promise<void> | null = null;
let pagesAsked = 0;
const pages: Array<{ goto: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }> = [];

vi.mock('node:dns', () => import('../../helpers/public-dns.js'));
vi.mock('playwright', () => {
  const launch = vi.fn(() => new Promise((resolve) => {
    const browser: FakeBrowser = {
      newContext: vi.fn().mockResolvedValue({
        close: vi.fn().mockResolvedValue(undefined),
        newPage: vi.fn().mockImplementation(async () => {
          pagesAsked++;
          await pageGate;
          const page = { goto: vi.fn(() => new Promise(() => {})), close: vi.fn().mockResolvedValue(undefined) };
          pages.push(page);
          return page;
        }),
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const start = { resolve: () => resolve(browser), browser };
    starts.push(start);
    if (!holdLaunches) start.resolve();
  }));
  const stub = { launch, executablePath: () => process.execPath };
  return { chromium: stub, firefox: stub, webkit: stub };
});

vi.mock('../../../src/fetch/auth.js', () => ({
  getAuthOptions: vi.fn(async () => null),
}));

// Report the browser engine as installed so the fallback reaches the browser.
vi.mock('../../../src/fetch/browser-acquire.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/fetch/browser-acquire.js')>();
  return {
    ...actual,
    BrowserAcquirer: class {
      ensureBrowser = vi.fn(async () => 'ready');
    },
  };
});

const { SmartRouter } = await import('../../../src/fetch/router.js');
const { MultiBrowserPool } = await import('../../../src/fetch/browser-pool.js');
const { getDaemonBrowser, closeDaemonBrowser, fetchWithPlaywright } = await import('../../../src/fetch/playwright-tier.js');
const { beginShutdown, _resetShutdownForTest } = await import('../../../src/util/shutdown.js');

const SPA_SHELL_HTML = '<html><head></head><body><div id="root"></div></body></html>';
const tick = () => new Promise((r) => setTimeout(r, 10));
const unclosed = () => starts.filter((s) => s.browser.close.mock.calls.length === 0).length;

/** An HTTP tier whose answer arrives just after the stop began, too thin to use. */
function httpAnsweringDuringShutdown() {
  return {
    fetch: vi.fn(async (url: string) => {
      beginShutdown();
      return { url, finalUrl: url, html: SPA_SHELL_HTML, contentType: 'text/html', statusCode: 200, headers: {} };
    }),
  };
}

beforeEach(() => {
  resetConfig();
  _resetShutdownForTest();
  starts.length = 0;
  pages.length = 0;
  holdLaunches = false;
  pageGate = null;
  pagesAsked = 0;
});

afterEach(async () => {
  _resetShutdownForTest();
  await closeDaemonBrowser().catch(() => {});
  resetConfig();
});

describe('a fetch that falls back to the browser during shutdown', () => {
  it('does not start the pooled browser', async () => {
    const httpClient = httpAnsweringDuringShutdown();
    const pool = new MultiBrowserPool();
    const router = new SmartRouter(httpClient, pool);

    await expect(router.fetch('https://spa.test/page')).rejects.toThrow(/shutting down/);

    expect(httpClient.fetch).toHaveBeenCalledTimes(1);
    expect(starts).toHaveLength(0);
    await pool.shutdown();
  });

  it('does not start the shared browser on the stealth path', async () => {
    const httpClient = httpAnsweringDuringShutdown();
    const router = new SmartRouter(httpClient, new MultiBrowserPool());

    // The stealth path reports a failed browser step as a stage error.
    const r = await router.fetch('https://spa.test/page', { mode: 'stealth' });
    expect(r).toMatchObject({ error: 'playwright_fetch_failed' });

    expect(httpClient.fetch).toHaveBeenCalledTimes(1);
    expect(starts).toHaveLength(0);
  });
});

describe('a fetch that has not reached the browser yet', () => {
  it('makes no request at all once the stop began', async () => {
    const httpClient = httpAnsweringDuringShutdown();
    const router = new SmartRouter(httpClient, new MultiBrowserPool());
    beginShutdown();

    await expect(router.fetch('https://spa.test/page')).rejects.toThrow(/shutting down/);
    expect(httpClient.fetch).not.toHaveBeenCalled();
  });
});

describe('browser starts refused once a shutdown began', () => {
  // A search in flight asks the pool to prewarm its browser.
  it('the pool prewarm launches nothing', async () => {
    const pool = new MultiBrowserPool();
    beginShutdown();

    await pool.warm();
    expect(starts).toHaveLength(0);
  });

  // The router passes its own cancelled signal, but other callers (extract's
  // stealth tables path, watch checks) call the browser layers without one.
  it('the pool refuses a fetch that carries no signal', async () => {
    const pool = new MultiBrowserPool();
    beginShutdown();

    await expect(pool.fetchWithBrowser('https://spa.test/page')).rejects.toThrow(/shutting down/);
    expect(starts).toHaveLength(0);
  });

  it('the pool refuses a fetch after its own close, on every browser path', async () => {
    const pool = new MultiBrowserPool();
    await pool.shutdown();

    await expect(pool.fetchWithBrowser('https://spa.test/page', { stealth: true })).rejects.toThrow(/shut down/);
    expect(starts).toHaveLength(0);
  });

  // The server closes the pool only after the stop began. A late fetch must
  // report the stop, not a plain pool error that a caller would take for a
  // failure of the page.
  it('a fetch after the server stop closed the pool reports the stop', async () => {
    const pool = new MultiBrowserPool();
    beginShutdown();
    await pool.shutdown();

    await expect(pool.fetchWithBrowser('https://spa.test/page')).rejects.toMatchObject({ name: 'AbortError' });
    expect(starts).toHaveLength(0);
  });

  it('the shared browser is not launched when the stop begins during its install check', async () => {
    const launching = getDaemonBrowser();
    beginShutdown();

    await expect(launching).rejects.toThrow(/shutting down/);
    expect(starts).toHaveLength(0);
  });

  it('the shared browser is not started again', async () => {
    beginShutdown();

    await expect(getDaemonBrowser()).rejects.toThrow(/shutting down/);
    expect(starts).toHaveLength(0);
  });
});

describe('a shared-browser page still loading at shutdown', () => {
  it('is closed and the fetch ends at once, though its caller passed no signal', async () => {
    const fetching = fetchWithPlaywright('https://spa.test/page', { timeoutMs: 30_000 });
    fetching.catch(() => {});
    await vi.waitFor(() => expect(pages).toHaveLength(1));

    beginShutdown();

    await expect(fetching).rejects.toMatchObject({ name: 'AbortError' });
    expect(pages[0].close).toHaveBeenCalled();
  });
});

describe('a shared-browser page opened while the stop began', () => {
  it('never starts its navigation', async () => {
    let openPage = (): void => {};
    pageGate = new Promise((resolve) => { openPage = resolve; });
    const fetching = fetchWithPlaywright('https://spa.test/page', { timeoutMs: 30_000 });
    fetching.catch(() => {});
    await vi.waitFor(() => expect(pagesAsked).toBe(1));
    beginShutdown();
    openPage();

    await expect(fetching).rejects.toMatchObject({ name: 'AbortError' });
    expect(pages).toHaveLength(1);
    expect(pages[0].goto).not.toHaveBeenCalled();
    expect(pages[0].close).toHaveBeenCalled();
  });
});

describe('a shared browser launch still running at shutdown', () => {
  it('is closed when it finishes, not kept', async () => {
    holdLaunches = true;
    const launching = getDaemonBrowser();
    launching.catch(() => {});
    await tick();
    expect(starts).toHaveLength(1);

    beginShutdown();
    starts[0].resolve();

    await expect(launching).rejects.toThrow(/shutting down/);
    expect(unclosed()).toBe(0);
  });

  it('is waited for by the close, which then closes it', async () => {
    holdLaunches = true;
    const launching = getDaemonBrowser();
    await tick();

    let closed = false;
    const closing = closeDaemonBrowser().then(() => { closed = true; });
    await tick();
    expect(closed).toBe(false);

    starts[0].resolve();
    await Promise.all([launching, closing]);

    expect(starts).toHaveLength(1);
    expect(unclosed()).toBe(0);
  });
});
