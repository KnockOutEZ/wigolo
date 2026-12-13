import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer, type Server, type Socket } from 'node:net';
import { resetConfig } from '../../../src/config.js';
import { installProxyDispatcher, resetProxyDispatcher } from '../../../src/fetch/proxy-dispatcher.js';

const ensureProviderReady = vi.fn().mockResolvedValue(true);
const rerankWarmup = vi.fn().mockResolvedValue(undefined);
const getRerankProvider = vi.fn().mockResolvedValue({
  modelId: 'mock-rerank',
  rerank: vi.fn().mockResolvedValue([]),
  warmup: rerankWarmup,
});

// Eager warmup now primes the embedding provider through the service's lazy
// ensureProviderReady() (D2) rather than reaching into the embed provider
// factory directly.
vi.mock('../../../src/embedding/embed.js', () => ({
  getEmbeddingService: () => ({
    ensureProviderReady,
  }),
}));
vi.mock('../../../src/providers/rerank-provider.js', () => ({
  getRerankProvider,
}));

import {
  maybeEagerWarmup,
  isEagerWarmupEnabled,
  _getWarmupPendingForTest,
  warmEngines,
  isEngineWarmEnabled,
  _getEngineWarmPendingForTest,
  stopEngineWarm,
} from '../../../src/server/warmup-on-start.js';
import { getEventListeners } from 'node:events';
import { beginShutdown, shutdownSignal, _resetShutdownForTest } from '../../../src/util/shutdown.js';
import { _setTlsBackendForTests } from '../../../src/fetch/tls-tier.js';
import { _resetEngineTransports } from '../../../src/fetch/tls-session.js';
import { _resetBingSessionForTests } from '../../../src/search/engines/bing.js';
import { DuckDuckGoEngine, _resetDuckDuckGoSessionForTests } from '../../../src/search/engines/duckduckgo.js';
import { makeFakeBackend } from '../../helpers/fake-tls-session.js';

// Hosts of the engines that search through an engine session (bing.ts, duckduckgo.ts).
const SESSION_ENGINE_HOST = /(^|\.)(bing\.com|duckduckgo\.com)$/;

async function resetEngineSessions(): Promise<void> {
  await Promise.all([_resetBingSessionForTests(), _resetDuckDuckGoSessionForTests()]);
  _setTlsBackendForTests(null);
  _resetEngineTransports();
}

describe('maybeEagerWarmup', () => {
  const originalEnv = process.env.WIGOLO_EAGER_WARMUP;
  const originalReranker = process.env.WIGOLO_RERANKER;

  beforeEach(() => {
    process.env.WIGOLO_RERANKER = 'onnx';
    resetConfig();
    ensureProviderReady.mockClear().mockResolvedValue(true);
    rerankWarmup.mockClear().mockResolvedValue(undefined);
    getRerankProvider.mockClear();
  });

  afterEach(async () => {
    // Drain any in-flight warmup so it doesn't leak between tests.
    const p = _getWarmupPendingForTest();
    if (p) await p;
    if (originalEnv === undefined) {
      delete process.env.WIGOLO_EAGER_WARMUP;
    } else {
      process.env.WIGOLO_EAGER_WARMUP = originalEnv;
    }
    if (originalReranker === undefined) delete process.env.WIGOLO_RERANKER;
    else process.env.WIGOLO_RERANKER = originalReranker;
    resetConfig();
  });

  it('is a no-op when WIGOLO_EAGER_WARMUP is unset', async () => {
    delete process.env.WIGOLO_EAGER_WARMUP;
    expect(isEagerWarmupEnabled()).toBe(false);

    maybeEagerWarmup();
    // Allow a microtask flush — nothing should have been scheduled.
    await Promise.resolve();
    await Promise.resolve();

    expect(ensureProviderReady).not.toHaveBeenCalled();
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(_getWarmupPendingForTest()).toBeNull();
  });

  it('warms both providers when WIGOLO_EAGER_WARMUP=1', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    expect(isEagerWarmupEnabled()).toBe(true);

    maybeEagerWarmup();
    const pending = _getWarmupPendingForTest();
    expect(pending).not.toBeNull();
    await pending;

    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(getRerankProvider).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });

  it('returns synchronously before warmup completes', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    let resolveEmbed: (() => void) | null = null;
    ensureProviderReady.mockImplementationOnce(
      () => new Promise<boolean>((res) => { resolveEmbed = () => res(true); }),
    );

    const before = Date.now();
    maybeEagerWarmup();
    const elapsed = Date.now() - before;

    expect(elapsed).toBeLessThan(50);
    expect(_getWarmupPendingForTest()).not.toBeNull();

    // Drain microtasks so the warmEmbed body runs and calls ensureProviderReady.
    while (resolveEmbed === null) {
      await Promise.resolve();
    }
    (resolveEmbed as () => void)();
  });

  it('still attempts rerank when embed warmup throws', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    ensureProviderReady.mockRejectedValueOnce(new Error('embed boom'));

    maybeEagerWarmup();
    await _getWarmupPendingForTest();

    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });

  it('does not throw when rerank warmup throws', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    rerankWarmup.mockRejectedValueOnce(new Error('rerank boom'));

    expect(() => maybeEagerWarmup()).not.toThrow();
    await expect(_getWarmupPendingForTest()).resolves.toBeUndefined();
    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });

  it('clears the pending promise after warmup settles', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';

    maybeEagerWarmup();
    const pending = _getWarmupPendingForTest();
    expect(pending).not.toBeNull();
    await pending;

    expect(_getWarmupPendingForTest()).toBeNull();
  });

  it('primes the embedding provider via the service ensureProviderReady path', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';

    maybeEagerWarmup();
    await _getWarmupPendingForTest();

    // Eager warmup drives the lazy provider load through the service, not a
    // direct provider-factory warmup — this is the single seam that primes it.
    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });
});

