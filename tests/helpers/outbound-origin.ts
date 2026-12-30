import { createServer, request, type RequestListener } from 'node:http';
import { connect, type Socket, type AddressInfo } from 'node:net';
import { resetConfig } from '../../src/config.js';
import { installProxyDispatcher, resetProxyDispatcher } from '../../src/fetch/proxy-dispatcher.js';

/** Public test names tunnel to a local origin; no socket leaves this machine. */
export async function outboundOrigin(handler: RequestListener) {
  const origin = createServer(handler);
  await new Promise<void>(resolve => origin.listen(0, '127.0.0.1', resolve));
  const port = (origin.address() as AddressInfo).port;
  const names = await publicNamesFor(port);
  return {
    port,
    async close() {
      await names.close();
      origin.closeAllConnections();
      await new Promise<void>(resolve => origin.close(() => resolve()));
    },
  };
}

/** Make every public name reach a server already listening here, until closed. */
export async function publicNamesFor(port: number) {
  const sockets = new Set<Socket>();
  const proxy = createServer();
  proxy.on('request', (req, res) => {
    const { pathname, search } = new URL(req.url ?? '/');
    const upstream = request({ host: '127.0.0.1', port, path: pathname + search, method: req.method, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  proxy.on('connect', (_req, socket) => {
    const upstream = connect(port, '127.0.0.1');
    for (const s of [socket, upstream]) {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      s.on('error', () => { socket.destroy(); upstream.destroy(); });
    }
    upstream.once('connect', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
  });
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const outer = process.env;
  process.env = { ...outer };
  process.env.USE_PROXY = '1';
  process.env.PROXY_URL = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  resetConfig();
  installProxyDispatcher();
  return {
    async close() {
      resetProxyDispatcher();
      process.env = outer;
      resetConfig();
      sockets.forEach(s => s.destroy());
      proxy.closeAllConnections();
      await new Promise<void>(resolve => proxy.close(() => resolve()));
    },
  };
}
