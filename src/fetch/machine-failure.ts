// Fetch failures caused by this machine, not the page: no browser engine that
// can run. They clear once the engine is installed or starts, so the search
// cache counts a page that failed with one of them as not read.
export const BROWSER_ENGINE_UNAVAILABLE = 'browser_engine_unavailable';
export const PLAYWRIGHT_NOT_INSTALLED = 'playwright_not_installed';

export const MACHINE_FAILURE_CODES: ReadonlySet<string> = new Set([
  BROWSER_ENGINE_UNAVAILABLE,
  PLAYWRIGHT_NOT_INSTALLED,
]);

/** The browser engine is installed but could not be started. */
export class BrowserLaunchError extends Error {
  readonly code = BROWSER_ENGINE_UNAVAILABLE;

  constructor(cause: unknown) {
    const detail = (cause instanceof Error ? cause.message : String(cause)).split('\n', 1)[0].slice(0, 300);
    super(`browser engine failed to start: ${detail}`, { cause });
    this.name = 'BrowserLaunchError';
  }
}
