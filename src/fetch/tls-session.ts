/**
 * Session helper on the TLS-impersonation tier, for search-engine requests.
 *
 * Unlike `tlsFetch()` (page fetches), an engine session keeps ONE browser
 * identity: a fixed profile chosen by the engine, an in-memory cookie jar, and
 * an optional warm-up visit made once per session. It never rotates profile on
 * a challenge and ignores the page-fetch profile setting. The profile supplies
 * every browser-naming header; any the engine passes are dropped.
 *
 * When the tier is unavailable, or a configured proxy applies to the URL (the
 * tier connects directly), the request goes out as a plain fetch, still naming
 * the engine's profile in its User-Agent, and the engine's transport is
 * recorded as degraded for engine telemetry.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { anySignal } from '../util/abort.js';
import { shutdownSignal } from '../util/shutdown.js';
import { shouldProxyHop } from './proxy-dispatcher.js';
import { readCapped, type CappableResponse } from './read-capped.js';
import { TlsTierUnavailableError, headersToRecord, loadBackend, type WreqSession } from './tls-tier.js';

const log = createLogger('fetch');

const DEFAULT_LIFETIME_MS = 30 * 60_000;

/** Largest engine response body read, in decoded bytes. A results page is well under 1 MB. */
export const ENGINE_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

// Decodes as `Response.text()` does: UTF-8, byte-order mark dropped.
const UTF8 = new TextDecoder();

/**
 * An engine response body as text, for session and plain requests alike.
 * Throws ResponseTooLargeError past ENGINE_MAX_RESPONSE_BYTES decoded bytes.
 */
export async function readEngineBody(resp: CappableResponse, contentLength?: string | null): Promise<string> {
  const body = await readCapped(resp, ENGINE_MAX_RESPONSE_BYTES, { contentLength });
  return UTF8.decode(body);
}

/** wreq-js 3.3.0 keeps session cookie jars in a cache with a 300 s idle
 *  timeout (`SessionManager::new`, `time_to_idle(Duration::from_secs(300))` in
 *  rust/src/client.rs) and silently hands the next request an empty jar. Re-mint
 *  well before that, so a reused session still carries its warm-up cookies. */
const IDLE_REMINT_MS = 240_000;

/** Headers the browser profile owns. An engine setting them by hand would
 *  contradict the connection's own fingerprint. */
const BROWSER_NAMING_HEADER = /^(user-agent|sec-ch-ua(-.*)?)$/i;

export type EngineTransport = 'session' | 'degraded';

const engineTransports = new Map<string, EngineTransport>();

/** The transport used by this engine dispatch, including retries. */
export const dispatchTransport = new AsyncLocalStorage<{ transport?: EngineTransport }>();

function recordTransport(engine: string, transport: EngineTransport): void {
  const dispatch = dispatchTransport.getStore();
  if (dispatch) dispatch.transport = transport;
  engineTransports.set(engine, transport);
}

/** Last transport an engine's session used; 'degraded' means the plain fallback. */
export function getEngineTransport(engine: string): EngineTransport | undefined {
  return engineTransports.get(engine);
}

export function _resetEngineTransports(): void {
  engineTransports.clear();
}

export interface EngineSessionOptions {
  engine: string;
  /** Fixed impersonation profile, e.g. 'chrome_142'. */
  browser: string;
  os?: 'windows' | 'macos' | 'linux';
  /** Visited once when a session is minted, before the first request. */
  warmupUrl?: string;
  /** A session older than this is replaced. Default 30 minutes. */
  lifetimeMs?: number;
  /** Headers sent on every request (browser-naming ones are dropped). */
  headers?: Record<string, string>;
}

export interface EngineSessionRequest {
  /** Default GET. The warm-up visit is always a GET. */
  method?: 'GET' | 'POST';
  /** Request body, e.g. a urlencoded form for a POST. */
  body?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface EngineSessionResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  text: string;
  transport: 'session' | 'plain';
  /** Identifies the session that sent the request. Absent for a plain request. */
  session?: object;
}

interface LiveSession {
  session: WreqSession;
  createdAt: number;
  /** When the last request on this session was sent (the native idle clock restarts then). */
  lastUsedAt: number;
}

