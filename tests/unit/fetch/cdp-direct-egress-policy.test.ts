import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';
import {
  cdpDirectFetch,
  proxyArgFor,
  _setCdpDirectFetchDepsForTests,
  type CdpDirectFetchDeps,
  type CdpTransport,
} from '../../../src/fetch/cdp-direct.js';
import { installProxyDispatcher, resetProxyDispatcher } from '../../../src/fetch/proxy-dispatcher.js';
import { closeOperatorProxies, getThrough, operatorProxy } from '../../helpers/operator-proxy.js';
import type { LookupAll } from '../../../src/watch/ssrf.js';

/**
 * The raw-CDP rung spawns its own browser, which means it bypasses BOTH of the
 * egress controls the rest of the fetch path honours unless it is wired to
 * respect them explicitly:
 *
 *  H1 — it launched with a proxy-stripped env and no `--proxy-server`, so with a
 *       proxy configured it egressed DIRECT on the operator's real IP, unlogged.
 *  H2 — the SSRF guard ran on the REQUESTED url only. `Page.navigate` follows
 *       redirects inside the browser, so a public host redirecting to cloud
 *       metadata / RFC-1918 had its content read and returned, and `finalUrl`
 *       was hardcoded to the requested url so the hop was invisible downstream.
 */

const REAL_HTML = '<html><head><title>Real</title></head><body>' + 'x'.repeat(2000) + '</body></html>';

interface Harness {
  spawnedArgs: string[];
  navigatedTo: string[];
  locationHref: string;
}

function harness(h: Harness): CdpDirectFetchDeps {
  const transport: CdpTransport = {
    send: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Page.navigate') {
        h.navigatedTo.push(String(params?.url));
        return { frameId: 'F1' };
      }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
      if (method === 'Runtime.evaluate') {
        const expr = String(params?.expression ?? '');
        // The final-URL read must go through the same isolated world.
        if (expr.includes('location')) return { result: { type: 'string', value: h.locationHref } };
        return { result: { type: 'string', value: REAL_HTML } };
      }
      if (method === 'Browser.getVersion') return { userAgent: 'Mozilla/5.0 Chrome/151.0.7922.72' };
      return {};
    }),
    close: vi.fn(async () => {}),
  };
  return {
    launch: async (opts) => {
      h.spawnedArgs = opts.args ?? [];
      return {
        ok: true,
        chrome: {
          pid: 4242,
          cdpUrl: 'http://127.0.0.1:45123',
          wsEndpoint: 'ws://127.0.0.1:45123/devtools/browser/fake',
          profileDir: '/tmp/wigolo-installed-chrome-fake',
          close: async () => {},
        },
      };
    },
    connectTransport: async () => transport,
  };
}

afterEach(closeOperatorProxies);

describe('cdp-direct honours the configured egress policy (H1)', () => {
  let h: Harness;
  beforeEach(() => {
    h = { spawnedArgs: [], navigatedTo: [], locationHref: 'https://example.com/' };
    _setCdpDirectFetchDepsForTests(harness(h));
    process.env.WIGOLO_BROWSER_CHANNEL = 'chrome';
    resetConfig();
  });
  afterEach(() => {
    _setCdpDirectFetchDepsForTests(undefined);
    delete process.env.WIGOLO_BROWSER_CHANNEL;
    delete process.env.USE_PROXY;
    delete process.env.PROXY_URL;
    resetConfig();
  });

  it('passes the configured proxy to the spawned browser rather than egressing direct', async () => {
    const operator = await operatorProxy();
    process.env.USE_PROXY = 'true';
    process.env.PROXY_URL = operator.url;
    resetConfig();

    const res = await cdpDirectFetch('https://example.com/', { lookup: publicLookup });

    expect(res).not.toBeNull();
    const flag = h.spawnedArgs.find((a) => a.startsWith('--proxy-server='));
    await getThrough(flag!.replace('--proxy-server=', ''), 'http://93.184.216.34/');
    expect(operator.requests).toEqual([{ url: 'http://93.184.216.34/', auth: undefined }]);
  });

  it('REFUSES to run rather than leak past a proxy it cannot authenticate', async () => {
    // Chrome's --proxy-server takes no inline credentials. Egressing direct
    // would defeat the proxy, so the rung declines and the caller falls back.
    process.env.USE_PROXY = 'true';
    process.env.PROXY_URL = 'http://user:pass@proxy.example.com:8080';
    resetConfig();

    const res = await cdpDirectFetch('https://example.com/', { lookup: publicLookup });

    expect(res).toBeNull();
    expect(h.navigatedTo).toEqual([]);
  });

  it('starts Chrome behind the address filter, for this machine too, when no proxy is configured', async () => {
    const res = await cdpDirectFetch('https://example.com/', { lookup: publicLookup });
    expect(res).not.toBeNull();
    const flag = h.spawnedArgs.find((a) => a.startsWith('--proxy-server='));
    expect(flag).toMatch(/^--proxy-server=http:\/\/127\.0\.0\.1:\d+$/);
    expect(h.spawnedArgs).toContain('--proxy-bypass-list=<-loopback>');
    expect(await getThrough(flag!.replace('--proxy-server=', ''), 'http://127.0.0.1:9/')).toBe(403);
  });
});

