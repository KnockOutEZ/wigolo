import { existsSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';
import type { BrowserType } from '../types.js';
import { createLogger } from '../logger.js';
import { locateInstalledChrome, locateInstalledEdge } from './installed-chrome.js';

/**
 * Browser availability for the browser tier. A page that needs a browser runs
 * on the bundled browser engine when it is on disk, otherwise on the Chrome or
 * Edge already installed on this machine. Nothing here downloads a browser:
 * the bundled engine is installed only by an explicit `wigolo warmup`, `wigolo
 * doctor --fix`, or a yes to the setup prompt.
 */

/** Result of an acquisition attempt. */
export type AcquireOutcome = 'ready' | 'unavailable';

/** The command that downloads the bundled browser engine. */
export const BROWSER_INSTALL_COMMAND = 'wigolo warmup --browser';

/** Shown with lower-tier content when the page needed a browser and none is available. */
export const BROWSER_UNAVAILABLE_NOTE =
  `no browser available to render this page; install Chrome or Edge, or run \`${BROWSER_INSTALL_COMMAND}\` to download the browser engine`;

/** Actionable, capability-language error when a fetch cannot proceed without a browser. */
export const BROWSER_UNAVAILABLE_ERROR =
  `this page needs a browser and none is available; install Chrome or Edge, or run \`${BROWSER_INSTALL_COMMAND}\` to download the browser engine`;

export const BROWSER_UNAVAILABLE_HINT =
  `install Chrome or Edge, or run \`${BROWSER_INSTALL_COMMAND}\`, then retry`;

/** Playwright engine handle per configurable browser type. */
const BROWSER_ENGINES: Record<BrowserType, { executablePath(): string }> = {
  chromium,
  firefox,
  webkit,
};

/**
 * The engine the acquisition gate checks before a browser-tier fetch. It stays
 * Chromium even when the pool is configured for another engine.
 */
export const ACQUIRED_BROWSER_TYPE: BrowserType = 'chromium';

/**
 * Probe whether the browser executable is present on disk. Cheap — resolves the
 * bundled Playwright's `executablePath()` and `existsSync`, mirroring
 * browser-probe.ts's `onDisk` check (no launch smoke-test, which would cost 30s
 * on the hot fetch path). Never throws.
 */
export function browserInstalledOnDisk(
  types: readonly BrowserType[] = [ACQUIRED_BROWSER_TYPE],
): boolean {
  const configured: readonly BrowserType[] =
    types.length > 0 ? types : [ACQUIRED_BROWSER_TYPE];
  try {
    return configured.every(type => {
      const exec = BROWSER_ENGINES[type].executablePath();
      return !!exec && existsSync(exec);
    });
  } catch {
    return false;
  }
}

/**
 * Every engine browser work needs before a fetch can start: the pool's
 * configured types plus the engine the acquisition gate probes (#694). A fetch
 * blocks on the gate first and then launches through the pool, so a ready
 * report must cover both. Order is stable and duplicates collapse.
 */
export function requiredBrowserTypes(configured: readonly BrowserType[]): BrowserType[] {
  return [...new Set<BrowserType>([ACQUIRED_BROWSER_TYPE, ...configured])];
}

export interface InstalledBrowser {
  name: 'Chrome' | 'Edge';
  executablePath: string;
}

let installedBrowser: InstalledBrowser | null = null;

/**
 * The Chrome or Edge installed on this machine, Chrome first, found the same
 * way the search lane finds it. A hit is kept for the process; a miss is looked
 * up again next time, so a browser installed mid-session is picked up.
 */
export async function findInstalledBrowser(): Promise<InstalledBrowser | null> {
  if (installedBrowser) return installedBrowser;
  const chrome = await locateInstalledChrome();
  const found: InstalledBrowser | null = chrome
    ? { name: 'Chrome', executablePath: chrome }
    : await locateInstalledEdge().then((edge) => (edge ? { name: 'Edge' as const, executablePath: edge } : null));
  installedBrowser = found;
  return found;
}

/** The installed browser found so far this process, without looking. */
export function knownInstalledBrowser(): InstalledBrowser | null {
  return installedBrowser;
}

/** Test hook: forget the installed browser found so far. */
export function resetInstalledBrowserForTest(): void {
  installedBrowser = null;
}

/**
 * Launch options for a Chromium-family browser: none when the bundled engine is
 * on disk, the installed Chrome or Edge otherwise, or null when neither exists.
 * The installed browser always starts with its sandbox on.
 */
export async function chromiumLaunchOverrides(): Promise<{ executablePath?: string; chromiumSandbox?: true } | null> {
  if (browserInstalledOnDisk(['chromium'])) return {};
  const installed = await findInstalledBrowser();
  return installed ? { executablePath: installed.executablePath, chromiumSandbox: true } : null;
}

/**
 * Probe every engine a browser fetch needs. Health calls this instead of
 * checking the configured list alone, because the acquisition gate probes
 * Chromium even when the pool is configured for another engine (#694). An
 * installed Chrome or Edge stands in for the bundled Chromium.
 */
export function browserReadyForWork(
  configured: readonly BrowserType[],
  installed: InstalledBrowser | null = knownInstalledBrowser(),
): boolean {
  return requiredBrowserTypes(configured).every(
    (type) => browserInstalledOnDisk([type]) || (type === 'chromium' && installed !== null),
  );
}

export interface BrowserAcquirerDeps {
  /** Whether a browser can run this fetch. Defaults to the bundled engine or an installed Chrome/Edge. */
  isAvailable?: () => boolean | Promise<boolean>;
}

/**
 * The browser tier's gate. Reports whether a browser can run the fetch; it
 * never installs one.
 */
export class BrowserAcquirer {
  private readonly log = createLogger('fetch');
  private readonly isAvailable: () => boolean | Promise<boolean>;
  private confirmed = false;

  constructor(deps: BrowserAcquirerDeps = {}) {
    this.isAvailable = deps.isAvailable ?? (async () => (await chromiumLaunchOverrides()) !== null);
  }

  async ensureBrowser(): Promise<AcquireOutcome> {
    if (this.confirmed) return 'ready';
    if (await this.isAvailable()) {
      this.confirmed = true;
      return 'ready';
    }
    this.log.info('no browser available: neither the browser engine nor an installed Chrome or Edge was found');
    return 'unavailable';
  }
}
