/**
 * Outbound address policy, shared by every feature that opens a connection to a
 * URL it was given: fetch, crawl, the browser tiers, watch jobs, webhooks and
 * page images.
 *
 * A URL is checked twice. The host text is checked first (`guardUrl`,
 * `guardFetchUrl`). A name is then resolved and every address is held to the same
 * rules (`guardResolvedPublicHost`, `guardResolvedHost`). Callers connect only to
 * the addresses the second check returned, and repeat both checks on each redirect.
 */

import { lookup as nodeLookup } from 'node:dns';
import { isIP } from 'node:net';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Stable machine-readable reason codes for a rejection. The REST error adapter
 * keys the HTTP status on these codes — never on the human-readable `reason`
 * prose (which embeds variable host values and can be reworded freely). A test
 * pins the adapter's key set against this object so wording drift can never
 * silently break status mapping.
 */
export const SSRF_CODES = {
  INVALID_URL: 'ssrf_invalid_url',
  BAD_PROTOCOL: 'ssrf_bad_protocol',
  PRIVATE_TARGET: 'ssrf_private_target',
  METADATA: 'ssrf_metadata',
} as const;

export type SsrfCode = (typeof SSRF_CODES)[keyof typeof SSRF_CODES];

export interface SsrfRejection {
  ok: false;
  code: SsrfCode;
  reason: string;
  hint: string;
}

export interface SsrfAllowed {
  ok: true;
  url: URL;
}

export type SsrfResult = SsrfAllowed | SsrfRejection;

/** What an address is, before any policy decides whether it may be contacted. */
export type AddressClass =
  | 'public'
  | 'loopback'
  | 'unspecified'
  | 'metadata'
  | 'link-local'
  | 'private'
  | 'cgn'
  | 'reserved';

/** Cloud metadata services that live outside the link-local ranges. */
const METADATA_IPV4 = new Set(['100.100.100.200', '192.0.0.192', '168.63.129.16']);
const METADATA_IPV6 = new Set(['fd00:ec2:0:0:0:0:0:254', 'fd20:ce:0:0:0:0:0:254']);

const LOOPBACK_HOSTNAMES = new Set(['localhost', 'localhost.localdomain']);
const METADATA_HOSTNAMES = new Set(['metadata', 'metadata.google.internal', 'metadata.goog']);

function classifyIpv4(ip: string): AddressClass {
  const [o1, o2, o3] = ip.split('.').map(Number);
  if (METADATA_IPV4.has(ip)) return 'metadata';
  if (o1 === 127) return 'loopback';
  if (o1 === 0) return 'unspecified';
  if (o1 === 169 && o2 === 254) return 'metadata';
  if (o1 === 10 || (o1 === 192 && o2 === 168) || (o1 === 172 && o2 >= 16 && o2 <= 31)) return 'private';
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return 'cgn';
  if (o1 === 192 && o2 === 0 && o3 === 0) return 'reserved';
  // 198.18/15 stays public: local tunnel clients answer every DNS query from it.
  if (o1 >= 224) return 'reserved';
  return 'public';
}

/** Expand an IPv6 literal to its eight hextets, or null when it is not one. */
function ipv6Hextets(ip: string): number[] | null {
  if (isIP(ip) !== 6 || ip.includes('%')) return null;
  let text = ip;
  const dotted = text.match(/^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number);
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(gap).fill('0'), ...right].map((h) => parseInt(h, 16));
}

/** The IPv4 address a transition or mapped IPv6 form carries, if it carries one. */
function embeddedIpv4(h: number[]): string | null {
  const v4 = (hi: number, lo: number): string => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const zero = (from: number, to: number): boolean => h.slice(from, to).every((x) => x === 0);
  // Compatible ::/96, mapped ::ffff:0:0/96, translated ::ffff:0:0:0/96, NAT64 64:ff9b::/96.
  if (zero(0, 6) || (zero(0, 5) && h[5] === 0xffff) || (zero(0, 4) && h[4] === 0xffff && h[5] === 0)) {
    return v4(h[6], h[7]);
  }
  if (h[0] === 0x64 && h[1] === 0xff9b && zero(2, 6)) return v4(h[6], h[7]);
  // 6to4 2002::/16.
  if (h[0] === 0x2002) return v4(h[1], h[2]);
  return null;
}