describe('warmEngines', () => {
  const originalEnv = process.env.WIGOLO_WARM_ENGINES;
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  let fake: ReturnType<typeof makeFakeBackend>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('', { status: 200 }),
    );
    fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
  });

  afterEach(async () => {
    const p = _getEngineWarmPendingForTest();
    if (p) await p;
    await resetEngineSessions();
    fetchSpy.mockRestore();
    if (originalEnv === undefined) delete process.env.WIGOLO_WARM_ENGINES;
    else process.env.WIGOLO_WARM_ENGINES = originalEnv;
  });

  it('is enabled by default (fixes cold first-query engine coverage)', () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    expect(isEngineWarmEnabled()).toBe(true);
  });

  it('warms every default engine, non-blocking', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    const before = Date.now();
    warmEngines();
    expect(Date.now() - before).toBeLessThan(50); // returns synchronously
    const pending = _getEngineWarmPendingForTest();
    expect(pending).not.toBeNull();
    await pending;

    const plain = fetchSpy.mock.calls.map((c) => String(c[0]));
    const viaSession = fake.calls.map((c) => c.url);
    expect(plain).toEqual(['https://en.wikipedia.org']);
    expect(viaSession).toEqual(
      expect.arrayContaining(['https://www.bing.com/', 'https://lite.duckduckgo.com/lite/']),
    );
    // Opt-in engines run only when named, so a server start never contacts them.
    expect([...plain, ...viaSession].some((o) => /mojeek|marginalia|mwmbl/.test(o))).toBe(false);
  });

  it('server start sends no plain request to an engine that uses a session', async () => {
    // WHY: Bing and DuckDuckGo search only through their engine session, with a
    // fixed browser profile. A plain request at start warmed a connection no
    // search used and showed those engines the runtime's own fingerprint,
    // the identity they judge badly.
    delete process.env.WIGOLO_WARM_ENGINES;
    warmEngines();
    await _getEngineWarmPendingForTest();

    const plainHosts = fetchSpy.mock.calls.map((c) => new URL(String(c[0])).hostname);
    expect(plainHosts.filter((h) => SESSION_ENGINE_HOST.test(h))).toEqual([]);
  });

  it('with the impersonation tier missing, sends no plain request to a session engine', async () => {
    // WHY: a search falls back to a plain request when the tier cannot load,
    // but a warm-up has no query to save; it must not stand in for the session.
    delete process.env.WIGOLO_WARM_ENGINES;
    _setTlsBackendForTests({ fetch: vi.fn() });
    warmEngines();
    await _getEngineWarmPendingForTest();

    const plainHosts = fetchSpy.mock.calls.map((c) => new URL(String(c[0])).hostname);
    expect(plainHosts.filter((h) => SESSION_ENGINE_HOST.test(h))).toEqual([]);
  });

  it('the first search reuses the session the warm-up made', async () => {
    // WHY: the point of warming at start is that the first search skips the
    // session's own warm-up visit; a warm-up on a session no search uses gains nothing.
    delete process.env.WIGOLO_WARM_ENGINES;
    warmEngines();
    await _getEngineWarmPendingForTest();
    const ddgCalls = () => fake.calls.filter((c) => c.url.includes('duckduckgo.com'));
    expect(ddgCalls().map((c) => c.method)).toEqual(['GET']);

    await new DuckDuckGoEngine().search('rust borrow checker').catch(() => []);

    const calls = ddgCalls();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
    expect(calls[1].sessionNo).toBe(calls[0].sessionNo);
  });

  it('a server stop ends a session warm-up visit in flight', async () => {
    // WHY: once a model has loaded the server stops by letting the event loop
    // drain, and an open session request holds it until its own timeout.
    delete process.env.WIGOLO_WARM_ENGINES;
    const signals: AbortSignal[] = [];
    _setTlsBackendForTests({
      fetch: vi.fn(),
      createSession: async () => ({
        fetch: (_url: string, init?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
          const signal = init!.signal!;
          signals.push(signal);
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
        close: async () => {},
      }),
    });
    try {
      warmEngines();
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      expect(signals.some((s) => s.aborted)).toBe(false);
      beginShutdown();
      expect(signals.every((s) => s.aborted)).toBe(true);
      await expect(_getEngineWarmPendingForTest()).resolves.toBeUndefined();
    } finally {
      _resetShutdownForTest();
    }
  });

  it('makes no session warm-up visit to an engine a configured proxy would carry', async () => {
    // WHY: an engine session connects directly; behind a proxy every engine
    // request goes out through it as a plain request instead.
    delete process.env.WIGOLO_WARM_ENGINES;
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:9');
    vi.stubEnv('NO_PROXY', '');
    vi.stubEnv('no_proxy', '');
    resetConfig();
    expect(installProxyDispatcher()).not.toBeNull();
    try {
      warmEngines();
      await _getEngineWarmPendingForTest();
      expect(fake.createSession).not.toHaveBeenCalled();
    } finally {
      resetProxyDispatcher();
      vi.unstubAllEnvs();
      resetConfig();
    }
  });

  it('is a no-op when WIGOLO_WARM_ENGINES=0', async () => {
    process.env.WIGOLO_WARM_ENGINES = '0';
    expect(isEngineWarmEnabled()).toBe(false);
    warmEngines();
    await Promise.resolve();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(_getEngineWarmPendingForTest()).toBeNull();
  });

  it('never throws even when an origin fetch rejects', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    fetchSpy.mockRejectedValue(new Error('network down'));
    expect(() => warmEngines()).not.toThrow();
    await expect(_getEngineWarmPendingForTest()).resolves.toBeUndefined();
  });

  // WHY: the warm-up is not a tool call, so nothing waits for it at shutdown,
  // but a request still open holds the event loop. Over a slow network a stop
  // right after start sat until the request's own timeout and longer.
  it('a server stop ends warm-up requests still in flight', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    const signals: AbortSignal[] = [];
    fetchSpy.mockImplementation((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init!.signal!;
      signals.push(signal);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    try {
      warmEngines();
      expect(signals).toHaveLength(1);
      expect(signals.some((s) => s.aborted)).toBe(false);
      beginShutdown();
      expect(signals.every((s) => s.aborted)).toBe(true);
      await expect(_getEngineWarmPendingForTest()).resolves.toBeUndefined();
    } finally {
      _resetShutdownForTest();
    }
  });

  // WHY: the shutdown signal lives as long as the process; a warm-up that
  // settled must not leave its listeners on it.
  it('a finished warm-up leaves no listener on the shutdown signal', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    const before = getEventListeners(shutdownSignal(), 'abort').length;
    warmEngines();
    expect(getEventListeners(shutdownSignal(), 'abort').length).toBe(before + 3); // one per warm-up: two engine sessions, one origin
    await _getEngineWarmPendingForTest();
    expect(getEventListeners(shutdownSignal(), 'abort').length).toBe(before);
  });

  it('a server already stopping starts no warm-up request', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    beginShutdown();
    try {
      warmEngines();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(fake.createSession).not.toHaveBeenCalled();
    } finally {
      _resetShutdownForTest();
    }
  });
});

