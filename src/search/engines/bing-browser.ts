import type { SearchEngine, SearchEngineOptions, RawSearchResult } from '../../types.js';
import { createLogger } from '../../logger.js';
import { getConfig } from '../../config.js';
import {
  launchInstalledChrome,
  locateInstalledChrome,
  locateInstalledEdge,
  type InstalledChrome,
  type LaunchOptions,
  type LaunchResult,
} from '../../fetch/installed-chrome.js';
import { defaultConnectTransport, type CdpTransport } from '../../fetch/cdp-direct.js';
import { playwrightProxyOption } from '../../fetch/proxy-credentials.js';
import { browserEgress, PROXIED_WEBRTC_ARG } from '../../fetch/egress-proxy.js';
import { EngineChallengeError, wrapWithRetryAndBreaker } from '../core/engine-base.js';
import { readEngineRecord, recordEngineFailure, recordEngineSuccess, restRemainingMs } from '../core/engine-ledger.js';
import { filterBingResults } from '../bing-script.js';
import { bingResult, bingSearchUrl, type BingItem } from './bing.js';
import { isCaptchaHtml } from './challenge-page.js';
import { anySignal } from '../../util/abort.js';
import { delayUnlessShutdown, shutdownSignal, throwIfShuttingDown } from '../../util/shutdown.js';

const log = createLogger('search');

/**
 * Bing searched through the browser already installed on this machine,
 * headless, by its direct search address. The last-resort lane: the
 * orchestrator asks it only when no direct engine gave a usable set.
 *
 * Edge goes first, then Chrome. Measured from CI machines, Bing answers the
 * installed Edge and refuses the installed Chrome; on a developer Mac Chrome
 * got 20 of 20. Neither is ever started with the sandbox off, and no browser
 * is downloaded for this: without one, the search fails with that reason.
 */

const LANE_BUDGET_MS = 15_000;
/** Too little time left to start a browser and load a page. */
const MIN_START_MS = 3_000;
const LAUNCH_TIMEOUT_MS = 8_000;
/** A browser that failed to start is not tried again for this long, by this
 * or any later process: each attempt costs up to the full start timeout, and
 * the causes measured (the system refusing the browser's sandbox) do not
 * clear between searches. A browser that exits during start rests at once; one
 * whose debugging port does not open in the full start time rests only on the
 * second time in a row, because a single slow start (a cold disk) is followed
 * by normal ones. */
const START_FAILURE_REST_MS = 30 * 60_000;
/** Prefix of each lane browser's own record in the engine health ledger. */
export const LANE_BROWSER_RECORD_PREFIX = 'bing_browser-';
const browserRecord = (name: string): string => `${LANE_BROWSER_RECORD_PREFIX}${name.toLowerCase()}`;

/**
 * Why a browser did not start, built only from structured facts: the browser's
 * name, how the start failed, its exit code and signal, and a system error code.
 * The launcher's own message can hold the browser's location, and with it a
 * user name, so it never reaches the shared ledger or the reason given.
 */
function startFailureReason(name: string, res: Extract<LaunchResult, { ok: false }>): string {
  const facts = res.facts ?? {};
  switch (res.cause) {
    case 'exited': {
      const code = Number.isInteger(facts.exitCode) ? String(facts.exitCode) : 'none';
      const signal = typeof facts.signal === 'string' && /^SIG[A-Z0-9]{1,12}$/.test(facts.signal) ? facts.signal : 'none';
      return `${name} exited during start (code ${code}, signal ${signal})`;
    }
    case 'error': {
      const code = typeof facts.errorCode === 'string' && /^E[A-Z0-9_]{1,20}$/.test(facts.errorCode) ? facts.errorCode : 'unknown error';
      return `${name} could not be run (${code})`;
    }
    case 'timeout':
      return `${name} did not open its debugging port in time`;
    case 'aborted':
      return `${name} start was cancelled`;
    default:
      return `${name} did not start`;
  }
}

const POLL_MS = 300;
/** Give sparse pages time to reach the three results needed by #788. */
const SETTLE_AFTER_LOAD_MS = 1_500;
const SPARSE_POLL_MS = 500;
/** Leave time for the final browser round trips before the lane expires. */
const FINAL_READ_MS = 15;
/** The local version page loads in well under this; past it the name stays. */
const HINTS_WAIT_MS = 2_000;
const WORLD_NAME = 'wigolo_search_lane';

const LAUNCH_ARGS = [
  // A language list, as a person sets it; the browser adds the header's q-values.
  '--accept-lang=en-US,en',
  '--lang=en-US',
  // Without it a headless browser reports navigator.webdriver = true.
  '--disable-blink-features=AutomationControlled',
  // Headless reports an 800x600 screen, smaller than its own window.
  '--screen-info={1920x1080}',
  '--window-size=1600,900',
];

