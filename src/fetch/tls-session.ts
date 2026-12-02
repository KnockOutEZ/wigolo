/**
 * Session helper on the TLS-impersonation tier, for search-engine requests.
 *
 * Unlike `tlsFetch()` (page fetches), an engine session keeps ONE browser
 * identity: a fixed profile chosen by the engine, an in-memory cookie jar, and
 * an optional warm-up visit made once per session. It never rotates profile on
 * a challenge and ignores the page-fetch profile setting. The profile supplies
 * every browser-naming header; any the engine passes are dropped.
 *
 * When the tier is unavailable the request goes out as a plain fetch, still
 * naming the engine's profile in its User-Agent, and the engine's transport is
 * recorded as degraded for engine telemetry.
 */

import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { anySignal } from '../util/abort.js';
import { TlsTierUnavailableError, headersToRecord, loadBackend, type WreqSession } from './tls-tier.js';

const log = createLogger('fetch');

const DEFAULT_LIFETIME_MS = 30 * 60_000;

/** wreq-js 2.3.1 keeps session cookie jars in a cache with a 300 s idle
 *  timeout (`SessionManager::new`, `time_to_idle(Duration::from_secs(300))` in
 *  rust/src/client.rs) and silently hands the next request an empty jar. Re-mint
 *  well before that, so a reused session still carries its warm-up cookies. */
const IDLE_REMINT_MS = 240_000;

/** Headers the browser profile owns. An engine setting them by hand would
 *  contradict the connection's own fingerprint. */
const BROWSER_NAMING_HEADER = /^(user-agent|sec-ch-ua(-.*)?)$/i;

export type EngineTransport = 'session' | 'degraded';

const engineTransports = new Map<string, EngineTransport>();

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

/**
 * The User-Agent the native profile sends, so the plain fallback names the
 * same browser. The native strings are compiled into the wreq-js binary, which
 * is exactly what is missing when the fallback runs, so they are rebuilt here
 * from the pattern they follow in wreq-js 2.3.1. Only profiles checked to
 * follow it are accepted: Chrome 109+, Edge 142-145, Firefox 142+ on Windows
 * and macOS, and Safari except 17.2.1; the native default OS is macOS.
 * Returns undefined for any other profile. tls-session-native-ua.test.ts
 * compares every accepted profile against the native module.
 */
export function profileUserAgent(browser: string, os: EngineSessionOptions['os'] = 'macos'): string | undefined {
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

  constructor(private readonly opts: EngineSessionOptions) {
    const ua = profileUserAgent(opts.browser, opts.os);
    if (!ua) {
      throw new Error(`engine session: no known User-Agent for profile ${opts.browser}${opts.os ? `/${opts.os}` : ''}; pick a supported profile`);
    }
    this.fallbackUserAgent = ua;
  }

  async fetch(url: string, req: EngineSessionRequest = {}): Promise<EngineSessionResponse> {
    const headers = neutralHeaders(this.opts.headers, req.headers);
    const timeout = AbortSignal.timeout(req.timeoutMs ?? getConfig().fetchTimeoutMs);
    const combined = req.signal ? anySignal([req.signal, timeout]) : { signal: timeout, cleanup: () => {} };
    try {
      let live: LiveSession;
      try {
        live = await raceAbort(this.current(combined.signal), combined.signal);
      } catch (err) {
        if (!(err instanceof TlsTierUnavailableError)) throw err;
        return await this.plainFetch(url, headers, combined.signal);
      }
      live.lastUsedAt = Date.now();
      const resp = await live.session.fetch(url, { headers, signal: combined.signal });
      engineTransports.set(this.opts.engine, 'session');
      return {
        status: resp.status,
        url: resp.url ?? url,
        headers: headersToRecord(resp.headers),
        text: await raceAbort(resp.text(), combined.signal),
        transport: 'session',
      };
    } finally {
      combined.cleanup();
    }
  }

  /** Drop the current session; the next request mints and warms a new one. */
  async discard(): Promise<void> {
    const live = this.live;
    this.live = null;
    if (!live) return;
    try {
      await (await live).session.close();
    } catch {
      // A session that failed to mint or close has nothing left to release.
    }
  }

  private async current(signal: AbortSignal): Promise<LiveSession> {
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
        return live;
      }
      // Stale, idle, or failed. Swap synchronously so concurrent callers share one re-mint.
      if (this.live === existing) {
        this.live = null;
        live?.session.close().catch(() => {});
      }
      if (this.live) return this.current(signal);
    }
    const minting = this.mint(signal);
    this.live = minting;
    minting.catch(() => {
      if (this.live === minting) this.live = null;
    });
    const fresh = await minting;
    // discard() ran while this mint was pending and closed it; take a new one.
    return this.live === minting ? fresh : this.current(signal);
  }

  private async mint(signal: AbortSignal): Promise<LiveSession> {
    const backend = await loadBackend();
    if (!backend.createSession) {
      throw new TlsTierUnavailableError(new Error('wreq-js: no createSession export'));
    }
    const session = await backend.createSession({ browser: this.opts.browser, os: this.opts.os });
    const now = Date.now();
    const live = { session, createdAt: now, lastUsedAt: now };
    if (this.opts.warmupUrl) {
      try {
        const warm = await session.fetch(this.opts.warmupUrl, { headers: neutralHeaders(this.opts.headers), signal });
        await raceAbort(warm.text(), signal);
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

  private async plainFetch(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<EngineSessionResponse> {
    if (getEngineTransport(this.opts.engine) !== 'degraded') {
      log.warn('engine session tier unavailable; using a plain request', { engine: this.opts.engine });
    }
    engineTransports.set(this.opts.engine, 'degraded');
    const resp = await fetch(url, { headers: { ...headers, 'User-Agent': this.fallbackUserAgent }, signal });
    const out: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      out[k] = v;
    });
    return { status: resp.status, url: resp.url || url, headers: out, text: await resp.text(), transport: 'plain' };
  }
}
