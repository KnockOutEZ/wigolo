import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const events: string[] = [];

vi.mock('../../../src/fetch/browser-reaper.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/fetch/browser-reaper.js')>();
  return {
    ...real,
    guardBrowser: vi.fn((pid: number, dir: string) => {
      events.push(`guard ${pid} ${basename(dir)}`);
      return () => events.push(`release, profile ${existsSync(dir) ? 'still there' : 'gone'}`);
    }),
    sweepStaleProfilesOnce: vi.fn(async () => {
      events.push('sweep');
      return [];
    }),
  };
});

import { launchInstalledChrome } from '../../../src/fetch/installed-chrome.js';

const opened: Array<() => Promise<void>> = [];

const FAKE_CHROME = resolve(__dirname, '../../helpers/fake-chrome.mjs');

describe('installed Chrome launcher: the browser it starts is tied to the wigolo process', () => {
  let work: string;
  beforeEach(() => {
    events.length = 0;
    work = mkdtempSync(join(tmpdir(), 'cq836-wiring-'));
    mkdirSync(join(work, 'tmp'));
    process.env.FAKE_CHROME_MODE = 'ok';
  });
  afterEach(async () => {
    delete process.env.FAKE_CHROME_MODE;
    // A failed assertion must not leave the stand-in browser running.
    for (const close of opened.splice(0)) await close();
    chmodSync(join(work, 'tmp'), 0o755);
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  });

  // Lifting the guard before the profile is gone would leave a window in
  // which a hard kill strands the folder.
  it('guards Chrome from spawn and lifts the guard once, after its profile is removed', async () => {
    const res = await launchInstalledChrome(
      {},
      {
        locate: async () => '/fake/Google Chrome',
        tmpRoot: join(work, 'tmp'),
        spawn: (_c, args, options) => spawn(process.execPath, [FAKE_CHROME, ...args], options),
      },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    opened.push(res.chrome.close);
    expect(events).toEqual(['sweep', `guard ${res.chrome.pid} ${basename(res.chrome.profileDir)}`]);

    await Promise.all([res.chrome.close(), res.chrome.close()]);

    expect(events.slice(2)).toEqual(['release, profile gone']);
  });

  it('a Chrome that fails to start is released too', async () => {
    process.env.FAKE_CHROME_MODE = 'exit';
    const res = await launchInstalledChrome(
      {},
      {
        locate: async () => '/fake/Google Chrome',
        tmpRoot: join(work, 'tmp'),
        spawn: (_c, args, options) => spawn(process.execPath, [FAKE_CHROME, ...args], options),
      },
    );
    expect(res.ok).toBe(false);
    expect(events.filter((e) => e.startsWith('release'))).toEqual(['release, profile gone']);
  });

  // The guard is the last chance to remove a profile; lifting it after a
  // failed removal would leave the folder behind for good.
  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    'keeps the guard when the profile could not be removed',
    async () => {
      const res = await launchInstalledChrome(
        {},
        {
          locate: async () => '/fake/Google Chrome',
          tmpRoot: join(work, 'tmp'),
          spawn: (_c, args, options) => spawn(process.execPath, [FAKE_CHROME, ...args], options),
        },
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      opened.push(res.chrome.close);
      chmodSync(join(work, 'tmp'), 0o555);

      await res.chrome.close();

      expect(existsSync(res.chrome.profileDir)).toBe(true);
      expect(events.filter((e) => e.startsWith('release'))).toEqual([]);
    },
  );
});