const HINTS_EXPRESSION = `(async () => {
  const d = navigator.userAgentData;
  if (!d) return '';
  return JSON.stringify(await d.getHighEntropyValues(
    ['architecture', 'bitness', 'fullVersionList', 'model', 'platformVersion', 'uaFullVersion', 'wow64']));
})()`;

const PAGE_EXPRESSION = `(() => {
  const ready = document.readyState;
  const results = [];
  if (ready === 'complete') {
    for (const item of document.querySelectorAll('li.b_algo')) {
      const link = item.querySelector('h2 a');
      const url = link?.getAttribute('href');
      const title = link?.textContent?.trim();
      if (!url || !title) continue;
      const snippet = item.querySelector('.b_lineclamp2, .b_lineclamp3, .b_caption p')?.textContent?.trim() ?? '';
      const date = item.querySelector('.news_dt, span[aria-label]')?.textContent;
      results.push({ title, url, snippet, date });
    }
  }
  const challenge = ready === 'complete' && !results.length ? document.documentElement.outerHTML.slice(0, 8000) : '';
  return JSON.stringify({ host: location.hostname, ready, results, challenge });
})()`;

export interface BrowserLaneDeps {
  locateEdge(): Promise<string | null>;
  locateChrome(): Promise<string | null>;
  launch(opts: LaunchOptions, locate: () => Promise<string | null>): Promise<LaunchResult>;
  connect(cdpUrl: string, signal?: AbortSignal): Promise<CdpTransport | null>;
}

const defaultDeps: BrowserLaneDeps = {
  locateEdge: () => locateInstalledEdge(),
  locateChrome: () => locateInstalledChrome(),
  launch: (opts, locate) => launchInstalledChrome(opts, { locate }),
  connect: defaultConnectTransport,
};

const NOT_INSTALLED = 'Browser search found no installed Edge or Chrome. No browser was downloaded.';

/** A poll's pause, cut short by a server stop, which then ends the search. */
async function pause(ms: number): Promise<void> {
  await delayUnlessShutdown(ms);
  throwIfShuttingDown();
}

/** Rejects once the search's deadline passes, so a hung browser cannot hold
 * the lane, or once the server starts to stop. */
function beforeDeadline<T>(p: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = shutdownSignal();
  let onStop: () => void = () => {};
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('browser lane: timed out waiting for the browser')), Math.max(0, deadline - Date.now()));
    onStop = () => reject(stop.reason);
    if (stop.aborted) onStop();
    else stop.addEventListener('abort', onStop, { once: true });
  });
  return Promise.race([p, late]).finally(() => {
    clearTimeout(timer);
    stop.removeEventListener('abort', onStop);
  });
}

