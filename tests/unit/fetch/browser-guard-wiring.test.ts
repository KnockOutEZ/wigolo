import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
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

import {
  cdpDirectFetch,
  _setCdpDirectFetchDepsForTests,
  _setProcessKillForTests,
  type CdpDirectFetchDeps,
} from '../../../src/fetch/cdp-direct.js';
import { resetConfig } from '../../../src/config.js';
import { launchInstalledChrome } from '../../../src/fetch/installed-chrome.js';

const FAKE_CHROME = resolve(__dirname, '../../helpers/fake-chrome.mjs');

class FakeChild extends EventEmitter {
  pid = 4242;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  kill(signal?: NodeJS.Signals | number): boolean {
    events.push('kill');
    setImmediate(() => this.emit('exit', 0, signal ?? null));
    return true;
  }
}

function deps(): CdpDirectFetchDeps {
  return {
    resolveChrome: () => '/usr/bin/google-chrome',
    spawn: (() => {
      events.push('spawn');
      return new FakeChild();
    }) as unknown as CdpDirectFetchDeps['spawn'],
    // Never reachable: the rung gives up and tears down.
    isReachable: async () => false,
    mkdtemp: async (prefix: string) => `${prefix}Ab12Cd`,
    rm: async () => {
      events.push('rm');
    },
    connectTransport: async () => null,
  };
}

describe('cdp-direct rung: the browser it starts is tied to the wigolo process', () => {
  beforeEach(() => {
    resetConfig();
    events.length = 0;
    _setProcessKillForTests(() => {
      throw new Error('ESRCH');
    });
    _setCdpDirectFetchDepsForTests(deps());
  });
  afterEach(() => {
    _setCdpDirectFetchDepsForTests(undefined);
    _setProcessKillForTests(undefined);
    resetConfig();
  });

  // A hard kill between spawn and teardown would otherwise leave Chrome
  // running with no parent. The guard must cover that whole window, and is
  // lifted only once the profile is gone.
  it('guards the browser from spawn until its profile is removed, on a profile named for this process', async () => {
    expect(await cdpDirectFetch('https://example.com', { timeoutMs: 300 })).toBeNull();

    const guard = events.find((e) => e.startsWith('guard '));
    expect(guard).toBe(`guard 4242 wigolo-cdp-direct-${process.pid}-Ab12Cd`);
    expect(events.indexOf(guard as string)).toBe(events.indexOf('spawn') + 1);
    expect(events.slice(-3)).toEqual(['kill', 'rm', 'release, profile gone']);
    expect(events.filter((e) => e.startsWith('release'))).toHaveLength(1);
  });

  it('clears profiles left by an earlier crash before it starts a browser', async () => {
    await cdpDirectFetch('https://example.com', { timeoutMs: 300 });
    expect(events.indexOf('sweep')).toBeGreaterThanOrEqual(0);
    expect(events.indexOf('sweep')).toBeLessThan(events.indexOf('spawn'));
  });
});

describe('installed Chrome launcher: the browser it starts is tied to the wigolo process', () => {
  let work: string;
  beforeEach(() => {
    events.length = 0;
    work = mkdtempSync(join(tmpdir(), 'cq836-wiring-'));
    mkdirSync(join(work, 'tmp'));
    process.env.FAKE_CHROME_MODE = 'ok';
  });
  afterEach(() => {
    delete process.env.FAKE_CHROME_MODE;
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
});
