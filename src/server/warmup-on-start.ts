import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { Agent, type buildConnector } from 'undici';
import { createLogger } from '../logger.js';
import { getEmbeddingService } from '../embedding/embed.js';
import { getConfig } from '../config.js';
import { shouldProxyHop } from '../fetch/proxy-dispatcher.js';
import { anySignal } from '../util/abort.js';
import { isShuttingDown, shutdownSignal } from '../util/shutdown.js';
import { warmBingSession } from '../search/engines/bing.js';
import { warmDuckDuckGoSession } from '../search/engines/duckduckgo.js';

const log = createLogger('server');

interface MaybeWarmable {
  warmup?: () => Promise<void>;
}

let pending: Promise<void> | null = null;
let enginePending: Promise<void> | null = null;

export function isEagerWarmupEnabled(): boolean {
  return process.env.WIGOLO_EAGER_WARMUP === '1';
}

// The default keyless engines. A cold first search drops engines whose DNS
// lookup and handshake don't finish inside the merge deadline — the pool
// self-heals only by query #2. Warming them on server start (the long-running
// process an agent connects to) means the FIRST tool call already finds them
// ready. Bing and DuckDuckGo search only through an engine session, so it is
// their session that is warmed: it makes its warm-up visit now instead of
// inside the first search. Wikipedia takes plain requests; its origin is
// primed (DNS, and the route to the host, where the OS caches them). Brave
// needs a key and the opt-in engines run only when named, so neither is
// included. Enabled by default; set WIGOLO_WARM_ENGINES=0 to disable.
const ENGINE_WARM_ORIGINS = ['https://en.wikipedia.org'] as const;
const ENGINE_SESSION_WARMS: ReadonlyArray<() => Promise<boolean>> = [warmBingSession, warmDuckDuckGoSession];

const ENGINE_WARM_TIMEOUT_MS = 4000;

export function isEngineWarmEnabled(): boolean {
  return process.env.WIGOLO_WARM_ENGINES !== '0';
}

/** Stops for the warm-ups in flight; see stopEngineWarm(). */
const engineWarmStops = new Set<() => void>();

/**
 * A connector that records each socket from the moment it is created. An
 * outbound connect that has not finished cannot be aborted through undici
 * (neither the request signal nor `Agent.destroy()` reaches it), and it keeps
 * the event loop alive until its 10 s connect timeout. Holding the socket is the
 * only way to end it early.
 */
function trackedConnector(sockets: Set<Socket>): buildConnector.connector {
  // SNI names the host, as undici's own connector does; some engine hosts
  // refuse a handshake without it. An IP gets none.
  return ({ hostname, port, protocol, servername }, callback) => {
    const secure = protocol !== 'http:';
    const name = servername || (isIP(hostname) ? undefined : hostname);
    const socket = secure
      ? tlsConnect({ host: hostname, port: Number(port) || 443, ...(name ? { servername: name } : {}) })
      : netConnect({ host: hostname, port: Number(port) || 80 });
    sockets.add(socket);
    const onError = (err: Error) => callback(err, null);
    socket.once('error', onError);
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      socket.off('error', onError);
      callback(null, socket);
    });
  };
}

/**
 * Fire-and-forget pre-warm of the search engines: a plain request to each
 * origin, and each engine session's warm-up visit. Never blocks startup, never
 * throws. A server stop ends the session visits through the shutdown signal.
 *
 * The warm-up uses its own connections and closes them when it ends or when
 * stopEngineWarm() runs, so a server stop that drains the event loop never
 * waits on a warm-up connect. Origins a configured proxy would carry are
 * skipped: the proxy resolves those hosts, so there is nothing local to prime,
 * and a direct connection would bypass the proxy.
 */
export function warmEngines(
  origins: readonly string[] = ENGINE_WARM_ORIGINS,
  sessions: ReadonlyArray<() => Promise<boolean>> = ENGINE_SESSION_WARMS,
): void {
  if (!isEngineWarmEnabled() || isShuttingDown()) return;
  const direct = origins.filter((origin) => !shouldProxyHop(origin));
  if (direct.length === 0 && sessions.length === 0) return;
  const start = Date.now();
  const sockets = new Set<Socket>();
  const agent = new Agent({ connect: trackedConnector(sockets) });
  const stop = () => {
    engineWarmStops.delete(stop);
    // Destroying the agent fails every request it holds, so a request whose
    // connect is cut below still settles. A socket is destroyed with no error,
    // so a connected one with no error listener left cannot throw.
    agent.destroy().catch(() => {});
    for (const socket of sockets) socket.destroy();
  };
  engineWarmStops.add(stop);
  const warm: Promise<void> = Promise.allSettled([
    ...sessions.map((warmSession) => warmSession()),
    ...direct.map((origin) => {
      // A server stop ends the request: an open one holds the event loop.
      const scope = anySignal([AbortSignal.timeout(ENGINE_WARM_TIMEOUT_MS), shutdownSignal()]);
      return fetch(origin, {
        signal: scope.signal,
        // A redirect is not followed: its target could be one the proxy should carry.
        redirect: 'manual',
        // undici's extension to RequestInit; the DOM typings do not declare it.
        ...({ dispatcher: agent } as Record<string, unknown>),
      })
        .then((r) => {
          void r.body?.cancel().catch(() => {});
          return true;
        })
        .catch(() => false)
        .finally(scope.cleanup);
    }),
  ])
    .then((settled) => {
      const ok = settled.filter((s) => s.status === 'fulfilled' && s.value).length;
      log.info('engine warm complete', { ms: Date.now() - start, warmed: ok, total: settled.length });
    })
    .finally(() => {
      // A timed-out request can leave its connect running; end it with the warm-up.
      stop();
      if (enginePending === warm) enginePending = null;
    });
  enginePending = warm;
}

/** End every warm-up in flight and close its connections, connects included. */
export function stopEngineWarm(): void {
  for (const stop of [...engineWarmStops]) stop();
}

/** Test-only: returns the in-flight engine-warm promise (or null). */
export function _getEngineWarmPendingForTest(): Promise<void> | null {
  return enginePending;
}

/**
 * Fire-and-forget pre-warm of embed + rerank providers. No-op when env unset.
 * Errors logged at warn, never thrown.
 */
export function maybeEagerWarmup(): void {
  if (!isEagerWarmupEnabled()) return;

  pending = (async () => {
    await Promise.all([warmEmbed(), warmRerank()]);
  })().finally(() => {
    pending = null;
  });
}

async function warmEmbed(): Promise<void> {
  const start = Date.now();
  try {
    // Prime the lazy provider load through the service (D2) so the first real
    // embed/find_similar does not pay the model-load cost.
    await getEmbeddingService().ensureProviderReady();
    log.info('eager warmup: embed ready', { ms: Date.now() - start });
  } catch (err) {
    log.warn('eager warmup: embed failed', {
      ms: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function warmRerank(): Promise<void> {
  if (getConfig().reranker !== 'onnx') return;
  const start = Date.now();
  try {
    const mod = await import('../providers/rerank-provider.js');
    const provider = (await mod.getRerankProvider()) as MaybeWarmable;
    if (typeof provider.warmup === 'function') {
      await provider.warmup();
    }
    log.info('eager warmup: rerank ready', { ms: Date.now() - start });
  } catch (err) {
    log.warn('eager warmup: rerank failed', {
      ms: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Test-only: returns the in-flight warmup promise (or null). */
export function _getWarmupPendingForTest(): Promise<void> | null {
  return pending;
}
