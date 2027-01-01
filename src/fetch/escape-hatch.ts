/**
 * Opt-in Tier-B escape-hatch fetchers: a self-hosted challenge-solver service
 * and a third-party hosted reader service. Both are OFF unless their URL is
 * configured — a default install never reaches this module (the router only
 * `import()`s it lazily when a rung is configured, so the idle footprint holds).
 *
 * Security posture (a reviewer audits this file):
 *   - Every network endpoint (sidecar URL + target URL + every redirect hop) is
 *     SSRF-guarded. The sidecar may be on loopback (self-hosted is the common
 *     case); the target honours the fetch allow-private policy. Cloud-metadata
 *     IPs (169.254/16) are blocked in ALL modes.
 *   - Redirects are followed MANUALLY with a per-hop re-guard + hop cap, and a
 *     Cookie header is dropped on any cross-host hop (mirrors the TLS tier).
 *   - The solver service's output is UNTRUSTED: any cookies it returns are NOT
 *     surfaced as reusable clearance and are never injected cross-domain.
 *   - The hosted reader EGRESSES the target URL off-machine; the target URL is
 *     redacted in logs.
 */

import { createLogger } from '../logger.js';
import type { FetchGuardOptions, LookupAll } from '../watch/ssrf.js';
import { clearTarget, followUpPolicy, leavesOrigin, type TargetPolicy } from './guarded-request.js';
import { createPinnedAgent } from './pinned-dispatcher.js';
import { shouldProxyHop } from './proxy-dispatcher.js';
import { readCapped } from './read-capped.js';
import { getConfig } from '../config.js';
import type { Dispatcher } from 'undici';
import { redactUrl } from '../util/redact-url.js';
import type { RawFetchResult } from '../types.js';

const logger = createLogger('fetch');

/** The subset of Config the escape-hatch rungs need. */
export interface EscapeHatchConfig {
  solverUrl: string | null;
  hostedReaderUrl: string | null;
  fetchAllowPrivate: boolean;
  maxRedirects: number;
  fetchTimeoutMs: number;
}

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

export interface EscapeHatchOpts {
  allowLoopback?: boolean;
  /** Injectable fetch (tests). Defaults to the global fetch. */
  fetchImpl?: FetchImpl;
  signal?: AbortSignal;
  /** Injectable DNS lookup for the fetch-time resolved SSRF re-check (tests).
   *  Defaults to Node's `dns.lookup`. */
  lookup?: LookupAll;
}

/** Follow each hop under the fetch policy, with an allowance for the configured service origin. */
export async function _guardedFollow(
  startUrl: string,
  init: RequestInit,
  cfg: EscapeHatchConfig,
  fetchImpl: FetchImpl,
  lookup?: LookupAll,
  options: Pick<FetchGuardOptions, 'allowLoopback' | 'operatorEndpoint'> = {},
): Promise<Response | null> {
  const agents: Dispatcher[] = [];
  let current = startUrl;
  let policy: TargetPolicy = { allowPrivate: cfg.fetchAllowPrivate, allowLoopback: options.allowLoopback };
  const headers = new Headers(init.headers);
  let request = { ...init };
  const seen = new Set<string>();
  try {
    const origin = new URL(startUrl).origin;
    for (let hop = 0; hop <= Math.max(0, cfg.maxRedirects); hop++) {
      if (seen.has(current)) return null;
      seen.add(current);
      const viaProxy = shouldProxyHop(current);
      const endpoint = options.operatorEndpoint && new URL(current).origin === origin;
      const target = await clearTarget(current, hop === 0 ? 'service URL' : 'redirect location', endpoint
        ? { allowPrivate: true, operatorEndpoint: true }
        : policy, { lookup, viaProxy, signal: init.signal ?? undefined });
      if (hop === 0 && !options.operatorEndpoint) policy = followUpPolicy(policy, target.loopback);
      const dispatcher = target.addresses && !viaProxy ? createPinnedAgent(target.url.hostname, target.addresses) : undefined;
      if (dispatcher) agents.push(dispatcher);
      const response = await fetchImpl(current, {
        ...request, headers, redirect: 'manual',
        ...(dispatcher ? ({ dispatcher } as Record<string, unknown>) : {}),
      });
      const location = [301, 302, 303, 307, 308].includes(response.status) ? response.headers.get('location') : null;
      if (!location) {
        const body = await readCapped(response, getConfig().maxResponseBytes, { url: current });
        return new Response([204, 205, 304].includes(response.status) ? null : new Uint8Array(body), { status: response.status, headers: response.headers });
      }
      await response.body?.cancel().catch(() => {});
      const next = new URL(location, current);
      if (leavesOrigin(target.url, next)) {
        headers.delete('cookie');
        headers.delete('authorization');
      }
      request = { ...request, method: 'GET', body: undefined };
      current = next.toString();
    }
    return null;
  } catch (err) {
    logger.debug('escape-hatch request failed', { error: err instanceof Error ? err.message : String(err) });
    return null;
  } finally {
    await Promise.all(agents.map((agent) => agent.destroy().catch(() => {})));
  }
}

