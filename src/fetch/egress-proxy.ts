import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect as netConnect, isIP, type AddressInfo, type LookupFunction, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { Duplex } from 'node:stream';
import type { Browser, BrowserContext, BrowserContextOptions } from 'playwright';
import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { canonicalHost, SSRF_CODES, type LookupAll } from '../watch/ssrf.js';
import { BlockedTargetError, clearTarget, fetchPolicy, UnresolvedHostError, type ClearedTarget } from './guarded-request.js';
import { createPinnedLookup } from './pinned-dispatcher.js';
import { playwrightProxyOption, type PlaywrightProxyOption } from './proxy-credentials.js';
import { hasProxyDispatcher, proxyForHop } from './proxy-dispatcher.js';

/**
 * A forward proxy on this machine that every local browser is launched behind.
 *
 * A browser resolves names and follows redirects, frames, scripts, workers and
 * WebSockets by itself, and its interception hooks each miss some of those. All of
 * them still need a connection, so the address policy is applied where the
 * connection is made. Each target is checked, then dialled at the exact address
 * that passed. TLS stays end to end between the browser and the site.
 */

const log = createLogger('fetch');
const CONNECT_TIMEOUT_MS = 30_000;
const MAX_HEADER_BYTES = 256 * 1024;
const MAX_REMEMBERED_FAILURES = 200;
const HOP_HEADERS = new Set(['proxy-connection', 'proxy-authorization', 'proxy-authenticate']);

export interface EgressProxyOptions {
  /** Permit this machine's own addresses: only for a page that is itself served from here. */
  allowLoopback: boolean;
  /** Refuse LAN addresses even when the setting permits them. */
  publicOnly?: boolean;
  /** The operator's proxy, dialled for every target that is not on this machine. A function picks it per URL. */
  upstream?: PlaywrightProxyOption | ((url: URL) => PlaywrightProxyOption | undefined);
  lookup?: LookupAll;
}

export interface EgressProxy {
  /** `http://127.0.0.1:<port>`: a proxy server address for a browser or HTTP client. */
  readonly server: string;
  /** Why the last connection for this URL's host failed, when it failed here. */
  explain(url: string): Error | undefined;
  /** Refuse this name from now on whenever it stops resolving to this machine. */
  keepLocal(hostname: string): void;
  close(): Promise<void>;
}

