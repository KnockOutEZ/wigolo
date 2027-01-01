import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, createServer as createTcpServer, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LookupAll } from '../../../src/watch/ssrf.js';

vi.unmock('playwright');
const { createEgressProxy, newProxiedContext, proxiedLaunchOptions } = await import('../../../src/fetch/egress-proxy.js');
const { resetConfig } = await import('../../../src/config.js');
const { guardAttachedPage } = await import('../../../src/fetch/navigation-guard.js');

// `site.test` stands for a public site: the lookup gives it a public address, and
// the operator proxy below carries that name to a local server. `inner.test` gives
// a name that resolves to this machine.
const ROUTES = [
  '302', 'chain', 'name302', 'meta', 'js', 'iframe', 'iframe302', 'img', 'img302', 'css', 'fetch', 'fetch302',
  'beacon', 'ws', 'framews', 'worker', 'workerws', 'sw', 'popup', 'form', 'prefetch', 'object',
];

let hits: string[] = [];
let inner: Server;
let site: Server;
let upstream: TcpServer;
let innerPort = 0;
let sitePort = 0;
let upstreamPort = 0;

const listen = (s: Server | TcpServer): Promise<number> =>
  new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));

const lookup: LookupAll = (host, _o, cb) =>
  cb(null, [{ address: host === 'site.test' ? '93.184.216.34' : '127.0.0.1', family: 4 }]);

function page(path: string, res: ServerResponse): void {
  const t = `http://127.0.0.1:${innerPort}/${path}`;
  const html: Record<string, string> = {
    meta: `<meta http-equiv="refresh" content="0;url=${t}">`,
    js: `<script>location.href='${t}'</script>`,
    iframe: `<iframe src="${t}"></iframe>`,
    iframe302: '<iframe src="/302"></iframe>',
    img: `<img src="${t}">`,
    img302: '<img src="/302">',
    css: `<style>@import url('${t}');body{background:url('${t}')}</style>`,
    fetch: `<script>fetch('${t}',{mode:'no-cors'})</script>`,
    fetch302: `<script>fetch('/302',{mode:'no-cors'})</script>`,
    beacon: `<script>navigator.sendBeacon('${t}','x')</script>`,
    ws: `<script>new WebSocket('ws://127.0.0.1:${innerPort}/ws')</script>`,
    framews: `<iframe id="f"></iframe><script>const W=f.contentWindow.WebSocket;new W('ws://127.0.0.1:${innerPort}/framews')</script>`,
    worker: `<script>new Worker('/w.js')</script>`,
    workerws: `<script>new Worker('/wws.js')</script>`,
    sw: `<script>navigator.serviceWorker&&navigator.serviceWorker.register('/sw.js')</script>`,
    popup: `<script>window.open('${t}')</script>`,
    form: `<form id="f" method="post" action="${t}"></form><script>f.submit()</script>`,
    prefetch: `<link rel="prefetch" href="${t}"><link rel="preload" as="script" href="${t}">`,
    object: `<object data="${t}"></object><embed src="${t}">`,
  };
  html.oopif = '<iframe src="http://site.testing/leaf"></iframe>';
  html.lan = `<img src="http://10.0.0.5:${innerPort}/lan">`;
  html.leaf = `<img src="${t}"><script>fetch('${t}',{method:'POST',mode:'no-cors',body:'x'})</script>`;
  if (path === '302') res.writeHead(302, { location: t }).end();
  else if (path === 'chain') res.writeHead(302, { location: '/302' }).end();
  else if (path === 'name302') res.writeHead(302, { location: `http://inner.test:${innerPort}/name` }).end();
  else if (path === 'w.js' || path === 'sw.js') {
    res.setHeader('content-type', 'text/javascript');
    res.end(`fetch('${t}',{mode:'no-cors'}).catch(()=>{})`);
  } else if (path === 'wws.js') {
    res.setHeader('content-type', 'text/javascript');
    res.end(`new WebSocket('ws://127.0.0.1:${innerPort}/workerws')`);
  } else {
    res.setHeader('content-type', 'text/html');
    res.end(`<h1>site</h1>${html[path] ?? ''}`);
  }
}

/** The operator's proxy: carries `site.test` to the local site, and anything else to where it asked. */
function upstreamConnection(client: Socket): void {
  client.on('error', () => client.destroy());
  client.once('data', (first) => {
    const line = first.toString('latin1').split('\r\n')[0];
    const tunnel = line.startsWith('CONNECT ');
    const host = tunnel ? line.split(' ')[1] : new URL(line.split(' ')[1]).host;
    const port = host.startsWith('site.test') ? sitePort : Number(host.split(':')[1] ?? 80);
    const out = connect(port, '127.0.0.1', () => {
      if (tunnel) client.write('HTTP/1.1 200 OK\r\n\r\n');
      else out.write(Buffer.from(first.toString('latin1').replace(/^(\S+) http:\/\/[^/]+/, '$1 '), 'latin1'));
      out.pipe(client);
      client.pipe(out);
    });
    out.on('error', () => client.destroy());
    client.on('close', () => out.destroy());
    out.on('close', () => client.destroy());
  });
}

beforeAll(async () => {
  inner = createServer((req, res) => {
    hits.push(req.url ?? '');
    res.setHeader('content-type', 'text/html');
    res.end('<h1>inner secret</h1>');
  });
  inner.on('upgrade', (req, socket) => { hits.push(`ws${req.url}`); socket.destroy(); });
  site = createServer((req: IncomingMessage, res) => page((req.url ?? '/').slice(1), res));
  upstream = createTcpServer(upstreamConnection);
  [innerPort, sitePort, upstreamPort] = await Promise.all([listen(inner), listen(site), listen(upstream)]);
});
afterAll(async () => {
  inner.closeAllConnections();
  site.closeAllConnections();
  await Promise.all([inner, site, upstream].map((s) => new Promise((r) => { s.close(r); setTimeout(r, 200); })));
});
beforeEach(() => { hits = []; });

