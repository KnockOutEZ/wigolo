import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  launchInstalledChrome,
  locateInstalledChrome,
  locateInstalledEdge,
  type InstalledChrome,
  type LauncherDeps,
} from '../../../src/fetch/installed-chrome.js';

const FAKE_CHROME = resolve(__dirname, '../../helpers/fake-chrome.mjs');

interface FakeStart {
  pid: number;
  args: string[];
  profile: string | null;
  entriesAtStart: number;
  helperPid: number | null;
}

let work: string;
let tmpRoot: string;
let logFile: string;
let spawnedWith: string[];
let opened: InstalledChrome[];

function deps(locate: () => Promise<string | null> = async () => '/fake/Google Chrome'): Partial<LauncherDeps> {
  return {
    locate,
    tmpRoot,
    spawn: (command, args, options) => {
      // close() on Windows runs the real process-tree kill through this seam.
      if (command === 'taskkill') return nodeSpawn(command, args, options);
      spawnedWith.push(command);
      return nodeSpawn(process.execPath, [FAKE_CHROME, ...args], options);
    },
  };
}

function starts(): FakeStart[] {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as FakeStart);
}

// A process is no longer counted in its process group once it starts to exit,
// and its pid lingers a few ms more until it is reaped. It runs no
// code in that window, so this waits it out.
async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 10));
  return !alive(pid);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function launchOk(args: string[] = []): Promise<InstalledChrome> {
  const res = await launchInstalledChrome({ args }, deps());
  if (!res.ok) throw new Error(`launch failed: ${res.reason} ${res.detail}`);
  opened.push(res.chrome);
  return res.chrome;
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cq835-test-'));
  tmpRoot = join(work, 'tmp');
  mkdirSync(tmpRoot);
  logFile = join(work, 'starts.jsonl');
  process.env.FAKE_CHROME_LOG = logFile;
  process.env.FAKE_CHROME_MODE = 'ok';
  spawnedWith = [];
  opened = [];
});

afterEach(async () => {
  await Promise.all(opened.map((c) => c.close()));
  // Whatever a test did, no stand-in process may outlive it.
  for (const s of starts()) {
    for (const pid of [s.pid, s.helperPid]) {
      if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    }
  }
  delete process.env.FAKE_CHROME_LOG;
  delete process.env.FAKE_CHROME_MODE;
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
});

