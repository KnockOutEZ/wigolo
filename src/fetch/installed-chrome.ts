import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtemp, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createLogger } from '../logger.js';
import { guardBrowser, ownedProfilePrefix, sweepStaleProfilesOnce } from './browser-reaper.js';
import { sanitizedChildEnv } from '../util/child-env.js';

const log = createLogger('fetch');

/**
 * One launcher for the Chrome already installed on this machine, shared by the
 * page-read rung and the search lane. It only ever starts Chrome headless, on a
 * fresh temporary profile, away from the system keychain and with background
 * downloads off. It never downloads a browser: no Chrome means "not installed".
 */

const CHROME_APP_ID = 'com.google.Chrome';
const EDGE_APP_ID = 'com.microsoft.edgemac';

const DEFAULT_TIMEOUT_MS = 15_000;
const PORT_POLL_MS = 25;
const GROUP_POLL_MS = 25;
const KILL_GRACE_MS = 2_000;
const MAX_PLIST_BYTES = 256 * 1024;

const SAFETY_SWITCHES = [
  '--headless=new',
  '--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1',
  '--no-first-run',
  '--no-default-browser-check',
  '--use-mock-keychain',
  '--password-store=basic',
  '--disable-component-update',
  '--disable-background-networking',
];

const RESERVED_SWITCHES = new Set([
  'user-data-dir',
  'profile-directory',
  'headless',
  'remote-debugging-port',
  'remote-debugging-address',
  'remote-debugging-pipe',
  'no-first-run',
  'no-default-browser-check',
  'use-mock-keychain',
  'password-store',
  'disable-component-update',
  'disable-background-networking',
  // Lets the named web origins drive the browser over the debugging port.
  'remote-allow-origins',
  // Pages would load with the renderer sandbox off. A browser that cannot
  // start with the sandbox does not start.
  'no-sandbox',
  'disable-setuid-sandbox',
  // On Windows the rest of the command line becomes one argument, safety switches included.
  'single-argument',
]);

