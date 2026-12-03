import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

interface FakeBrowser { newContext: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }

// Each launch() returns a pending start the test settles by hand, and each
// start yields its own browser so a leaked one shows up as an unclosed browser.
const starts: Array<{ resolve: () => void; reject: (err: Error) => void; browser: FakeBrowser }> = [];

vi.mock('playwright', () => {
  const launch = vi.fn(() => new Promise((resolve, reject) => {
    const browser: FakeBrowser = { newContext: vi.fn(), close: vi.fn().mockResolvedValue(undefined) };
    starts.push({ resolve: () => resolve(browser), reject, browser });
  }));
  const stub = { launch };
  return { chromium: stub, firefox: stub, webkit: stub };
});

const { MultiBrowserPool, BrowserPool } = await import('../../../src/fetch/browser-pool.js');

const tick = () => new Promise((r) => setTimeout(r, 10));
const unclosed = () => starts.filter((s) => s.browser.close.mock.calls.length === 0).length;

beforeEach(() => {
  starts.length = 0;
});

// WHY: a search stops waiting for a slow browser start at its deadline. If the
// pool shuts down before that start finishes, the browser must be closed when
// it arrives; kept, nothing would close it and the process would stay alive.
describe('browser start that finishes after shutdown', () => {
  it('shutdown waits for the start and closes the late browser', async () => {
    const pool = new MultiBrowserPool();
    const warming = pool.warm();
    await tick();
    let shutDown = false;
    const shutdown = pool.shutdown().then(() => { shutDown = true; });
    await tick();
    expect(shutDown).toBe(false);

    starts[0].resolve();
    await Promise.all([shutdown, warming]);

    expect(starts).toHaveLength(1);
    expect(starts[0].browser.close).toHaveBeenCalledTimes(1);
  });

  // WHY: a fetch that reaches the pool after shutdown would start a browser
  // that nothing is left to close.
  it('a start asked for after shutdown is refused and launches nothing', async () => {
    const pool = new BrowserPool();
    await pool.shutdown();

    await expect(pool.acquire()).rejects.toThrow(/shut down/);
    expect(starts).toHaveLength(0);
  });
});

// WHY: the search no longer waits for a slow start, so the next search's
// prewarm (or a fetch) can arrive while the first start is still running. A
// second launch would overwrite the first browser, which nothing then closes.
describe('overlapping browser starts', () => {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => { rejections.push(reason); };
  beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', onRejection);
  });
  afterEach(() => {
    process.off('unhandledRejection', onRejection);
  });

  it('share one launch, and shutdown closes that browser', async () => {
    const pool = new MultiBrowserPool();
    const first = pool.warm();
    const second = pool.warm();
    await tick();
    starts.forEach((s) => s.resolve());
    await Promise.all([first, second]);
    await pool.shutdown();

    expect(starts).toHaveLength(1);
    expect(starts[0].browser.close).toHaveBeenCalledTimes(1);
    expect(unclosed()).toBe(0);
  });

  it('a start that fails is reported to every waiter without an unhandled rejection, and the next caller retries', async () => {
    const pool = new MultiBrowserPool();
    const first = pool.warm();
    const second = pool.warm();
    await tick();
    expect(starts).toHaveLength(1);
    starts[0].reject(new Error('launch failed'));
    await Promise.all([first, second]);
    await tick();
    expect(rejections).toEqual([]);

    const retry = pool.warm();
    await tick();
    expect(starts).toHaveLength(2);
    starts[1].resolve();
    await retry;
    await pool.shutdown();

    expect(starts[1].browser.close).toHaveBeenCalledTimes(1);
  });
});