const engines = { chromium, firefox, webkit } as const;
// CI installs one engine; every engine present on this machine is checked. A build
// other than the pinned one can be named, e.g. WIGOLO_TEST_FIREFOX=/path/to/firefox.
const binary = (n: keyof typeof engines): string =>
  process.env[`WIGOLO_TEST_${n.toUpperCase()}`] ?? engines[n].executablePath();
const present = (Object.keys(engines) as (keyof typeof engines)[]).filter((n) => existsSync(binary(n)));

async function visit(browser: Browser, engine: keyof typeof engines, url: string): Promise<string> {
  const context = await newProxiedContext(browser, engine, {});
  try {
    const p = await context.newPage();
    await p.goto(url, { timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(500);
    return await p.content().catch(() => '');
  } finally {
    await context.close();
  }
}

// Missing locally, the browser checks are skipped with a reason. CI installs the engine, so there it is a failure.
const missingBrowser = present.includes('chromium') ? undefined : 'Browser engine is not installed';
// Read here: the shared setup hides this variable while a test runs.
const onCI = Boolean(process.env.CI);

it('has a browser engine to check', (ctx) => {
  if (missingBrowser && !onCI) ctx.skip(missingBrowser);
  expect(present).toContain('chromium');
});

describe.each(present)('a page from a public site in %s', (name) => {
  it('cannot reach this machine by any route, and still loads', async () => {
    const egress = await createEgressProxy({
      allowLoopback: false, lookup, upstream: { server: `http://127.0.0.1:${upstreamPort}` },
    });
    const browser = await engines[name].launch({ ...proxiedLaunchOptions(egress, name), executablePath: binary(name) });
    try {
      expect(await visit(browser, name, 'http://site.test/')).toContain('site');
      const bodies = await Promise.all(ROUTES.map((r) => visit(browser, name, `http://site.test/${r}`)));
      expect(hits).toEqual([]);
      expect(bodies.join('')).not.toContain('inner secret');
    } finally {
      await browser.close();
      await egress.close();
    }
  }, 60_000);

  it('reaches this machine for a page that is served from it', async () => {
    const egress = await createEgressProxy({ allowLoopback: true, lookup });
    const browser = await engines[name].launch({ ...proxiedLaunchOptions(egress, name), executablePath: binary(name) });
    try {
      await visit(browser, name, `http://127.0.0.1:${sitePort}/iframe`);
      expect(hits).toContain('/iframe');
    } finally {
      await browser.close();
      await egress.close();
    }
  }, 60_000);
});

describe('an attached browser', () => {
  beforeEach((ctx) => { if (missingBrowser) ctx.skip(missingBrowser); });

  it('blocks redirects, frames and subresources before they are sent', async () => {
    const plain = await chromium.launch({ proxy: { server: `http://127.0.0.1:${upstreamPort}` } });
    try {
      for (const route of ['302', 'chain', 'meta', 'js', 'iframe302', 'img302', 'fetch302']) {
        const context = await plain.newContext();
        const p = await context.newPage();
        await guardAttachedPage(p, { url: new URL('http://site.test/'), loopback: false });
        await p.goto(`http://site.test/${route}`, { timeout: 8000 }).catch(() => {});
        await p.waitForTimeout(300);
        await context.close();
      }
      expect(hits).toEqual([]);
    } finally {
      await plain.close();
    }
  }, 60_000);

  it('blocks what a frame from another site and a pop-up ask for', async () => {
    const plain = await chromium.launch({
      proxy: { server: `http://127.0.0.1:${upstreamPort}` }, args: ['--site-per-process'],
    });
    try {
      const p = await plain.newPage();
      await guardAttachedPage(p, { url: new URL('http://site.test/'), loopback: false });
      await p.goto('http://site.test/oopif', { timeout: 8000 });
      await p.waitForTimeout(500);
      expect(p.frames().map((f) => f.url())).toContain('http://site.testing/leaf');
      expect(hits).toEqual([]);
      await p.goto('http://site.test/popup', { timeout: 8000 });
      await p.waitForTimeout(500);
      expect(p.context().pages()).toHaveLength(1);
      expect(hits).toEqual([]);
    } finally {
      await plain.close();
    }
  }, 60_000);

  it('keeps a page that may not reach the LAN out of it, whatever the setting says', async () => {
    vi.stubEnv('WIGOLO_FETCH_ALLOW_PRIVATE', '1');
    resetConfig();
    const plain = await chromium.launch({ proxy: { server: `http://127.0.0.1:${upstreamPort}` } });
    try {
      for (const publicOnly of [true, false]) {
        const p = await plain.newPage();
        await guardAttachedPage(p, { url: new URL('http://site.test/'), loopback: false, publicOnly });
        await p.goto('http://site.test/lan', { timeout: 8000 });
        await p.waitForTimeout(300);
        expect(hits.length > 0).toBe(!publicOnly);
        await p.close();
      }
    } finally {
      await plain.close();
      vi.unstubAllEnvs();
      resetConfig();
    }
  }, 60_000);

  it('does not trust a name that only resolved to this machine earlier', async () => {
    const plain = await chromium.launch({ proxy: { server: `http://127.0.0.1:${upstreamPort}` } });
    try {
      const p = await plain.newPage();
      await guardAttachedPage(p, { url: new URL('http://site.test/'), loopback: true });
      await p.goto('http://site.test/img', { timeout: 8000 });
      await p.waitForTimeout(300);
      expect(hits).toEqual([]);
    } finally {
      await plain.close();
    }
  }, 60_000);
});
