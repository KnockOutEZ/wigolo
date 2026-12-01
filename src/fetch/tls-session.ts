/**
 * Session helper on the TLS-impersonation tier, for search-engine requests.
 *
 * Unlike `tlsFetch()` (page fetches), an engine session keeps ONE browser
 * identity: a fixed profile chosen by the engine, an in-memory cookie jar, and
 * an optional warm-up visit made once per session. It never rotates profile on
 * a challenge and ignores the page-fetch profile setting. The profile supplies
 * every browser-naming header; any the engine passes are dropped.
 *
 * When the tier is unavailable the request goes out as a plain fetch and the
 * engine's transport is recorded as degraded for engine telemetry.
 */

import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { anySignal } from '../util/abort.js';
import { TlsTierUnavailableError, headersToRecord, loadBackend, type WreqSession } from './tls-tier.js';

const log = createLogger('fetch');

const DEFAULT_LIFETIME_MS = 30 * 60_000;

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

  constructor(private readonly opts: EngineSessionOptions) {}

  async fetch(url: string, req: EngineSessionRequest = {}): Promise<EngineSessionResponse> {
    const headers = neutralHeaders(this.opts.headers, req.headers);
    const timeout = AbortSignal.timeout(req.timeoutMs ?? getConfig().fetchTimeoutMs);
    const combined = req.signal ? anySignal([req.signal, timeout]) : { signal: timeout, cleanup: () => {} };
    try {
      let live: LiveSession;
      try {
        live = await this.current(combined.signal);
      } catch (err) {
        if (!(err instanceof TlsTierUnavailableError)) throw err;
        return await this.plainFetch(url, headers, combined.signal);
      }
      const resp = await live.session.fetch(url, { headers, signal: combined.signal });
      engineTransports.set(this.opts.engine, 'session');
      return {
        status: resp.status,
        url: resp.url ?? url,
        headers: headersToRecord(resp.headers),
        text: await resp.text(),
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
      const live = await existing.catch(() => undefined);
      if (live && Date.now() - live.createdAt < (this.opts.lifetimeMs ?? DEFAULT_LIFETIME_MS)) return live;
      // Stale or failed. Swap synchronously so concurrent callers share one re-mint.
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
    return minting;
  }

  private async mint(signal: AbortSignal): Promise<LiveSession> {
    const backend = await loadBackend();
    if (!backend.createSession) {
      throw new TlsTierUnavailableError(new Error('wreq-js: no createSession export'));
    }
    const session = await backend.createSession({ browser: this.opts.browser, os: this.opts.os });
    const live = { session, createdAt: Date.now() };
    if (this.opts.warmupUrl) {
      try {
        const warm = await session.fetch(this.opts.warmupUrl, { headers: neutralHeaders(this.opts.headers), signal });
        await warm.text();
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
    const resp = await fetch(url, { headers, signal });
    const out: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      out[k] = v;
    });
    return { status: resp.status, url: resp.url || url, headers: out, text: await resp.text(), transport: 'plain' };
  }
}
