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
import { defaultConnectTransport, proxyArgFor, type CdpTransport } from '../../fetch/cdp-direct.js';
import { EngineChallengeError, wrapWithRetryAndBreaker } from '../core/engine-base.js';
import { BingEngine, bingSearchUrl } from './bing.js';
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
const POLL_MS = 300;
/** A loaded page with no results yet gets this long before it counts as empty. */
const SETTLE_AFTER_LOAD_MS = 1_500;
const MAX_PAGE_CHARS = 4_000_000;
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
  const results = !!document.querySelector('li.b_algo h2 a');
  const ready = document.readyState;
  const html = ready === 'complete' ? document.documentElement.outerHTML.slice(0, ${MAX_PAGE_CHARS}) : '';
  return JSON.stringify({ host: location.hostname, ready, results, html });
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

const NOT_INSTALLED = 'browser lane: no installed Edge or Chrome to search with; none is downloaded for it';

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

/** The result page's HTML after load, allowing empty pages time to settle. */
async function readResultPage(t: CdpTransport, url: string, deadline: number): Promise<string> {
  const nav = (await t.send('Page.navigate', { url, transitionType: 'typed' })) as { errorText?: string };
  if (nav?.errorText) throw new Error(`browser lane: navigation failed: ${nav.errorText}`);
  let loadedAt: number | undefined;
  while (Date.now() < deadline) {
    await pause(POLL_MS);
    const raw = await evaluate(t, PAGE_EXPRESSION).catch(() => '');
    if (typeof raw !== 'string' || !raw) continue;
    const page = JSON.parse(raw) as { host: string; ready: string; results: boolean; html: string };
    // Until the search page commits, the previous page is still in the tab.
    if (page.host !== 'bing.com' && !page.host.endsWith('.bing.com')) continue;
    if (page.ready !== 'complete') continue;
    if (page.results) return page.html;
    loadedAt ??= Date.now();
    if (Date.now() - loadedAt >= SETTLE_AFTER_LOAD_MS) return page.html;
  }
  throw new Error('browser lane: timed out waiting for the result page');
}

export class BingBrowserEngine implements SearchEngine {
  name = 'bing_browser';
  private readonly deps: BrowserLaneDeps;
  private readonly parser = new BingEngine();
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
    const proxy = proxyArgFor(getConfig());
    if (proxy.refuse) throw new Error('browser lane: the configured proxy cannot be applied to the browser');
    const args = [...LAUNCH_ARGS, ...(proxy.arg ? [proxy.arg] : [])];
    const failures: string[] = [];
    for (const [name, locate] of [
      ['Edge', this.deps.locateEdge],
      ['Chrome', this.deps.locateChrome],
    ] as const) {
      const left = deadline - Date.now();
      if (left < MIN_START_MS) break;
      // A server stop cancels the start like the deadline does.
      const scope = anySignal([AbortSignal.timeout(left), shutdownSignal()]);
      const res = await this.deps
        .launch({ args, browserName: name, timeoutMs: Math.min(LAUNCH_TIMEOUT_MS, left), signal: scope.signal }, locate)
        .finally(() => scope.cleanup());
      if (res.ok) {
        if (shutdownSignal().aborted) {
          await res.chrome.close();
          throwIfShuttingDown();
        }
        return res.chrome;
      }
      throwIfShuttingDown();
      if (res.reason === 'launch-failed') {
        log.warn('browser lane: browser did not start', { browser: name, detail: res.detail });
        failures.push(`${name}: ${res.detail}`);
      }
    }
    if (failures.length > 0) throw new Error(`browser lane: no installed browser started (${failures.join('; ')})`);
    if (deadline - Date.now() < MIN_START_MS) throw new Error('browser lane: timed out waiting to start a browser');
    throw new Error(NOT_INSTALLED);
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
      const html = await readResultPage(timed(deadline), bingSearchUrl(query, options.country), deadline);
      // The orchestrator checks the whole page for off-topic results before applying the caller’s limit.
      const results = this.parser.parseResults(html);
      if (results.length === 0 && isCaptchaHtml(html)) {
        throw new EngineChallengeError('Bing showed the browser lane a challenge');
      }
      return results.map((r) => ({ ...r, engine: this.name }));
    } catch (err) {
      // The pool may have stopped waiting already; the reason still reaches the log.
      log.warn('browser lane failed', { error: err instanceof Error ? err.message : String(err) });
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
