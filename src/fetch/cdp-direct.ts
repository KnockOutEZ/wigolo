import { createLogger } from '../logger.js';
import { getConfig } from '../config.js';
import { stealthLaunchArgs } from './stealth.js';
import { resolveBrowserProxy } from './proxy-dispatcher.js';
import { discoverSessions } from './cdp-client.js';
import { launchInstalledChrome, type InstalledChrome, type LaunchOptions, type LaunchResult } from './installed-chrome.js';
import { classifyChallenge } from './challenge-classify.js';
import { guardFetchUrl, guardResolvedHost, type LookupAll } from '../watch/ssrf.js';
import type { ChallengeClass, RawFetchResult } from '../types.js';

const log = createLogger('fetch');

/**
 * Layer-B raw-CDP control plane — Phase 1 (opt-in escalation rung, OFF by default).
 *
 * The keyless anti-bot cliff is the automation-protocol *handshake*: every
 * Playwright/Puppeteer fork (patchright included) issues `Runtime.enable` and
 * `Target.setAutoAttach` on connect, and enterprise WAFs fingerprint that shape.
 * This module owns the whole CDP channel, so it can attach and evaluate WITHOUT
 * ever sending those two commands — evaluation goes through an isolated world
 * (`Page.createIsolatedWorld` + a scoped `Runtime.evaluate`), never the
 * auto-enabled default Runtime domain.
 *
 * Content-fetch-only by design: navigate → read HTML → close. Actions, auth, and
 * downloads stay on the browser (patchright) tier.
 *
 * `cdpDirectConnect` is the leak-free connect primitive (transport-agnostic,
 * unit-tested standalone). `cdpDirectFetch` productionizes it into a real
 * content-fetch rung: it starts the installed Chrome through the shared launcher
 * (`installed-chrome.ts`: headless, throwaway profile, keychain and background
 * downloads off; never `playwright.launch`, which would re-introduce the
 * automation control-plane handshake this rung exists to avoid), connects raw,
 * navigates, extracts HTML, and closes Chrome + its profile ALWAYS. It never
 * opens a window. The rung is OFF by default (`config.cdpDirect === 'off'`) and wired into
 * the browser pool as an opt-in first-try on the anti-bot escalation path; on ANY
 * failure or absence it returns `null` so the caller falls back to the normal
 * browser tier — a fetch is NEVER hard-failed. This is an escalation rung for live
 * evaluation; it makes NO claim to beat the existing patchright + channel=chrome tier.
 */

/** A single CDP command send. Injectable so tests can record every command. */
export type CdpSend = (
  method: string,
  params?: Record<string, unknown>,
) => Promise<unknown>;

/** The raw CDP transport this module drives. Owned by us end-to-end. */
export interface CdpTransport {
  send: CdpSend;
  close: () => Promise<void>;
}

/**
 * A `chrome-remote-interface`-shaped client. The real package returns an object
 * exposing `send(method, params)` and `close()`; we depend only on that surface.
 */
export interface CriClient {
  send: CdpSend;
  close: () => Promise<void> | void;
}

/**
 * Factory that opens a raw-CDP client against a page target. Mirrors the thin
 * subset of `chrome-remote-interface`'s `CDP({ target, ... })` we rely on.
 */
export type CriFactory = (opts: { target: string; local?: boolean }) => Promise<CriClient>;

/** The eval expression that reads the fully-hydrated document HTML. */
const CONTENT_EXPRESSION = 'document.documentElement.outerHTML';

/** Reads where the page ACTUALLY landed. `Page.navigate` follows redirects
 *  inside the browser, so the requested URL is not necessarily the one whose
 *  content we are about to read. */
const LOCATION_EXPRESSION = 'location.href';

/** Name of the isolated world we create for leak-free evaluation. */
const ISOLATED_WORLD_NAME = 'wigolo_cdp_direct';

// Module specifier held as a plain `string` (not a literal) so `tsc --noEmit`
// skips module resolution — `chrome-remote-interface` is an optionalDependency
// and may be absent on `npm install --omit=optional`. The dynamic import still
// throws at runtime when absent; we catch it and degrade to `null`.
const CRI_MODULE_ID: string = 'chrome-remote-interface';

interface CriModuleShape {
  default?: unknown;
}

let _criPromise: Promise<CriFactory | null> | null = null;
let _criCached: CriFactory | null = null;
let _criResolved = false;

/**
 * Test-only override for the optional-dep factory.
 * - `undefined` → use the real lazy import.
 * - `null` → force the "optional dep absent" fallback path.
 * - a factory → use that factory in place of the real package.
 */