function hostKey(url: URL): string {
  return `${canonicalHost(url.hostname)}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
}

/** Told about each outgoing socket as soon as it exists, so one still connecting can be closed. */
type OnSocket = <T extends Socket>(socket: T) => T;

function onceConnected(socket: Socket, event: 'connect' | 'secureConnect'): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const settle = (done: () => void) => (): void => {
      socket.setTimeout(0);
      socket.off('error', failed);
      socket.off('timeout', timedOut);
      socket.off('close', closed);
      done();
    };
    const failed = (err: Error): void => settle(() => reject(err))();
    const timedOut = (): void => {
      const err: NodeJS.ErrnoException = new Error('connection timed out');
      err.code = 'ETIMEDOUT';
      socket.destroy();
      settle(() => reject(err))();
    };
    const closed = (): void => failed(new Error('connection closed'));
    socket.setTimeout(CONNECT_TIMEOUT_MS);
    socket.once('close', closed);
    socket.once('error', failed);
    socket.once('timeout', timedOut);
    socket.once(event, settle(() => resolve(socket)));
  });
}

async function dialDirect(target: ClearedTarget, port: number, onSocket: OnSocket): Promise<Socket> {
  const host = target.url.hostname.replace(/^\[|\]$/g, '');
  const lookup = target.addresses
    ? (createPinnedLookup(host, target.addresses) as unknown as LookupFunction)
    : undefined;
  return onceConnected(onSocket(netConnect({ host, port, ...(lookup ? { lookup } : {}) })), 'connect');
}

/** Read exactly the bytes a handshake step needs, leaving the rest on the socket. */
function readBytes(socket: Socket, size: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      socket.off('readable', attempt);
      socket.off('error', onError);
      socket.off('close', onClose);
      socket.off('timeout', onTimeout);
      socket.setTimeout(0);
    };
    const onError = (err: Error): void => { cleanup(); reject(err); };
    const onClose = (): void => onError(new Error('proxy closed the connection'));
    const onTimeout = (): void => { socket.destroy(); onError(new Error('proxy handshake timed out')); };
    const attempt = (): void => {
      const chunk = socket.read(size) as Buffer | null;
      if (!chunk) return;
      cleanup();
      if (chunk.length < size) reject(new Error('proxy closed the connection'));
      else resolve(chunk);
    };
    socket.setTimeout(CONNECT_TIMEOUT_MS);
    socket.on('readable', attempt);
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.once('timeout', onTimeout);
    attempt();
  });
}

async function socksHandshake(socket: Socket, host: string, port: number, upstream: PlaywrightProxyOption): Promise<void> {
  const withAuth = upstream.username !== undefined;
  socket.write(Buffer.from(withAuth ? [5, 2, 0, 2] : [5, 1, 0]));
  const [, method] = await readBytes(socket, 2);
  if (method === 2 && withAuth) {
    const user = Buffer.from(upstream.username ?? '');
    const pass = Buffer.from(upstream.password ?? '');
    if (user.length > 255 || pass.length > 255) throw new Error('proxy credentials are too long');
    socket.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
    if ((await readBytes(socket, 2))[1] !== 0) throw new Error('proxy refused the credentials');
  } else if (method !== 0) {
    throw new Error('proxy offered no usable sign-in method');
  }
  // The proxy resolves the name, as it does for a browser that uses it directly.
  const name = Buffer.from(host);
  if (name.length > 255) throw new Error('host name is too long');
  socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([port >> 8, port & 255])]));
  const [, status, , kind] = await readBytes(socket, 4);
  if (status !== 0) throw new Error(`proxy could not reach the site (code ${status})`);
  const bound = kind === 1 ? 4 : kind === 4 ? 16 : (await readBytes(socket, 1))[0];
  await readBytes(socket, bound + 2);
}

async function dialUpstreamSocket(upstream: PlaywrightProxyOption, onSocket: OnSocket): Promise<{ socket: Socket; scheme: string }> {
  const proxy = new URL(upstream.server);
  const scheme = proxy.protocol.replace(':', '');
  const host = proxy.hostname.replace(/^\[|\]$/g, '');
  if (scheme === 'https') {
    const port = Number(proxy.port) || 443;
    const tls = onSocket(tlsConnect({ host, port, ...(isIP(host) ? {} : { servername: host }) }));
    return { socket: await onceConnected(tls, 'secureConnect'), scheme };
  }
  if (scheme !== 'http' && !scheme.startsWith('socks5') && scheme !== 'socks') {
    throw new Error(`unsupported proxy type (${scheme})`);
  }
  const port = Number(proxy.port) || (scheme === 'http' ? 80 : 1080);
  return { socket: await onceConnected(onSocket(netConnect({ host, port })), 'connect'), scheme };
}

function basicAuth(upstream: PlaywrightProxyOption): string | undefined {
  if (upstream.username === undefined) return undefined;
  return `Basic ${Buffer.from(`${upstream.username}:${upstream.password ?? ''}`).toString('base64')}`;
}

/** Does this upstream take plain-http requests in proxy form? Many refuse a tunnel to port 80. */
function takesForwardedHttp(upstream: PlaywrightProxyOption): boolean {
  return /^https?:/.test(upstream.server);
}

async function dialUpstream(
  target: ClearedTarget,
  port: number,
  upstream: PlaywrightProxyOption,
  onSocket: OnSocket,
): Promise<Socket> {
  const { socket, scheme } = await dialUpstreamSocket(upstream, onSocket);
  try {
    if (scheme.startsWith('socks')) {
      await socksHandshake(socket, target.url.hostname.replace(/^\[|\]$/g, ''), port, upstream);
      return socket;
    }
    const authority = `${target.url.hostname}:${port}`;
    const credentials = basicAuth(upstream);
    const auth = credentials ? `Proxy-Authorization: ${credentials}\r\n` : '';
    socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${auth}\r\n`);
    let head = '';
    while (!head.endsWith('\r\n\r\n')) {
      if (head.length > MAX_HEADER_BYTES) throw new Error('proxy sent an oversized reply');
      head += (await readBytes(socket, 1)).toString('latin1');
    }
    const status = /^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1];
    if (status !== '200') throw new Error(`proxy refused the connection (HTTP ${status ?? 'unknown'})`);
    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

