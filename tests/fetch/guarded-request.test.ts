import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { BlockedTargetError, followUpPolicy, guardedRequest, UnresolvedHostError } from '../../src/fetch/guarded-request.js';
import type { LookupAll } from '../../src/watch/ssrf.js';

const servers: Server[] = [];
async function serve(handler: Parameters<typeof createServer>[1]): Promise<number> {
  const server = createServer(handler as never);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as AddressInfo).port;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); })));
});
const answer = (ip: string | null): LookupAll => (_h, _o, cb) => cb(null, ip ? [{ address: ip, family: 4 }] : []);

describe('guardedRequest', () => {
  it('connects a name to the address that was validated', async () => {
    let host: string | undefined;
    const port = await serve((req, res) => { host = req.headers.host; res.end('hello'); });
    const got = await guardedRequest(`http://pinned.test:${port}/`, {}, { label: 'url', policy: {}, lookup: answer('127.0.0.1') });
    expect(await got.response.text()).toBe('hello');
    expect(host).toBe(`pinned.test:${port}`);
    await got.release();
  });

  it('never connects when the public-only policy meets a name on this machine', async () => {
    let hits = 0;
    const port = await serve((_req, res) => { hits++; res.end(); });
    await expect(
      guardedRequest(`http://hook.test:${port}/`, { method: 'POST' }, { label: 'webhook', policy: 'public', lookup: answer('127.0.0.1') }),
    ).rejects.toBeInstanceOf(BlockedTargetError);
    expect(hits).toBe(0);
  });

  it('refuses to connect when the name gives no address', async () => {
    await expect(
      guardedRequest('http://gone.test/', {}, { label: 'url', policy: {}, lookup: answer(null) }),
    ).rejects.toBeInstanceOf(UnresolvedHostError);
  });

  // Not every system resolver knows `*.localhost`, and an answer that points elsewhere must not count.
  it.each(['app.localhost', 'localhost'])('reaches %s on this machine whatever the resolver says', async (name) => {
    const port = await serve((_req, res) => res.end('local'));
    for (const ip of [null, '93.184.216.34']) {
      const got = await guardedRequest(`http://${name}:${port}/`, {}, { label: 'url', policy: {}, lookup: answer(ip) });
      expect(await got.response.text()).toBe('local');
      await got.release();
    }
    await expect(
      guardedRequest(`http://${name}:${port}/`, {}, { label: 'url', policy: { allowLoopback: false }, lookup: answer(null) }),
    ).rejects.toBeInstanceOf(BlockedTargetError);
  });

  it('reaches a local name on a server that listens on IPv6 only', async (ctx) => {
    const server = createServer((_req, res) => res.end('six'));
    const bound = await new Promise<boolean>((r) => { server.once('error', () => r(false)).listen(0, '::1', () => r(true)); });
    if (!bound) return ctx.skip('This machine has no IPv6 loopback address');
    servers.push(server);
    const { port } = server.address() as AddressInfo;
    const got = await guardedRequest(`http://app.localhost:${port}/`, {}, { label: 'url', policy: {}, lookup: answer(null) });
    expect(await got.response.text()).toBe('six');
    await got.release();
  });

  it('checks a redirect before following it and drops credentials on a new origin', async () => {
    const seen: (string | undefined)[] = [];
    const other = await serve((req, res) => { seen.push(req.headers.authorization, req.headers.cookie); res.end('end'); });
    const first = await serve((req, res) => {
      res.writeHead(302, { location: req.url === '/bad' ? 'http://169.254.169.254/' : `http://127.0.0.1:${other}/` });
      res.end();
    });
    const init = { headers: { authorization: 'Bearer x', cookie: 'a=b' } };
    const got = await guardedRequest(`http://127.0.0.1:${first}/`, init, { label: 'url', policy: {} });
    expect(await got.response.text()).toBe('end');
    expect(seen).toEqual([undefined, undefined]);
    await got.release();
    await expect(guardedRequest(`http://127.0.0.1:${first}/bad`, {}, { label: 'url', policy: {} })).rejects.toThrow(/redirect location/);
  });

  it('lets a later hop reach this machine only when the request started here', () => {
    expect(followUpPolicy({}, false)).toEqual({ allowLoopback: false });
    expect(followUpPolicy({}, true)).toEqual({ allowLoopback: true });
    expect(followUpPolicy({ allowLoopback: false }, true)).toEqual({ allowLoopback: false });
  });
});