// The standard proxy variables route fetch and the direct engines, so the
// spawned browser takes them too, with PROXY_URL (and USE_PROXY) first.
describe('proxyArgFor reads the standard proxy variables', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetConfig();
  });
  const fromEnv = () => proxyArgFor({ useProxy: false, proxyUrl: null });

  it('uses HTTPS_PROXY alone', () => {
    vi.stubEnv('HTTPS_PROXY', 'http://envproxy.local:3128');
    expect(fromEnv()).toEqual({ refuse: false, args: ['--proxy-server=http://envproxy.local:3128'] });
  });

  it('uses HTTP_PROXY alone', () => {
    vi.stubEnv('HTTP_PROXY', 'http://plain.local:3128');
    expect(fromEnv()).toEqual({ refuse: false, args: ['--proxy-server=http://plain.local:3128'] });
  });

  it('uses ALL_PROXY, keeping loopback direct', () => {
    vi.stubEnv('ALL_PROXY', 'socks5://all.local:1080');
    expect(fromEnv()).toEqual({
      refuse: false,
      args: ['--proxy-server=socks5://all.local:1080', '--proxy-bypass-list=localhost,.localhost,127.0.0.1,[::1]'],
    });
  });

  it('lets PROXY_URL with USE_PROXY win over HTTPS_PROXY', () => {
    vi.stubEnv('HTTPS_PROXY', 'http://envproxy.local:3128');
    expect(proxyArgFor({ useProxy: true, proxyUrl: 'http://proxy.example.com:8080' })).toEqual({
      refuse: false,
      args: ['--proxy-server=http://proxy.example.com:8080'],
    });
  });

  it('passes NO_PROXY on as the bypass list, subdomains included', () => {
    vi.stubEnv('HTTPS_PROXY', 'http://envproxy.local:3128');
    vi.stubEnv('NO_PROXY', 'bing.com, .internal.test:8443');
    expect(fromEnv()).toEqual({
      refuse: false,
      args: [
        '--proxy-server=http://envproxy.local:3128',
        '--proxy-bypass-list=bing.com,.bing.com,internal.test:8443,.internal.test:8443',
      ],
    });
  });

  it('goes direct when NO_PROXY is *', () => {
    vi.stubEnv('HTTPS_PROXY', 'http://envproxy.local:3128');
    vi.stubEnv('NO_PROXY', '*');
    expect(fromEnv()).toEqual({ refuse: false, args: [] });
  });

  it('refuses a standard-variable proxy with credentials', () => {
    vi.stubEnv('HTTPS_PROXY', 'http://user:pass@envproxy.local:3128');
    expect(fromEnv()).toEqual({ refuse: true });
  });

  it('refuses a standard-variable proxy it cannot parse', () => {
    vi.stubEnv('HTTPS_PROXY', 'http://[not-a-host');
    expect(fromEnv()).toEqual({ refuse: true });
  });

  it('starts the fetch rung through HTTP_PROXY', async () => {
    const h: Harness = { spawnedArgs: [], navigatedTo: [], locationHref: 'https://example.com/' };
    _setCdpDirectFetchDepsForTests(harness(h));
    const operator = await operatorProxy();
    vi.stubEnv('WIGOLO_BROWSER_CHANNEL', 'chrome');
    vi.stubEnv('HTTP_PROXY', operator.url);
    resetConfig();
    installProxyDispatcher();
    try {
      expect(await cdpDirectFetch('https://example.com/', { lookup: publicLookup })).not.toBeNull();
      const flag = h.spawnedArgs.find((a) => a.startsWith('--proxy-server='));
      await getThrough(flag!.replace('--proxy-server=', ''), 'http://93.184.216.34/');
      expect(operator.requests).toEqual([{ url: 'http://93.184.216.34/', auth: undefined }]);
    } finally {
      _setCdpDirectFetchDepsForTests(undefined);
      resetProxyDispatcher();
    }
  });

  it('runs the fetch rung behind an HTTP_PROXY with credentials', async () => {
    const h: Harness = { spawnedArgs: [], navigatedTo: [], locationHref: 'https://example.com/' };
    _setCdpDirectFetchDepsForTests(harness(h));
    const operator = await operatorProxy();
    const withAuth = new URL(operator.url);
    withAuth.username = 'alice';
    withAuth.password = 's3cret';
    vi.stubEnv('WIGOLO_BROWSER_CHANNEL', 'chrome');
    vi.stubEnv('HTTP_PROXY', withAuth.toString());
    resetConfig();
    installProxyDispatcher();
    try {
      expect(await cdpDirectFetch('https://example.com/', { lookup: publicLookup })).not.toBeNull();
      const flag = h.spawnedArgs.find((a) => a.startsWith('--proxy-server='));
      expect(flag).not.toContain('s3cret');
      await getThrough(flag!.replace('--proxy-server=', ''), 'http://93.184.216.34/');
      expect(operator.requests).toHaveLength(1);
      expect(operator.requests[0].auth).toBeDefined();
    } finally {
      _setCdpDirectFetchDepsForTests(undefined);
      resetProxyDispatcher();
    }
  });
});