/** Failure text in the form the browser itself uses, so error mapping stays the same. */
function asNavigationError(err: Error, url: string): Error {
  if (err instanceof BlockedTargetError) return err;
  const code = err instanceof UnresolvedHostError ? 'ENOTFOUND' : (err as NodeJS.ErrnoException).code;
  const name =
    code === 'ENOTFOUND' ? 'ERR_NAME_NOT_RESOLVED'
    : code === 'ECONNREFUSED' ? 'ERR_CONNECTION_REFUSED'
    : code === 'ETIMEDOUT' ? 'ERR_CONNECTION_TIMED_OUT'
    : code === 'ECONNRESET' ? 'ERR_CONNECTION_RESET'
    : 'ERR_CONNECTION_FAILED';
  return new Error(`net::${name} at ${url}${name === 'ERR_CONNECTION_FAILED' ? ` (${err.message})` : ''}`);
}

export async function createEgressProxy(opts: EgressProxyOptions): Promise<EgressProxy> {
  const failures = new Map<string, Error>();
  const localNames = new Set<string>();
  const sockets = new Set<Duplex>();
  let closed = false;
  const track = <T extends Duplex>(socket: T): T => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    // The browser process keeps the program alive, never a proxied connection.
    (socket as unknown as Partial<Socket>).unref?.();
    return socket;
  };

  /** Connect for `client`, whose close also ends the connection made for it. */
  const open = async (
    url: URL,
    kind: 'tunnel' | 'http',
    client: Duplex | ServerResponse,
  ): Promise<{ socket: Socket; toUpstream?: PlaywrightProxyOption }> => {
    const key = hostKey(url);
    const onSocket: OnSocket = (socket) => {
      track(socket);
      client.once('close', () => socket.destroy());
      if (closed || client.destroyed) socket.destroy();
      return socket;
    };
    try {
      const policy = fetchPolicy({ allowLoopback: opts.allowLoopback, allowPrivate: !opts.publicOnly });
      const configured = typeof opts.upstream === 'function' ? opts.upstream(url) : opts.upstream;
      const target = await clearTarget(url.toString(), 'target url', policy, {
        lookup: opts.lookup,
        viaProxy: configured !== undefined,
      });
      // The page was let in because its name meant this machine. An answer that has
      // since moved elsewhere would hand that permission to a remote site.
      if (!target.loopback && localNames.has(canonicalHost(url.hostname))) {
        throw new BlockedTargetError(
          `target url hostname (${url.hostname}) no longer resolves to this machine`,
          'The name changed its address during the fetch. Try again.',
          SSRF_CODES.PRIVATE_TARGET,
        );
      }
      // Destroying a socket after it was told to connect can be too late: the connection may already be made.
      if (closed || client.destroyed) throw new Error('connection closed');
      const port = Number(key.slice(key.lastIndexOf(':') + 1));
      // Like every other tier, this machine is reached directly even with a proxy configured.
      const upstream = target.loopback ? undefined : configured;
      const toUpstream = upstream && kind === 'http' && takesForwardedHttp(upstream) ? upstream : undefined;
      const socket = !upstream
        ? await dialDirect(target, port, onSocket)
        : toUpstream
          ? (await dialUpstreamSocket(toUpstream, onSocket)).socket
          : await dialUpstream(target, port, upstream, onSocket);
      failures.delete(key);
      return { socket, toUpstream };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      // A client that left says nothing about the site.
      if (client.destroyed && !(error instanceof BlockedTargetError)) throw error;
      failures.delete(key);
      failures.set(key, error);
      if (failures.size > MAX_REMEMBERED_FAILURES) failures.delete(failures.keys().next().value as string);
      log.debug('browser connection refused', { host: key, reason: error.message });
      throw error;
    }
  };

  const forward = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let url: URL;
    try {
      url = new URL(req.url ?? '');
      if (url.protocol !== 'http:') throw new Error('not a proxy request');
    } catch {
      // Only proxy-form requests are served: a page that addresses this port directly gets nothing.
      res.writeHead(400).end();
      return;
    }
    let socket: Socket;
    let toUpstream: PlaywrightProxyOption | undefined;
    try {
      ({ socket, toUpstream } = await open(url, 'http', res));
    } catch (err) {
      if (err instanceof BlockedTargetError) res.writeHead(403, { 'content-length': '0', connection: 'close' }).end();
      else res.destroy();
      return;
    }
    if (res.destroyed) {
      socket.destroy();
      return;
    }
    const headers: string[] = [];
    let hasHost = false;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i].toLowerCase();
      if (HOP_HEADERS.has(name)) continue;
      if (name === 'host') {
        // The checked host decides where this goes, so it also names the site.
        if (!hasHost) headers.push(req.rawHeaders[i], url.host);
        hasHost = true;
        continue;
      }
      headers.push(req.rawHeaders[i], req.rawHeaders[i + 1]);
    }
    if (!hasHost) headers.push('Host', url.host);
    const credentials = toUpstream ? basicAuth(toUpstream) : undefined;
    if (credentials) headers.push('Proxy-Authorization', credentials);
    const path = `${url.pathname}${url.search}`;
    const out = httpRequest({
      createConnection: () => socket,
      method: req.method,
      path: toUpstream ? `http://${url.host}${path}` : path,
      headers: headers as unknown as Record<string, string>,
      insecureHTTPParser: true,
      maxHeaderSize: MAX_HEADER_BYTES,
    });
    out.on('response', (reply) => {
      try {
        res.writeHead(reply.statusCode ?? 502, reply.statusMessage, reply.rawHeaders);
      } catch {
        res.destroy();
        socket.destroy();
        return;
      }
      reply.on('error', () => res.destroy());
      reply.on('aborted', () => res.destroy());
      reply.pipe(res);
    });
    out.on('upgrade', (_reply, upgraded) => {
      upgraded.destroy();
      res.destroy();
    });
    out.on('error', () => res.destroy());
    req.pipe(out);
  };

  const server: Server = createServer({ insecureHTTPParser: true, maxHeaderSize: MAX_HEADER_BYTES }, (req, res) => {
    forward(req, res).catch(() => res.destroy());
  });
  server.on('connection', track);
  server.on('clientError', (_err, socket) => socket.destroy());
  server.on('upgrade', (_req, socket) => socket.destroy());
  server.on('connect', (req: IncomingMessage, client: Duplex, head: Buffer) => {
    client.on('error', () => client.destroy());
    let url: URL;
    try {
      url = new URL(`https://${req.url ?? ''}`);
      if (url.username || url.password || url.pathname !== '/' || url.search) throw new Error('not an authority');
      // `https:` drops an explicit :443, which is the port it stands for.
    } catch {
      client.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    // Nothing reads the client until the tunnel is open, so look for its end without taking data.
    const watchEnd = (): void => { if (client.readableLength === 0) client.read(0); };
    const left = (): void => { client.destroy(); };
    client.on('readable', watchEnd);
    client.once('end', left);
    open(url, 'tunnel', client).then(
      ({ socket }) => {
        client.off('readable', watchEnd);
        client.off('end', left);
        socket.on('error', () => client.destroy());
        socket.on('close', () => client.destroy());
        if (client.destroyed) {
          socket.destroy();
          return;
        }
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length > 0) socket.write(head);
        socket.pipe(client);
        client.pipe(socket);
      },
      (err: unknown) => {
        client.end(`HTTP/1.1 ${err instanceof BlockedTargetError ? '403 Forbidden' : '502 Bad Gateway'}\r\n\r\n`);
      },
    );
  });
  server.requestTimeout = 0;
  server.timeout = 0;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  const { port } = server.address() as AddressInfo;

  return {
    server: `http://127.0.0.1:${port}`,
    explain(url) {
      try {
        const failure = failures.get(hostKey(new URL(url)));
        return failure && asNavigationError(failure, url);
      } catch {
        return undefined;
      }
    },
    keepLocal(hostname) {
      localNames.add(canonicalHost(hostname));
    },
    async close() {
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const shared = new Map<string, Promise<EgressProxy>>();

/** The process-wide proxy for this policy and upstream, started on first use. */
export function sharedEgressProxy(opts: Omit<EgressProxyOptions, 'lookup'>): Promise<EgressProxy> {
  const upstream = typeof opts.upstream === 'function' ? 'per-url' : opts.upstream ?? null;
  const key = JSON.stringify([opts.allowLoopback, opts.publicOnly === true, upstream]);
  let proxy = shared.get(key);
  if (!proxy) {
    proxy = createEgressProxy(opts);
    shared.set(key, proxy);
    proxy.catch(() => shared.delete(key));
  }
  return proxy;
}

export async function closeEgressProxies(): Promise<void> {
  const open = [...shared.values()];
  shared.clear();
  await Promise.all(open.map(async (p) => (await p.catch(() => undefined))?.close()));
}

/** The proxy the rest of the process uses for this URL, `HTTP_PROXY` and `NO_PROXY` included. */
const installedUpstream = (url: URL): PlaywrightProxyOption | undefined => playwrightProxyOption(proxyForHop(url), true);

/**
 * The process-wide proxy for the current settings. `start` is the checked URL the
 * fetch began with, or null for a browser that never serves this machine's own
 * pages. `direct` skips the operator's proxy.
 */
export async function browserEgress(start: ClearedTarget | null, direct = false): Promise<EgressProxy> {
  const { proxyUrl, useProxy } = getConfig();
  const egress = await sharedEgressProxy({
    allowLoopback: start?.loopback === true,
    publicOnly: start?.publicOnly,
    upstream: direct ? undefined : hasProxyDispatcher() ? installedUpstream : playwrightProxyOption(proxyUrl, useProxy),
  });
  if (start?.loopback) egress.keepLocal(start.url.hostname);
  return egress;
}

/** WebRTC opens its own sockets unless told to stay behind the proxy. */
export const PROXIED_WEBRTC_ARG = '--force-webrtc-ip-handling-policy=disable_non_proxied_udp';

/** Launch options that put a local browser behind the proxy. */
export function proxiedLaunchOptions(egress: EgressProxy, type: 'chromium' | 'firefox' | 'webkit'): {
  proxy: { server: string };
  args?: string[];
  firefoxUserPrefs?: Record<string, boolean>;
} {
  return {
    proxy: { server: egress.server },
    ...(type === 'chromium' ? { args: [PROXIED_WEBRTC_ARG] } : {}),
    ...(type === 'firefox' ? { firefoxUserPrefs: { 'media.peerconnection.ice.proxy_only': true } } : {}),
  };
}

// WebKit opens WebSockets outside any configured proxy, from workers as well.
const WEBKIT_DIRECT_SOCKETS = `for (const name of ['WebSocket', 'Worker', 'SharedWorker', 'WebTransport', 'RTCPeerConnection', 'webkitRTCPeerConnection']) {
  try { delete globalThis[name]; } catch {}
}`;

/**
 * Open a context whose pages have no way to connect around the proxy. A page served
 * from this machine may connect to it anyway, so it keeps its sockets and workers.
 */
export async function newProxiedContext(
  browser: Browser,
  type: 'chromium' | 'firefox' | 'webkit',
  options: BrowserContextOptions,
  startedOnLoopback = false,
): Promise<BrowserContext> {
  if (type !== 'webkit' || startedOnLoopback) return browser.newContext(options);
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  await context.addInitScript(WEBKIT_DIRECT_SOCKETS);
  return context;
}
