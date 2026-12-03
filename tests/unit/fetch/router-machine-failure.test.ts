import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { resetConfig } from '../../../src/config.js';

vi.mock('../../../src/fetch/auth.js', () => ({
  getAuthOptions: vi.fn(async () => null),
}));

import { SmartRouter } from '../../../src/fetch/router.js';
import type { HttpClient, BrowserPoolInterface } from '../../../src/fetch/router.js';
import type { BrowserAcquirer, AcquireOutcome } from '../../../src/fetch/browser-acquire.js';
import { BrowserLaunchError, MACHINE_FAILURE_CODES } from '../../../src/fetch/machine-failure.js';
import type { StageError } from '../../../src/types.js';

// WHY: the search cache keeps a failed page read for a day unless its
// fetch_failed code is in MACHINE_FAILURE_CODES, the set of failures caused by
// this machine (no browser engine that can run), which clear once the machine
// is fixed. A launch failure that reaches the caller as raw text, or a router
// code the set does not hold, is cached as a fault of the page.

const SPA_SHELL = '<html><head></head><body><div id="root"></div></body></html>';

const LAUNCH_ERROR = new Error(
  'browserType.launch: Target page, context or browser has been closed\n' +
    'Browser logs:\n/ms-playwright/chromium-1134/chrome-linux/chrome: error while loading shared libraries: libnss3.so',
);

function spaHttpClient(): HttpClient {
  return {
    fetch: vi.fn(async (url: string) => ({
      url,
      finalUrl: url,
      html: SPA_SHELL,
      contentType: 'text/html',
      statusCode: 200,
      headers: {},
    })),
  };
}

function acquirer(outcome: AcquireOutcome): BrowserAcquirer {
  return { ensureBrowser: vi.fn(async () => outcome) } as unknown as BrowserAcquirer;
}

function launchFailingPool(): BrowserPoolInterface {
  return { fetchWithBrowser: vi.fn(async () => { throw new BrowserLaunchError(LAUNCH_ERROR); }) };
}

const stealthStatic = vi.fn(async (url: string) => ({ url, html: SPA_SHELL, text: '' }));

function asStageError(result: unknown): StageError {
  expect(result).toHaveProperty('error');
  return result as StageError;
}

// Every way the router reports that this machine cannot run a browser engine.
const MACHINE_PATHS: Array<[string, () => Promise<unknown>]> = [
  ['engine not installed, no lower-tier content', () =>
    new SmartRouter({ httpClient: spaHttpClient(), browserPool: launchFailingPool(), pdfProbe: async () => false, browserAcquirer: acquirer('unavailable') })
      .fetch('https://a.example/doc', { renderJs: 'always' })],
  ['engine installed but fails to launch', () =>
    new SmartRouter({ httpClient: spaHttpClient(), browserPool: launchFailingPool(), pdfProbe: async () => false, browserAcquirer: acquirer('ready') })
      .fetch('https://b.example/doc')],
  ['no browser engine configured', () =>
    new SmartRouter({ httpClient: spaHttpClient(), pdfProbe: async () => false, browserAcquirer: acquirer('ready') })
      .fetch('https://c.example/doc')],
  ['stealth: engine not installed', () =>
    new SmartRouter({
      httpFetcher: stealthStatic,
      playwrightFetcher: vi.fn(async () => { throw Object.assign(new Error('playwright_not_installed'), { hint: 'install' }); }),
      browserAcquirer: acquirer('ready'),
    }).fetch('https://d.example/doc', { mode: 'stealth' })],
  ['stealth: engine fails to launch', () =>
    new SmartRouter({
      httpFetcher: stealthStatic,
      playwrightFetcher: vi.fn(async () => { throw new BrowserLaunchError(LAUNCH_ERROR); }),
      browserAcquirer: acquirer('ready'),
    }).fetch('https://e.example/doc', { mode: 'stealth' })],
];

describe('SmartRouter machine-side failures', () => {
  const originalEnv = process.env;
  beforeEach(() => {
    process.env = { ...originalEnv };
    resetConfig();
  });
  afterEach(() => {
    process.env = originalEnv;
    resetConfig();
    vi.clearAllMocks();
  });

  it.each(MACHINE_PATHS)('%s returns a code the search cache treats as unread', async (_name, run) => {
    const result = asStageError(await run());
    expect(MACHINE_FAILURE_CODES.has(result.error)).toBe(true);
    expect(result.stage).toBe('fetch');
    expect(result.hint).toBeTruthy();
  });

  // Fails if the router stops producing a code the cache lists, or the cache
  // lists a code the router never produces.
  it('the codes the router produces are exactly the cache set', async () => {
    const produced = new Set<string>();
    for (const [, run] of MACHINE_PATHS) produced.add(asStageError(await run()).error);
    expect(produced).toEqual(new Set(MACHINE_FAILURE_CODES));
  });

  it('a launch failure keeps the first line of the launch error as the reason', async () => {
    const result = asStageError(await MACHINE_PATHS[1][1]());
    expect(result.error).toBe('browser_engine_unavailable');
    expect(result.error_reason).toContain('Target page, context or browser has been closed');
    expect(result.error_reason).not.toContain('libnss3');
  });

  it('a router with no browser engine configured never starts an install', async () => {
    const acq = acquirer('ready');
    const router = new SmartRouter({ httpClient: spaHttpClient(), pdfProbe: async () => false, browserAcquirer: acq });
    await router.fetch('https://f.example/doc');
    expect(acq.ensureBrowser).not.toHaveBeenCalled();
  });

  // A failure of the page itself must not be relabelled as a machine fault, or
  // the cache would re-read a dead page on every call.
  it('a page error from a running browser engine still propagates', async () => {
    const pool: BrowserPoolInterface = {
      fetchWithBrowser: vi.fn(async () => { throw new Error('page.goto: net::ERR_NAME_NOT_RESOLVED'); }),
    };
    const router = new SmartRouter({ httpClient: spaHttpClient(), browserPool: pool, pdfProbe: async () => false, browserAcquirer: acquirer('ready') });
    await expect(router.fetch('https://g.example/doc')).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  });

  it('a page error from the stealth browser keeps its own code', async () => {
    const router = new SmartRouter({
      httpFetcher: stealthStatic,
      playwrightFetcher: vi.fn(async () => { throw new Error('page.goto: net::ERR_NAME_NOT_RESOLVED'); }),
      browserAcquirer: acquirer('ready'),
    });
    const result = asStageError(await router.fetch('https://h.example/doc', { mode: 'stealth' }));
    expect(result.error).toBe('playwright_fetch_failed');
  });
});