function classifyIpv6(h: number[]): AddressClass {
  if (h.slice(0, 7).every((x) => x === 0) && h[7] <= 1) return h[7] === 1 ? 'loopback' : 'unspecified';
  if (METADATA_IPV6.has(h.map((x) => x.toString(16)).join(':'))) return 'metadata';
  const inner = embeddedIpv4(h);
  if (inner) {
    const cls = classifyIpv4(inner);
    // A wrapped address is never the documented way to reach a local server or
    // a LAN device, so neither the loopback nor the private-LAN allowance applies.
    return cls === 'public' || cls === 'metadata' ? cls : 'reserved';
  }
  if ((h[0] & 0xffc0) === 0xfe80) return 'link-local';
  // Unique-local fc00::/7, site-local fec0::/10, multicast ff00::/8, Teredo
  // 2001::/32, local NAT64 64:ff9b:1::/48.
  if ((h[0] & 0xfe00) === 0xfc00 || (h[0] & 0xffc0) === 0xfec0 || (h[0] & 0xff00) === 0xff00) return 'reserved';
  if ((h[0] === 0x2001 && h[1] === 0) || (h[0] === 0x64 && h[1] === 0xff9b)) return 'reserved';
  return 'public';
}

/** Classify an IP address. Anything that does not parse as one is refused as `reserved`. */
export function classifyAddress(address: string): AddressClass {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(ip) === 4) return classifyIpv4(ip);
  const hextets = ipv6Hextets(ip);
  return hextets ? classifyIpv6(hextets) : 'reserved';
}

/** Lowercase, unbracketed, without the root dot: `LOCALHOST.` and `localhost` are one host. */
export function canonicalHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
}

/** What the host text alone says: an IP literal's class, a known local name, or null for a name to resolve. */
function classifyHostText(hostname: string): AddressClass | null {
  const host = canonicalHost(hostname);
  if (host === '') return 'reserved';
  if (isIP(host)) return classifyAddress(host);
  if (LOOPBACK_HOSTNAMES.has(host) || host.endsWith('.localhost')) return 'loopback';
  if (METADATA_HOSTNAMES.has(host)) return 'metadata';
  return null;
}

/** Is the host an IP literal, so there is no name to resolve? */
export function isIpLiteralHost(hostname: string): boolean {
  return isIP(canonicalHost(hostname)) !== 0;
}

/** Does the host text name this machine (127/8, ::1, localhost, *.localhost)? */
export function isLoopbackHost(hostname: string): boolean {
  return classifyHostText(hostname) === 'loopback';
}

// Set while a server is reachable from other machines. Held per process, not per
// request, so background work and every fetch tier follow the same rule.
let remotelyExposedServers = 0;

/**
 * Refuse this machine's own addresses as fetch targets until the returned
 * function is called. `WIGOLO_SERVE_ALLOW_LOCAL_TARGETS=1` restores them.
 */
export function refuseLoopbackTargets(): () => void {
  remotelyExposedServers++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    remotelyExposedServers--;
  };
}

export function loopbackTargetsRefused(): boolean {
  return remotelyExposedServers > 0 && process.env.WIGOLO_SERVE_ALLOW_LOCAL_TARGETS !== '1';
}

export interface FetchGuardOptions {
  /** Permit LAN ranges (WIGOLO_FETCH_ALLOW_PRIVATE). Metadata addresses stay refused. */
  allowPrivate?: boolean;
  /**
   * Permit this machine's own addresses. Defaults to true, for a URL the caller
   * asked for. Pass false for a URL that came from a page, a redirect or a search
   * result, unless the fetch started on this machine.
   */
  allowLoopback?: boolean;
  /** A service address the operator configured, not a fetch target: the server-exposure rule does not apply. */
  operatorEndpoint?: boolean;
}

type AddressPolicy = FetchGuardOptions & { strict?: boolean };