function toRawResult(
  targetUrl: string,
  finalUrl: string,
  html: string,
  statusCode: number,
): RawFetchResult {
  return {
    url: targetUrl,
    finalUrl,
    html,
    contentType: 'text/html',
    statusCode,
    method: 'http',
    // Deliberately no cookies surfaced: escape-hatch output is untrusted and
    // must never seed reusable clearance.
    headers: {},
    escalated: true,
  };
}

/**
 * Send the target URL to a self-hosted challenge-solver service and return its
 * cleared HTML. Returns null when unconfigured, when a guard blocks the target
 * or the solver endpoint, or when the solver fails. Enabling a solver trusts it
 * as a content source; its returned cookies are intentionally discarded.
 */
export async function solverFetch(
  targetUrl: string,
  cfg: EscapeHatchConfig,
  opts: EscapeHatchOpts = {},
): Promise<RawFetchResult | null> {
  if (!cfg.solverUrl) return null;
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as FetchImpl);

  let allowLoopback: boolean;
  try {
    const target = await clearTarget(targetUrl, 'target URL', {
      allowPrivate: cfg.fetchAllowPrivate, allowLoopback: opts.allowLoopback,
    }, { lookup: opts.lookup, viaProxy: shouldProxyHop(targetUrl), signal: opts.signal });
    allowLoopback = target.loopback && opts.allowLoopback !== false;
  } catch {
    return null;
  }

  logger.info('routing to challenge-solver service', {
    solver: redactUrl(cfg.solverUrl),
    target: redactUrl(targetUrl),
  });

  const body = JSON.stringify({ cmd: 'request.get', url: targetUrl, maxTimeout: cfg.fetchTimeoutMs });
  const resp = await _guardedFollow(
    cfg.solverUrl,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: opts.signal,
    },
    cfg,
    fetchImpl,
    opts.lookup,
    { operatorEndpoint: true, allowLoopback },
  );
  if (!resp || resp.status >= 400) return null;

  let parsed: unknown;
  try {
    parsed = await resp.json();
  } catch {
    return null;
  }
  const solution = (parsed as { solution?: { response?: unknown; status?: unknown } }).solution;
  const html = typeof solution?.response === 'string' ? solution.response : null;
  if (html === null) return null;
  const status = typeof solution?.status === 'number' ? solution.status : 200;

  // Solver-returned cookies (if any) are intentionally NOT surfaced — untrusted
  // output must not seed reusable, potentially cross-domain clearance.
  return toRawResult(targetUrl, targetUrl, html, status);
}

/**
 * Send the target URL to a third-party hosted reader service and return its
 * rendered content. Returns null when unconfigured or when a guard blocks a
 * hop. This EGRESSES the target URL off-machine — the target is redacted in
 * logs.
 */
export async function hostedReaderFetch(
  targetUrl: string,
  cfg: EscapeHatchConfig,
  opts: EscapeHatchOpts = {},
): Promise<RawFetchResult | null> {
  if (!cfg.hostedReaderUrl) return null;
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as FetchImpl);

  let allowLoopback: boolean;
  try {
    const target = await clearTarget(targetUrl, 'target URL', {
      allowPrivate: cfg.fetchAllowPrivate, allowLoopback: opts.allowLoopback,
    }, { lookup: opts.lookup, viaProxy: shouldProxyHop(targetUrl), signal: opts.signal });
    allowLoopback = target.loopback && opts.allowLoopback !== false;
  } catch {
    return null;
  }

  // Reader services conventionally take the target as a path suffix
  // (`https://reader/<target>`). Percent-encode the target so its own query /
  // path segments cannot inject extra params or traverse into the reader
  // request — the whole target becomes a single opaque path component.
  const base = cfg.hostedReaderUrl.endsWith('/') ? cfg.hostedReaderUrl : `${cfg.hostedReaderUrl}/`;
  const requestUrl = `${base}${encodeURIComponent(targetUrl)}`;

  logger.info('routing to hosted reader service (egresses target off-machine)', {
    reader: redactUrl(cfg.hostedReaderUrl),
    target: redactUrl(targetUrl),
  });

  const resp = await _guardedFollow(requestUrl, { method: 'GET', signal: opts.signal }, cfg, fetchImpl, opts.lookup, { operatorEndpoint: true, allowLoopback });
  if (!resp || resp.status >= 400) return null;

  let html: string;
  try {
    html = await resp.text();
  } catch {
    return null;
  }
  if (!html) return null;
  return toRawResult(targetUrl, targetUrl, html, resp.status);
}
