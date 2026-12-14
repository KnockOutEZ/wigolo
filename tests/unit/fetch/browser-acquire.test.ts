import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * WHY these tests matter: a fetch that needs a browser used to start a
 * ~500 MB download of the browser engine on its own. The gate now runs pages on
 * the bundled engine when the user installed it, otherwise on the Chrome or
 * Edge already on the machine, and downloads nothing. Each test pins one part:
 * which browser is chosen, that the installed one starts with its sandbox on,
 * and that "no browser" is an answer, never a download.
 */

const mock = vi.hoisted(() => ({
  bundled: false,
  chrome: null as string | null,
  edge: null as string | null,
  warmup: vi.fn(),
}));

vi.mock('playwright', () => {
  const engine = (name: string) => ({ executablePath: () => (mock.bundled && name === 'chromium' ? process.execPath : '/nonexistent/' + name) });
  return { chromium: engine('chromium'), firefox: engine('firefox'), webkit: engine('webkit') };
});

vi.mock('../../../src/fetch/installed-chrome.js', () => ({
  locateInstalledChrome: vi.fn(async () => mock.chrome),
  locateInstalledEdge: vi.fn(async () => mock.edge),
}));

// The installer lives in the warmup command. The gate must never reach it.
vi.mock('../../../src/cli/warmup.js', () => ({ runWarmup: mock.warmup, installBrowser: mock.warmup }));

const {
  BrowserAcquirer,
  BROWSER_UNAVAILABLE_NOTE,
  BROWSER_UNAVAILABLE_ERROR,
  BROWSER_UNAVAILABLE_HINT,
  browserReadyForWork,
  chromiumLaunchOverrides,
  findInstalledBrowser,
  resetInstalledBrowserForTest,
} = await import('../../../src/fetch/browser-acquire.js');

beforeEach(() => {
  mock.bundled = false;
  mock.chrome = null;
  mock.edge = null;
  mock.warmup.mockClear();
  resetInstalledBrowserForTest();
});

describe('chromiumLaunchOverrides', () => {
  it('uses the bundled engine as-is when it is on disk', async () => {
    mock.bundled = true;
    mock.chrome = '/apps/chrome';
    expect(await chromiumLaunchOverrides()).toEqual({});
  });

  it('runs the installed Chrome, sandbox on, when the bundled engine is absent', async () => {
    mock.chrome = '/apps/chrome';
    mock.edge = '/apps/edge';
    expect(await chromiumLaunchOverrides()).toEqual({ executablePath: '/apps/chrome', chromiumSandbox: true });
  });

  it('falls back to Edge when Chrome is not installed', async () => {
    mock.edge = '/apps/edge';
    expect(await findInstalledBrowser()).toEqual({ name: 'Edge', executablePath: '/apps/edge' });
    expect(await chromiumLaunchOverrides()).toEqual({ executablePath: '/apps/edge', chromiumSandbox: true });
  });

  it('reports no browser when neither exists, and looks again next time', async () => {
    expect(await chromiumLaunchOverrides()).toBeNull();
    mock.chrome = '/apps/chrome';
    expect(await chromiumLaunchOverrides()).toEqual({ executablePath: '/apps/chrome', chromiumSandbox: true });
  });
});

describe('BrowserAcquirer.ensureBrowser', () => {
  it('is ready with only an installed Chrome, and downloads nothing', async () => {
    mock.chrome = '/apps/chrome';
    expect(await new BrowserAcquirer().ensureBrowser()).toBe('ready');
    expect(mock.warmup).not.toHaveBeenCalled();
  });

  it('is unavailable with no browser at all, and still downloads nothing', async () => {
    const acquirer = new BrowserAcquirer();
    expect(await acquirer.ensureBrowser()).toBe('unavailable');
    expect(await acquirer.ensureBrowser()).toBe('unavailable');
    expect(mock.warmup).not.toHaveBeenCalled();
  });

  it('latches ready so a later fetch does not look again', async () => {
    const isAvailable = vi.fn(async () => true);
    const acquirer = new BrowserAcquirer({ isAvailable });
    await acquirer.ensureBrowser();
    await acquirer.ensureBrowser();
    expect(isAvailable).toHaveBeenCalledTimes(1);
  });
});

describe('browserReadyForWork', () => {
  it('counts an installed Chrome as the Chromium a fetch needs', () => {
    expect(browserReadyForWork(['chromium'], null)).toBe(false);
    expect(browserReadyForWork(['chromium'], { name: 'Chrome', executablePath: '/apps/chrome' })).toBe(true);
  });

  it('does not let an installed Chrome stand in for a configured Firefox', () => {
    expect(browserReadyForWork(['firefox'], { name: 'Chrome', executablePath: '/apps/chrome' })).toBe(false);
  });
});

describe('no-browser messages', () => {
  it('name both ways to get a browser, in capability language', () => {
    for (const text of [BROWSER_UNAVAILABLE_NOTE, BROWSER_UNAVAILABLE_ERROR, BROWSER_UNAVAILABLE_HINT]) {
      expect(text).toContain('wigolo warmup --browser');
      expect(text).toContain('Chrome or Edge');
      expect(text).not.toMatch(/playwright|chromium|puppeteer/i);
    }
  });
});
