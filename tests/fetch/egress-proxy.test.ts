import { createServer, request, type Server } from 'node:http';
import { connect, Socket, createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEgressProxy, type EgressProxy, type EgressProxyOptions } from '../../src/fetch/egress-proxy.js';
import type { LookupAll } from '../../src/watch/ssrf.js';

const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function listen(server: Server | TcpServer): Promise<number> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  cleanup.push(() => { (server as Partial<Server>).closeAllConnections?.(); server.close(); });
  return (server.address() as AddressInfo).port;
}
async function proxy(opts: EgressProxyOptions): Promise<EgressProxy> {
  const p = await createEgressProxy(opts);
  cleanup.push(() => p.close());
  return p;
}
const answer = (ip: string | null): LookupAll => (_h, _o, cb) => cb(null, ip ? [{ address: ip, family: 4 }] : []);

function get(p: EgressProxy, url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: new URL(p.server).port, path: url, headers, agent: false }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}
function tunnel(p: EgressProxy, authority: string, send = 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(Number(new URL(p.server).port), '127.0.0.1');
    let text = '';
    let sent = false;
    socket.on('data', (c) => {
      text += c;
      if (!sent && text.includes(' 200 ')) { sent = true; socket.write(send); }
    });
    socket.on('close', () => resolve(text));
    socket.on('error', () => resolve(text));
    socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
  });
}

