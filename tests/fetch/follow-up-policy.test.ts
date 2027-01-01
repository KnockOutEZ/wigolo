import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/fetch/browser-acquire.js', async (original) => {
  const real = await original<typeof import('../../src/fetch/browser-acquire.js')>();
  return { ...real, BrowserAcquirer: class { async ensureBrowser() { return 'unavailable'; } } };
});

vi.mock('node:dns', () => ({
  lookup: (host: string, _opts: unknown, cb: (err: null, addresses: { address: string; family: number }[]) => void) => {
    cb(null, host === 'empty.test' ? [] : host === 'mixed.test'
      ? [{ address: '127.0.0.1', family: 4 }, { address: '10.0.0.5', family: 4 }]
      : [{ address: host === 'public.test' ? '93.184.216.34' : ['lan.test', 'nextjs.org'].includes(host) ? '10.0.0.5' : '127.0.0.1', family: 4 }]);
  },
}));
vi.mock('../../src/fetch/pinned-dispatcher.js', async (original) => {
  const real = await original<typeof import('../../src/fetch/pinned-dispatcher.js')>();
  return {
    ...real,
    createPinnedAgent: (host: string, addresses: { address: string; family: number }[]) =>
      real.createPinnedAgent(host, ['public.test', 'lan.test', 'nextjs.org'].includes(host) ? [{ address: '127.0.0.1', family: 4 }] : addresses),
  };
});

import { httpFetch } from '../../src/fetch/http-client.js';
import { defaultPdfProbe, SmartRouter } from '../../src/fetch/router.js';
import { _setTlsBackendForTests, _resetTlsBackend, tlsFetch } from '../../src/fetch/tls-tier.js';
import { BlockedTargetError } from '../../src/fetch/guarded-request.js';
import { BrowserAcquirer } from '../../src/fetch/browser-acquire.js';
import { resetConfig } from '../../src/config.js';
import { refuseLoopbackTargets } from '../../src/watch/ssrf.js';
import { runCheck } from '../../src/watch/scheduler.js';
import { createJob } from '../../src/watch/store.js';
import { closeDatabase, initDatabase } from '../../src/cache/db.js';
import { solverFetch, hostedReaderFetch } from '../../src/fetch/escape-hatch.js';

const realFetch = globalThis.fetch;
const servers: Server[] = [];
async function serve(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
beforeEach(() => {
  vi.stubEnv('FETCH_MAX_RETRIES', '0');
  resetConfig();
  vi.stubGlobal('fetch', (url: string | URL | Request, init?: RequestInit) => {
    const local = new URL(String(url));
    if (local.hostname === 'public.test' || local.hostname === 'empty.test') local.hostname = '127.0.0.1';
    if (local.hostname.endsWith('.test') && !(init && 'dispatcher' in init)) throw new Error('A named fixture needs a pinned dispatcher');
    return realFetch(local, init);
  });
  _setTlsBackendForTests({ fetch: async (url, opts) => {
    const local = new URL(url);
    if (local.hostname.endsWith('.test')) local.hostname = '127.0.0.1';
    return fetch(local, { headers: opts?.headers, redirect: 'manual' });
  } });
});
afterEach(async () => {
  _resetTlsBackend();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetConfig();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  })));
});

for (const tier of ['http', 'tls', 'pdf'] as const) {
  const run = (url: string, allowLoopback = true) => tier === 'http'
    ? httpFetch(url, { allowLoopback })
    : tier === 'tls' ? tlsFetch(url, { allowLoopback }) : defaultPdfProbe(url, undefined, { allowLoopback });
  describe(`${tier} hop policy`, () => {
    it('follows a 303 between servers when the caller starts on this machine', async () => {
      let hits = 0;
      const end = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
      const start = await serve((_req, res) => { res.writeHead(303, { location: end }); res.end(); });
      const result = await run(start);
      expect(tier === 'pdf' ? result : (result as { statusCode: number }).statusCode).toBe(tier === 'pdf' ? true : 200);
      expect(hits).toBe(1);
    });

    it('refuses the first URL when this machine is not permitted', async () => {
      let hits = 0;
      const url = await serve((_req, res) => { hits++; res.end('%PDF-1.7'); });
      const result = await run(url, false).catch(() => false);
      expect(result).toBe(false);
      expect(hits).toBe(0);
    });

    it('refuses a redirect from a public start to this machine', async () => {
      let hits = 0;
      const end = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
      const start = await serve((_req, res) => { res.writeHead(302, { location: end }); res.end(); });
      const result = await run(start.replace('127.0.0.1', 'public.test')).catch(() => false);
      expect(result).toBe(false);
      expect(hits).toBe(0);
    });

    it('refuses a name without validated addresses', async () => {
      let hits = 0;
      const local = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
      const result = await run(local.replace('127.0.0.1', 'empty.test')).catch(() => false);
      expect(result).toBe(false);
      expect(hits).toBe(0);
    });
  });
}