export interface LaunchOptions {
  browserName?: 'Chrome' | 'Edge';
  /** Extra Chrome switches, each `--name` or `--name=value`. Safety switches are refused. */
  args?: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface InstalledChrome {
  pid: number;
  /** `http://127.0.0.1:<port>`: the debugging endpoint. */
  cdpUrl: string;
  /** Browser-level debugging WebSocket. */
  wsEndpoint: string;
  profileDir: string;
  /** Ends Chrome and removes its profile. Idempotent; never throws. */
  close(): Promise<void>;
}

export type LaunchResult =
  | { ok: true; chrome: InstalledChrome }
  | { ok: false; reason: 'not-installed' | 'launch-failed'; detail: string; cause?: StartFailureCause; facts?: StartFailureFacts };

/** What is known about a failed start beyond its cause, with no paths or free text. */
export interface StartFailureFacts {
  exitCode?: number | null;
  signal?: string | null;
  /** The system error code of a start that could not run, such as ENOENT or EACCES. */
  errorCode?: string;
}

/** How a start failed: the browser exited or could not be run, its debugging port never opened, or the caller cancelled. */
export type StartFailureCause = 'exited' | 'error' | 'timeout' | 'aborted';

export interface LauncherDeps {
  locate(): Promise<string | null>;
  spawn(command: string, args: string[], options: SpawnOptions): ChildProcess;
  tmpRoot: string;
}

export interface ChromeSearch {
  fixedPaths: string[];
  /** Folders whose `*.app` bundles are matched by app ID (macOS). */
  appDirs: string[];
  /** The app ID matched in `appDirs`. Chrome's when unset. */
  appId?: string;
}

function defaultChromeSearch(): ChromeSearch {
  const home = homedir();
  if (process.platform === 'darwin') {
    const inBundle = join('Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome');
    return {
      fixedPaths: [join('/Applications', inBundle), join(home, 'Applications', inBundle)],
      appDirs: ['/Applications', join(home, 'Applications')],
    };
  }
  if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA];
    return {
      fixedPaths: roots
        .filter((r): r is string => Boolean(r))
        .map((r) => join(r, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      appDirs: [],
    };
  }
  return {
    fixedPaths: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'],
    appDirs: [],
  };
}

/** Microsoft Edge, for the search lane only: Bing answers it from addresses where it refuses Chrome. */
function defaultEdgeSearch(): ChromeSearch {
  const home = homedir();
  if (process.platform === 'darwin') {
    const inBundle = join('Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge');
    return {
      fixedPaths: [join('/Applications', inBundle), join(home, 'Applications', inBundle)],
      appDirs: ['/Applications', join(home, 'Applications')],
    };
  }
  if (process.platform === 'win32') {
    const roots = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES];
    return {
      fixedPaths: roots
        .filter((r): r is string => Boolean(r))
        .map((r) => join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
      appDirs: [],
    };
  }
  return {
    fixedPaths: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/microsoft/msedge/msedge'],
    appDirs: [],
  };
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function plistString(xml: string, key: string): string | null {
  const m = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml);
  return m ? m[1].trim() : null;
}

async function readSmallFile(path: string, maxBytes: number): Promise<string | null> {
  let handle;
  try {
    handle = await open(path, 'r');
    const { size } = await handle.stat();
    if (size > maxBytes) return null;
    return await handle.readFile('utf8');
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function programInBundle(bundle: string, appId: string): Promise<string | null> {
  const xml = await readSmallFile(join(bundle, 'Contents', 'Info.plist'), MAX_PLIST_BYTES);
  if (!xml || plistString(xml, 'CFBundleIdentifier') !== appId) return null;
  const exe = plistString(xml, 'CFBundleExecutable');
  if (!exe || exe !== basename(exe) || exe === '.' || exe === '..') return null;
  const bin = join(bundle, 'Contents', 'MacOS', exe);
  return (await isFile(bin)) ? bin : null;
}

async function findByAppId(dir: string, appId: string): Promise<string | null> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith('.app')).sort();
  } catch {
    return null;
  }
  const found = await Promise.all(names.map((n) => programInBundle(join(dir, n), appId)));
  return found.find((p): p is string => p !== null) ?? null;
}

/**
 * Path of the installed Google Chrome program, or null. Fixed install paths
 * first, then (macOS) any app bundle whose ID is exactly Chrome's, so a renamed
 * or moved Chrome is still found. Reads local files only; no Spotlight call,
 * which costs 60-150 ms even when nothing matches.
 */
export async function locateInstalledChrome(search: ChromeSearch = defaultChromeSearch()): Promise<string | null> {
  for (const path of search.fixedPaths) {
    if (await isFile(path)) return path;
  }
  for (const dir of search.appDirs) {
    const found = await findByAppId(dir, search.appId ?? CHROME_APP_ID);
    if (found) return found;
  }
  return null;
}

/** Path of the installed Microsoft Edge program, or null. Found the same way as Chrome. */
export function locateInstalledEdge(search: ChromeSearch = defaultEdgeSearch()): Promise<string | null> {
  return locateInstalledChrome({ ...search, appId: EDGE_APP_ID });
}

function checkCallerArgs(args: string[]): void {
  for (const arg of args) {
    const name = arg.startsWith('--') ? arg.slice(2).split('=')[0] : '';
    // A bare `--` ends Chrome's switch list, and Chrome trims each argument
    // before that test, so `-- ` does too: every safety switch after it would
    // be read as a URL. Only plain switch names pass.
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(name) || RESERVED_SWITCHES.has(name)) {
      throw new Error(`installed-chrome: argument not allowed: ${arg}`);
    }
  }
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function signalGroup(pid: number, sig: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, sig);
    return true;
  } catch {
    return false;
  }
}

function signalChrome(child: ChildProcess, sig: NodeJS.Signals): void {
  const pid = child.pid;
  // Spawned detached on POSIX, so Chrome leads its own process group and one
  // signal reaches its renderer, GPU and network helpers too.
  if (pid === undefined || signalGroup(pid, sig)) return;
  try {
    child.kill(sig);
  } catch {
    // already gone
  }
}

