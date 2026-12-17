import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * WHY: setup is the one place outside `wigolo warmup` that may download the
 * browser engine, and only on a yes. These tests pin who decides: an installed
 * Chrome or Edge means no download and no question; an unattended run never
 * downloads; an interactive run downloads only when the answer is yes.
 */

const mock = vi.hoisted(() => ({
  bundled: false,
  installed: null as { name: 'Chrome' | 'Edge'; executablePath: string } | null,
}));

vi.mock('../../../src/fetch/browser-acquire.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/fetch/browser-acquire.js')>()),
  browserInstalledOnDisk: () => mock.bundled,
  findInstalledBrowser: async () => mock.installed,
}));

const { planBrowserDownload, BROWSER_DOWNLOAD_QUESTION } = await import('../../../src/cli/browser-consent.js');

beforeEach(() => {
  mock.bundled = false;
  mock.installed = null;
});

describe('planBrowserDownload', () => {
  it('uses an installed Chrome without asking or downloading', async () => {
    mock.installed = { name: 'Chrome', executablePath: '/apps/chrome' };
    const ask = vi.fn(async () => true);
    const plan = await planBrowserDownload({ interactive: true, ask });
    expect(plan).toEqual({ download: false, detail: 'using the installed Chrome' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('never downloads in an unattended run, and names the command instead', async () => {
    const ask = vi.fn(async () => true);
    const plan = await planBrowserDownload({ interactive: false, ask });
    expect(plan.download).toBe(false);
    expect(plan.detail).toContain('wigolo warmup --browser');
    expect(ask).not.toHaveBeenCalled();
  });

  it('downloads in an interactive run only after a yes', async () => {
    const yes = vi.fn(async () => true);
    expect(await planBrowserDownload({ interactive: true, ask: yes })).toEqual({ download: true });
    expect(yes).toHaveBeenCalledWith(BROWSER_DOWNLOAD_QUESTION);

    const no = vi.fn(async () => false);
    const plan = await planBrowserDownload({ interactive: true, ask: no });
    expect(plan.download).toBe(false);
  });

  it('lets the install step run when the engine is already on disk, since it downloads nothing', async () => {
    mock.bundled = true;
    const ask = vi.fn(async () => false);
    expect(await planBrowserDownload({ interactive: false, ask })).toEqual({ download: true });
    expect(ask).not.toHaveBeenCalled();
  });
});