describe('egress proxy', () => {
  it('dials the validated address and keeps the site name for the request', async () => {
    let host = '';
    let extra: string | undefined;
    const port = await listen(createServer((req, res) => {
      host = req.headers.host ?? '';
      extra = req.headers['proxy-connection'] as string | undefined;
      res.end('ok');
    }));
    const p = await proxy({ allowLoopback: true, lookup: answer('127.0.0.1') });
    const got = await get(p, `http://site.test:${port}/a?b=1`, { 'proxy-connection': 'keep-alive', host: 'spoofed.test' });
    expect(got).toEqual({ status: 200, body: 'ok' });
    expect(host).toBe(`site.test:${port}`);
    expect(extra).toBeUndefined();
    expect(await tunnel(p, `site.test:${port}`)).toContain('ok');
  });

  it('refuses a blocked target on both request forms without connecting', async () => {
    let hits = 0;
    const port = await listen(createServer((_req, res) => { hits++; res.end(); }));
    const p = await proxy({ allowLoopback: false, lookup: answer('127.0.0.1') });
    for (const host of ['127.0.0.1', 'localhost.', 'site.test']) {
      expect((await get(p, `http://${host}:${port}/`)).status).toBe(403);
      expect(await tunnel(p, `${host}:${port}`)).toContain('403');
    }
    expect(hits).toBe(0);
    expect(p.explain(`http://site.test:${port}/`)?.message).toContain('blocked address');
  });

  it('refuses a name that stops meaning this machine after the page was let in', async () => {
    let hits = 0;
    const port = await listen(createServer((_req, res) => { hits++; res.end('ok'); }));
    let ip = '127.0.0.1';
    const p = await proxy({ allowLoopback: true, lookup: (_h, _o, cb) => cb(null, [{ address: ip, family: 4 }]) });
    p.keepLocal('App.test.');
    expect((await get(p, `http://app.test:${port}/`)).status).toBe(200);
    ip = '93.184.216.34';
    expect((await get(p, `http://app.test:${port}/`)).status).toBe(403);
    expect(await tunnel(p, `app.test:${port}`)).toContain('403');
    expect(hits).toBe(1);
  });

  it('carries a page to a local name the system resolver does not know', async () => {
    const port = await listen(createServer((_req, res) => res.end('local')));
    const p = await proxy({ allowLoopback: true, lookup: answer(null) });
    p.keepLocal('app.localhost');
    expect((await get(p, `http://app.localhost:${port}/`)).body).toBe('local');
    expect(await tunnel(p, `app.localhost:${port}`)).toContain('local');
    const outside = await proxy({ allowLoopback: false, lookup: answer(null) });
    expect((await get(outside, `http://app.localhost:${port}/`)).status).toBe(403);
  });

  it('picks the upstream per URL', async () => {
    const seen: string[] = [];
    const up = await listen(createServer((req, res) => { seen.push(req.url ?? ''); res.end('via upstream'); }));
    const p = await proxy({
      allowLoopback: false,
      lookup: answer('93.184.216.34'),
      upstream: (url) => (url.hostname === 'proxied.test' ? { server: `http://127.0.0.1:${up}` } : undefined),
    });
    expect((await get(p, 'http://proxied.test/x')).body).toBe('via upstream');
    expect(seen).toEqual(['http://proxied.test/x']);
  });

  it('serves nothing to a page that addresses its port directly', async () => {
    const p = await proxy({ allowLoopback: true });
    expect((await get(p, '/')).status).toBe(400);
    expect((await get(p, 'file:///etc/hosts')).status).toBe(400);
  });

  it('explains a failed connection the way a browser does', async () => {
    const p = await proxy({ allowLoopback: true, lookup: answer(null) });
    expect(await tunnel(p, 'gone.test:443')).toContain('502');
    expect(p.explain('https://gone.test/')?.message).toBe('net::ERR_NAME_NOT_RESOLVED at https://gone.test/');
    const port = await listen(createServer());
    await cleanup.pop()?.();
    await expect(get(p, `http://127.0.0.1:${port}/`)).rejects.toThrow();
    expect(p.explain(`http://127.0.0.1:${port}/`)?.message).toContain('ERR_CONNECTION_REFUSED');
  });

  it('sends plain http to an operator proxy in proxy form, with credentials, and tunnels the rest', async () => {
    const seen: string[] = [];
    const op = createServer((req, res) => {
      seen.push(`${req.method} ${req.url} ${req.headers['proxy-authorization']}`);
      res.end('via operator');
    });
    op.on('connect', (req, socket) => {
      seen.push(`CONNECT ${req.url} ${req.headers['proxy-authorization']}`);
      socket.end('HTTP/1.1 200 OK\r\n\r\ntunnelled');
    });
    const port = await listen(op);
    const upstream = { server: `http://127.0.0.1:${port}`, username: 'u', password: 'p' };
    const p = await proxy({ allowLoopback: false, upstream, lookup: answer('93.184.216.34') });
    expect((await get(p, 'http://site.test/x')).body).toBe('via operator');
    expect(await tunnel(p, 'site.test:443')).toContain('tunnelled');
    const auth = `Basic ${Buffer.from('u:p').toString('base64')}`;
    expect(seen).toEqual([`GET http://site.test/x ${auth}`, `CONNECT site.test:443 ${auth}`]);
  });

  it('still refuses a blocked name when an operator proxy is set, and leaves unknown names to it', async () => {
    const seen: string[] = [];
    const port = await listen(createServer((req, res) => { seen.push(req.url ?? ''); res.end('x'); }));
    const upstream = { server: `http://127.0.0.1:${port}` };
    const refused = await proxy({ allowLoopback: false, upstream, lookup: answer('10.0.0.1') });
    expect((await get(refused, 'http://site.test/')).status).toBe(403);
    const unknown = await proxy({ allowLoopback: false, upstream, lookup: answer(null) });
    expect((await get(unknown, 'http://site.test/')).status).toBe(200);
    expect(seen).toEqual(['http://site.test/']);
  });

  it('delivers bytes a client sent before its tunnel was open', async () => {
    const seen: string[] = [];
    const port = await listen(createTcpServer((s) => { s.on('data', (c) => { seen.push(c.toString()); s.end('done'); }); s.on('error', () => {}); }));
    let resolveName: (() => void) | undefined;
    const p = await proxy({
      allowLoopback: true,
      lookup: (_h, _o, cb) => { resolveName = () => cb(null, [{ address: '127.0.0.1', family: 4 }]); },
    });
    const client = connect(Number(new URL(p.server).port), '127.0.0.1');
    let text = '';
    client.on('data', (c) => { text += c; });
    const over = new Promise((r) => client.on('close', r));
    client.write(`CONNECT site.test:${port} HTTP/1.1\r\nHost: site.test\r\n\r\n`);
    await vi.waitFor(() => expect(resolveName).toBeDefined());
    client.write('early');
    await new Promise((r) => setTimeout(r, 50));
    resolveName?.();
    await over;
    expect(seen.join('')).toBe('early');
    expect(text).toContain('done');
  });

  // An operator proxy that takes the connection and then says nothing would
  // otherwise hold a socket for the whole handshake timeout.
  describe.each(['http', 'https', 'socks5'])('while a silent %s operator proxy has not answered', (scheme) => {
    async function waiting(request: string) {
      let opened = 0;
      let closed = 0;
      const port = await listen(createTcpServer((s) => {
        opened++;
        s.resume();
        s.on('error', () => {});
        s.on('close', () => { closed++; });
      }));
      const p = await proxy({ allowLoopback: false, upstream: { server: `${scheme}://127.0.0.1:${port}` }, lookup: answer('93.184.216.34') });
      const client = connect(Number(new URL(p.server).port), '127.0.0.1');
      client.on('error', () => {});
      cleanup.push(() => { client.destroy(); });
      client.write(request);
      await vi.waitFor(() => expect(opened).toBe(1));
      return { p, client, closed: () => closed };
    }
    const forms = [
      ['a tunnel', 'CONNECT site.test:443 HTTP/1.1\r\nHost: site.test:443\r\n\r\n'],
      ['a plain request', 'GET http://site.test/ HTTP/1.1\r\nHost: site.test\r\n\r\n'],
    ];

    it.each(forms)('drops its socket when the client leaves %s', async (_name, request) => {
      const { client, closed } = await waiting(request);
      client.destroy();
      await vi.waitFor(() => expect(closed()).toBe(1));
    });

    it.each(forms)('drops its socket when the filter closes during %s', async (_name, request) => {
      const { p, closed } = await waiting(request);
      await p.close();
      await vi.waitFor(() => expect(closed()).toBe(1));
    });
  });

  it('opens no connection for a name that resolves after the filter closed', async () => {
    let hits = 0;
    const port = await listen(createTcpServer((s) => { hits++; s.destroy(); }));
    let resolveName: (() => void) | undefined;
    const p = await proxy({
      allowLoopback: true,
      lookup: (_h, _o, cb) => { resolveName = () => cb(null, [{ address: '127.0.0.1', family: 4 }]); },
    });
    const left = tunnel(p, `site.test:${port}`);
    await vi.waitFor(() => expect(resolveName).toBeDefined());
    await p.close();
    await left;
    const dial = vi.spyOn(Socket.prototype, 'connect');
    try {
      resolveName?.();
      await new Promise((r) => setTimeout(r, 50));
      expect(dial).not.toHaveBeenCalled();
      expect(hits).toBe(0);
    } finally {
      dial.mockRestore();
    }
  });

  it('works through a SOCKS5 operator proxy with a sign-in', async () => {
    const port = await listen(createServer((_req, res) => res.end('through socks')));
    let asked = '';
    let login = '';
    const socks = await listen(createTcpServer((client) => {
      client.once('data', () => {
        client.write(Buffer.from([5, 2]));
        client.once('data', (cred) => {
          login = cred.toString('latin1');
          client.write(Buffer.from([1, 0]));
          client.once('data', (req) => {
            asked = req.subarray(5, 5 + req[4]).toString();
            const out = connect(port, '127.0.0.1', () => {
              client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
              out.pipe(client);
              client.pipe(out);
            });
          });
        });
      });
    }));
    const upstream = { server: `socks5://127.0.0.1:${socks}`, username: 'u', password: 'p' };
    const p = await proxy({ allowLoopback: false, upstream, lookup: answer('93.184.216.34') });
    expect((await get(p, 'http://site.test/')).body).toBe('through socks');
    expect(await tunnel(p, 'site.test:443')).toContain('through socks');
    expect(asked).toBe('site.test');
    expect(login).toContain('u');
  });
});
