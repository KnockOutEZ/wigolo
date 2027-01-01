import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const open: Server[] = [];

/** A stand-in for the operator's own proxy. Records each request and answers it itself. */
export async function operatorProxy(): Promise<{ url: string; requests: { url?: string; auth?: string }[] }> {
  const requests: { url?: string; auth?: string }[] = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, auth: req.headers['proxy-authorization'] });
    res.end();
  });
  open.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

export async function closeOperatorProxies(): Promise<void> {
  await Promise.all(open.splice(0).map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); })));
}

/** Ask a proxy for a URL the way a browser does. Resolves with the status. */
export function getThrough(proxy: string, url: string): Promise<number> {
  const { hostname, port } = new URL(proxy);
  return new Promise((resolve, reject) => {
    request({ host: hostname, port, path: url, agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    }).on('error', reject).end();
  });
}
