import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';

// WHY: a browser engine that is installed but cannot start (missing system
// libraries, a damaged or blocked binary) is a fault of this machine. The pool
// must say so with a typed error the router can map to a machine-side code,
// and a failed start must not keep its pool slot: with the slots used up, every
// later fetch waits forever, even after the machine is fixed.

const state = { broken: true, launches: 0 };

const LAUNCH_ERROR_TEXT =
  'browserType.launch: Target page, context or browser has been closed\n' +
  'Browser logs:\nchrome: error while loading shared libraries: libnss3.so';

vi.mock('node:dns', () => import('../../helpers/public-dns.js'));
vi.mock('playwright', () => {
  const page = () => ({
    goto: vi.fn().mockResolvedValue({
      status: () => 200,
      url: () => 'https://example.com/',
      headers: () => ({ 'content-type': 'text/html' }),
    }),
    waitForLoadState: vi.fn().mockResolvedValue(undefined),
    waitForFunction: vi.fn().mockResolvedValue(undefined),
    evaluate: vi.fn().mockResolvedValue({ textLen: 1000, nodes: 20 }),
    content: vi.fn().mockResolvedValue('<html><body><p>started fine</p></body></html>'),
    setExtraHTTPHeaders: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  });
  const launch = vi.fn(async () => {
    state.launches++;
    await new Promise((r) => setTimeout(r, 5));
    if (state.broken) throw new Error(LAUNCH_ERROR_TEXT);
    return {
      version: () => '131.0.6778.33',
      newContext: vi.fn().mockResolvedValue({
        close: vi.fn().mockResolvedValue(undefined),
        newPage: vi.fn().mockImplementation(page),
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
  });
  const stub = { launch, executablePath: () => '/nonexistent' };
  return { chromium: stub, firefox: stub, webkit: stub };
});

const { MultiBrowserPool } = await import('../../../src/fetch/browser-pool.js');
const { BrowserLaunchError } = await import('../../../src/fetch/machine-failure.js');

describe('browser pool: a browser engine that will not start', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env = {
      ...saved,
      MAX_BROWSERS: '1',
      WIGOLO_STEALTH_DRIVER: 'playwright',
      WIGOLO_BROWSER_CHANNEL: 'chromium',
      WIGOLO_CDP_DIRECT: 'off',
    };
    resetConfig();
    state.broken = true;
    state.launches = 0;
  });
  afterEach(() => {
    process.env = { ...saved };
    resetConfig();
  });

  it('rejects with a BrowserLaunchError that keeps the launch error as its cause', async () => {
    const pool = new MultiBrowserPool();
    const err = await pool.fetchWithBrowser('https://example.com/').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BrowserLaunchError);
    expect((err as Error).cause).toBeInstanceOf(Error);
    expect(((err as Error).cause as Error).message).toBe(LAUNCH_ERROR_TEXT);
    await pool.shutdown();
  });

  it('the stealth browser start fails with the same typed error', async () => {
    const pool = new MultiBrowserPool();
    const err = await pool.fetchWithBrowser('https://example.com/', { stealth: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BrowserLaunchError);
    await pool.shutdown();
  });

  it('a failed start frees its slot: once the engine starts, the next fetch succeeds', async () => {
    const pool = new MultiBrowserPool();
    await expect(pool.fetchWithBrowser('https://example.com/')).rejects.toBeInstanceOf(BrowserLaunchError);
    await expect(pool.fetchWithBrowser('https://example.com/')).rejects.toBeInstanceOf(BrowserLaunchError);

    state.broken = false;
    const res = await Promise.race([
      pool.fetchWithBrowser('https://example.com/'),
      new Promise<'hung'>((r) => setTimeout(() => r('hung'), 2000)),
    ]);
    expect(res).not.toBe('hung');
    expect((res as { html: string }).html).toContain('started fine');
    await pool.shutdown();
  });

  it('a fetch queued behind a failed start gets its own attempt instead of waiting forever', async () => {
    const pool = new MultiBrowserPool();
    const first = pool.fetchWithBrowser('https://example.com/a').catch((e: unknown) => e);
    const queued = pool.fetchWithBrowser('https://example.com/b').catch((e: unknown) => e);

    const settled = await Promise.race([
      Promise.all([first, queued]),
      new Promise<'hung'>((r) => setTimeout(() => r('hung'), 2000)),
    ]);
    expect(settled).not.toBe('hung');
    const [a, b] = settled as unknown[];
    expect(a).toBeInstanceOf(BrowserLaunchError);
    expect(b).toBeInstanceOf(BrowserLaunchError);
    expect(state.launches).toBe(2);
    await pool.shutdown();
  });
});