const RANGE_HINT = 'Public addresses only: loopback, private, link-local and reserved ranges are blocked.';
const PRIVATE_HINT =
  'Private LAN addresses are blocked by default. Set WIGOLO_FETCH_ALLOW_PRIVATE=1 if you need to fetch a home LAN device.';

/** The one decision every URL, resolved address and redirect hop goes through. */
function refuseAddress(cls: AddressClass, shown: string, fieldLabel: string, policy: AddressPolicy): SsrfRejection | null {
  const refuse = (code: SsrfRejection['code'], what: string, hint: string): SsrfRejection => ({
    ok: false,
    code,
    reason: `${fieldLabel} resolves to ${what} (${shown})`,
    hint,
  });
  const family = shown.includes(':') ? 'IPv6' : 'IPv4';
  switch (cls) {
    case 'public':
      return null;
    case 'metadata':
      return refuse(SSRF_CODES.METADATA, `a link-local ${family} or cloud metadata address`, 'Link-local and cloud metadata addresses are always blocked.');
    case 'loopback':
      if (policy.strict || policy.allowLoopback === false) {
        return refuse(SSRF_CODES.PRIVATE_TARGET, `a loopback / private ${family}`, RANGE_HINT);
      }
      if (!policy.operatorEndpoint && loopbackTargetsRefused()) {
        return refuse(
          SSRF_CODES.PRIVATE_TARGET,
          'a loopback address while the server is bound to a non-loopback interface',
          'Remote-exposed serve mode blocks loopback/localhost targets. Set WIGOLO_SERVE_ALLOW_LOCAL_TARGETS=1 to allow them.',
        );
      }
      return null;
    case 'private':
    case 'cgn':
      if (!policy.strict && policy.allowPrivate) return null;
      return refuse(
        SSRF_CODES.PRIVATE_TARGET,
        policy.strict ? `a loopback / private ${family}` : `a private ${family}`,
        policy.strict ? RANGE_HINT : PRIVATE_HINT,
      );
    case 'unspecified':
      return refuse(SSRF_CODES.PRIVATE_TARGET, `an unspecified ${family}, not a loopback / private host`, 'Specify a real host.');
    default:
      return refuse(SSRF_CODES.PRIVATE_TARGET, `a loopback / private ${family} or a reserved range`, RANGE_HINT);
  }
}

function guardWith(raw: string, fieldLabel: string, policy: AddressPolicy): SsrfResult {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return {
      ok: false,
      code: SSRF_CODES.INVALID_URL,
      reason: `${fieldLabel} is required and must be a non-empty string`,
      hint: 'Pass a fully qualified http(s) URL.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      ok: false,
      code: SSRF_CODES.INVALID_URL,
      reason: `${fieldLabel} is not a valid URL`,
      hint: 'Pass a fully qualified http(s) URL (e.g. "https://example.com/path").',
    };
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return {
      ok: false,
      code: SSRF_CODES.BAD_PROTOCOL,
      reason: `${fieldLabel} uses a forbidden protocol (${parsed.protocol})`,
      hint: 'Only http: and https: are allowed.',
    };
  }
  const cls = classifyHostText(parsed.hostname);
  const refused = cls === null ? null : refuseAddress(cls, canonicalHost(parsed.hostname), fieldLabel, policy);
  return refused ?? { ok: true, url: parsed };
}

/**
 * Guard a URL the server contacts on its own (watch jobs, webhooks, page images):
 * public http(s) hosts only, with no loopback or private-LAN allowance.
 */
export function guardUrl(raw: string, fieldLabel: string): SsrfResult {
  return guardWith(raw, fieldLabel, { strict: true });
}

/**
 * Guard a fetch/crawl URL. Loopback is allowed so local dev servers work, and
 * `allowPrivate` admits LAN ranges. Metadata, link-local and reserved addresses
 * are refused in every mode.
 *
 * This reads only the host text. A name must also pass `guardResolvedHost`
 * before a connection is opened.
 */
export function guardFetchUrl(raw: string, fieldLabel: string, opts: FetchGuardOptions = {}): SsrfResult {
  return guardWith(raw, fieldLabel, opts);
}

