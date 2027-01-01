import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { createLogger } from '../logger.js';
import { abortRejection, anySignal } from '../util/abort.js';
import { isShuttingDown, shutdownSignal, throwIfShuttingDown } from '../util/shutdown.js';
import { settlePage, POST_GOTO_CAP_MS } from './settle.js';
import type { ContentCompleteness } from '../types.js';
import { browserEgress, proxiedLaunchOptions } from './egress-proxy.js';
import { clearNavigation, watchNavigation } from './navigation-guard.js';
import { BrowserLaunchError, PLAYWRIGHT_NOT_INSTALLED } from './machine-failure.js';

const log = createLogger('playwright-tier');

export interface InstallStatus {
  installed: boolean;
  hint?: string;
}

export async function detectPlaywrightInstall(): Promise<InstallStatus> {
  try {
    const exec = chromium.executablePath();
    if (exec && existsSync(exec)) return { installed: true };
    return { installed: false, hint: 'npx playwright install chromium' };
  } catch {
    return { installed: false, hint: 'npx playwright install chromium' };
  }
}

export function shouldEscalate(body: string): boolean {
  if (!body) return true;
  if (body.length < 500) return true;
  if (/enable javascript/i.test(body)) return true;
  return false;
}

let _browser: Browser | null = null;
let _ctx: BrowserContext | null = null;
let _launching: Promise<{ browser: Browser; context: BrowserContext }> | null = null;

export async function getDaemonBrowser(): Promise<{ browser: Browser; context: BrowserContext }> {
  // A server shutdown never starts the shared browser again.
  throwIfShuttingDown();
  if (_browser && _ctx) return { browser: _browser, context: _ctx };
  if (_launching) return _launching;
  _launching = (async () => {
    try {
      const status = await detectPlaywrightInstall();
      if (!status.installed) {
        const err = new Error(PLAYWRIGHT_NOT_INSTALLED) as Error & { hint?: string };
        err.hint = status.hint;
        throw err;
      }
      throwIfShuttingDown();
      const egress = await browserEgress(null);
      const browser = await chromium.launch({
        headless: true,
        ...proxiedLaunchOptions(egress, 'chromium'),
      }).catch((err: unknown) => {
        throw new BrowserLaunchError(err);
      });
      if (isShuttingDown()) {
        await browser.close().catch(() => {});
        throwIfShuttingDown();
      }
      const context = await browser.newContext();
      _browser = browser;
      _ctx = context;
      log.info('Playwright daemon browser launched');
      return { browser, context };
    } finally {
      _launching = null;
    }
  })();
  return _launching;
}

export async function closeDaemonBrowser(): Promise<void> {
  // A launch still in flight must finish first, or its browser outlives the close.
  if (_launching) await _launching.catch(() => {});
  if (_ctx) { await _ctx.close(); _ctx = null; }
  if (_browser) { await _browser.close(); _browser = null; }
}

export interface PageFetchOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /**
   * Whether this machine's own addresses are permitted. Defaults to true, for a URL
   * the caller asked for; pass false for one a page or a search result supplied.
   */
  allowLoopback?: boolean;
  /**
   * Pass false to refuse LAN addresses even when `WIGOLO_FETCH_ALLOW_PRIVATE` permits
   * them: a watch check. The setting alone decides otherwise.
   */
  allowPrivate?: boolean;
}

export async function fetchWithPlaywright(url: string, opts: PageFetchOptions = {}): Promise<{ html: string; text: string; completeness: ContentCompleteness }> {
  // A server shutdown cancels the page like the caller's own signal does.
  const scope = anySignal(opts.signal ? [opts.signal, shutdownSignal()] : [shutdownSignal()]);
  try {
    return await fetchPage(url, { ...opts, signal: scope.signal });
  } finally {
    scope.cleanup();
  }
}

async function fetchPage(url: string, opts: PageFetchOptions): Promise<{ html: string; text: string; completeness: ContentCompleteness }> {
  // Bail out immediately if the caller's budget is already exhausted.
  if (opts.signal?.aborted) throw opts.signal.reason;

  const start = await clearNavigation(url, opts);
  const { browser, context: shared } = await getDaemonBrowser();
  const egress = await browserEgress(start);
  // A page served from this machine may load from it, which the shared context never
  // allows. One kept out of the LAN may not, where the shared context follows the setting.
  const own = start.loopback || start.publicOnly ? await browser.newContext({ proxy: { server: egress.server } }) : null;
  let page: Page;
  try {
    page = await (own ?? shared).newPage();
  } catch (err) {
    await own?.close().catch(() => {});
    throw err;
  }
  const navigation = watchNavigation(page, url, start, egress, opts.signal);

  // When the caller's signal fires, close THIS page so the in-flight
  // navigation is cancelled. The shared daemon context is never closed here.
  const onAbort = () => { page.close().catch(() => {}); };
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    // The signal may have fired while the page was opening: its listener above came too late.
    if (opts.signal?.aborted) throw opts.signal.reason;
    const overall = opts.timeoutMs ?? 30000;
    // Race the navigation against the caller's abort signal.
    // abortRejection never settles when no signal is given (safe loser in race).
    await Promise.race([
      page.goto(url, { waitUntil: 'load', timeout: overall }).catch((err: unknown) => { throw navigation.explain(err); }),
      abortRejection(opts.signal),
    ]);
    await navigation.checkLanding();
    // A fast load can win its race while the budget is already exhausted —
    // bail before entering the post-goto waits so a never-idling SPA can't
    // hold the slot past the budget.
    if (opts.signal?.aborted) throw opts.signal.reason;
    const settle = await settlePage(page, { budgetMs: Math.min(overall, POST_GOTO_CAP_MS), signal: opts.signal, url });
    if (opts.signal?.aborted) throw opts.signal.reason;
    const html = await page.content();
    const text = await page.evaluate(() => document.body?.innerText ?? '');
    await navigation.checkLanding();
    return { html, text, completeness: settle.completeness };
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    // Close the page; tolerate already-closed (double-close is safe).
    await page.close().catch(() => {});
    await own?.close().catch(() => {});
  }
}
