import type { Dispatcher } from 'undici';
import { getConfig } from '../config.js';
import {
  guardFetchUrl,
  guardResolvedHost,
  guardResolvedPublicHost,
  guardUrl,
  isIpLiteralHost,
  isLoopbackHost,
  type FetchGuardOptions,
  type LookupAll,
  type SsrfCode,
} from '../watch/ssrf.js';
import { orAborted } from '../util/abort.js';
import { createPinnedAgent } from './pinned-dispatcher.js';
import { shouldProxyHop } from './proxy-dispatcher.js';

/** The address policy refused a URL, before any connection was opened. */
export class BlockedTargetError extends Error {
  constructor(message: string, readonly hint: string, readonly code: SsrfCode) {
    super(message);
    this.name = 'BlockedTargetError';
  }
}

/** The name gave no address to validate, so there was nothing safe to connect to. */
export class UnresolvedHostError extends Error {
  constructor(host: string) {
    super(`Could not resolve ${host} to a validated address; refusing to connect without pinning`);
    this.name = 'UnresolvedHostError';
  }
}

/** `public` admits public addresses only; otherwise the fetch rules apply with these allowances. */
export type TargetPolicy = 'public' | FetchGuardOptions;

export interface ClearedTarget {
  url: URL;
  /** Validated addresses to pin to. Absent for an IP literal and for a name left to the proxy. */
  addresses?: { address: string; family: number }[];
  /** The target is this machine, so a later hop may be too. */
  loopback: boolean;
  /** The LAN is refused to this fetch although the setting permits it, so a browser needs a filter of its own. */
  publicOnly?: boolean;
}

/** The fetch rules under the current settings. A caller can narrow them, never widen them. */
export function fetchPolicy(caller: { allowLoopback?: boolean; allowPrivate?: boolean }): FetchGuardOptions {
  return {
    allowPrivate: getConfig().fetchAllowPrivate && caller.allowPrivate !== false,
    allowLoopback: caller.allowLoopback,
  };
}

/** Where a local name such as `app.localhost` points. Not every system resolver knows them. */
const LOCAL_ADDRESSES = [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }];

/**
 * Run the full address policy on one URL: host text, then every resolved address.
 * Throws when it is refused, or when a direct connection has no validated address.
 * A name lookup has no deadline of its own, so `signal` ends the wait for it.
 */
export async function clearTarget(
  raw: string,
  label: string,
  policy: TargetPolicy,
  opts: { lookup?: LookupAll; viaProxy?: boolean; signal?: AbortSignal } = {},
): Promise<ClearedTarget> {
  const literal = policy === 'public' ? guardUrl(raw, label) : guardFetchUrl(raw, label, policy);
  if (!literal.ok) throw new BlockedTargetError(literal.reason, literal.hint, literal.code);
  opts.signal?.throwIfAborted();
  const narrowed = getConfig().fetchAllowPrivate && (policy === 'public' || !policy.allowPrivate);
  const cleared = { url: literal.url, ...(narrowed ? { publicOnly: true } : {}) };
  const host = literal.url.hostname;
  if (isIpLiteralHost(host)) return { ...cleared, loopback: isLoopbackHost(host) };
  if (isLoopbackHost(host)) return { ...cleared, addresses: [...LOCAL_ADDRESSES], loopback: true };

  const resolved = await orAborted(
    policy === 'public'
      ? guardResolvedPublicHost(host, label, { lookup: opts.lookup })
      : guardResolvedHost(host, label, { ...policy, lookup: opts.lookup }),
    opts.signal,
  );
  if (!resolved.ok) throw new BlockedTargetError(resolved.reason, resolved.hint, resolved.code);
  if (!resolved.addresses?.length) {
    if (opts.viaProxy) return { ...cleared, loopback: false };
    throw new UnresolvedHostError(host);
  }
  return {
    ...cleared,
    addresses: resolved.addresses,
    loopback: resolved.addresses.every((a) => isLoopbackHost(a.address)),
  };
}

/** The policy for a URL a page, redirect or search result supplied. */
export function followUpPolicy(policy: TargetPolicy, fromLoopback: boolean): TargetPolicy {
  if (policy === 'public') return policy;
  return { ...policy, allowLoopback: fromLoopback && policy.allowLoopback !== false };
}

export interface GuardedRequestOptions {
  label: string;
  policy: TargetPolicy;
  /** Redirects to follow. 0 returns a 3xx response as it is. */
  maxRedirects?: number;
  lookup?: LookupAll;
}

export interface GuardedResponse {
  response: Response;
  finalUrl: string;
  /** Free the sockets. Call once the body has been read or is not wanted. */
  release: () => Promise<void>;
}

/** Whether a redirect takes credentials to another origin. An upgrade of the same site to https does not. */
export function leavesOrigin(from: URL, to: URL): boolean {
  if (from.origin === to.origin) return false;
  return !(from.hostname === to.hostname && from.protocol === 'http:' && to.protocol === 'https:' && !from.port && !to.port);
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * One request under the address policy. Every hop is checked, and its socket is
 * pinned to the addresses that passed. Cookie and Authorization headers stay on
 * the first origin.
 */
export async function guardedRequest(
  start: string,
  init: RequestInit,
  opts: GuardedRequestOptions,
): Promise<GuardedResponse> {
  const agents: Dispatcher[] = [];
  const release = async (): Promise<void> => {
    await Promise.all(agents.splice(0).map((a) => a.destroy().catch(() => {})));
  };
  const maxRedirects = opts.maxRedirects ?? getConfig().maxRedirects;
  let policy = opts.policy;
  let current = start;
  let request: RequestInit = { ...init };
  try {
    for (let hop = 0; ; hop++) {
      const viaProxy = shouldProxyHop(current);
      const target = await clearTarget(current, hop === 0 ? opts.label : 'redirect location', policy, {
        lookup: opts.lookup,
        viaProxy,
        signal: init.signal ?? undefined,
      });
      // A chain that leaves this machine may not come back to it.
      policy = followUpPolicy(policy, target.loopback);
      let dispatcher: Dispatcher | undefined;
      if (target.addresses && !viaProxy) {
        dispatcher = createPinnedAgent(target.url.hostname, target.addresses);
        agents.push(dispatcher);
      }
      const response = await fetch(current, {
        ...request,
        redirect: 'manual',
        ...(dispatcher ? ({ dispatcher } as Record<string, unknown>) : {}),
      });
      const location = REDIRECTS.has(response.status) ? response.headers.get('location') : null;
      if (!location || maxRedirects === 0) return { response, finalUrl: current, release };

      await response.body?.cancel().catch(() => {});
      if (hop >= maxRedirects) throw new Error(`Too many redirects (>${maxRedirects}) from ${start}`);
      const next = new URL(location, current);
      if (leavesOrigin(target.url, next)) {
        const headers = new Headers(request.headers);
        headers.delete('cookie');
        headers.delete('authorization');
        request = { ...request, headers };
      }
      const method = (request.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') request = { ...request, method: 'GET', body: undefined };
      current = next.toString();
    }
  } catch (err) {
    await release();
    throw err;
  }
}