/**
 * Windows has no process groups: end Chrome and every process it started.
 * Bounded, so a hung `taskkill` cannot hang close().
 */
function killTree(pid: number, spawn: LauncherDeps['spawn']): Promise<void> {
  return new Promise((resolve) => {
    let tk: ChildProcess;
    try {
      tk = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      log.warn('process-tree kill did not finish in time', { pid });
      try {
        tk.kill();
      } catch {
        // already gone
      }
      resolve();
    }, KILL_GRACE_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    // Kept on: a failed kill after the timeout emits 'error' again.
    tk.on('error', done);
    tk.once('exit', done);
  });
}

function waitForExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, ms);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

/** Until no process is left in Chrome's group, the main process included. */
async function waitForGroupGone(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (signalGroup(pid, 0)) {
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, GROUP_POLL_MS));
  }
  return true;
}

/**
 * Ends Chrome and all its helper processes. The helpers outlive the main
 * process by tens of ms and write into the profile as they shut down, so the
 * profile may only be removed once every one of them is gone.
 */
async function stopChrome(child: ChildProcess, spawn: LauncherDeps['spawn']): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    if (!hasExited(child)) await killTree(pid, spawn);
    if (!(await waitForExit(child, KILL_GRACE_MS))) {
      child.kill('SIGKILL');
      if (!(await waitForExit(child, KILL_GRACE_MS))) log.warn('installed Chrome did not exit', { pid });
    }
    return;
  }
  if (hasExited(child)) {
    // Chrome ended on its own. Give its helpers time to shut down. Once the
    // group is empty its id can be reused, so only a group that still has
    // members, and so cannot have been reused, is killed.
    if (await waitForGroupGone(pid, KILL_GRACE_MS)) return;
    signalGroup(pid, 'SIGKILL');
  } else {
    signalChrome(child, 'SIGTERM');
    if (await waitForGroupGone(pid, KILL_GRACE_MS)) return;
    signalChrome(child, 'SIGKILL');
  }
  if (!(await waitForGroupGone(pid, KILL_GRACE_MS))) {
    log.warn('installed Chrome or its helper processes did not exit after SIGKILL', { pid });
  }
}

