import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { LaunchOptions } from '../../../src/fetch/installed-chrome.js';

const FAKE_CHROME = resolve(__dirname, '../../helpers/fake-chrome.mjs');

// The rung must start Chrome through the shared launcher, never on its own.
// Only the program the launcher starts is swapped, for a stand-in that records
// its command line; everything else is the real launcher.
const launcherCalls: LaunchOptions[] = [];
let tmpRoot = '';
vi.mock('../../../src/fetch/installed-chrome.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/fetch/installed-chrome.js')>();
  return {
    ...real,
    launchInstalledChrome: vi.fn((opts: LaunchOptions) => {
      launcherCalls.push(opts);
      return real.launchInstalledChrome(opts, {
        locate: async () => '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        tmpRoot,
        // close() on Windows runs the real process-tree kill through this seam.
        spawn: (command, args, options) =>
          command === 'taskkill'
            ? nodeSpawn(command, args, options)
            : nodeSpawn(process.execPath, [FAKE_CHROME, ...args], options),
      });
    }),
  };
});

const { cdpDirectFetch, _setCdpDirectFetchDepsForTests } = await import('../../../src/fetch/cdp-direct.js');
const { resetConfig } = await import('../../../src/config.js');
type CdpTransport = import('../../../src/fetch/cdp-direct.js').CdpTransport;

const PAGE =
  '<html><head><title>Article</title></head><body><h1>Article</h1>' +
  '<p>An ordinary article paragraph with enough real words to read as content. </p>'.repeat(10) +
  '</body></html>';

// Every switch that puts a Chrome window on the screen, or keeps one there.
const WINDOW_SWITCHES = /^--(start-minimized|start-maximized|start-fullscreen|window-position|new-window|app|kiosk)(=|$)/;

let work: string;
let logFile: string;
let sent: string[];
const savedEnv = { ...process.env };

function transport(): CdpTransport {
  return {
    send: async (method, params) => {
      sent.push(method);
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 };
      if (method === 'Page.navigate') return { frameId: 'F' };
      if (method === 'Browser.getVersion') {
        return { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 HeadlessChrome/158.0.8127.91 Safari/537.36' };
      }
      if (method === 'Runtime.evaluate') {
        const expr = String(params?.expression ?? '');
        return { result: { type: 'string', value: expr.includes('location') ? '' : PAGE } };
      }
      return {};
    },
    close: async () => {},
  };
}

function started(): Array<{ pid: number; args: string[]; profile: string }> {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cq837-test-'));
  tmpRoot = join(work, 'tmp');
  mkdirSync(tmpRoot);
  logFile = join(work, 'starts.jsonl');
  process.env.FAKE_CHROME_LOG = logFile;
  process.env.FAKE_CHROME_MODE = 'ok';
  launcherCalls.length = 0;
  sent = [];
  _setCdpDirectFetchDepsForTests({ connectTransport: async () => transport() });
});

afterEach(() => {
  for (const s of started()) if (alive(s.pid)) process.kill(s.pid, 'SIGKILL');
  _setCdpDirectFetchDepsForTests(undefined);
  process.env = { ...savedEnv };
  resetConfig();
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
});

const lookup = ((_h: string, _o: unknown, cb: (e: null, a: Array<{ address: string; family: number }>) => void) =>
  cb(null, [{ address: '93.184.216.34', family: 4 }])) as never;

describe('raw-protocol rung: never a window, always the shared launcher', () => {
  // Core runs as an MCP server, CLI or daemon. A Chrome window, even a
  // minimised one, lands on the user's screen and Dock. The rung used to start
  // Chrome headful whenever a display existed; the settings that asked for the
  // strongest posture (hardcore mode, a headful browser) must not bring that back.
  it.each([
    ['default, with a display', { WIGOLO_BROWSER_CHANNEL: 'chrome', DISPLAY: ':0' }],
    ['headful browser asked for', { WIGOLO_BROWSER_CHANNEL: 'chrome', WIGOLO_BROWSER_HEADFUL: '1', DISPLAY: ':0' }],
    ['hardcore mode', { WIGOLO_HARDCORE: 'on', DISPLAY: ':0' }],
  ])('starts Chrome headless with no window switch: %s', async (_label, env) => {
    Object.assign(process.env, env);
    resetConfig();

    const result = await cdpDirectFetch('https://example.com/', { lookup });

    expect(result?.html).toContain('ordinary article');
    expect(launcherCalls).toHaveLength(1);
    const [chrome] = started();
    expect(chrome.args.filter((a) => a.startsWith('--headless'))).toEqual(['--headless=new']);
    expect(chrome.args.filter((a) => WINDOW_SWITCHES.test(a))).toEqual([]);
    expect(sent).not.toContain('Browser.setWindowBounds');
  });

  it('starts Chrome on the launcher\'s fresh profile, with its keychain switches, and closes both', async () => {
    process.env.WIGOLO_BROWSER_CHANNEL = 'chrome';
    resetConfig();

    await cdpDirectFetch('https://example.com/', { lookup });

    const [chrome] = started();
    expect(chrome.profile.startsWith(tmpRoot)).toBe(true);
    expect(chrome.args.filter((a) => a.startsWith('--user-data-dir='))).toHaveLength(1);
    expect(chrome.args).toContain('--use-mock-keychain');
    expect(chrome.args).toContain('--password-store=basic');
    expect(chrome.args).toContain('--accept-lang=en-US,en;q=0.9');
    for (let i = 0; i < 50 && alive(chrome.pid); i++) await new Promise((r) => setTimeout(r, 10));
    expect(alive(chrome.pid)).toBe(false);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });
});
