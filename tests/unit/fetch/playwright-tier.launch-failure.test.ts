import { describe, it, expect, vi, afterEach } from 'vitest';

// WHY: the stealth fetch starts its own browser. When that browser is installed
// but will not start, the router can only report the machine-side code if the
// failure arrives typed; raw launch text is reported as a fault of the page.

const launch = vi.fn(async () => {
  throw new Error('browserType.launch: Target page, context or browser has been closed\nBrowser logs: ...');
});

vi.mock('playwright', () => ({
  // An executable that exists, so the install check passes and the launch runs.
  chromium: { launch, executablePath: () => process.execPath },
  firefox: { executablePath: () => '' },
  webkit: { executablePath: () => '' },
}));

const { fetchWithPlaywright, closeDaemonBrowser } = await import('../../../src/fetch/playwright-tier.js');
const { BrowserLaunchError } = await import('../../../src/fetch/machine-failure.js');

describe('stealth browser that will not start', () => {
  afterEach(async () => {
    await closeDaemonBrowser();
    launch.mockClear();
  });

  it('rejects with a BrowserLaunchError, and the next fetch tries the start again', async () => {
    await expect(fetchWithPlaywright('https://example.com/')).rejects.toBeInstanceOf(BrowserLaunchError);
    await expect(fetchWithPlaywright('https://example.com/')).rejects.toBeInstanceOf(BrowserLaunchError);
    expect(launch).toHaveBeenCalledTimes(2);
  });
});