async function evaluate(t: CdpTransport, expression: string, awaitPromise = false): Promise<unknown> {
  // A fresh isolated world each time: a navigation destroys the last one.
  const tree = (await t.send('Page.getFrameTree')) as { frameTree?: { frame?: { id?: string } } };
  const frameId = tree?.frameTree?.frame?.id;
  if (!frameId) throw new Error('no main frame');
  const world = (await t.send('Page.createIsolatedWorld', {
    frameId,
    worldName: WORLD_NAME,
    grantUniversalAccess: false,
  })) as { executionContextId?: number };
  if (typeof world?.executionContextId !== 'number') throw new Error('no isolated world');
  const res = (await t.send('Runtime.evaluate', {
    expression,
    contextId: world.executionContextId,
    returnByValue: true,
    awaitPromise,
  })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
  if (res?.exceptionDetails) throw new Error('evaluation threw');
  return res?.result?.value;
}

/**
 * Drop "Headless" from the browser name. The browser's own client hints are
 * read and sent with it, because a name-only override blanks them. They are
 * read from its local version page, which needs no network.
 */
async function presentHeadfulName(t: CdpTransport, deadline: number): Promise<void> {
  const version = (await t.send('Browser.getVersion')) as { userAgent?: string };
  const ua = version?.userAgent ?? '';
  if (!ua.includes('HeadlessChrome/')) return;
  await t.send('Page.navigate', { url: 'chrome://version' });
  let hints: Record<string, unknown> | null = null;
  while (!hints && Date.now() < deadline) {
    const raw = await evaluate(t, HINTS_EXPRESSION, true);
    throwIfShuttingDown();
    if (typeof raw === 'string' && raw) hints = JSON.parse(raw) as Record<string, unknown>;
    else await pause(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
  }
  if (!hints) {
    log.debug('browser lane: client hints unreadable; keeping the headless name');
    return;
  }
  await t.send('Network.setUserAgentOverride', {
    userAgent: ua.replace('HeadlessChrome/', 'Chrome/'),
    userAgentMetadata: {
      brands: hints.brands,
      fullVersionList: hints.fullVersionList,
      fullVersion: hints.uaFullVersion,
      platform: hints.platform,
      platformVersion: hints.platformVersion,
      architecture: hints.architecture,
      model: hints.model,
      mobile: hints.mobile === true,
      bitness: hints.bitness,
      wow64: hints.wow64 === true,
    },
  });
}

interface ResultPage {
  host: string;
  ready: string;
  results: BingItem[];
  challenge: string;
}

async function readResultPage(t: CdpTransport, url: string, deadline: number): Promise<ResultPage> {
  const nav = (await t.send('Page.navigate', { url, transitionType: 'typed' })) as { errorText?: string };
  if (nav?.errorText) throw new Error(`browser lane: navigation failed: ${nav.errorText}`);
  let settleUntil: number | undefined;
  let wait = POLL_MS;
  const lastPollAt = deadline - FINAL_READ_MS;
  do {
    const remaining = lastPollAt - Date.now();
    if (remaining > 0) await pause(Math.min(wait, remaining));
    wait = POLL_MS;
    if (Date.now() >= deadline) break;
    const raw = await evaluate(t, PAGE_EXPRESSION).catch(() => '');
    if (typeof raw !== 'string' || !raw) continue;
    const page = JSON.parse(raw) as ResultPage;
    // Until the search page commits, the previous page is still in the tab.
    if (page.host !== 'bing.com' && !page.host.endsWith('.bing.com')) continue;
    if (page.ready !== 'complete') continue;
    const count = page.results.length;
    if (count >= 3) return page;
    const now = Date.now();
    settleUntil ??= now + SETTLE_AFTER_LOAD_MS;
    const left = settleUntil - now;
    if (left <= 0 || (count === 0 && now >= lastPollAt)) return page;
    wait = Math.min(count ? SPARSE_POLL_MS : POLL_MS, left);
  } while (Date.now() < lastPollAt);
  throw new Error('browser lane: timed out waiting for the result page');
}

export class BingBrowserEngine implements SearchEngine {
  name = 'bing_browser';
  private readonly deps: BrowserLaneDeps;
  /** One browser at a time: each costs hundreds of MB. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: Partial<BrowserLaneDeps> = {}) {
    this.deps = { ...defaultDeps, ...deps };
  }

  search(query: string, options: SearchEngineOptions = {}): Promise<RawSearchResult[]> {
    // Never past the pool's own deadline: a late answer is not read.
    const own = Date.now() + LANE_BUDGET_MS;
    const deadline = options.deadlineAt === undefined ? own : Math.min(own, options.deadlineAt);
    // A search still waiting for its turn when the server stops starts no browser.
    const run = this.queue.then(() => {
      throwIfShuttingDown();
      return this.searchOnce(query, options, deadline);
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async start(deadline: number): Promise<InstalledChrome> {
    // The egress proxy passes credentials itself, but one it cannot parse would send the browser direct.
    const { useProxy, proxyUrl } = getConfig();
    if (useProxy && proxyUrl && !playwrightProxyOption(proxyUrl, useProxy)) throw new Error('browser lane: the configured proxy cannot be applied to the browser');
    // Like the cdp-direct rung: every connection goes through the egress proxy,
    // which uses the operator's proxy, HTTP_PROXY and NO_PROXY included.
    const args = [
      ...LAUNCH_ARGS,
      `--proxy-server=${(await browserEgress(null)).server}`,
      '--proxy-bypass-list=<-loopback>',
      PROXIED_WEBRTC_ARG,
    ];
    const failures: string[] = [];
    for (const [name, locate] of [
      ['Edge', this.deps.locateEdge],
      ['Chrome', this.deps.locateChrome],
    ] as const) {
      const restMs = restRemainingMs(browserRecord(name));
      if (restMs > 0) {
        const why = readEngineRecord(browserRecord(name))?.detail ?? 'did not start in an earlier search';
        failures.push(`${name}: ${why}; next try in ${Math.ceil(restMs / 60_000)} min`);
        continue;
      }
      const left = deadline - Date.now();
      if (left < MIN_START_MS) break;
      // A server stop cancels the start like the deadline does.
      const scope = anySignal([AbortSignal.timeout(left), shutdownSignal()]);
      const timeoutMs = Math.min(LAUNCH_TIMEOUT_MS, left);
      const res = await this.deps
        .launch({ args, browserName: name, timeoutMs, signal: scope.signal }, locate)
        .finally(() => scope.cleanup());
      if (res.ok) {
        if (shutdownSignal().aborted) {
          await res.chrome.close();
          throwIfShuttingDown();
        }
        this.clearStartFailures(name);
        return res.chrome;
      }
      throwIfShuttingDown();
      if (res.reason === 'launch-failed') {
        const why = startFailureReason(name, res);
        log.warn('browser lane: browser did not start', { browser: name, detail: why });
        failures.push(`${name}: ${why}`);
        if (res.cause === 'exited' || res.cause === 'error') this.rememberStartFailure(name, why, 'crash');
        // A port timeout counts only when the start had its full time: one cut short by the search's deadline says nothing about the browser.
        else if (res.cause === 'timeout' && timeoutMs === LAUNCH_TIMEOUT_MS && !scope.signal.aborted) this.rememberStartFailure(name, why, 'timeout');
      }
    }
    if (failures.length > 0) throw new Error(`browser lane: the installed browser could not start (${failures.join('; ')})`);
    if (deadline - Date.now() < MIN_START_MS) throw new Error('browser lane: timed out waiting to start a browser');
    throw new Error(NOT_INSTALLED);
  }

  private rememberStartFailure(name: string, detail: string, kind: 'crash' | 'timeout'): void {
    const key = browserRecord(name);
    try {
      const prev = readEngineRecord(key);
      const again = prev?.reason === 'timeout' && prev.consecutiveFailures > 0;
      const rest = kind === 'crash' || again;
      recordEngineFailure(key, {
        reason: kind === 'crash' ? 'error' : 'timeout',
        retryAfterMs: rest ? START_FAILURE_REST_MS : 0,
        detail,
      });
    } catch (err) {
      log.warn('browser lane: start failure not recorded', { browser: name, error: String(err) });
    }
  }

  /** A start clears the browser's failure streak, so one later slow start is not its second in a row. */
  private clearStartFailures(name: string): void {
    const key = browserRecord(name);
    try {
      if ((readEngineRecord(key)?.consecutiveFailures ?? 0) > 0) recordEngineSuccess(key);
    } catch (err) {
      log.debug('browser lane: start not recorded', { browser: name, error: String(err) });
    }
  }

  async installed(): Promise<boolean> {
    return (await this.deps.locateEdge()) !== null || (await this.deps.locateChrome()) !== null;
  }

  private async searchOnce(query: string, options: SearchEngineOptions, deadline: number): Promise<RawSearchResult[]> {
    const browser = await this.start(deadline);
    let transport: CdpTransport | null = null;
    try {
      transport = await beforeDeadline(
        this.deps.connect(browser.cdpUrl, AbortSignal.timeout(Math.max(1, deadline - Date.now()))),
        deadline,
      );
      if (!transport) throw new Error('browser lane: could not connect to the browser');
      const raw = transport;
      const timed = (until: number): CdpTransport => ({
        send: (m, p) => beforeDeadline(raw.send(m, p), until),
        close: raw.close,
      });
      const identityDeadline = Math.min(deadline, Date.now() + HINTS_WAIT_MS);
      try {
        await presentHeadfulName(timed(identityDeadline), identityDeadline);
      } catch {
        throwIfShuttingDown();
        log.debug('browser lane: continuing with the default browser identity');
      }
      const { results, challenge } = await readResultPage(timed(deadline), bingSearchUrl(query, options.country), deadline);
      // The orchestrator checks the whole page for off-topic results before applying the caller’s limit.
      if (results.length === 0 && isCaptchaHtml(challenge)) {
        throw new EngineChallengeError('Bing showed the browser lane a challenge');
      }
      const parsed = results.map((item, i) => bingResult(item, i, results.length, this.name));
      return options.rawResults ? parsed : filterBingResults(options.originalQuery ?? query, parsed);
    } catch (err) {
      // The pool may have stopped waiting already; the reason still reaches the log.
      const message = err instanceof Error ? err.message : String(err);
      if (/WebSocket|\bCDP\b/i.test(message)) {
        log.debug('browser lane connection failed', { error: message });
        throw new Error('Browser search lost its connection', { cause: err });
      }
      log.warn('browser lane failed', { error: message });
      throw err;
    } finally {
      // Bounded: a hung connection must not keep the browser from being closed.
      if (transport) await beforeDeadline(transport.close(), Date.now() + 1_000).catch(() => {});
      await browser.close();
    }
  }
}

/**
 * The lane as the roster runs it: paced and rested like every engine, one
 * attempt per search. A machine with no browser fails at once with that
 * reason and is not rested for it, so the reason stays the one reported.
 */
export function createBrowserLane(deps: Partial<BrowserLaneDeps> = {}): SearchEngine {
  const lane = new BingBrowserEngine(deps);
  const paced = wrapWithRetryAndBreaker(lane, { retryAttempts: 1 });
  return {
    name: lane.name,
    async search(query, options) {
      if (!(await lane.installed())) throw new Error(NOT_INSTALLED);
      return paced.search(query, options);
    },
  };
}
