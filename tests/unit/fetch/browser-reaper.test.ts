import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { launchInstalledChrome } from '../../../src/fetch/installed-chrome.js';
import { sweepStaleProfiles, sweepStaleProfilesOnce } from '../../../src/fetch/browser-reaper.js';

const FAKE_CHROME = resolve(__dirname, '../../helpers/fake-chrome.mjs');
const OWNER = resolve(__dirname, '../../helpers/browser-owner.ts');
const HOUR = 60 * 60 * 1000;

let work: string;
let tmpRoot: string;
let logFile: string;
const started: ChildProcess[] = [];
const extraPids: number[] = [];

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
}

/** Starts a stand-in wigolo process and returns the first line it prints. */
async function owner<T>(
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; detached?: boolean } = {},
): Promise<{ proc: ChildProcess; out: T }> {
  const proc = spawn(process.execPath, ['--import', 'tsx', OWNER, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FAKE_CHROME_LOG: logFile, ...opts.env },
    detached: opts.detached ?? false,
  });
  started.push(proc);
  let stdout = '';
  let stderr = '';
  proc.stderr!.on('data', (d: Buffer) => (stderr += d.toString()));
  const line = await new Promise<string>((res, rej) => {
    proc.stdout!.on('data', (d: Buffer) => {
      stdout += d.toString();
      const nl = stdout.indexOf('\n');
      if (nl >= 0) res(stdout.slice(0, nl));
    });
    proc.once('exit', (code) => rej(new Error(`owner exited ${code}: ${stderr}`)));
    setTimeout(() => rej(new Error(`owner printed nothing: ${stderr}`)), 20_000);
  });
  return { proc, out: JSON.parse(line) as T };
}

function fakeStarts(): Array<{ pid: number; helperPid: number | null }> {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/** A stand-in browser process whose command line names `dir` as its profile. */
function fakeBrowser(dir: string): number {
  const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)', '--', `--user-data-dir=${dir}`], {
    stdio: 'ignore',
  });
  extraPids.push(p.pid as number);
  return p.pid as number;
}

/** A pid that belonged to a process which has since exited. */
async function deadPid(): Promise<number> {
  const p = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise((r) => p.once('exit', r));
  return p.pid as number;
}

function makeDir(name: string, ageMs = 0): string {
  const dir = join(tmpRoot, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'Cookies'), 'x');
  if (ageMs > 0) {
    const t = (Date.now() - ageMs) / 1000;
    utimesSync(dir, t, t);
  }
  return dir;
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cq836-test-'));
  tmpRoot = join(work, 'tmp');
  mkdirSync(tmpRoot);
  logFile = join(work, 'starts.jsonl');
});

afterEach(() => {
  for (const p of started.splice(0)) if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
  // Whatever a test did, no stand-in process may outlive it.
  for (const s of fakeStarts()) {
    for (const pid of [s.pid, s.helperPid]) if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
  }
  for (const pid of extraPids.splice(0)) if (alive(pid)) process.kill(pid, 'SIGKILL');
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
});