let _testCriOverride: CriFactory | null | undefined;
export function _setCriForTests(factory: CriFactory | null | undefined): void {
  _testCriOverride = factory;
  _criPromise = null;
  _criCached = null;
  _criResolved = false;
}

/**
 * Resolve the optional `chrome-remote-interface` factory, or `null` when the
 * package is not installed. Never throws — an absent/broken optional package
 * resolves to `null` and the caller degrades gracefully. Memoized (a negative
 * result is cached too, so a missing package is probed only once).
 */
export async function loadCRI(): Promise<CriFactory | null> {
  if (_testCriOverride !== undefined) return _testCriOverride;
  if (_criResolved) return _criCached;
  if (_criPromise) return _criPromise;
  _criPromise = (async () => {
    try {
      const mod = (await import(CRI_MODULE_ID)) as CriModuleShape;
      const factory = (mod.default ?? mod) as unknown;
      if (typeof factory !== 'function') {
        log.debug('chrome-remote-interface present but no callable export; degrading');
        _criCached = null;
      } else {
        _criCached = factory as CriFactory;
        log.debug('raw-CDP control plane available (chrome-remote-interface)');
      }
    } catch {
      // Optional dep absent — silent, graceful fallback.
      log.debug('chrome-remote-interface not installed; raw-CDP rung unavailable');
      _criCached = null;
    }
    _criResolved = true;
    _criPromise = null;
    return _criCached;
  })();
  return _criPromise;
}

export interface CdpDirectConnectOptions {
  /**
   * A pre-built CDP transport. When provided, the optional dep is not touched —
   * primarily the test seam, but also lets a caller own the channel.
   */
  transport?: CdpTransport;
  /** Base CDP endpoint (e.g. `http://127.0.0.1:9222`) for target discovery. */
  cdpUrl?: string;
  /** A specific page target's WS debugger URL; skips discovery when set. */
  webSocketDebuggerUrl?: string;
  /** Abort signal — an already-aborted signal short-circuits to `null`. */
  signal?: AbortSignal;
  /** Discovery timeout in ms. */
  timeoutMs?: number;
}

/**
 * A content-fetch-only handle over the raw-CDP channel. Exposes just the
 * happy-path: navigate, read hydrated HTML, close. No actions/auth/downloads.
 */
export interface CdpDirectHandle {
  navigate(url: string): Promise<void>;
  getContentHtml(): Promise<string>;
  /** Where the page actually landed after any in-browser redirects, or '' when
   *  it cannot be read. Never throws. */
  getLocationHref?(): Promise<string>;
  close(): Promise<void>;
  /** The user agent the launched binary reports for itself, or null. */
  browserUserAgent?(): Promise<string | null>;
  /** Present a coherent headless identity (UA + client hints + dpr) so the HTTP
   *  and JS surface match the same binary running headful. Best-effort. */
  applyIdentity?(identity: CoherentIdentity, viewport: { width: number; height: number }): Promise<void>;
}

interface IsolatedWorldResult {
  executionContextId?: number;
}

interface EvaluateResult {
  result?: { type?: string; value?: unknown };
  exceptionDetails?: unknown;
}

interface NavigateResult {
  errorText?: string;
}

/**
 * Attach a leak-free raw-CDP control plane to a page target and return a
 * content-fetch handle, or `null` when no transport can be established
 * (optional dep absent, no discoverable page target, or an aborted signal).
 *
 * INVARIANT: the connect + eval sequence issues ZERO `Runtime.enable` and ZERO
 * `Target.setAutoAttach`. Evaluation runs in an isolated world created lazily on
 * first `getContentHtml`. This is the whole point of the rung — do not add a
 * `Runtime.enable` for convenience.
 */