describe('launchInstalledChrome: isolation from the user\'s own Chrome', () => {
  // Chrome started without its own --user-data-dir hands the command to a
  // Chrome already running on the default profile: the page would open in the
  // user's window, with their cookies. A fresh, empty profile per launch is
  // what makes every launch a separate browser that cannot touch theirs.
  it('starts every launch on a fresh, empty profile of its own', async () => {
    const a = await launchOk();
    const b = await launchOk();
    const c = await launchOk();

    const seen = starts();
    expect(seen).toHaveLength(3);
    const profiles = seen.map((s) => s.profile);
    expect(new Set(profiles).size).toBe(3);
    for (const s of seen) {
      expect(s.profile).not.toBeNull();
      expect(resolve(s.profile as string).startsWith(resolve(tmpRoot))).toBe(true);
      expect(s.entriesAtStart).toBe(0);
      expect(s.args.filter((x) => x.startsWith('--user-data-dir='))).toHaveLength(1);
    }
    expect([a.profileDir, b.profileDir, c.profileDir]).toEqual(profiles);
  });

  // Without these Chrome reads the login keychain ("Chrome Safe Storage") and
  // can raise a system dialog on the user's screen, and it downloads models and
  // lists in the background on every fresh profile.
  it('passes the headless, keychain and no-background-download flags on every launch', async () => {
    await launchOk();
    await launchOk(['--lang=en-US']);

    for (const s of starts()) {
      expect(s.args).toContain('--headless=new');
      expect(s.args).toContain('--use-mock-keychain');
      expect(s.args).toContain('--password-store=basic');
      expect(s.args).toContain('--disable-component-update');
      expect(s.args).toContain('--disable-background-networking');
    }
  });

  // Port 0 lets Chrome pick a free port and write it to DevToolsActivePort,
  // which is how the launcher finds it; the address keeps the debugging port
  // off the network. Without the first-run switches a fresh profile opens the
  // welcome and default-browser prompts.
  it('passes the debugging and first-run switches on every launch', async () => {
    await launchOk();
    await launchOk(['--lang=en-US']);

    for (const s of starts()) {
      expect(s.args).toContain('--remote-debugging-port=0');
      expect(s.args).toContain('--remote-debugging-address=127.0.0.1');
      expect(s.args).toContain('--no-first-run');
      expect(s.args).toContain('--no-default-browser-check');
    }
  });

  it('starts the Chrome it located and reports how to reach it', async () => {
    const chrome = await launchOk();
    expect(spawnedWith).toEqual(['/fake/Google Chrome']);
    expect(chrome.cdpUrl).toBe('http://127.0.0.1:45123');
    expect(chrome.wsEndpoint).toBe('ws://127.0.0.1:45123/devtools/browser/fake-id');
    expect(chrome.pid).toBe(starts()[0].pid);
  });

  // A caller (the read rung, the search lane) may add its own switches, but
  // must not be able to undo the ones that keep Chrome away from the user's
  // profile, keychain and screen.
  it.each([
    ['--user-data-dir=/Users/me/Library/Application Support/Google/Chrome'],
    ['--profile-directory=Default'],
    ['--headless=old'],
    ['--password-store=keychain'],
    ['--remote-debugging-address=0.0.0.0'],
    ['--remote-debugging-port=9222'],
    // A pipe replaces the port, so DevToolsActivePort is never written.
    ['--remote-debugging-pipe'],
    // Would let any web origin drive the browser over the debugging port.
    ['--remote-allow-origins=*'],
    ['--use-mock-keychain'],
    ['--disable-background-networking'],
    ['--no-first-run'],
    ['--no-default-browser-check'],
    ['--disable-component-update'],
    ['--Disable-Component-Update=0'],
    // Pages would load with the renderer sandbox off. Where a browser cannot
    // start with it on, it does not start.
    ['--no-sandbox'],
    ['--disable-setuid-sandbox'],
    ['https://example.com/'],
    ['-user-data-dir=/tmp/x'],
    // A bare `--` ends the switch list, so every safety switch after it would be read as a URL.
    ['--'],
    ['-- '],
    ['--\tlang=en'],
    // On Windows it turns the rest of the command line into one argument.
    ['--single-argument'],
  ])('refuses a caller argument that would undo a safety flag: %s', async (bad) => {
    await expect(launchInstalledChrome({ args: [bad] }, deps())).rejects.toThrow(/not allowed/);
    expect(spawnedWith).toEqual([]);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('checks the switches it starts Chrome with, even if the caller edits its array meanwhile', async () => {
    const args = ['--lang=en-US'];
    const res = await launchInstalledChrome({ args }, {
      ...deps(),
      locate: async () => {
        args.push('--user-data-dir=/Users/me/Library/Application Support/Google/Chrome');
        return '/fake/Google Chrome';
      },
    });
    if (res.ok) opened.push(res.chrome);
    const started = starts()[0].args;
    expect(started.filter((x) => x.startsWith('--user-data-dir='))).toHaveLength(1);
    expect(started).not.toContain('--user-data-dir=/Users/me/Library/Application Support/Google/Chrome');
  });

  it('keeps caller switches, ahead of its own', async () => {
    await launchOk(['--lang=en-US']);
    const args = starts()[0].args;
    expect(args.indexOf('--lang=en-US')).toBeGreaterThanOrEqual(0);
    expect(args.indexOf('--lang=en-US')).toBeLessThan(args.indexOf('--use-mock-keychain'));
    expect(args[args.length - 1]).toBe('about:blank');
  });
});

describe('launchInstalledChrome: Chrome not installed', () => {
  // The caller falls back at once; a missing Chrome must never cost a
  // download, a profile on disk or a stalled search.
  it('returns "not installed" at once, without a profile or a process', async () => {
    const t0 = performance.now();
    const res = await launchInstalledChrome({}, deps(async () => null));
    const ms = performance.now() - t0;

    expect(res).toEqual({ ok: false, reason: 'not-installed', detail: expect.any(String) });
    expect(ms).toBeLessThan(50);
    expect(spawnedWith).toEqual([]);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });
});

describe('launchInstalledChrome: teardown', () => {
  it('close ends the process and removes the profile, and is safe to call twice', async () => {
    const chrome = await launchOk();
    expect(alive(chrome.pid)).toBe(true);
    expect(existsSync(chrome.profileDir)).toBe(true);

    await Promise.all([chrome.close(), chrome.close()]);
    await chrome.close();

    expect(await gone(chrome.pid)).toBe(true);
    expect(existsSync(chrome.profileDir)).toBe(false);
  });

  // Chrome's renderer, GPU and network processes keep running for tens of ms
  // after the main process exits, and write into the profile as they shut
  // down. Removing the profile before they are gone leaves it behind, empty.
  it('close waits for Chrome\'s helper processes before it removes the profile', async () => {
    process.env.FAKE_CHROME_MODE = 'helper';
    const chrome = await launchOk();
    const helper = starts()[0].helperPid as number;
    expect(alive(helper)).toBe(true);

    await chrome.close();

    expect(await gone(chrome.pid)).toBe(true);
    expect(await gone(helper)).toBe(true);
    if (process.platform !== 'win32') {
      // The helper is asked to stop like Chrome asks it, not shot after a timeout.
      expect(readFileSync(`${logFile}.term`, 'utf8').trim()).toBe(String(helper));
    }
    expect(existsSync(chrome.profileDir)).toBe(false);
    await new Promise((r) => setTimeout(r, 500));
    expect(existsSync(chrome.profileDir)).toBe(false);
  });

  it('close kills a helper process that ignores SIGTERM, then removes the profile', async () => {
    process.env.FAKE_CHROME_MODE = 'stubborn-helper';
    const chrome = await launchOk();
    const helper = starts()[0].helperPid as number;

    await chrome.close();

    expect(await gone(helper)).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(existsSync(chrome.profileDir)).toBe(false);
  });

  it('close kills a Chrome that ignores SIGTERM', async () => {
    process.env.FAKE_CHROME_MODE = 'stubborn';
    const chrome = await launchOk();

    await chrome.close();

    expect(await gone(chrome.pid)).toBe(true);
    expect(existsSync(chrome.profileDir)).toBe(false);
  });

  // Once Chrome and its group are gone, the group's id can be handed to some
  // other process. A late close() must not signal it.
  it('close after Chrome ended on its own signals no process, and removes the profile', async () => {
    const chrome = await launchOk();
    process.kill(chrome.pid, 'SIGKILL');
    expect(await gone(chrome.pid)).toBe(true);

    const kill = vi.spyOn(process, 'kill');
    try {
      await chrome.close();
      expect(kill.mock.calls.filter(([, sig]) => sig !== 0)).toEqual([]);
    } finally {
      kill.mockRestore();
    }
    expect(existsSync(chrome.profileDir)).toBe(false);
  });

  // When Chrome's main process dies on its own, its renderers can stay alive in
  // its process group for many seconds (seen on real Chrome: 3 renderers for
  // over 20 s). A group that still has members cannot have been handed to
  // another process, so ending it is safe, and leaving it is a leak.
  it.skipIf(process.platform === 'win32')(
    'close after the main process died kills a helper still left in its group, then removes the profile',
    async () => {
      process.env.FAKE_CHROME_MODE = 'orphan-helper';
      const chrome = await launchOk();
      const helper = starts()[0].helperPid as number;
      expect(await gone(chrome.pid)).toBe(true);
      expect(alive(helper)).toBe(true);

      await chrome.close();

      expect(await gone(helper)).toBe(true);
      await new Promise((r) => setTimeout(r, 300));
      expect(existsSync(chrome.profileDir)).toBe(false);
    },
  );

  // Windows has no process groups, so close() runs the system's process-tree
  // kill. If that tool hangs, close() must still finish: callers await it in
  // their own teardown.
  it('close finishes even when the Windows process-tree kill hangs', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const treeKills: Array<{ args: string[]; killed: boolean }> = [];
    try {
      const res = await launchInstalledChrome({}, {
        ...deps(),
        spawn: (command, args, options) => {
          if (command === 'taskkill') {
            const stuck = new EventEmitter() as EventEmitter & { kill: () => boolean };
            const entry = { args, killed: false };
            stuck.kill = () => {
              entry.killed = true;
              return true;
            };
            treeKills.push(entry);
            return stuck as unknown as ReturnType<LauncherDeps['spawn']>;
          }
          spawnedWith.push(command);
          return nodeSpawn(process.execPath, [FAKE_CHROME, ...args], options);
        },
      });
      if (!res.ok) throw new Error(`launch failed: ${res.detail}`);
      const t0 = Date.now();
      await res.chrome.close();
      expect(Date.now() - t0).toBeLessThan(8_000);
      expect(treeKills).toHaveLength(1);
      expect(treeKills[0].args).toEqual(['/pid', String(res.chrome.pid), '/T', '/F']);
      expect(treeKills[0].killed).toBe(true);
      expect(await gone(res.chrome.pid)).toBe(true);
      expect(existsSync(res.chrome.profileDir)).toBe(false);
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  }, 15_000);

  it('a Chrome that exits during start is reported and leaves no profile behind', async () => {
    process.env.FAKE_CHROME_MODE = 'exit';
    const res = await launchInstalledChrome({}, deps());
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(res.ok ? '' : res.detail).toMatch(/exited/);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  // The caller needs to know which installed browser failed before fallback.
  it('names Edge when it exits during start', async () => {
    process.env.FAKE_CHROME_MODE = 'exit';
    const res = await launchInstalledChrome({ browserName: 'Edge' }, deps());
    expect(res.ok ? '' : res.detail).toContain('Edge exited during start');
  });

  it('a Chrome that never opens its debugging port is killed after the timeout', async () => {
    process.env.FAKE_CHROME_MODE = 'hang';
    const t0 = Date.now();
    const res = await launchInstalledChrome({ timeoutMs: 600 }, deps());
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(res.ok ? '' : res.detail).toMatch(/timed out/);
    const pid = starts()[0].pid;
    expect(await gone(pid)).toBe(true);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('an abort during start kills the process and removes the profile', async () => {
    process.env.FAKE_CHROME_MODE = 'hang';
    const ctl = new AbortController();
    const pending = launchInstalledChrome({ signal: ctl.signal, timeoutMs: 10_000 }, deps());
    setTimeout(() => ctl.abort(), 300);
    const res = await pending;
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(res.ok ? '' : res.detail).toMatch(/aborted/);
    expect(await gone(starts()[0].pid)).toBe(true);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('an abort that lands while the profile is being made is not missed', async () => {
    const ctl = new AbortController();
    const res = await launchInstalledChrome({ signal: ctl.signal, timeoutMs: 5_000 }, {
      ...deps(),
      spawn: (command, args, options) => {
        if (command === 'taskkill') return nodeSpawn(command, args, options);
        ctl.abort();
        spawnedWith.push(command);
        return nodeSpawn(process.execPath, [FAKE_CHROME, ...args], options);
      },
    });
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(res.ok ? '' : res.detail).toMatch(/aborted/);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  // The signal is checked once the profile folder exists, so an abort at any
  // point before that (here: after Chrome is found) lands on the same check.
  it('an abort before the profile folder is made starts nothing and leaves no profile', async () => {
    const ctl = new AbortController();
    const res = await launchInstalledChrome({ signal: ctl.signal }, {
      ...deps(),
      locate: async () => {
        ctl.abort();
        return '/fake/Google Chrome';
      },
    });
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(res.ok ? '' : res.detail).toMatch(/aborted/);
    expect(spawnedWith).toEqual([]);
    expect(starts()).toEqual([]);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('an already-aborted signal starts nothing', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const res = await launchInstalledChrome({ signal: ctl.signal }, deps());
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(spawnedWith).toEqual([]);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('a spawn that throws is reported and leaves no profile behind', async () => {
    const res = await launchInstalledChrome({}, {
      locate: async () => '/fake/Google Chrome',
      tmpRoot,
      spawn: () => {
        throw new Error('spawn EINVAL');
      },
    });
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(res.ok ? '' : res.detail).toMatch(/EINVAL/);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('a binary that cannot be started is reported, not thrown', async () => {
    const res = await launchInstalledChrome({}, {
      locate: async () => join(work, 'no-such-chrome'),
      tmpRoot,
    });
    expect(res).toMatchObject({ ok: false, reason: 'launch-failed' });
    expect(readdirSync(tmpRoot)).toEqual([]);
  });
});

describe('locateInstalledChrome', () => {
  function plist(id: string, exe: string): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key>
  <string>${exe}</string>
  <key>CFBundleIdentifier</key>
  <string>${id}</string>
</dict></plist>`;
  }

  function app(dir: string, name: string, id: string, exe: string, withBinary = true): string {
    const root = join(dir, name);
    mkdirSync(join(root, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(root, 'Contents', 'Info.plist'), plist(id, exe));
    const bin = join(root, 'Contents', 'MacOS', exe);
    if (withBinary) writeFileSync(bin, '');
    return bin;
  }

  // A user may keep Chrome renamed or outside the standard path; its app ID
  // still says what it is.
  it('finds Chrome by its app ID when it is not at a fixed path', async () => {
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    app(apps, 'Notes.app', 'com.apple.Notes', 'Notes');
    const bin = app(apps, 'Work Chrome.app', 'com.google.Chrome', 'Google Chrome');
    expect(await locateInstalledChrome({ fixedPaths: [join(work, 'nope')], appDirs: [apps] })).toBe(bin);
  });

  // The spike measured Google Chrome itself; other channels and other
  // Chromium browsers have not been checked, so they are not picked up.
  it('ignores apps whose ID only starts like Chrome\'s', async () => {
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    app(apps, 'Google Chrome Beta.app', 'com.google.Chrome.beta', 'Google Chrome Beta');
    app(apps, 'Chrome Helper.app', 'com.google.Chrome.helper', 'Google Chrome Helper');
    expect(await locateInstalledChrome({ fixedPaths: [], appDirs: [apps] })).toBeNull();
  });

  it('skips a bundle with the right ID but no program inside', async () => {
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    app(apps, 'Broken Chrome.app', 'com.google.Chrome', 'Google Chrome', false);
    expect(await locateInstalledChrome({ fixedPaths: [], appDirs: [apps] })).toBeNull();
  });

  // The program name comes from a file on disk; it must not lead out of the bundle.
  it('refuses a program name that leaves the bundle', async () => {
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    app(apps, 'Odd.app', 'com.google.Chrome', 'Google Chrome');
    writeFileSync(join(apps, 'Odd.app', 'Contents', 'Info.plist'), plist('com.google.Chrome', '../../../escape'));
    writeFileSync(join(apps, 'escape'), '');
    expect(await locateInstalledChrome({ fixedPaths: [], appDirs: [apps] })).toBeNull();
  });

  it('prefers a fixed install path', async () => {
    const fixed = join(work, 'chrome-bin');
    writeFileSync(fixed, '');
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    app(apps, 'Other Chrome.app', 'com.google.Chrome', 'Google Chrome');
    expect(await locateInstalledChrome({ fixedPaths: [fixed], appDirs: [apps] })).toBe(fixed);
  });

  it('does not take a directory at a fixed path for the program', async () => {
    const dir = join(work, 'chrome-dir');
    mkdirSync(dir);
    expect(await locateInstalledChrome({ fixedPaths: [dir], appDirs: [] })).toBeNull();
  });

  // Every app's Info.plist is read; an oversized one must not be pulled
  // into memory whole.
  it('does not read an oversized Info.plist', async () => {
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    const bin = app(apps, 'Huge.app', 'com.google.Chrome', 'Google Chrome');
    const plistPath = join(apps, 'Huge.app', 'Contents', 'Info.plist');
    writeFileSync(plistPath, plist('com.google.Chrome', 'Google Chrome') + ' '.repeat(512 * 1024));
    expect(existsSync(bin)).toBe(true);
    expect(await locateInstalledChrome({ fixedPaths: [], appDirs: [apps] })).toBeNull();
  });

  it('answers "none" quickly when nothing is installed', async () => {
    const t0 = performance.now();
    const found = await locateInstalledChrome({
      fixedPaths: [join(work, 'a'), join(work, 'b')],
      appDirs: [join(work, 'missing-apps')],
    });
    expect(found).toBeNull();
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

// The search lane prefers Edge: from datacenter addresses Bing answers it and
// refuses Chrome. Found the same way as Chrome, by its own app ID on macOS.
describe('locateInstalledEdge', () => {
  function edgeApp(dir: string, name: string, id: string): string {
    const root = join(dir, name);
    mkdirSync(join(root, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(
      join(root, 'Contents', 'Info.plist'),
      `<plist><dict><key>CFBundleExecutable</key><string>Microsoft Edge</string><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`,
    );
    const bin = join(root, 'Contents', 'MacOS', 'Microsoft Edge');
    writeFileSync(bin, '');
    return bin;
  }

  it('finds Edge at a fixed install path', async () => {
    const fixed = join(work, 'msedge');
    writeFileSync(fixed, '');
    expect(await locateInstalledEdge({ fixedPaths: [join(work, 'nope'), fixed], appDirs: [] })).toBe(fixed);
  });

  it('finds Edge by its app ID, and does not take Chrome for it', async () => {
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    edgeApp(apps, 'A Chrome.app', 'com.google.Chrome');
    const bin = edgeApp(apps, 'Work Edge.app', 'com.microsoft.edgemac');
    expect(await locateInstalledEdge({ fixedPaths: [], appDirs: [apps] })).toBe(bin);
    expect(await locateInstalledChrome({ fixedPaths: [], appDirs: [apps] })).toBe(join(apps, 'A Chrome.app', 'Contents', 'MacOS', 'Microsoft Edge'));
  });

  it('ignores Edge preview channels, which were not measured', async () => {
    const apps = join(work, 'Applications');
    mkdirSync(apps);
    edgeApp(apps, 'Microsoft Edge Beta.app', 'com.microsoft.edgemac.Beta');
    expect(await locateInstalledEdge({ fixedPaths: [], appDirs: [apps] })).toBeNull();
  });
});
