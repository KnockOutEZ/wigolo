import { ownBrowserProcesses } from '../browser-process.js';
import { HYDRATION_PROBE_SOURCE } from '../../../src/fetch/hydration-probe.js';
import { chromium } from 'playwright';
import { createServer, type Server } from 'node:http';
import { describe, it, expect, inject, vi, beforeAll, beforeEach, afterAll, type TestContext } from 'vitest';
import {
  getDaemonBrowser,
  detectPlaywrightInstall,
  shouldEscalate,
  fetchWithPlaywright,
  closeDaemonBrowser,
} from '../../../src/fetch/playwright-tier.js';
import { resetInstalledBrowserForTest } from '../../../src/fetch/browser-acquire.js';

// Lets a test hide the Chrome or Edge installed on this machine.
const hideInstalled = vi.hoisted(() => ({ on: false }));
vi.mock('../../../src/fetch/installed-chrome.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/fetch/installed-chrome.js')>();
  return {
    ...actual,
    locateInstalledChrome: async () => (hideInstalled.on ? null : actual.locateInstalledChrome()),
    locateInstalledEdge: async () => (hideInstalled.on ? null : actual.locateInstalledEdge()),
  };
});

ownBrowserProcesses('suite');

const missingBrowser = 'Browser engine is not installed';

const browserCases: TestContext['task'][] = [];
const skipReasons = new Set<string>();

afterAll(() => {
  const reason = [...skipReasons].join('; ');
  if (!process.env.GITHUB_ACTIONS) {
    if (reason) process.stderr.write(`Browser capability tests skipped: ${reason}\n`);
    return;
  }
  const passed = browserCases.filter(test => test.result?.state === 'pass').length;
  const skipped = browserCases.filter(test => test.result?.state === 'skip').length;
  const detail = reason ? ` — ${reason}` : '';
  process.stderr.write(`::notice::Browser capability tests: ${passed} passed, ${skipped} skipped${detail}\n`);
});

function checkCapability(ctx: TestContext, skipReason?: string) {
  browserCases.push(ctx.task);
  if (skipReason) {
    skipReasons.add(skipReason);
    ctx.skip(skipReason);
  }
}

describe('shouldEscalate', () => {
  it('escalates when body is shorter than 500 chars', () => {
    expect(shouldEscalate('short body')).toBe(true);
  });
  it('escalates when body contains "enable JavaScript"', () => {
    const body = 'x'.repeat(2000) + ' please enable JavaScript to view this site';
    expect(shouldEscalate(body)).toBe(true);
  });
  it('does not escalate substantial English content', () => {
    expect(shouldEscalate('a'.repeat(2000))).toBe(false);
  });
});

describe('detectPlaywrightInstall', () => {
  it('returns { installed: boolean } without throwing', async () => {
    const r = await detectPlaywrightInstall();
    expect(typeof r.installed).toBe('boolean');
    if (!r.installed) expect(r.hint).toMatch(/wigolo warmup --browser/);
  });
});