export async function cdpDirectConnect(
  opts: CdpDirectConnectOptions,
): Promise<CdpDirectHandle | null> {
  if (opts.signal?.aborted) {
    log.debug('cdpDirectConnect: signal already aborted, not connecting');
    return null;
  }

  const transport = await resolveTransport(opts);
  if (!transport) return null;

  let closed = false;
  let isolatedContextId: number | undefined;
  let mainFrameId: string | undefined;

  const ensureIsolatedWorld = async (): Promise<number> => {
    if (isolatedContextId !== undefined) return isolatedContextId;
    // Isolated world in the main frame resolved from the prior navigation.
    // Evaluation here never touches the auto-enabled default Runtime domain.
    const res = (await transport.send('Page.createIsolatedWorld', {
      frameId: mainFrameId ?? '',
      worldName: ISOLATED_WORLD_NAME,
      grantUniversalAccess: false,
    })) as IsolatedWorldResult;
    if (typeof res?.executionContextId !== 'number') {
      throw new Error('cdp-direct: Page.createIsolatedWorld returned no executionContextId');
    }
    isolatedContextId = res.executionContextId;
    return isolatedContextId;
  };

  const handle: CdpDirectHandle = {
    async browserUserAgent(): Promise<string | null> {
      try {
        const v = (await transport.send('Browser.getVersion', {})) as { userAgent?: string };
        return typeof v?.userAgent === 'string' && v.userAgent ? v.userAgent : null;
      } catch {
        return null;
      }
    },
    async applyIdentity(identity, viewport): Promise<void> {
      try {
        await transport.send('Network.enable', {});
        // UA, platform and client-hint metadata are set in ONE call so they can
        // never disagree with each other.
        await transport.send('Network.setUserAgentOverride', {
          userAgent: identity.userAgent,
          platform: identity.platform,
          userAgentMetadata: identity.userAgentMetadata,
          // acceptLanguage is deliberately NOT sent here: supplying it relocates
          // the Accept-Language header out of its natural last position, which is
          // an ordering anomaly no real Chrome produces. The launch flags set the
          // language instead.
        });
        await transport.send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: identity.deviceScaleFactor,
          mobile: false,
        });
      } catch {
        /* best-effort: a fetch must never fail because hardening didn't apply */
      }
    },
    async navigate(url: string): Promise<void> {
      if (closed) throw new Error('cdp-direct: handle is closed');
      if (opts.signal?.aborted) throw new Error('cdp-direct: aborted');
      const res = (await transport.send('Page.navigate', { url })) as NavigateResult & {
        frameId?: string;
      };
      if (res?.errorText) {
        throw new Error(`cdp-direct: navigation failed: ${res.errorText}`);
      }
      if (typeof res?.frameId === 'string') {
        mainFrameId = res.frameId;
      }
      // A fresh navigation invalidates any prior isolated world.
      isolatedContextId = undefined;
    },

    async getContentHtml(): Promise<string> {
      if (closed) throw new Error('cdp-direct: handle is closed');
      if (opts.signal?.aborted) throw new Error('cdp-direct: aborted');
      const contextId = await ensureIsolatedWorld();
      const res = (await transport.send('Runtime.evaluate', {
        expression: CONTENT_EXPRESSION,
        contextId,
        returnByValue: true,
        awaitPromise: false,
      })) as EvaluateResult;
      if (res?.exceptionDetails) {
        throw new Error('cdp-direct: content evaluation threw in isolated world');
      }
      const value = res?.result?.value;
      return typeof value === 'string' ? value : '';
    },

    async getLocationHref(): Promise<string> {
      if (closed) return '';
      try {
        const contextId = await ensureIsolatedWorld();
        const res = (await transport.send('Runtime.evaluate', {
          expression: LOCATION_EXPRESSION,
          contextId,
          returnByValue: true,
          awaitPromise: false,
        })) as EvaluateResult;
        const value = res?.result?.value;
        return typeof value === 'string' ? value : '';
      } catch {
        // Best-effort: an unreadable location falls back to the requested URL,
        // which the caller has already guarded.
        return '';
      }
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      try {
        await transport.close();
      } catch (err) {
        log.debug('cdp-direct: transport close errored (ignored)', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };

  return handle;
}

/**
 * Build the CDP transport for a connect: prefer an injected transport, else
 * open one via the optional `chrome-remote-interface` factory against a
 * discovered (or supplied) page target. Returns `null` on any unavailability.
 */
async function resolveTransport(
  opts: CdpDirectConnectOptions,
): Promise<CdpTransport | null> {
  if (opts.transport) return opts.transport;

  const factory = await loadCRI();
  if (!factory) return null;

  const targetWs = await resolveTargetWs(opts);
  if (!targetWs) {
    log.debug('cdp-direct: no page target discoverable, cannot connect');
    return null;
  }

  try {
    const client = await factory({ target: targetWs, local: true });
    return {
      send: (method, params) => client.send(method, params),
      close: async () => {
        await client.close();
      },
    };
  } catch (err) {
    log.debug('cdp-direct: raw-CDP attach failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** Max wall-clock to wait for a spawned Chrome's first page target to register.
 *  Chrome exposes the HTTP debug port BEFORE the initial page target appears
 *  (~1-2s gap on Chrome 150); a single-shot discover races that gap, so the
 *  rung must poll. */
const TARGET_DISCOVER_MS = 6000;
const TARGET_POLL_INTERVAL_MS = 250;

/**
 * Poll for a page target's WS debugger URL until one appears or the deadline
 * elapses. `discover`/`sleep`/`now` are injected for deterministic tests.
 * Returns the first page target's WS URL, or null when none registers within
 * the budget / the signal aborts.
 */
export async function discoverPageTargetWithRetry(deps: {
  discover: () => Promise<Array<{ webSocketDebuggerUrl?: string }>>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  deadlineMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
}): Promise<string | null> {
  const deadline = deps.now() + (deps.deadlineMs ?? TARGET_DISCOVER_MS);
  const interval = deps.intervalMs ?? TARGET_POLL_INTERVAL_MS;
  for (;;) {
    if (deps.signal?.aborted) return null;
    const sessions = await deps.discover();
    const target = sessions.find((s) => s.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
    if (target) return target;
    if (deps.now() >= deadline) return null;
    await deps.sleep(interval);
  }
}

/** Resolve the page target's WS debugger URL, discovering it if not supplied. */
async function resolveTargetWs(opts: CdpDirectConnectOptions): Promise<string | null> {
  if (opts.webSocketDebuggerUrl) return opts.webSocketDebuggerUrl;
  if (!opts.cdpUrl) return null;
  const sessions = await discoverSessions(opts.cdpUrl, {
    timeoutMs: opts.timeoutMs,
    filterPages: true,
  });
  const page = sessions.find((s) => s.webSocketDebuggerUrl);
  return page?.webSocketDebuggerUrl ?? null;
}

// ---------------------------------------------------------------------------
// cdpDirectFetch — start the installed Chrome + drive the leak-free rung
// ---------------------------------------------------------------------------

/**
 * The rung read the page, but the page was still a bot challenge when the clear
 * window ran out. Distinct from `null` (Chrome absent, connect or navigation
 * failure) so the caller can retry on another browser or report a block.
 */
export interface CdpDirectChallenge {
  challenged: true;
  challengeClass: ChallengeClass;
}

/** Options accepted by the productionized content-fetch rung. */
export interface CdpDirectFetchOptions {
  /** Abort signal — an already-aborted signal short-circuits to `null`. */
  signal?: AbortSignal;
  /** Total wall-clock budget (ms) for the whole rung: spawn → reachable →
   *  navigate → read → teardown. Defaults to a bounded value. */
  timeoutMs?: number;
  /** Injectable DNS lookup for the pre-navigation resolved-host SSRF re-check
   *  (tests). Defaults to Node's `dns.lookup`. */
  lookup?: LookupAll;
}

/**
 * Injectable dependency seam for {@link cdpDirectFetch}: starting Chrome and
 * opening the CDP transport, so a unit test drives the whole orchestration with
 * NO real Chrome or network. Unset entries use the real implementations.
 */
export interface CdpDirectFetchDeps {
  /** Start the installed Chrome. Always the shared launcher in production. */
  launch: (opts: LaunchOptions) => Promise<LaunchResult>;
  /** Open a CDP transport against the launched browser's debug endpoint, or
   *  `null` when the optional dep is absent / no page target is discoverable. */
  connectTransport: (cdpUrl: string, signal?: AbortSignal) => Promise<CdpTransport | null>;
}

let _testFetchDeps: Partial<CdpDirectFetchDeps> | undefined;
/** Test-only override for the fetch dependency seam. `undefined` → real deps. */
export function _setCdpDirectFetchDepsForTests(deps: Partial<CdpDirectFetchDeps> | undefined): void {
  _testFetchDeps = deps;
}

// Total-budget default when the caller passes none. Bounded so a stuck launch /
// challenge never holds the escalation slot; the caller's own signal is the
// harder ceiling when present.
const DEFAULT_FETCH_BUDGET_MS = 30_000;
// How long to wait for Chrome's debugging endpoint after start.
const LAUNCH_TIMEOUT_MS = 8_000;
// Settle after navigation before reading HTML. Short — the rung is a content
// fetch, not an interaction session; a slow SPA simply reads less and the
// caller falls back on an empty/near-empty body.
const NAV_SETTLE_MS = 1_200;
/** Upper bound on the post-navigation challenge-clear poll. A bot-wall
 *  interstitial that auto-clears (PerimeterX/Cloudflare) typically does so
 *  within a few seconds; past this we fall back rather than hold the rung. */
const CHALLENGE_CLEAR_TIMEOUT_MS = 12_000;
const CHALLENGE_POLL_INTERVAL_MS = 500;

/**
 * Keep background renderers' timers running at full speed. Chromium throttles
 * renderers it considers backgrounded — `requestAnimationFrame` callbacks get
 * skipped and timers slowed — which stalls a challenge page's own polling JS
 * and makes it look like the challenge never clears. Every browser automation
 * framework ships these for the same reason. Note Chromium labels the first one
 * a testing switch internally, so treat it as best-effort, not API.
 */
const ANTI_THROTTLE_ARGS = [
  '--disable-backgrounding-occluded-windows',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
];

/** The identity override a headless browser must present so its HTTP + JS
 *  surface matches what the SAME binary sends when headful. */
export interface CoherentIdentity {
  userAgent: string;
  platform: string;
  userAgentMetadata: {
    brands: Array<{ brand: string; version: string }>;
    fullVersion: string;
    platform: string;
    platformVersion: string;
    architecture: string;
    model: string;
    mobile: boolean;
    bitness: string;
    wow64: boolean;
  };
  deviceScaleFactor: number;
}

/**
 * Derive a coherent identity from the launched binary's OWN reported user agent
 * (`Browser.getVersion`), so nothing is invented and nothing can drift.
 *
 * Headless Chrome differs from headful in exactly three ways that reach a
 * server, and they must be fixed TOGETHER — fixing one alone creates a worse
 * signal than the original, because detectors score cross-layer contradictions
 * rather than individual values:
 *   1. the UA carries a `HeadlessChrome` token,
 *   2. the UA carries the full build (`150.0.7871.187`) where headful sends a
 *      reduced `150.0.0.0`, and the `sec-ch-ua` brand list names HeadlessChrome,
 *   3. `devicePixelRatio` reports 1 even on a HiDPI host — implausible next to a
 *      real GPU renderer string (measured: headful 2, headless 1 on the same Mac).
 *
 * Everything else (header order, casing, Accept-Encoding, Sec-Fetch-*, HTTP/2
 * SETTINGS and pseudo-header order) is already byte-identical between the two
 * modes, so it is deliberately left alone.
 *
 * The brand list is rebuilt from the SAME major the UA reports, so UA major,
 * brand major and fullVersion major can never disagree.
 */
export function coherentIdentity(rawUserAgent: string, platform: NodeJS.Platform): CoherentIdentity | null {
  const deHeadless = rawUserAgent.replace(/HeadlessChrome/g, 'Chrome');
  const m = deHeadless.match(/Chrome\/(\d+)\.(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  const major = m[1];
  const fullVersion = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
  // Headful Chrome sends a REDUCED UA version (major.0.0.0); headless leaks the
  // full build. Match headful.
  const userAgent = deHeadless.replace(/Chrome\/\d+\.\d+\.\d+\.\d+/, `Chrome/${major}.0.0.0`);
  const uaPlatform = platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux';
  return {
    userAgent,
    platform: platform === 'darwin' ? 'MacIntel' : platform === 'win32' ? 'Win32' : 'Linux x86_64',
    userAgentMetadata: {
      // A GREASE entry plus the two real brands, all on the UA's own major.
      brands: [
        { brand: 'Not;A=Brand', version: '8' },
        { brand: 'Chromium', version: major },
        { brand: 'Google Chrome', version: major },
      ],
      fullVersion,
      platform: uaPlatform,
      platformVersion: '',
      architecture: process.arch.startsWith('arm') ? 'arm' : 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false,
    },
    // HiDPI is the norm on Mac; 1 is the norm on a Linux server. A HiDPI GPU
    // renderer reporting dpr 1 is the contradiction we are removing.
    deviceScaleFactor: platform === 'darwin' ? 2 : 1,
  };
}

/** Open a real CDP transport against a launched browser's HTTP debug endpoint by
 *  discovering a page target and connecting via the optional CRI factory. This is
 *  the production `connectTransport` — tests inject their own. */
export async function defaultConnectTransport(
  cdpUrl: string,
  signal?: AbortSignal,
): Promise<CdpTransport | null> {
  // Reuse cdpDirectConnect's transport builder by discovering the WS target
  // ourselves so we can hand a concrete transport to cdpDirectConnect below.
  const factory = await loadCRI();
  if (!factory) return null;
  // Poll for the first page target — Chrome opens the debug port before the
  // page target registers, so a single-shot discover races the gap and finds
  // nothing (root-caused live 2026-07-27). Bounded + abort-aware.
  const target = await discoverPageTargetWithRetry({
    discover: () => discoverSessions(cdpUrl, { timeoutMs: 3000, filterPages: true }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    signal,
  });
  if (!target) return null;
  try {
    const client = await factory({ target, local: true });
    return {
      send: (method, params) => client.send(method, params),
      close: async () => { await client.close(); },
    };
  } catch (err) {
    log.debug('cdp-direct: transport connect failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

function fetchDeps(): CdpDirectFetchDeps {
  return {
    launch: (opts) => launchInstalledChrome(opts),
    connectTransport: defaultConnectTransport,
    ..._testFetchDeps,
  };
}

/** True when `host` is an IP literal — already covered by the upstream literal
 *  SSRF guard (tools/fetch.ts), so a DNS-resolved re-check would be redundant.
 *  Mirrors escape-hatch's helper of the same name. */
function isIpLiteralHost(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
}

/**
 * Pre-navigation SSRF re-check for the cdp-direct rung. The upstream fetch path
 * (tools/fetch.ts) only validates the LITERAL host, so a public hostname whose
 * DNS record points at cloud metadata (169.254.169.254) / RFC-1918 / loopback
 * passes that guard and would reach an internal service through this rung — a
 * new unguarded egress. This resolves the target host and blocks a rebind BEFORE
 * `handle.navigate`. Returns `true` when allowed (or skipped for an IP literal),
 * `false` when the resolved address is blocked. Honours the SAME
 * `fetchAllowPrivate` policy the rest of the fetch path uses.
 */
/**
 * The `--proxy-server` (and `--proxy-bypass-list`) arguments this rung must
 * launch with so it egresses the SAME way as every other tier, or a refusal.
 *
 * This rung spawns its own browser, so unlike the Playwright tiers it does not
 * inherit the configured proxy for free — and its env is proxy-stripped. Left
 * unwired it egressed DIRECT on the operator's real IP whenever a proxy was
 * configured, silently defeating the boundary they set up.
 *
 * Chrome's `--proxy-server` accepts NO inline credentials, so an authenticated
 * proxy cannot be honoured here at all. Rather than fall back to direct (the
 * exact leak), the rung REFUSES: `{ refuse: true }` makes the caller return null
 * and the fetch degrades to the normal browser tier, which does honour it.
 */
export function proxyArgFor(cfg: { useProxy: boolean; proxyUrl: string | null }):
  | { refuse: true }
  | { refuse: false; args: string[] } {
  const proxy = cfg.useProxy && cfg.proxyUrl ? { url: cfg.proxyUrl, bypass: null } : resolveBrowserProxy();
  if (!proxy) return { refuse: false, args: [] };
  let parsed: URL;
  try {
    parsed = new URL(proxy.url);
  } catch {
    // An unparseable proxy URL cannot be honoured — refuse rather than leak.
    return { refuse: true };
  }
  if (parsed.username || parsed.password) return { refuse: true };
  // Rebuild from parts so nothing beyond scheme/host/port reaches the flag.
  const port = parsed.port ? `:${parsed.port}` : '';
  const args = [`--proxy-server=${parsed.protocol}//${parsed.hostname}${port}`];
  if (proxy.bypass) args.push(`--proxy-bypass-list=${proxy.bypass}`);
  return { refuse: false, args };
}

/** True when `value` parses as an http(s) URL. Used to decide whether a
 *  `location.href` read is trustworthy enough to act on. */
function isHttpUrl(value: string): boolean {
  if (!value) return false;
  try {
    const p = new URL(value);
    return p.protocol === 'http:' || p.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Guard a POST-REDIRECT landing URL. Unlike the pre-navigation check this must
 * NOT skip IP literals: that skip is justified only because the caller's literal
 * guard already vetted the REQUESTED url, and a redirect target was never seen
 * by it. `http://169.254.169.254/` is exactly the shape a rebind lands on, so it
 * gets the literal guard here plus the resolved check for hostnames.
 */
async function landingGuardOk(url: string, lookup?: LookupAll): Promise<boolean> {
  const literal = guardFetchUrl(url, 'cdp-direct redirect target');
  if (!literal.ok) return false;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  if (isIpLiteralHost(host)) return true; // already vetted by guardFetchUrl above
  const allowPrivate = getConfig().fetchAllowPrivate;
  const resolved = await guardResolvedHost(host, 'cdp-direct redirect target', { allowPrivate, lookup });
  return resolved.ok;
}

async function resolvedNavigateGuardOk(url: string, lookup?: LookupAll): Promise<boolean> {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    // Unparseable URL — refuse rather than navigate to something we can't guard.
    return false;
  }
  if (isIpLiteralHost(host)) return true;
  const allowPrivate = getConfig().fetchAllowPrivate;
  const resolved = await guardResolvedHost(host, 'cdp-direct target URL', { allowPrivate, lookup });
  return resolved.ok;
}

/**
 * Start the installed Chrome (headless) through the shared launcher, connect
 * over raw CDP, navigate, extract the hydrated HTML, and tear everything down. Returns a
 * `RawFetchResult` on success, a {@link CdpDirectChallenge} when the page was
 * still a challenge at the end of the clear window, or `null` on any other
 * failure/absence so the caller falls back to the normal browser tier. NEVER
 * throws to the caller.
 *
 * Content-fetch-only: the caller must NOT route actions/auth/downloads/screenshots
 * or a pinned cdpUrl here — those stay on the normal tier.
 */
export async function cdpDirectFetch(
  url: string,
  opts: CdpDirectFetchOptions = {},
): Promise<RawFetchResult | CdpDirectChallenge | null> {
  if (opts.signal?.aborted) {
    log.debug('cdp-direct: signal already aborted, not launching');
    return null;
  }

  const deps = fetchDeps();
  const cfg = getConfig();
  // The rung runs only when the user chose the installed Chrome (channel
  // `chrome` or `auto`); the default `chromium` means the bundled engine.
  if (cfg.browserChannel === 'chromium') {
    log.debug('cdp-direct: browser channel is chromium, falling back');
    return null;
  }

  // Egress policy FIRST: this rung owns its own browser process, so it only
  // honours the operator's proxy if we hand it one explicitly.
  const proxyDecision = proxyArgFor(cfg);
  if (proxyDecision.refuse) {
    log.info(
      'cdp-direct declined: the configured proxy cannot be applied to this rung, and egressing direct would bypass it',
      { url },
    );
    return null;
  }

  const budgetMs = opts.timeoutMs ?? DEFAULT_FETCH_BUDGET_MS;
  const startedAt = Date.now();

  let chrome: InstalledChrome | null = null;
  let handle: CdpDirectHandle | null = null;

  try {
    // The launcher always starts Chrome headless: core never opens a window,
    // not even a minimised one.
    const launched = await deps.launch({
      args: [
        ...ANTI_THROTTLE_ARGS,
        // Headless Chrome omits Accept-Language ENTIRELY where headful sends
        // `en-US,en;q=0.9`. Set it at launch (not via CDP) so the header keeps its
        // natural last position — supplying it through the UA override relocates it
        // and creates a fresh ordering anomaly.
        '--accept-lang=en-US,en;q=0.9',
        ...stealthLaunchArgs('chromium'),
        // Route through the operator's proxy when one is configured, so this rung
        // egresses the same way every other tier does.
        ...proxyDecision.args,
      ],
      timeoutMs: Math.max(1, Math.min(budgetMs, LAUNCH_TIMEOUT_MS)),
      signal: opts.signal,
    });
    if (!launched.ok) {
      log.debug('cdp-direct: installed Chrome did not start, falling back', {
        url,
        reason: launched.reason,
        detail: launched.detail,
      });
      return null;
    }
    chrome = launched.chrome;
    if (opts.signal?.aborted) return null;

    const transport = await deps.connectTransport(chrome.cdpUrl, opts.signal);
    if (!transport) {
      log.debug('cdp-direct: no CDP transport (optional dep / no target), falling back', { url });
      return null;
    }

    handle = await cdpDirectConnect({ transport, signal: opts.signal });
    if (!handle) return null;

    // Headless leaks a `HeadlessChrome` UA token, a HeadlessChrome sec-ch-ua
    // brand, the full build version, and dpr 1 on a HiDPI host. Present the
    // coherent identity of the same binary running headful instead — derived
    // from the binary's OWN reported UA so nothing drifts.
    const rawUa = await handle.browserUserAgent?.();
    const identity = rawUa ? coherentIdentity(rawUa, process.platform) : null;
    if (identity) {
      await handle.applyIdentity?.(identity, { width: 1200, height: 900 });
      log.debug('cdp-direct: applied coherent headless identity', {
        chromeMajor: identity.userAgentMetadata.brands.find((b) => b.brand === 'Chromium')?.version,
        dpr: identity.deviceScaleFactor,
      });
    }

    // SSRF: re-check the RESOLVED host before we navigate. The upstream literal
    // guard cannot catch a DNS rebind to metadata / RFC-1918 / loopback, and this
    // rung navigates before the browser tier's pre-navigation re-check. Block
    // here → return null (caller falls back / the fetch is refused), NO egress.
    if (!(await resolvedNavigateGuardOk(url, opts.lookup))) {
      log.debug('cdp-direct: resolved-host SSRF guard blocked navigate, refusing', { url });
      return null;
    }

    await handle.navigate(url);
    if (opts.signal?.aborted) return null;

    // Bounded settle before the content read. Race against the abort signal so a
    // cancelled fetch tears down promptly.
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, NAV_SETTLE_MS);
      (t as { unref?: () => void }).unref?.();
      opts.signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });
    if (opts.signal?.aborted) return null;

    // Read + CHALLENGE-CLEAR POLL.
    //
    // Two problems are solved together here:
    //   1. cdp-direct has no real HTTP status (it navigates and reads the DOM),
    //      so a bot wall that serves its denial/challenge page at HTTP 200
    //      (PerimeterX "Access denied", Cloudflare/DataDome interstitials) would
    //      otherwise be returned as SUCCESSFUL content.
    //   2. Those interstitials commonly auto-clear a couple of seconds after
    //      navigation. A single read at NAV_SETTLE_MS catches the interstitial
    //      and would wrongly fall back on a page that was about to render.
    //
    // So: re-read until the body is no longer a challenge (→ real content) or
    // the bounded deadline elapses (→ null, caller falls back to the standard
    // tier, which maps to an honest blocked_by_challenge). Mirrors the browser
    // tier's pollUntilCleared. Live-found 2026-07-28: zillow's PerimeterX
    // interstitial cleared at ~3s while the fixed 1.2s settle read the wall.
    const clearDeadline = Math.min(startedAt + budgetMs, Date.now() + CHALLENGE_CLEAR_TIMEOUT_MS);
    let html = '';
    for (;;) {
      if (opts.signal?.aborted) return null;
      html = await handle.getContentHtml();
      if (html && classifyChallenge(html) === 'none') break;
      if (Date.now() >= clearDeadline) {
        const challengeClass = html ? classifyChallenge(html) : 'none';
        log.debug('cdp-direct: challenge/empty body did not clear', {
          url,
          challengeClass: html ? challengeClass : 'empty',
        });
        return challengeClass === 'none' ? null : { challenged: true, challengeClass };
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, CHALLENGE_POLL_INTERVAL_MS);
        (t as { unref?: () => void }).unref?.();
        opts.signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
      });
    }

    // POST-REDIRECT SSRF re-check. The pre-navigation guard covers the
    // REQUESTED host only; `Page.navigate` follows redirects inside the browser,
    // so a public host that 302s to cloud metadata / RFC-1918 / loopback lands
    // somewhere the guard never saw. Read where we actually ended up and refuse
    // to hand back its content.
    //
    // Honest limit: this blocks the RESULT, not the request. The redirect hop
    // itself has already left the machine by the time we can read `location`.
    // Guarding every hop needs request interception, which would mean enabling
    // another CDP domain on the one rung that exists to keep its protocol
    // surface minimal — so the exfiltration path is closed here and the
    // connection-level exposure is stated rather than hidden.
    // Only trust a landing value that is actually an http(s) URL. An empty or
    // unparseable read (a stub, a closed page, a `data:`/`about:` shell) must
    // fall back to the requested URL — which is already guarded — rather than
    // fail the fetch on an unreadable value.
    const landed = (await handle.getLocationHref?.()) ?? '';
    const finalUrl = isHttpUrl(landed) ? landed : url;
    if (finalUrl !== url && !(await landingGuardOk(finalUrl, opts.lookup))) {
      log.warn('cdp-direct: page redirected to a blocked address, refusing to return its content', {
        url,
        finalUrl,
      });
      return null;
    }

    log.info('cdp-direct rung produced content', { url, bytes: html.length });
    return {
      url,
      finalUrl,
      html,
      contentType: 'text/html',
      statusCode: 200,
      statusUnknown: true,
      method: 'browser',
      headers: {},
    };
  } catch (err) {
    // NEVER throw to the caller — any failure degrades to a fallback.
    log.debug('cdp-direct: rung failed, falling back', {
      url,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  } finally {
    // Teardown ALWAYS: close the CDP session, then Chrome and its profile.
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (chrome) {
      await chrome.close();
    }
  }
}