describe('browser reaper: a hard kill of wigolo leaves no browser behind', () => {
  // The guard exists for this case: SIGKILL runs no exit handler in wigolo,
  // so only a process outside it can end the browser and remove the profile.
  it.each(['helper', 'anon-helper'])(
    'ends the browser and its helper processes, and removes the profile, within 5 s (%s)',
    async (mode) => {
      process.env.FAKE_CHROME_MODE = mode;
      try {
        const { proc, out } = await owner<{
          pid: number;
          profileDir: string;
          reaper: number;
        }>(['launch', tmpRoot, FAKE_CHROME]);
        const helper = fakeStarts()[0].helperPid as number;
        expect(alive(out.pid)).toBe(true);
        expect(alive(helper)).toBe(true);
        expect(existsSync(out.profileDir)).toBe(true);

        proc.kill('SIGKILL');

        const clean = await waitFor(() => !alive(out.pid) && !alive(helper) && !existsSync(out.profileDir), 5_000);
        expect({
          browser: alive(out.pid),
          helper: alive(helper),
          profile: existsSync(out.profileDir),
        }).toEqual({
          browser: false,
          helper: false,
          profile: false,
        });
        expect(clean).toBe(true);
        // The reaper does its work and goes; it does not linger either.
        expect(await waitFor(() => !alive(out.reaper), 5_000)).toBe(true);
      } finally {
        delete process.env.FAKE_CHROME_MODE;
      }
    },
    30_000,
  );

  // A process id is reused once its process is gone. The reaper must only
  // ever end a process that runs on the profile it was given.
  // The stand-in leads its own process group, as a reused pid may: the group
  // kill must still spare it, since nothing in its group runs on the profile.
  it('leaves alone a process that does not run on the guarded profile', async () => {
    const plain = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], {
      stdio: 'ignore',
      detached: true,
    });
    extraPids.push(plain.pid as number);
    const dir = makeDir(`wigolo-installed-chrome-${plain.pid}-abcdef`);
    // Same text, longer path: a different profile.
    const neighbour = fakeBrowser(`${dir}2`);

    const { proc, out } = await owner<{ reaper: number }>(['guard', String(plain.pid), dir]);
    proc.kill('SIGKILL');

    expect(await waitFor(() => !alive(out.reaper), 5_000)).toBe(true);
    expect(alive(plain.pid as number)).toBe(true);
    expect(alive(neighbour)).toBe(true);
    // The folder is a wigolo profile, so it still goes.
    expect(existsSync(dir)).toBe(false);
  }, 30_000);

  it('never removes a folder that is not a wigolo temporary profile', async () => {
    const dir = join(tmpRoot, 'Default');
    mkdirSync(dir);
    const victim = fakeBrowser(dir);
    const { proc, out } = await owner<{ reaper: number }>(['guard', String(victim), dir]);
    proc.kill('SIGKILL');

    expect(await waitFor(() => !alive(out.reaper), 5_000)).toBe(true);
    expect(existsSync(dir)).toBe(true);
    expect(alive(victim)).toBe(true);
  }, 30_000);

  it('stops the reaper once no browser is left to guard, so none lingers', async () => {
    const { out } = await owner<{
      during: number | null;
      after: number | null;
    }>(['launch-close', tmpRoot, FAKE_CHROME]);
    expect(out.during).toBeGreaterThan(0);
    expect(out.after).toBeNull();
    expect(await waitFor(() => !alive(out.during as number), 5_000)).toBe(true);
  }, 30_000);

  // A one-shot CLI call must still exit on its own; the guard holds no
  // reference that keeps it running, and a plain exit ends the browser too.
  it('does not keep wigolo running, and a normal exit also ends the browser', async () => {
    const dir = makeDir(`wigolo-installed-chrome-${process.pid}-Ab12Cd`);
    const browser = fakeBrowser(dir);
    const { proc, out } = await owner<{ reaper: number }>(['guard-exit', String(browser), dir]);

    expect(await waitFor(() => proc.exitCode !== null, 10_000)).toBe(true);
    expect(await waitFor(() => !alive(browser) && !existsSync(dir), 5_000)).toBe(true);
    expect(await waitFor(() => !alive(out.reaper), 5_000)).toBe(true);
  }, 30_000);

  // Ctrl-C or a closed terminal signals wigolo's whole process group. The
  // reaper sits outside it, so it is still there to do its work.
  it.runIf(process.platform !== 'win32')(
    "a kill of wigolo's whole process group still ends the browser",
    async () => {
      const dir = makeDir(`wigolo-installed-chrome-${process.pid}-Zz12Yy`);
      const browser = fakeBrowser(dir);
      const { proc, out } = await owner<{ reaper: number }>(['guard', String(browser), dir], { detached: true });
      expect(alive(out.reaper)).toBe(true);

      process.kill(-(proc.pid as number), 'SIGKILL');

      expect(await waitFor(() => !alive(browser) && !existsSync(dir), 5_000)).toBe(true);
    },
    30_000,
  );

  it.runIf(process.platform !== 'win32')(
    "does not hand wigolo's API token to the reaper, and runs it as plain Node in the packaged binary",
    async () => {
      const dir = makeDir(`wigolo-installed-chrome-${process.pid}-Tt12Kk`);
      const browser = fakeBrowser(dir);
      const { out } = await owner<{ reaper: number }>(['guard', String(browser), dir], {
        env: { WIGOLO_API_TOKEN: 'cq836-secret-token' },
      });
      const env =
        process.platform === 'linux'
          ? readFileSync(`/proc/${out.reaper}/environ`, 'utf8')
          : execFileSync('ps', ['eww', '-o', 'command=', '-p', String(out.reaper)], { encoding: 'utf8' });
      expect(env).toContain('PATH=');
      expect(env).not.toContain('cq836-secret-token');
      // Without this the packaged binary starts wigolo again instead of the reaper.
      expect(env).toContain('PKG_EXECPATH=PKG_INVOKE_NODEJS');
    },
    30_000,
  );
});