const MAC_OS = 'Macintosh; Intel Mac OS X 10_15_7';
const CHROMIUM_PLATFORM = { windows: 'Windows NT 10.0; Win64; x64', macos: MAC_OS, linux: 'X11; Linux x86_64' } as const;
const FIREFOX_PLATFORM = { windows: 'Windows NT 10.0; Win64; x64', macos: 'Macintosh; Intel Mac OS X 10.15' } as const;

/** The profile names wreq-js 3.3.0 ships (`getProfiles()`); it rejects any other.
 *  tls-session-native-ua.test.ts checks this equals the installed module's list. */
export const NATIVE_PROFILES: ReadonlySet<string> = new Set([
  'chrome_100', 'chrome_101', 'chrome_104', 'chrome_105', 'chrome_106', 'chrome_107', 'chrome_108',
  'chrome_109', 'chrome_110', 'chrome_114', 'chrome_116', 'chrome_117', 'chrome_118', 'chrome_119',
  'chrome_120', 'chrome_123', 'chrome_124', 'chrome_126', 'chrome_127', 'chrome_128', 'chrome_129',
  'chrome_130', 'chrome_131', 'chrome_132', 'chrome_133', 'chrome_134', 'chrome_135', 'chrome_136',
  'chrome_137', 'chrome_138', 'chrome_139', 'chrome_140', 'chrome_141', 'chrome_142', 'chrome_143',
  'chrome_144', 'chrome_145', 'chrome_146', 'chrome_147', 'chrome_148', 'chrome_149', 'edge_101', 'edge_122', 'edge_127',
  'edge_131', 'edge_134', 'edge_135', 'edge_136', 'edge_137', 'edge_138', 'edge_139', 'edge_140',
  'edge_141', 'edge_142', 'edge_143', 'edge_144', 'edge_145', 'edge_146', 'edge_147', 'edge_148', 'opera_116',
  'opera_117', 'opera_118', 'opera_119', 'opera_120', 'opera_121', 'opera_122', 'opera_123',
  'opera_124', 'opera_125', 'opera_126', 'opera_127', 'opera_128', 'opera_129', 'opera_130', 'opera_131',
  'firefox_109', 'firefox_117', 'firefox_128', 'firefox_133', 'firefox_135', 'firefox_private_135',
  'firefox_android_135', 'firefox_136', 'firefox_private_136', 'firefox_139', 'firefox_142',
  'firefox_143', 'firefox_144', 'firefox_145', 'firefox_146', 'firefox_147', 'firefox_148',
  'firefox_149', 'firefox_150', 'firefox_151', 'safari_ios_17.2', 'safari_ios_17.4.1', 'safari_ios_16.5', 'safari_15.3',
  'safari_15.5', 'safari_15.6.1', 'safari_16', 'safari_16.5', 'safari_17.0', 'safari_17.2.1',
  'safari_17.4.1', 'safari_17.5', 'safari_17.6', 'safari_18', 'safari_ipad_18', 'safari_18.2',
  'safari_ios_18.1.1', 'safari_18.3', 'safari_18.3.1', 'safari_18.5', 'safari_26', 'safari_26.1',
  'safari_26.2', 'safari_26.3', 'safari_26.4', 'safari_ipad_26', 'safari_ipad_26.2', 'safari_ios_26', 'safari_ios_26.2',
  'okhttp_3.9', 'okhttp_3.11', 'okhttp_3.13', 'okhttp_3.14', 'okhttp_4.9', 'okhttp_4.10',
  'okhttp_4.12', 'okhttp_5',
]);

/**
 * The User-Agent the native profile sends, so the plain fallback names the
 * same browser. The native strings are compiled into the wreq-js binary, which
 * is exactly what is missing when the fallback runs, so they are rebuilt here
 * from the pattern they follow in wreq-js 3.3.0. Only shipped profiles checked
 * to follow it are accepted: Chrome 109+, Edge 142-145, Firefox 142+ on
 * Windows and macOS, and Safari except 17.2.1; the native default OS is macOS.
 * Returns undefined for any other profile. tls-session-native-ua.test.ts
 * compares every accepted profile against the native module.
 */