describe('cdp-direct guards the POST-redirect landing url (H2)', () => {
  let h: Harness;
  beforeEach(() => {
    h = { spawnedArgs: [], navigatedTo: [], locationHref: 'https://example.com/' };
    _setCdpDirectFetchDepsForTests(harness(h));
    process.env.WIGOLO_BROWSER_CHANNEL = 'chrome';
    resetConfig();
  });
  afterEach(() => {
    _setCdpDirectFetchDepsForTests(undefined);
    delete process.env.WIGOLO_BROWSER_CHANNEL;
    resetConfig();
  });

  it('refuses to return content when the page landed on a blocked address', async () => {
    // Public host, allowed at request time, redirects in-browser to metadata.
    h.locationHref = 'http://169.254.169.254/latest/meta-data/';

    const res = await cdpDirectFetch('https://public.example/', { lookup: publicLookup });

    expect(res).toBeNull();
  });

  it('reports the real landing url, not the requested one', async () => {
    h.locationHref = 'https://example.com/after-redirect';

    const res = await cdpDirectFetch('https://example.com/start', { lookup: publicLookup });

    expect(res).not.toBeNull();
    expect(res!.finalUrl).toBe('https://example.com/after-redirect');
    expect(res!.url).toBe('https://example.com/start');
  });

  it('falls back to the requested url when the landing url cannot be read', async () => {
    h.locationHref = '';
    const res = await cdpDirectFetch('https://example.com/start', { lookup: publicLookup });
    expect(res).not.toBeNull();
    expect(res!.finalUrl).toBe('https://example.com/start');
  });
});

/** Resolves every host to a public address so only the URL under test decides.
 *  Callback-shaped, matching Node's `dns.lookup(host, {all:true}, cb)`. */
const publicLookup: LookupAll = (_host, _opts, cb) => {
  cb(null, [{ address: '93.184.216.34', family: 4 }]);
};
