import { ownBrowserProcesses } from './browser-process.js';
import { chromium } from 'playwright';
import { vi, describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { resetConfig } from '../../src/config.js';
import { BrowserPool } from '../../src/fetch/browser-pool.js';
import { BrowserAcquirer } from '../../src/fetch/browser-acquire.js';
import { detectPlaywrightInstall } from '../../src/fetch/playwright-tier.js';
import { SmartRouter, type HttpClient } from '../../src/fetch/router.js';
import { handleFetch } from '../../src/tools/fetch.js';
import { initDatabase, closeDatabase } from '../../src/cache/db.js';
import type { FetchInput } from '../../src/types.js';

ownBrowserProcesses();

const FIXTURES_DIR = join(import.meta.dirname, '..', 'fixtures');

function readFixture(name: string): string {
  return fs.readFileSync(join(FIXTURES_DIR, name), 'utf-8');
}

const fixtureMap: Record<string, string> = {};

function startFixtureServer(): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const path = req.url ?? '/';
      const fixtureName = path.slice(1);
      const content = fixtureMap[fixtureName];
      if (content) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
      } else {
        res.writeHead(404);
        res.end('Not Found');
      }
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function getPort(server: http.Server): number {
  return (server.address() as AddressInfo).port;
}

describe('Browser Actions Integration', () => {
  let skipReason: string | undefined;
  let server: http.Server;
  let port: number;
  let pool: BrowserPool;
  let router: SmartRouter;

  async function fetchPage(input: FetchInput) {
    const response = await handleFetch(input, router);
    if (!response.ok) throw new Error(JSON.stringify(response));
    expect(Reflect.get(response.data, 'error')).toBeUndefined();
    for (const action of response.data.action_results ?? []) {
      if (action.success) expect(action.error, `Action ${action.action_index} (${action.type})`).toBeUndefined();
    }
    return response.data;
  }

  beforeAll(async () => {
    if (!(await detectPlaywrightInstall()).installed) {
      skipReason = 'Browser engine is not installed';
      return;
    }
    // A partial installation can omit the separate headless executable.
    try {
      const browser = await chromium.launch({ headless: true });
      await browser.close();
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("Executable doesn't exist")) throw error;
      skipReason = 'Headless browser engine is not installed';
      return;
    }

    fixtureMap['cookie-banner.html'] = readFixture('cookie-banner.html');
    fixtureMap['form-page.html'] = readFixture('form-page.html');
    fixtureMap['load-more.html'] = readFixture('load-more.html');

    fixtureMap['scroll.html'] = `<!doctype html>
      <main style="height: calc(100vh + 1000px)">Scroll target</main>
      <script>
        addEventListener('scroll', () => {
          document.body.dataset.offset = String(window.scrollY);
        });
      </script>`;

    try {
      server = await startFixtureServer();
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== 'EPERM' && code !== 'EACCES') throw error;
      skipReason = `Cannot bind the local fixture server (${code})`;
      return;
    }
    port = getPort(server);
  });

  afterAll(async ({}, suite) => {
    if (process.env.GITHUB_ACTIONS) {
      const passed = suite.tasks.filter(test => test.result?.state === 'pass').length;
      const skipped = suite.tasks.filter(test => test.result?.state === 'skip').length;
      const detail = skipReason ? ` — ${skipReason}` : '';
      process.stderr.write(`::notice::Browser action tests: ${passed} passed, ${skipped} skipped${detail}\n`);
    } else if (skipReason) {
      process.stderr.write(`Browser action tests skipped: ${skipReason}\n`);
    }
    if (server?.listening) await closeServer(server);
  });

  beforeEach(ctx => {
    if (skipReason) ctx.skip(skipReason);
    resetConfig();
    initDatabase(':memory:');
    pool = new BrowserPool();
    const httpClient: HttpClient = {
      fetch: async () => { throw new Error('should not use HTTP client'); },
    };
    // Reuse the suite probe so routing cannot start a browser installation.
    const browserAcquirer = new BrowserAcquirer({ isInstalled: () => true });
    router = new SmartRouter({ httpClient, browserPool: pool, browserAcquirer });
  });

  afterEach(async () => {
    if (skipReason) return;
    closeDatabase();
    await pool.shutdown();
  });

  it('dismisses cookie banner then extracts content', async () => {
    // The static button must already be visible when the action starts. Resolve
    // its real handle before the timed wait so cold renderer setup is separate.
    const context = await pool.acquire();
    let visible = false;
    context.once('page', page => {
      const wait = page.waitForSelector.bind(page);
      vi.spyOn(page, 'waitForSelector').mockImplementationOnce(async (selector, options) => {
        const button = await page.$(selector);
        visible = await button?.isVisible() ?? false;
        await button?.dispose();
        return wait(selector, options);
      });
    });
    pool.release(context);
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/cookie-banner.html`,
      include_full_markdown: true,
      actions: [
        { type: 'wait_for', selector: '.cookie-accept', timeout: 5000 },
        { type: 'click', selector: '.cookie-accept' },
        { type: 'wait_for', selector: '#cookie-overlay.hidden + .main-content' },
      ],
    };

    const result = await fetchPage(input);

    expect(visible).toBe(true);
    expect(result.cached).toBe(false);
    expect(result.markdown).toContain('Article Title');
    expect(result.markdown).toContain('main article content');
    expect(result.action_results).toBeDefined();
    expect(result.action_results).toHaveLength(3);
    expect(result.action_results!.every(r => r.success)).toBe(true);
  }, 30000);

  it('fills form and captures result', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/form-page.html`,
      include_full_markdown: true,
      actions: [
        { type: 'wait_for', selector: '#username', timeout: 5000 },
        { type: 'type', selector: '#username', text: 'testuser' },
        { type: 'type', selector: '#password', text: 'secret123' },
        { type: 'click', selector: '#submit-btn' },
        { type: 'wait_for', selector: '#result.visible' },
      ],
    };

    const result = await fetchPage(input);

    expect(result.markdown).toContain('Welcome');
    expect(result.markdown).toContain('testuser');
    expect(result.action_results).toBeDefined();
    expect(result.action_results).toHaveLength(5);
    expect(result.action_results!.every(r => r.success)).toBe(true);
  }, 30000);

  it('clicks Load More button to reveal additional content', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/load-more.html`,
      include_full_markdown: true,
      actions: [
        { type: 'wait_for', selector: '#load-more', timeout: 5000 },
        { type: 'click', selector: '#load-more' },
        { type: 'wait_for', selector: '.item[data-id="6"]' },
      ],
    };

    const result = await fetchPage(input);

    expect(result.action_results).toHaveLength(3);
    expect(result.action_results!.every(r => r.success)).toBe(true);
    expect(result.markdown).toContain('Item 4');
    expect(result.markdown).toContain('Item 5');
    expect(result.markdown).toContain('Item 6');
    expect(result.markdown).toContain('Dynamically loaded content');
  }, 30000);

  it('captures mid-flow screenshot', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/cookie-banner.html`,
      actions: [
        { type: 'screenshot' },
        { type: 'click', selector: '.cookie-accept' },
        { type: 'wait_for', selector: '#cookie-overlay.hidden + .main-content' },
        { type: 'screenshot' },
      ],
    };

    const result = await fetchPage(input);

    expect(result.action_results).toMatchObject(
      input.actions!.map(({ type }, action_index) => ({ type, action_index, success: true })),
    );
    const screenshots = result.action_results!.filter(r => r.type === 'screenshot' && r.screenshot);
    expect(screenshots).toHaveLength(2);
    expect(screenshots[0].screenshot!.length).toBeGreaterThan(0);
    expect(screenshots[1].screenshot!.length).toBeGreaterThan(0);
  }, 30000);

  it('handles action on nonexistent selector without crashing', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/cookie-banner.html`,
      actions: [
        { type: 'click', selector: '.nonexistent-element' },
        { type: 'wait_for', selector: '.cookie-accept' },
      ],
    };

    const result = await fetchPage(input);

    expect(result.action_results).toHaveLength(2);
    expect(result.action_results![0].success).toBe(false);
    expect(result.action_results![0].error).toBeDefined();
    expect(result.action_results![1].success).toBe(true);
    expect(result.markdown).toBeDefined();
  }, 30000);

  it('moves the viewport by the requested distance before reporting success', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/scroll.html`,
      actions: [
        { type: 'scroll', direction: 'down', amount: 500 },
        { type: 'wait_for', selector: 'body[data-offset="500"]' },
      ],
    };

    const result = await fetchPage(input);

    expect(result.action_results).toMatchObject([
      { type: 'scroll', success: true },
      { type: 'wait_for', success: true },
    ]);
  }, 30000);

  it('handles empty actions array identically to no actions', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/load-more.html`,
      include_full_markdown: true,
      render_js: 'always',
      actions: [],
    };

    const result = await fetchPage(input);

    expect(result.action_results).toBeUndefined();
    expect(result.markdown).toContain('Item List');
  }, 30000);

  it('complex multi-step flow: dismiss, type, scroll, screenshot', async () => {
    const input: FetchInput = {
      url: `http://127.0.0.1:${port}/form-page.html`,
      include_full_markdown: true,
      actions: [
        { type: 'wait_for', selector: '#username' },
        { type: 'type', selector: '#username', text: 'admin' },
        { type: 'type', selector: '#password', text: 'pass' },
        { type: 'click', selector: '#submit-btn' },
        { type: 'wait_for', selector: '#result.visible' },
        { type: 'scroll', direction: 'down', amount: 200 },
        { type: 'screenshot' },
      ],
    };

    const result = await fetchPage(input);

    expect(result.action_results).toMatchObject(
      input.actions!.map(({ type }, action_index) => ({ type, action_index, success: true })),
    );
    expect(result.markdown).toContain('admin');
    const screenshotResults = result.action_results!.filter(r => r.type === 'screenshot');
    expect(screenshotResults).toHaveLength(1);
    expect(screenshotResults[0].screenshot).toBeDefined();
  }, 30000);
});
