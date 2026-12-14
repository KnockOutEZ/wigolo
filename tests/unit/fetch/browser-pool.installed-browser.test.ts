import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';

/**
 * WHY: without the bundled engine, a page that needs a browser must run on the
 * Chrome or Edge already installed, not trigger a download. The installed
 * browser is the user's own, so it starts headless and with its sandbox on;
 * the browser driver turns the sandbox off unless told otherwise.
 */

const state = vi.hoisted(() => ({
  launchCalls: [] as Array<Record<string, unknown>>,
  bundled: false,
  chrome: null as string | null,
}));

function makePage() {
  return {
    goto: vi.fn().mockResolvedValue({
      status: () => 200,
      url: () => 'https://example.com',
      headers: () => ({ 'content-type': 'text/html' }),
    }),
    waitForLoadState: vi.fn().mockResolvedValue(undefined),
    waitForFunction: vi.fn().mockResolvedValue(undefined),
    evaluate: vi.fn().mockImplementation((src: string) =>
      typeof src === 'string' && src.includes('hasContent')
        ? Promise.resolve({ hasContent: true, hasSpaRoot: false, nearEmpty: false })
        : Promise.resolve({ textLen: 1000, nodes: 8 })),
    content: vi.fn().mockResolvedValue('<html><body>ok</body></html>'),
    screenshot: vi.fn().mockResolvedValue(Buffer.from('x')),
    setExtraHTTPHeaders: vi.fn().mockResolvedValue(undefined),
    on: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

function makeContext() {
  return {
    addInitScript: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    newPage: vi.fn().mockResolvedValue(makePage()),
    cookies: vi.fn().mockResolvedValue([]),
  };
}

function makeBrowser() {
  return {
    version: vi.fn(() => '142.0.7444.0'),
    newContext: vi.fn().mockImplementation(() => Promise.resolve(makeContext())),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

vi.mock('playwright', () => {
  const launch = vi.fn().mockImplementation((opts: Record<string, unknown>) => {
    state.launchCalls.push(opts);
    return Promise.resolve(makeBrowser());
  });
  const executablePath = () => (state.bundled ? process.execPath : '/nonexistent/bundled');
  const stub = { launch, executablePath };
  return { chromium: stub, firefox: stub, webkit: stub };
});

vi.mock('../../../src/fetch/installed-chrome.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/fetch/installed-chrome.js')>()),
  locateInstalledChrome: async () => state.chrome,
  locateInstalledEdge: async () => null,
}));

const { MultiBrowserPool } = await import('../../../src/fetch/browser-pool.js');
const { resetInstalledBrowserForTest } = await import('../../../src/fetch/browser-acquire.js');

describe('browser pool on a machine without the bundled engine', () => {
  beforeEach(() => {
    state.launchCalls = [];
    state.bundled = false;
    state.chrome = '/apps/chrome';
    resetInstalledBrowserForTest();
    resetConfig();
  });
  afterEach(() => {
    delete process.env.WIGOLO_BROWSER_CHANNEL;
    resetConfig();
  });

  it('runs a page on the installed Chrome, headless, sandbox on', async () => {
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://a.example');
    await pool.shutdown();

    expect(result.method).toBe('browser');
    expect(state.launchCalls).toHaveLength(1);
    expect(state.launchCalls[0]).toMatchObject({ executablePath: '/apps/chrome', chromiumSandbox: true, headless: true });
  });

  it('runs a stealth read on the installed Chrome with the sandbox on', async () => {
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://a.example', { stealth: true });
    await pool.shutdown();

    expect(state.launchCalls[0]).toMatchObject({ executablePath: '/apps/chrome', chromiumSandbox: true });
    expect(state.launchCalls[0].args).not.toContain('--no-sandbox');
  });

  it('keeps the sandbox on when the opt-in installed-browser channel is used', async () => {
    process.env.WIGOLO_BROWSER_CHANNEL = 'chrome';
    resetConfig();
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://a.example', { stealth: true });
    await pool.shutdown();

    expect(state.launchCalls[0]).toMatchObject({ channel: 'chrome', chromiumSandbox: true });
  });

  it('uses the bundled engine unchanged when it is on disk', async () => {
    state.bundled = true;
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://a.example');
    await pool.shutdown();

    expect(state.launchCalls[0].executablePath).toBeUndefined();
    expect(state.launchCalls[0].chromiumSandbox).toBeUndefined();
  });
});