for (const tier of ['http', 'tls'] as const) {
  it(`${tier} drops credentials on a new origin and keeps them removed on return`, async () => {
    const seen: (string | undefined)[][] = [];
    let start = '';
    const end = await serve((req, res) => {
      seen.push([req.headers.authorization, req.headers.cookie]);
      res.writeHead(302, { location: `${start}/done` }); res.end();
    });
    start = await serve((req, res) => {
      if (req.url === '/done') { seen.push([req.headers.authorization, req.headers.cookie]); res.end('done'); }
      else { res.writeHead(302, { location: end }); res.end(); }
    });
    const run = tier === 'http' ? httpFetch : tlsFetch;
    await run(start, { headers: { aUtHoRiZaTiOn: 'Bearer secret', cOoKiE: 'a=b' } });
    expect(seen).toEqual([[undefined, undefined], [undefined, undefined]]);
  });
}

it.each(['stealth', 'cache', undefined] as const)('router refuses a target before dispatch in %s mode', async (mode) => {
  let hits = 0;
  const url = await serve((_req, res) => { hits++; res.end('unused'); });
  const router = new SmartRouter({ httpClient: { fetch: httpFetch } });
  await expect(router.fetch(url, { mode, allowLoopback: false })).rejects.toBeInstanceOf(BlockedTargetError);
  expect(hits).toBe(0);
});

for (const rung of [solverFetch, hostedReaderFetch]) {
  it(`${rung.name} permits the configured endpoint during remote exposure`, async () => {
    let hits = 0;
    const endpoint = await serve((_req, res) => {
      hits++;
      res.end(rung === solverFetch ? JSON.stringify({ solution: { response: 'cleared' } }) : 'cleared');
    });
    const release = refuseLoopbackTargets();
    try {
      const result = await rung('http://public.test/', {
        solverUrl: endpoint, hostedReaderUrl: endpoint, fetchAllowPrivate: false, maxRedirects: 3, fetchTimeoutMs: 1000,
      }, { allowLoopback: false });
      expect(result?.html).toBe('cleared');
      expect(hits).toBe(1);
    } finally { release(); }
  });

  it(`${rung.name} refuses a different local origin supplied by the endpoint`, async () => {
    let hits = 0;
    const end = await serve((_req, res) => { hits++; res.end('unused'); });
    const endpoint = await serve((_req, res) => { res.writeHead(302, { location: end }); res.end(); });
    const result = await rung('http://public.test/', {
      solverUrl: endpoint, hostedReaderUrl: endpoint, fetchAllowPrivate: false, maxRedirects: 3, fetchTimeoutMs: 1000,
    }, { allowLoopback: false });
    expect(result).toBeNull();
    expect(hits).toBe(0);
  });
}

it('the PDF probe pins a named target to the validated address', async () => {
  let hits = 0;
  const local = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
  expect(await defaultPdfProbe(local.replace('127.0.0.1', 'pinned.test'))).toBe(true);
  expect(hits).toBe(1);
});

for (const stage of ['token', 'data'] as const) {
  it(`the API ${stage} request refuses a name resolving to this machine`, async () => {
    const { RedditTokenManager, fetchViaRedditApi } = await import('../../src/fetch/reddit-api.js');
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end(JSON.stringify({ access_token: 'token', expires_in: 3600 })); });
    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => realFetch(local, init));
    const creds = { clientId: 'id', clientSecret: 'secret', userAgent: 'local-test' };
    const manager = new RedditTokenManager(creds);
    if (stage === 'data') vi.spyOn(manager, 'getToken').mockResolvedValue('token');
    const request = stage === 'token' ? manager.getToken() : fetchViaRedditApi('https://www.reddit.com/r/test/', manager, creds);
    await expect(request).rejects.toThrow(/loopback|private/);
    expect(hits).toBe(0);
  });
}