export function profileUserAgent(browser: string, os: EngineSessionOptions['os'] = 'macos'): string | undefined {
  if (!NATIVE_PROFILES.has(browser)) return undefined;
  const chromium = /^(chrome|edge)_(\d+)$/.exec(browser);
  if (chromium) {
    const major = Number(chromium[2]);
    const isEdge = chromium[1] === 'edge';
    // Edge 134-141 send no Edg/ token and Edge 146+ a full Edg/ build number.
    if (isEdge ? major < 142 || major > 145 : major < 109) return undefined;
    const v = `${major}.0.0.0`;
    const base = `Mozilla/5.0 (${CHROMIUM_PLATFORM[os]}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v} Safari/537.36`;
    return isEdge ? `${base} Edg/${v}` : base;
  }
  const firefox = /^firefox_(\d+)$/.exec(browser);
  // Earlier Firefox profiles drop "Win64; x64" on Windows, and 109/117 use other macOS and Gecko tokens.
  if (firefox && Number(firefox[1]) >= 142 && os !== 'linux') {
    return `Mozilla/5.0 (${FIREFOX_PLATFORM[os]}; rv:${firefox[1]}.0) Gecko/20100101 Firefox/${firefox[1]}.0`;
  }
  const safari = /^safari_(\d+(?:\.\d+)*)$/.exec(browser);
  // Safari 17.2.1 sends Version/16.0.
  if (safari && safari[1] !== '17.2.1') {
    const v = safari[1].includes('.') ? safari[1] : `${safari[1]}.0`;
    return `Mozilla/5.0 (${MAC_OS}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Safari/605.1.15`;
  }
  return undefined;
}

/** Settle with `p`, or reject as soon as `signal` aborts. The wait stops; `p` itself is not cancelled. */
function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    p.catch(() => {}); // the caller no longer awaits p; keep its rejection handled
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

function neutralHeaders(...sets: Array<Record<string, string> | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const set of sets) {
    for (const [k, v] of Object.entries(set ?? {})) {
      if (!BROWSER_NAMING_HEADER.test(k)) out[k] = v;
    }
  }
  return out;
}

export class EngineSession {
  private live: Promise<LiveSession> | null = null;
  private readonly fallbackUserAgent: string;
  private readonly opts: Readonly<EngineSessionOptions>;

  constructor(opts: EngineSessionOptions) {
    // A copy, so a later change to the caller's object cannot switch the identity.
    this.opts = Object.freeze({ ...opts, headers: opts.headers && { ...opts.headers } });
    const { browser, os } = this.opts;
    const ua = profileUserAgent(browser, os);
    if (!ua) {
      throw new Error(`engine session: no known User-Agent for profile ${browser}${os ? `/${os}` : ''}; pick a supported profile`);
    }
    this.fallbackUserAgent = ua;
  }

  async fetch(url: string, req: EngineSessionRequest = {}): Promise<EngineSessionResponse> {
    const headers = neutralHeaders(this.opts.headers, req.headers);
    const timeout = AbortSignal.timeout(req.timeoutMs ?? getConfig().fetchTimeoutMs);
    const combined = req.signal ? anySignal([req.signal, timeout]) : { signal: timeout, cleanup: () => {} };
    try {
      const init = { method: req.method ?? 'GET', body: req.body, headers, signal: combined.signal };
      if (shouldProxyHop(url)) return await this.plainFetch(url, init);
      let current: { live: LiveSession; token: object };
      try {
        current = await raceAbort(this.current(combined.signal), combined.signal);
      } catch (err) {
        if (!(err instanceof TlsTierUnavailableError)) throw err;
        return await this.plainFetch(url, init);
      }
      const { live, token } = current;
      live.lastUsedAt = Date.now();
      recordTransport(this.opts.engine, 'session');
      const resp = await live.session.fetch(url, init);
      const respHeaders = headersToRecord(resp.headers);
      return {
        status: resp.status,
        url: resp.url ?? url,
        headers: respHeaders,
        text: await raceAbort(readEngineBody(resp, respHeaders['content-length']), combined.signal),
        transport: 'session',
        session: token,
      };
    } finally {
      combined.cleanup();
    }
  }

  /**
   * Mint the session and make its warm-up visit now, so the first request
   * finds it ready. Sends nothing when the tier is unavailable or a proxy would
   * carry the engine: the requests then go out plain, with no session to warm.
   * Never throws; true when a session is ready.
   */
  async warm(): Promise<boolean> {
    const { warmupUrl } = this.opts;
    if (!warmupUrl || shouldProxyHop(warmupUrl)) return false;
    try {
      await this.current(shutdownSignal());
      return true;
    } catch {
      return false;
    }
  }