async function removeProfile(dir: string): Promise<boolean> {
  try {
    // Windows holds profile files briefly after Chrome exits (EBUSY / EPERM).
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    return true;
  } catch (err) {
    log.warn('could not remove a temporary Chrome profile', {
      dir,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function readDevToolsPort(profileDir: string): Promise<{ port: number; path: string } | null> {
  const text = await readSmallFile(join(profileDir, 'DevToolsActivePort'), 4096);
  if (!text) return null;
  const [portLine, pathLine] = text.split('\n').map((l) => l.trim());
  const port = /^\d{1,5}$/.test(portLine ?? '') ? Number(portLine) : 0;
  if (port < 1 || port > 65535 || !pathLine?.startsWith('/devtools/browser/')) return null;
  return { port, path: pathLine };
}

type PortWait = { ok: true; port: number; path: string } | { ok: false; detail: string; cause: StartFailureCause; facts?: StartFailureFacts };

const errnoCode = (err: unknown): StartFailureFacts =>
  typeof (err as NodeJS.ErrnoException | null)?.code === 'string' ? { errorCode: (err as NodeJS.ErrnoException).code } : {};

function waitForDevToolsPort(
  child: ChildProcess,
  profileDir: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  browserName: string,
): Promise<PortWait> {
  return new Promise((resolve) => {
    let done = false;
    let poll: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: PortWait) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(poll);
      child.off('exit', onExit);
      child.off('error', onError);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onExit = (code: number | null, sig: NodeJS.Signals | null) =>
      finish({ ok: false, detail: `${browserName} exited during start (code ${code}, signal ${sig})`, cause: 'exited', facts: { exitCode: code, signal: sig } });
    const onError = (err: Error) =>
      finish({ ok: false, detail: `${browserName} could not be started: ${err.message}`, cause: 'error', facts: errnoCode(err) });
    const onAbort = () => finish({ ok: false, detail: 'aborted during start', cause: 'aborted' });
    const timer = setTimeout(
      () => finish({ ok: false, detail: `timed out after ${timeoutMs} ms waiting for the debugging port`, cause: 'timeout' }),
      timeoutMs,
    );
    child.once('exit', onExit);
    child.once('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    // An abort while the profile was being made has already fired.
    if (signal?.aborted) {
      onAbort();
      return;
    }

    const tick = async () => {
      if (done) return;
      const found = await readDevToolsPort(profileDir);
      if (found) finish({ ok: true, ...found });
      else if (!done) poll = setTimeout(tick, PORT_POLL_MS);
    };
    void tick();
  });
}

/**
 * Start the installed Chrome headless on a fresh temporary profile and wait
 * for its debugging endpoint. Returns `not-installed` at once when there is no
 * Chrome; any start failure is `launch-failed` with nothing left behind.
 * Rejects only for a caller argument that would undo a safety switch.
 */
export async function launchInstalledChrome(
  opts: LaunchOptions = {},
  overrides: Partial<LauncherDeps> = {},
): Promise<LaunchResult> {
  // Copied first: the caller's array could change during the awaits below.
  const extra = [...(opts.args ?? [])];
  checkCallerArgs(extra);
  const deps: LauncherDeps = {
    locate: () => locateInstalledChrome(),
    spawn: (command, args, options) => nodeSpawn(command, args, options),
    tmpRoot: tmpdir(),
    ...overrides,
  };

  const browserName = opts.browserName ?? 'Chrome';
  const chromePath = await deps.locate();
  if (!chromePath) return { ok: false, reason: 'not-installed', detail: `${browserName} is not installed` };

  void sweepStaleProfilesOnce(deps.tmpRoot);
  let profileDir: string;
  try {
    profileDir = await mkdtemp(join(deps.tmpRoot, ownedProfilePrefix()));
  } catch (err) {
    return { ok: false, reason: 'launch-failed', detail: `no temporary profile: ${String(err)}` };
  }
  if (opts.signal?.aborted) {
    await removeProfile(profileDir);
    return { ok: false, reason: 'launch-failed', detail: 'aborted before start', cause: 'aborted' };
  }

  let child: ChildProcess;
  try {
    child = deps.spawn(chromePath, [...extra, `--user-data-dir=${profileDir}`, ...SAFETY_SWITCHES, 'about:blank'], {
      detached: process.platform !== 'win32',
      stdio: 'ignore',
      windowsHide: true,
      env: sanitizedChildEnv({ stripProxy: true }),
    });
  } catch (err) {
    await removeProfile(profileDir);
    return { ok: false, reason: 'launch-failed', detail: `${browserName} could not be started: ${String(err)}`, cause: 'error', facts: errnoCode(err) };
  }
  // Kept for the child's whole life: a failed kill also emits 'error', and an
  // unhandled one would crash the server.
  child.on('error', (err) => log.debug('installed browser process error', { browserName, error: err.message }));
  const release = child.pid === undefined ? () => {} : guardBrowser(child.pid, profileDir);

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    // A profile that could not be removed stays guarded, so the guard tries
    // again when wigolo exits.
    closing ??= stopChrome(child, deps.spawn)
      .then(() => removeProfile(profileDir))
      .then((removed) => {
        if (removed) release();
      });
    return closing;
  };

  const ready = await waitForDevToolsPort(child, profileDir, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, opts.signal, browserName);
  if (!ready.ok || child.pid === undefined) {
    await close();
    if (ready.ok) return { ok: false, reason: 'launch-failed', detail: `${browserName} has no process id` };
    return { ok: false, reason: 'launch-failed', detail: ready.detail, cause: ready.cause, ...(ready.facts ? { facts: ready.facts } : {}) };
  }

  return {
    ok: true,
    chrome: {
      pid: child.pid,
      cdpUrl: `http://127.0.0.1:${ready.port}`,
      wsEndpoint: `ws://127.0.0.1:${ready.port}${ready.path}`,
      profileDir,
      close,
    },
  };
}