it('keeps a caller User-Agent header as a single value', async () => {
  let userAgent: string | undefined;
  const url = await serve((req, res) => { userAgent = req.headers['user-agent']; res.end('ok'); });
  await httpFetch(url, { headers: { 'User-Agent': 'chosen-agent' } });
  expect(userAgent).toBe('chosen-agent');
});

function readyAcquirer(): BrowserAcquirer {
  const acquirer = new BrowserAcquirer();
  vi.spyOn(acquirer, 'ensureBrowser').mockResolvedValue('ready');
  return acquirer;
}

// A page nobody asked for by hand may not reach this machine, and a watch check may
// not reach a LAN address either, even where the operator opened LAN addresses to fetches.
describe.each([
  { policy: 'loopback', host: 'local.test', refused: { allowLoopback: false } },
  { policy: 'private', host: 'lan.test', refused: { allowPrivate: false } },
])('router with the $policy range refused', ({ policy, host, refused }) => {
  beforeEach(() => { vi.stubEnv('WIGOLO_FETCH_ALLOW_PRIVATE', '1'); resetConfig(); });

  for (const mode of ['stealth', 'cache', undefined] as const) {
    it(`router carries the policy to its HTTP tier in ${mode ?? 'default'} mode`, async () => {
      let hits = 0;
      const local = await serve((_req, res) => { hits++; res.end('unused'); });
      const router = new SmartRouter({ httpClient: { fetch: httpFetch } });
      await expect(router.fetch(local.replace('127.0.0.1', host), {
        mode, renderJs: 'never', ...refused,
      })).rejects.toThrow(/loopback|private/);
      expect(hits).toBe(0);
    });
  }

  it('router carries the policy to the browser pool', async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end('unused'); });
    const router = new SmartRouter({
      httpClient: { fetch: httpFetch },
      browserAcquirer: readyAcquirer(),
      browserPool: { fetchWithBrowser: async (url, options) => ({ ...await httpFetch(url, options), method: 'browser' }) },
    });
    await expect(router.fetch(local.replace('127.0.0.1', host), { renderJs: 'always', ...refused })).rejects.toThrow(/loopback|private/);
    expect(hits).toBe(0);
  });

  it('router carries the policy to stealth rendering', async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end('unused'); });
    const router = new SmartRouter({
      browserAcquirer: readyAcquirer(),
      httpFetcher: async (url) => ({ url, html: '', text: '' }),
      playwrightFetcher: async (url, options) => ({ ...await httpFetch(url, options), text: '', completeness: { level: 'full', reason: 'content_verified', settled_by: 'probe' } }),
    });
    const result = await router.fetch(local.replace('127.0.0.1', host), { mode: 'stealth', ...refused });
    expect('error' in result && result.error_reason).toMatch(/loopback|private/);
    expect(hits).toBe(0);
  });

  it('router carries the policy to the TLS tier', async () => {
    vi.stubEnv('WIGOLO_TLS_TIER', 'on'); resetConfig();
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
    const router = new SmartRouter({ httpClient: { fetch: httpFetch } });
    await expect(router.fetch(local.replace('127.0.0.1', host), { ...refused })).rejects.toThrow(/loopback|private/);
    expect(hits).toBe(0);
  });

  // Each way a first answer can push a fetch on to a heavier tier.
  const challenge = '<html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/x.js"></script></body></html>';
  it.each([
    ['a script-only page', 'off', async () => ({ status: 200, html: '<html><body><div id="root"></div></body></html>' })],
    ['a challenge page', 'off', async () => ({ status: 403, html: challenge })],
    ['a challenge page served as success', 'auto', async () => ({ status: 200, html: challenge })],
    ['a refused page', 'auto', async () => ({ status: 403, html: '<p>no</p>' })],
    ['a timeout', 'auto', async () => { throw new DOMException('slow', 'TimeoutError'); }],
  ] as const)('router carries the policy to every tier it tries after %s', async (_name, tlsTier, reply) => {
    vi.stubEnv('WIGOLO_TLS_TIER', tlsTier); vi.stubEnv('BROWSER_FALLBACK_THRESHOLD', '1'); resetConfig();
    const seen: [string, unknown][] = [];
    const note = (tier: string, options: object | undefined) => { seen.push([tier, options]); };
    const router = new SmartRouter({
      browserAcquirer: readyAcquirer(),
      httpClient: { fetch: async (url, options) => {
        note('http', options);
        const { status, html } = await reply();
        return { url, finalUrl: url, html, contentType: 'text/html', statusCode: status, headers: {} };
      } },
      tlsFetcher: async (_url, options) => { note('tls', options); throw new Error('no luck'); },
      browserPool: { fetchWithBrowser: async (url, options) => {
        note('browser', options);
        return { url, finalUrl: url, html: '<p>ok</p>', contentType: 'text/html', statusCode: 200, headers: {}, method: 'browser' };
      } },
    });
    await router.fetch(`http://${host}/`, { ...refused });
    expect(seen.map(([tier]) => tier)).toEqual(expect.arrayContaining(tlsTier === 'off' ? ['http', 'browser'] : ['http', 'tls', 'browser']));
    for (const [, options] of seen) expect(options).toMatchObject(refused);
  });

  it('router carries the policy to the PDF probe before browser dispatch', async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
    const router = new SmartRouter({
      httpClient: { fetch: httpFetch }, browserAcquirer: readyAcquirer(),
      browserPool: { fetchWithBrowser: async (url, options) => ({ ...await httpFetch(url, options), method: 'browser' }) },
    });
    await expect(router.fetch(local.replace('127.0.0.1', policy === 'loopback' ? 'react.dev' : 'nextjs.org'), { ...refused })).rejects.toThrow(/loopback|private/);
    expect(hits).toBe(0);
  });
});