// Accepts TCP connections and never answers, so a TLS handshake against it
// never finishes: the warm-up's connect stays pending, as against an engine
// host that is slow to answer.
interface StallServer {
  origin: string;
  sockets: Set<Socket>;
  accepted: number;
  nextConnection: () => Promise<Socket>;
  close: () => void;
}

function stallServer(): Promise<StallServer> {
  return new Promise((resolve) => {
    const sockets = new Set<Socket>();
    const waiting: Array<(s: Socket) => void> = [];
    const state = { accepted: 0 };
    const server: Server = createServer((socket) => {
      state.accepted++;
      sockets.add(socket);
      socket.resume(); // read, so the client's close is seen
      socket.on('error', () => {});
      socket.on('close', () => sockets.delete(socket));
      waiting.shift()?.(socket);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        origin: `https://127.0.0.1:${port}`,
        sockets,
        get accepted() { return state.accepted; },
        nextConnection: () => new Promise((r) => waiting.push(r)),
        close: () => {
          for (const socket of sockets) socket.destroy();
          server.close();
        },
      });
    });
  });
}

function closed(socket: Socket): Promise<void> {
  return new Promise((r) => (socket.destroyed ? r() : socket.once('close', () => r())));
}

describe('warmEngines connections and server stop', () => {
  let stall: StallServer;

  beforeEach(async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    stall = await stallServer();
  });

  afterEach(async () => {
    stopEngineWarm();
    const p = _getEngineWarmPendingForTest();
    if (p) await p;
    stall.close();
    resetProxyDispatcher();
    vi.unstubAllEnvs();
    resetConfig();
  });

  it('stopEngineWarm ends a warm-up connect still in progress', async () => {
    // WHY: a server stop after a model load waits for the event loop to drain.
    // A pending connect cannot be aborted through the request signal, and it
    // held that drain open until its 10 s connect timeout, the full shutdown
    // grace, whenever an engine host was slow to answer.
    warmEngines([stall.origin], []);
    const socket = await stall.nextConnection();
    const t0 = Date.now();

    stopEngineWarm();

    await closed(socket);
    expect(Date.now() - t0).toBeLessThan(1_000);
    await expect(_getEngineWarmPendingForTest() ?? Promise.resolve()).resolves.toBeUndefined();
    expect(_getEngineWarmPendingForTest()).toBeNull();
  });

  it('a stop right after the start settles the warm-up and leaves no connection', async () => {
    // WHY: the connect starts inside the fetch call. Cut there, it must not
    // reach the host, and its request must still settle rather than hang.
    warmEngines([stall.origin], []);
    stopEngineWarm();
    await _getEngineWarmPendingForTest();
    await new Promise((r) => setTimeout(r, 200));

    expect(stall.accepted).toBe(0);
  });

  it('a warm-up that times out closes its own pending connect', async () => {
    // WHY: the request timeout rejects the fetch but leaves the connect
    // running. Left alone it would still hold a later stop open.
    warmEngines([stall.origin], []);
    const socket = await stall.nextConnection();
    const pending = _getEngineWarmPendingForTest();

    await pending;

    await closed(socket);
    expect(stall.sockets.size).toBe(0);
  }, 15_000);

  it('names the engine host in the handshake', async () => {
    // WHY: some engine hosts refuse a handshake that carries no server name
    // (Bing answers with a TLS alert), which would silently skip their warm-up.
    const hello = new Promise<Buffer>((resolve) => {
      const server = createServer((socket) => {
        socket.once('data', (chunk: Buffer) => {
          resolve(chunk);
          socket.destroy();
          server.close();
        });
      });
      server.listen(0, () => {
        const addr = server.address();
        warmEngines([`https://localhost:${typeof addr === 'object' && addr ? addr.port : 0}`], []);
      });
    });

    expect((await hello).includes(Buffer.from('localhost'))).toBe(true);
  });

  it('does not follow a redirect to another host', async () => {
    // WHY: the warm-up's connections go direct. A redirect target could be a
    // host a configured proxy should carry, so it is never dialled; the first
    // answer already primed the origin.
    const { createServer: createHttpServer } = await import('node:http');
    let asked = 0;
    const redirector = createHttpServer((_req, res) => {
      asked++;
      res.writeHead(302, { Location: `http://127.0.0.1:${new URL(stall.origin).port}/` }).end();
    });
    await new Promise<void>((r) => redirector.listen(0, '127.0.0.1', () => r()));
    try {
      const addr = redirector.address();
      warmEngines([`http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/`], []);
      await _getEngineWarmPendingForTest();
      await new Promise((r) => setTimeout(r, 200));

      expect(asked).toBe(1);
      expect(stall.accepted).toBe(0);
    } finally {
      redirector.close();
    }
  });

  it('makes no direct connection to an origin a configured proxy would carry', async () => {
    // WHY: the warm-up dials directly. Behind a proxy that is the only way out
    // (or that the user set for privacy) it must not go around it; the proxy
    // resolves those hosts, so there is nothing local to prime.
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:9');
    // An inherited exemption would let the local host go direct.
    vi.stubEnv('NO_PROXY', '');
    vi.stubEnv('no_proxy', '');
    resetConfig();
    expect(installProxyDispatcher()).not.toBeNull();

    warmEngines([stall.origin], []);
    await new Promise((r) => setTimeout(r, 200));

    expect(_getEngineWarmPendingForTest()).toBeNull();
    expect(stall.accepted).toBe(0);
  });
});
