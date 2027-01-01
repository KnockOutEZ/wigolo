import { afterAll, afterEach, beforeAll, inject, vi, type TestContext } from 'vitest';
import { chromium, type Browser, type BrowserServer, type LaunchOptions } from 'playwright';

export function requireBrowser(ctx: TestContext) {
  const reason = inject('browserSkipReason');
  if (reason) ctx.skip(reason);
}

/** A browser shared by many tests has no proxy of its own, so give each context the one its launch asked for. */
function behindProxy(browser: Browser, proxy: LaunchOptions['proxy']): Browser {
  if (!proxy) return browser;
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  browser.newContext = (options) => newContext({ proxy, ...options });
  browser.newPage = (options) => newPage({ proxy, ...options });
  return browser;
}

// Under CPU load on macOS the engine can outlive its disconnected client.
// Own each real process separately so cleanup can reap it after the pool
// closes its connection, without waiting for a graceful OS exit.
export function ownBrowserProcesses(lifetime: 'test' | 'suite' = 'test') {
  const servers = new Set<BrowserServer>();

  beforeAll(() => {
    const endpoint = inject('browserEndpoint');
    const launch = vi.spyOn(chromium, 'launch').mockImplementation(async (options) => {
      if (endpoint) return behindProxy(await chromium.connect(endpoint), options?.proxy);
      const server = await chromium.launchServer({ ...options, host: '127.0.0.1' });
      servers.add(server);
      return chromium.connect(server.wsEndpoint());
    });
    return () => launch.mockRestore();
  });

  async function reap() {
    await Promise.all([...servers].map(async server => {
      await server.kill();
      servers.delete(server);
    }));
  }

  if (lifetime === 'test') afterEach(reap);
  afterAll(reap);
}
