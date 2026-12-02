import { describe, it, expect, vi } from 'vitest';

const browser = { newContext: vi.fn(), close: vi.fn().mockResolvedValue(undefined) };
let releaseLaunch: () => void = () => {};

vi.mock('playwright', () => {
  const launch = vi.fn(() => new Promise((resolve) => { releaseLaunch = () => resolve(browser); }));
  const stub = { launch };
  return { chromium: stub, firefox: stub, webkit: stub };
});

const { MultiBrowserPool } = await import('../../../src/fetch/browser-pool.js');

// WHY: a search stops waiting for a slow browser start at its deadline. If the
// pool shuts down before that start finishes, the browser must be closed when
// it arrives; kept, nothing would close it and the process would stay alive.
describe('browser start that finishes after shutdown', () => {
  it('closes the late browser and does not keep it', async () => {
    const pool = new MultiBrowserPool();
    const warming = pool.warm();
    await new Promise((r) => setTimeout(r, 10));
    await pool.shutdown();
    releaseLaunch();
    await warming;

    expect(browser.close).toHaveBeenCalledTimes(1);
  });
});