for (const tier of ['http', 'tls', 'pdf'] as const) {
  const run = (url: string) => tier === 'http' ? httpFetch(url)
    : tier === 'tls' ? tlsFetch(url) : defaultPdfProbe(url);
  it(`${tier} validates all addresses returned for a name`, async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end('unused'); });
    const result = await run(local.replace('127.0.0.1', 'mixed.test')).catch(() => false);
    expect(result).toBe(false);
    expect(hits).toBe(0);
  });
  it(`${tier} honors the private LAN setting`, async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
    const url = local.replace('127.0.0.1', 'lan.test');
    const refused = await run(url).catch(() => false);
    expect(refused).toBe(false);
    expect(hits).toBe(0);
    vi.stubEnv('WIGOLO_FETCH_ALLOW_PRIVATE', '1'); resetConfig();
    const allowed = await run(url);
    expect(tier === 'pdf' ? allowed : (allowed as { statusCode: number }).statusCode).toBe(tier === 'pdf' ? true : 200);
    expect(hits).toBe(1);
  });
  it(`${tier} applies the remote-exposure rule automatically`, async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end('unused'); });
    const release = refuseLoopbackTargets();
    try {
      expect(await run(local).catch(() => false)).toBe(false);
      expect(hits).toBe(0);
    } finally { release(); }
  });
}

for (const tier of ['http', 'tls', 'pdf'] as const) {
  it(`${tier} follows a redirect into the LAN only when the setting and the caller both permit it`, async () => {
    vi.stubEnv('WIGOLO_FETCH_ALLOW_PRIVATE', '1'); resetConfig();
    let hits = 0;
    const end = await serve((_req, res) => { hits++; res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7'); });
    const start = await serve((_req, res) => { res.writeHead(302, { location: end.replace('127.0.0.1', 'lan.test') }); res.end(); });
    const url = start.replace('127.0.0.1', 'public.test');
    const run = (options: { allowPrivate?: boolean }) => tier === 'http' ? httpFetch(url, options)
      : tier === 'tls' ? tlsFetch(url, options) : defaultPdfProbe(url, undefined, options);
    expect(await run({ allowPrivate: false }).catch(() => false)).toBe(false);
    expect(hits).toBe(0);
    expect(await run({})).toBeTruthy();
    expect(hits).toBe(1);
  });
}

it('a watch check does not follow a redirect into the LAN', async () => {
  vi.stubEnv('WIGOLO_FETCH_ALLOW_PRIVATE', '1'); resetConfig();
  initDatabase(':memory:');
  try {
    let hits = 0;
    const end = await serve((_req, res) => { hits++; res.end('<p>inside</p>'); });
    const start = await serve((_req, res) => { res.writeHead(302, { location: end.replace('127.0.0.1', 'lan.test') }); res.end(); });
    const job = createJob({ url: start.replace('127.0.0.1', 'public.test'), intervalSeconds: 60, notification: 'inline' });
    const report = await runCheck(job, new SmartRouter({ httpClient: { fetch: httpFetch } }));
    expect(report.error).toMatch(/private/);
    expect(hits).toBe(0);
  } finally { closeDatabase(); }
});