/** DNS lookup shape used by {@link guardResolvedHost}; the Node default is injected in prod. */
export type LookupAll = (
  hostname: string,
  options: { all: true },
  callback: (err: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void,
) => void;

/**
 * `addresses` carries the records that passed validation, so a caller can PIN the socket to
 * them (see `src/fetch/pinned-dispatcher.ts`). It is absent when the host did not resolve —
 * there is nothing to pin to, and that is not a bypass.
 */
export type ResolveGuardResult =
  | { ok: true; addresses?: { address: string; family: number }[] }
  | SsrfRejection;

/** Resolve every A/AAAA record for a host, or null on NXDOMAIN / timeout / empty. */
async function resolveAll(
  hostname: string,
  lookup?: LookupAll,
): Promise<{ address: string; family: number }[] | null> {
  const lookupFn = lookup ?? (nodeLookup as unknown as LookupAll);
  try {
    const addresses = await new Promise<{ address: string; family: number }[]>(
      (resolve, reject) => {
        lookupFn(hostname, { all: true }, (err, addrs) => (err ? reject(err) : resolve(addrs)));
      },
    );
    return addresses && addresses.length > 0 ? addresses : null;
  } catch {
    return null;
  }
}

async function guardResolved(
  hostname: string,
  fieldLabel: string,
  policy: AddressPolicy,
  lookup?: LookupAll,
): Promise<ResolveGuardResult> {
  const addresses = await resolveAll(hostname, lookup);
  if (!addresses) return { ok: true };
  for (const { address } of addresses) {
    const refused = refuseAddress(classifyAddress(address), address, fieldLabel, policy);
    if (refused) {
      return {
        ...refused,
        reason: `${fieldLabel} hostname (${hostname}) resolves to a blocked address (${address}) — ${refused.reason}`,
      };
    }
  }
  // A real local name gives only loopback records. A mix would let a remote server
  // answer for a name that counts as this machine.
  const local = addresses.filter(({ address }) => classifyAddress(address) === 'loopback');
  if (local.length > 0 && local.length < addresses.length) {
    return {
      ok: false,
      code: SSRF_CODES.PRIVATE_TARGET,
      reason: `${fieldLabel} hostname (${hostname}) resolves to both this machine and another address`,
      hint: RANGE_HINT,
    };
  }
  return { ok: true, addresses };
}

/**
 * Resolve a host and hold every address to the same policy as a literal one.
 *
 * A host that does not resolve returns `ok: true` with NO `addresses`. That is not an allow: there
 * was nothing to validate and nothing to pin to. **A caller that goes on to open a connection MUST
 * fail closed in that case**, because the socket's own lookup is a second query that may answer
 * differently. Pass `addresses` to `createPinnedAgent` so no second lookup happens.
 */
export async function guardResolvedHost(
  hostname: string,
  fieldLabel: string,
  opts: FetchGuardOptions & { lookup?: LookupAll } = {},
): Promise<ResolveGuardResult> {
  return guardResolved(hostname, fieldLabel, opts, opts.lookup);
}

/** The resolved-address counterpart of `guardUrl`: public addresses only. */
export async function guardResolvedPublicHost(
  hostname: string,
  fieldLabel: string,
  opts: { lookup?: LookupAll } = {},
): Promise<ResolveGuardResult> {
  return guardResolved(hostname, fieldLabel, { strict: true }, opts.lookup);
}

/**
 * `guardResolvedHost` for a request that arrived over REST: under a non-loopback bind, a hostname
 * that resolves to this machine is refused, matching `guardServeTarget`.
 */
export async function guardResolvedServeTarget(
  hostname: string,
  fieldLabel: string,
  opts: { allowPrivate?: boolean; bindIsLoopback: boolean; lookup?: LookupAll },
): Promise<ResolveGuardResult> {
  const release = opts.bindIsLoopback ? undefined : refuseLoopbackTargets();
  try {
    return await guardResolved(hostname, fieldLabel, { allowPrivate: opts.allowPrivate }, opts.lookup);
  } finally {
    release?.();
  }
}