describe('stale profile sweep: folders left by a crash are removed on the next start', () => {
  it('the next browser start removes the profile of a wigolo process that died', async () => {
    const stale = makeDir(`wigolo-installed-chrome-${await deadPid()}-Ab12Cd`);
    process.env.FAKE_CHROME_LOG = logFile;
    process.env.FAKE_CHROME_MODE = 'ok';
    try {
      const res = await launchInstalledChrome(
        {},
        {
          locate: async () => '/fake/Google Chrome',
          tmpRoot,
          spawn: (_c, args, options) => spawn(process.execPath, [FAKE_CHROME, ...args], options),
        },
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      await sweepStaleProfilesOnce(tmpRoot);
      expect(existsSync(stale)).toBe(false);
      // The profile just made is this process's own, and stays.
      expect(basename(res.chrome.profileDir)).toMatch(new RegExp(`^wigolo-installed-chrome-${process.pid}-`));
      expect(existsSync(res.chrome.profileDir)).toBe(true);
      await res.chrome.close();
    } finally {
      delete process.env.FAKE_CHROME_LOG;
      delete process.env.FAKE_CHROME_MODE;
    }
  });

  it('keeps a profile whose wigolo process is still running, however old', async () => {
    const live = makeDir(`wigolo-installed-chrome-${process.pid}-Ab12Cd`, 48 * HOUR);
    expect(await sweepStaleProfiles(tmpRoot)).toEqual([]);
    expect(existsSync(live)).toBe(true);
  });

  // Process 1 always runs and belongs to the system: signalling it is refused
  // (EPERM), which still means its owner is alive.
  it.runIf(process.platform !== 'win32')('keeps a profile whose owner runs as another user', async () => {
    const other = makeDir('wigolo-installed-chrome-1-Ab12Cd', 48 * HOUR);
    expect(await sweepStaleProfiles(tmpRoot)).toEqual([]);
    expect(existsSync(other)).toBe(true);
  });

  it('removes every profile of a dead process, and one with no live owner', async () => {
    const pid = await deadPid();
    const a = makeDir(`wigolo-installed-chrome-${pid}-aaaaaa`);
    const b = makeDir(`wigolo-installed-chrome-${pid}-bbbbbb`);
    const noOwner = makeDir('wigolo-installed-chrome-0-cccccc');
    expect((await sweepStaleProfiles(tmpRoot)).sort()).toEqual([b, noOwner, a].sort());
  });

  // Folders from releases that did not name their owner, and the copies the
  // sign-in import path made, carry no process id: age is the only signal.
  it('removes an owner-less profile or sign-in copy only once it is an hour old', async () => {
    const oldCopy = makeDir('wigolo-chrome-Xy12Zw', HOUR + 60_000);
    const oldLaunch = makeDir('wigolo-installed-chrome-Qq9Rr8', 2 * HOUR);
    const oldDirect = makeDir('wigolo-cdp-direct-Pp7Oo6', 2 * HOUR);
    const freshCopy = makeDir('wigolo-chrome-Ab12Cd', 30 * 60_000);

    const removed = await sweepStaleProfiles(tmpRoot);

    expect(removed.sort()).toEqual([oldCopy, oldDirect, oldLaunch].sort());
    expect(existsSync(freshCopy)).toBe(true);
  });

  it('leaves other wigolo and unrelated temporary folders alone', async () => {
    const keep = [
      makeDir('wigolo-dl-Ab12Cd', 48 * HOUR),
      makeDir('wigolo-doctor-Ab12Cd', 48 * HOUR),
      makeDir('playwright_chromiumdev_profile-Ab12Cd', 48 * HOUR),
      makeDir('wigolo-chrome-profile-backup', 48 * HOUR),
    ];
    expect(await sweepStaleProfiles(tmpRoot)).toEqual([]);
    for (const dir of keep) expect(existsSync(dir)).toBe(true);
  });

  it('does not follow a link that looks like a profile', async () => {
    const target = join(work, 'precious');
    mkdirSync(target);
    writeFileSync(join(target, 'keep'), 'x');
    const link = join(tmpRoot, `wigolo-installed-chrome-${await deadPid()}-Ab12Cd`);
    symlinkSync(target, link, 'junction');

    await sweepStaleProfiles(tmpRoot);

    expect(existsSync(join(target, 'keep'))).toBe(true);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  });

  // Each browser start asks for a sweep; the folder is read once per process.
  it('sweeps a folder once per process', async () => {
    const pid = await deadPid();
    const first = makeDir(`wigolo-installed-chrome-${pid}-aaaaaa`);
    expect(await sweepStaleProfilesOnce(tmpRoot)).toEqual([first]);
    const second = makeDir(`wigolo-installed-chrome-${pid}-bbbbbb`);
    expect(await sweepStaleProfilesOnce(tmpRoot)).toEqual([first]);
    expect(existsSync(second)).toBe(true);
  });

  it('a missing temp folder sweeps nothing and does not throw', async () => {
    expect(await sweepStaleProfiles(join(work, 'absent'))).toEqual([]);
  });
});