describe('fetchWithPlaywright hydration', () => {
  let server: Server;
  let baseUrl: string;
  let skipReason: string | undefined;
  const links = Array.from({ length: 30 }, (_, i) => `<a href="/${i}">Section ${i} navigation entry</a>`).join(' ');
  const sidebar = Array.from({ length: 30 }, (_, i) => `<p>Section ${i} navigation entry describing another docs page link target</p>`).join('');
  const header = `<header><nav>${links}</nav></header>`;
  const fixtures = new Map<string, string>();

  beforeAll(async () => {
    skipReason = inject('browserSkipReason');
    if (skipReason) return;
    if (!(await detectPlaywrightInstall()).installed) {
      skipReason = missingBrowser;
      return;
    }
    server = createServer((req, res) => {
      const html = fixtures.get(req.url ?? '');
      res.writeHead(html ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'EPERM' || code === 'EACCES') {
        skipReason = `Cannot bind the local fixture server (${code})`;
        return;
      }
      throw error;
    }
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture port');
    baseUrl = `http://127.0.0.1:${address.port}`;
    const { context } = await getDaemonBrowser();
    await context.clock.install({ time: 0 });
    await context.clock.pauseAt(60_000);
  }, 60_000);

  beforeEach(ctx => checkCapability(ctx, skipReason));

  afterAll(async () => {
    await closeDaemonBrowser();
    if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function render(path: string, shell: string, target: string, delay: number, timeoutMs?: number) {
    const title = path === '/spa' ? 'Hydrated heading' : 'Real Article';
    const paragraph = path === '/spa' ? 'hydrated content ' : 'Substantive article paragraph that mounts after hydration. ';
    fixtures.set(path, `<!doctype html><body>${shell}<script>
      setTimeout(() => {
        const main = document.createElement('main');
        main.innerHTML = '<h1>' + ${JSON.stringify(title)} + '</h1>' +
          ('<p>' + ${JSON.stringify(paragraph)}.repeat(20) + '</p>').repeat(3);
        document.getElementById('${target}').appendChild(main);
      }, ${delay});
    </script></body>`);

    const { context } = await getDaemonBrowser();
    // Keep the shell visible until the real hydration wait starts, even on a busy runner.
    let hydratedBeforeMount: unknown;
    context.once('page', page => {
      const wait = page.waitForFunction.bind(page);
      vi.spyOn(page, 'waitForFunction').mockImplementationOnce(async (...args) => {
        await context.clock.runFor(delay - 1);
        hydratedBeforeMount = await page.evaluate(HYDRATION_PROBE_SOURCE);
        await context.clock.runFor(1);
        return wait(...args);
      });
    });
    const result = await fetchWithPlaywright(baseUrl + path, { timeoutMs });
    expect(hydratedBeforeMount).toBe(false);
    expect(result.completeness.settled_by).toBe('probe');
    return result;
  }

  it('waits for delayed-hydration content before returning', async () => {
    const result = await render('/spa', '<div id="root"></div>', 'root', 200);
    expect(result.text.length).toBeGreaterThan(500);
    expect(result.text).toContain('hydrated content');
    expect(result.html).toContain('Hydrated heading');
  }, 60_000);

  it('waits past nav-shell text for semantic <main> content', async () => {
    const result = await render('/nav-shell', header + '<div id="root"></div>', 'root', 300);
    expect(result.html).toContain('Real Article');
    expect(result.text).toContain('Substantive article paragraph');
  }, 60_000);

  it('waits for a late <main> when navigation is inside the app root', async () => {
    const result = await render('/deferred', `<div id="root">${header}</div>`, 'root', 300, 15000);
    expect(result.html).toContain('Real Article');
    expect(result.text).toContain('Substantive article paragraph');
  }, 60_000);

  it('does not count sidebar paragraphs inside a large app root as hydrated content', async () => {
    const shell = `<div id="__next"><header>${'site header brand search docs blog community '.repeat(20)}</header>
      <nav class="sidebar">${sidebar}</nav></div>`;
    const result = await render('/sidebar', shell, '__next', 300, 15000);
    expect(result.html).toContain('Real Article');
    expect(result.text).toContain('Substantive article paragraph');
  }, 60_000);
});

describe('getDaemonBrowser race safety', () => {
  it('rejects every concurrent caller consistently when no browser is available', async () => {
    await closeDaemonBrowser();
    const path = vi.spyOn(chromium, 'executablePath').mockReturnValue('');
    hideInstalled.on = true;
    resetInstalledBrowserForTest();
    try {
      const results = await Promise.allSettled([getDaemonBrowser(), getDaemonBrowser()]);
      const missing = { status: 'rejected', reason: { message: 'playwright_not_installed' } };
      expect(results).toMatchObject([missing, missing]);
    } finally {
      path.mockRestore();
      hideInstalled.on = false;
      await closeDaemonBrowser();
    }
  });

  it('coalesces concurrent calls into a single launch when installed', async ctx => {
    const { installed } = await detectPlaywrightInstall();
    checkCapability(ctx, inject('browserSkipReason') ?? (installed ? undefined : missingBrowser));
    await closeDaemonBrowser();
    const launch = vi.mocked(chromium.launch).mockClear();
    try {
      const [a, b] = await Promise.all([getDaemonBrowser(), getDaemonBrowser()]);
      expect(launch).toHaveBeenCalledTimes(1);
      expect(a).toBe(b);
      expect(a.browser).toBe(b.browser);
      expect(a.context).toBe(b.context);
      expect(a.browser.isConnected()).toBe(true);
    } finally {
      await closeDaemonBrowser();
    }
  });
});