  /** Claim the matching session synchronously, even if closing it takes longer. */
  discardIfCurrent(answeredBy: object): boolean {
    if (this.live !== answeredBy) return false;
    void this.discard();
    return true;
  }

  /** Drop the current session; the next request mints and warms a new one. */
  async discard(): Promise<void> {
    const live = this.live;
    if (!live) return;
    this.live = null;
    try {
      await (await live).session.close();
    } catch {
      // A session that failed to mint or close has nothing left to release.
    }
  }

  private async current(signal: AbortSignal): Promise<{ live: LiveSession; token: object }> {
    const existing = this.live;
    if (existing) {
      const live = await raceAbort(existing, signal).catch((err) => {
        if (signal.aborted) throw err;
        return undefined;
      });
      const now = Date.now();
      if (
        live &&
        this.live === existing &&
        now - live.createdAt < (this.opts.lifetimeMs ?? DEFAULT_LIFETIME_MS) &&
        now - live.lastUsedAt < IDLE_REMINT_MS
      ) {
        return { live, token: existing };
      }
      // Stale, idle, or failed. Swap synchronously so concurrent callers share one re-mint.
      if (this.live === existing) {
        this.live = null;
        live?.session.close().catch(() => {});
      }
      if (this.live) return this.current(signal);
    }
    const minting = this.mint();
    this.live = minting;
    minting.catch(() => {
      if (this.live === minting) this.live = null;
    });
    const fresh = await minting;
    // discard() ran while this mint was pending and closed it; take a new one.
    return this.live === minting ? { live: fresh, token: minting } : this.current(signal);
  }

  /** Shared by every caller waiting on it, so it runs under its own time bound,
   *  not the deadline of whichever caller happened to start it. Each caller
   *  still stops waiting at its own signal (see fetch()). */
  private async mint(): Promise<LiveSession> {
    // A server stop ends the warm-up visit: an open request holds the event loop.
    const timeoutMs = getConfig().fetchTimeoutMs;
    const scope = anySignal([AbortSignal.timeout(timeoutMs), shutdownSignal()]);
    try {
      return await this.mintWithin(scope.signal, timeoutMs);
    } finally {
      scope.cleanup();
    }
  }

  private async mintWithin(signal: AbortSignal, timeoutMs: number): Promise<LiveSession> {
    const backend = await loadBackend();
    if (!backend.createSession) {
      throw new TlsTierUnavailableError(new Error('wreq-js: no createSession export'));
    }
    const session = await backend.createSession({ browser: this.opts.browser, os: this.opts.os });
    const now = Date.now();
    const live = { session, createdAt: now, lastUsedAt: now };
    if (this.opts.warmupUrl) {
      try {
        // Once headers arrive the signal no longer reaches the native body read; the native timeout does.
        const warm = await session.fetch(this.opts.warmupUrl, { headers: neutralHeaders(this.opts.headers), signal, timeout: timeoutMs });
        await raceAbort(readEngineBody(warm, headersToRecord(warm.headers)['content-length']), signal);
        // A refused warm-up set no usable cookies: fail this mint so the next request retries.
        if (warm.status < 200 || warm.status >= 400) {
          throw new Error(`engine session warm-up returned HTTP ${warm.status}`);
        }
      } catch (err) {
        await session.close().catch(() => {});
        throw err;
      }
    }
    return live;
  }

  private async plainFetch(
    url: string,
    { headers, ...init }: { method: string; body?: string; headers: Record<string, string>; signal: AbortSignal },
  ): Promise<EngineSessionResponse> {
    if (getEngineTransport(this.opts.engine) !== 'degraded') {
      log.warn('engine session tier unavailable or proxied; using a plain request', { engine: this.opts.engine });
    }
    recordTransport(this.opts.engine, 'degraded');
    const resp = await fetch(url, { ...init, headers: { ...headers, 'User-Agent': this.fallbackUserAgent } });
    const out: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      out[k] = v;
    });
    return { status: resp.status, url: resp.url || url, headers: out, text: await readEngineBody(resp, out['content-length']), transport: 'plain' };
  }
}
