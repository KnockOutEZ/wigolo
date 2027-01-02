import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';

const launchCalls: Array<Record<string, unknown>> = [];
const contextCalls: Array<Record<string, unknown>> = [];

function makePage() {
  return {
    goto: vi.fn().mockResolvedValue({
      status: () => 200,
      url: () => 'https://example.com',
      headers: () => ({ 'content-type': 'text/html' }),
    }),
    waitForLoadState: vi.fn().mockResolvedValue(undefined),
    waitForFunction: vi.fn().mockResolvedValue(undefined),
    // settlePage reads content metrics + the final DOM verdict via evaluate.
    evaluate: vi.fn().mockImplementation((src: string) =>
      typeof src === 'string' && src.includes('hasContent')
        ? Promise.resolve({ hasContent: true, hasSpaRoot: false, nearEmpty: false })
        : Promise.resolve({ textLen: 1000, nodes: 8 })),
    content: vi.fn().mockResolvedValue('<html><body>ok content long enough to pass</body></html>'),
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
    addCookies: vi.fn().mockResolvedValue(undefined),
  };
}

function makeBrowser() {
  return {
    newContext: vi.fn().mockImplementation(async (opts?: Record<string, unknown>) => {
      contextCalls.push(opts ?? {});
      return makeContext();
    }),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

vi.mock('node:dns', () => import('../../helpers/public-dns.js'));
// Direct connections to the public test address, sent to a server on this machine instead.
const direct = vi.hoisted(() => ({ port: 0, dials: 0 }));
vi.mock('node:net', async (original) => {
  const net = await original<typeof import('node:net')>();
  const connect = (options: import('node:net').TcpNetConnectOpts) => {
    if (options.host !== '93.184.216.34') return net.connect(options);
    direct.dials++;
    return net.connect({ host: '127.0.0.1', port: direct.port });
  };
  return { ...net, connect };
});
vi.mock('playwright', () => {
  const launch = vi.fn().mockImplementation((opts: Record<string, unknown>) => {
    launchCalls.push(opts);
    return Promise.resolve(makeBrowser());
  });
  const stub = { launch };
  return { chromium: { ...stub, executablePath: () => process.execPath }, firefox: stub, webkit: stub };
});

import { closeDaemonBrowser, fetchWithPlaywright } from '../../../src/fetch/playwright-tier.js';
import { MultiBrowserPool } from '../../../src/fetch/browser-pool.js';
import { installProxyDispatcher, resetProxyDispatcher } from '../../../src/fetch/proxy-dispatcher.js';
import { closeOperatorProxies, getThrough, operatorProxy } from '../../helpers/operator-proxy.js';

const originalEnv = process.env;

describe('browser-pool proxy launch option', () => {
  beforeEach(() => {
    process.env = { ...originalEnv };
    launchCalls.length = 0;
    contextCalls.length = 0;
    resetConfig();
  });
  afterEach(async () => {
    resetProxyDispatcher();
    await closeDaemonBrowser();
    await closeOperatorProxies();
    process.env = originalEnv;
    resetConfig();
  });

  /** The proxy the browser was launched with: the address filter on this machine, never the operator's. */
  function launchedBehind(): string {
    expect(launchCalls.length).toBeGreaterThan(0);
    const proxy = launchCalls.at(-1)!.proxy as { server: string };
    expect(Object.keys(proxy)).toEqual(['server']);
    expect(proxy.server).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    return proxy.server;
  }

  it('launches behind the address filter when no proxy is configured', async () => {
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://example.com', {});
    expect(await getThrough(launchedBehind(), 'http://127.0.0.1:9/')).toBe(403);
  });

  // A hosted browser that fails to connect falls back to the pooled one, which keeps the proxy.
  it.each([['with stealth', true, null], ['without stealth', false, null], ['with a hosted browser set', false, 'ws://127.0.0.1:9']])(
    'forceNoProxy %s keeps the browser off the HTTP_PROXY proxy',
    async (_name, stealth, wss) => {
      const operator = await operatorProxy();
      for (const k of ['USE_PROXY', 'PROXY_URL', 'http_proxy', 'https_proxy', 'HTTPS_PROXY', 'NO_PROXY', 'no_proxy']) delete process.env[k];
      process.env.HTTP_PROXY = operator.url;
      process.env.WIGOLO_BROWSER_CHANNEL = 'chromium';
      resetConfig();
      installProxyDispatcher();
      const pool = new MultiBrowserPool();
      await pool.fetchWithBrowser('https://example.com', {});
      const viaOperator = launchedBehind();
      if (wss) process.env.WIGOLO_SCRAPING_BROWSER_WSS = wss;
      resetConfig();
      await pool.fetchWithBrowser('https://example.com', { stealth, forceNoProxy: true });
      const goesDirect = launchedBehind();

      const site = await operatorProxy();
      direct.port = Number(new URL(site.url).port);
      direct.dials = 0;
      await getThrough(viaOperator, 'http://93.184.216.34/');
      expect([operator.requests.length, direct.dials]).toEqual([1, 0]);
      expect(await getThrough(goesDirect, 'http://93.184.216.34/')).toBe(200);
      expect([operator.requests.length, direct.dials]).toEqual([1, 1]);
    },
  );

  it.each([['a plain password', 's3cret', 's3cret'], ['a stray %', 's3%cret', 's3%cret'], ['an escape', 's3%40cret', 's3@cret']])(
    'sends the browser through the configured proxy, with %s kept out of the launch options',
    async (_name, typed, sent) => {
      const operator = await operatorProxy();
      process.env.USE_PROXY = 'true';
      process.env.PROXY_URL = operator.url.replace('http://', `http://alice:${typed}@`);
      resetConfig();
      await new MultiBrowserPool().fetchWithBrowser('https://example.com', {});
      expect(JSON.stringify(launchCalls.map(({ env: _env, ...options }) => options))).not.toContain('alice');
      await getThrough(launchedBehind(), 'http://93.184.216.34/');
      const auth = `Basic ${Buffer.from(`alice:${sent}`).toString('base64')}`;
      expect(operator.requests).toEqual([{ url: 'http://93.184.216.34/', auth }]);
    },
  );

  // Pages share one browser whose filter follows the operator's LAN setting. A watch
  // check is stricter than that setting, so its page needs a filter of its own.
  it.each<[string, (o: { allowPrivate?: boolean }) => Promise<unknown>]>([
    ['pooled', (o) => new MultiBrowserPool().fetchWithBrowser('https://example.com', o)],
    ['stealth', (o) => new MultiBrowserPool().fetchWithBrowser('https://example.com', { ...o, stealth: true })],
    ['shared', (o) => fetchWithPlaywright('https://example.com', o)],
  ])(
    'puts a %s page that may not reach the LAN behind a filter that refuses it', async (_name, open) => {
      const operator = await operatorProxy();
      process.env.USE_PROXY = 'true';
      process.env.PROXY_URL = operator.url;
      process.env.WIGOLO_BROWSER_CHANNEL = 'chromium';
      process.env.WIGOLO_FETCH_ALLOW_PRIVATE = '1';
      resetConfig();
      const filter = () => (contextCalls.at(-1)?.proxy as { server: string } | undefined)?.server ?? launchedBehind();

      await open({ allowPrivate: false });
      expect(await getThrough(filter(), 'http://10.0.0.5/')).toBe(403);
      expect(operator.requests).toHaveLength(0);

      contextCalls.length = 0;
      await open({});
      expect(await getThrough(filter(), 'http://10.0.0.5/')).toBe(200);
    });

  it('uses the configured proxy for a stealth browser, unless told to go direct', async () => {
    const operator = await operatorProxy();
    process.env.USE_PROXY = 'true';
    process.env.PROXY_URL = operator.url;
    // Force bundled to skip the channel:'chrome' probe (one extra launch call).
    process.env.WIGOLO_BROWSER_CHANNEL = 'chromium';
    resetConfig();
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://example.com', { stealth: true });
    const viaOperator = launchedBehind();
    await pool.fetchWithBrowser('https://example.com', { stealth: true, forceNoProxy: true });
    const goesDirect = launchedBehind();
    expect(goesDirect).not.toBe(viaOperator);

    const site = await operatorProxy();
    direct.port = Number(new URL(site.url).port);
    direct.dials = 0;
    await getThrough(viaOperator, 'http://93.184.216.34/');
    expect([operator.requests.length, direct.dials]).toEqual([1, 0]);
    expect(await getThrough(goesDirect, 'http://93.184.216.34/')).toBe(200);
    expect([operator.requests.length, direct.dials]).toEqual([1, 1]);
    // Going direct skips the operator's proxy, not the address rules.
    expect(await getThrough(goesDirect, 'http://10.0.0.5/')).toBe(403);
  });
});
