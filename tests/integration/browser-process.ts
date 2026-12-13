import { afterAll, afterEach, beforeAll, inject, vi, type TestContext } from 'vitest';
import { chromium, type BrowserServer } from 'playwright';

export function requireBrowser(ctx: TestContext) {
  const reason = inject('browserSkipReason');
  if (reason) ctx.skip(reason);
}

// Under CPU load on macOS the engine can outlive its disconnected client.
// Own each real process separately so cleanup can reap it after the pool
// closes its connection, without waiting for a graceful OS exit.
export function ownBrowserProcesses(lifetime: 'test' | 'suite' = 'test') {
  const servers = new Set<BrowserServer>();

  beforeAll(() => {
    const endpoint = inject('browserEndpoint');
    const launch = vi.spyOn(chromium, 'launch').mockImplementation(async (options) => {
      if (endpoint) return chromium.connect(endpoint);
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
