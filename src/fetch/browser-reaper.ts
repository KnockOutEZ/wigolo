import { spawn, type ChildProcess } from 'node:child_process';
import { lstat, readdir, rm } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../logger.js';
import { sanitizedChildEnv } from '../util/child-env.js';

const log = createLogger('fetch');

/**
 * Keeps the browsers wigolo starts from outliving it, and clears the
 * temporary profiles an earlier crash left behind.
 *
 * A hard kill (SIGKILL, a crash, a closed terminal on Windows) runs no exit
 * handler, so the guard is a small process of its own: wigolo holds the write
 * end of its stdin, and the operating system closes that pipe however wigolo
 * ends. On end of input the reaper ends every browser still registered and
 * removes its profile, then exits. It runs only while a browser is registered.
 */

/** Temporary profile prefix that names this process as the owner. */
export function ownedProfilePrefix(): string {
  return `wigolo-installed-chrome-${process.pid}-`;
}

// mkdtemp appends six characters from [A-Za-z0-9].
const OWNED = /^wigolo-installed-chrome-(\d{1,10})-[A-Za-z0-9]{6}$/;
// Profiles from releases that did not name their owner (both browser rungs),
// and the sign-in import path's copies, which nothing removes.
const OWNERLESS = /^wigolo-(?:installed-chrome|cdp-direct|chrome)-[A-Za-z0-9]{6}$/;
const OWNERLESS_STALE_MS = 60 * 60 * 1000;

// Runs as `node -e`, so it is CommonJS and needs nothing from wigolo. Input is
// one JSON message per line: {op:'add',id,pid,dir} or {op:'del',id}.
const REAPER_SOURCE = String.raw`
'use strict';
const { execFileSync } = require('child_process');
const { readdirSync, readFileSync, rmSync } = require('fs');
const { basename, isAbsolute } = require('path');
const PROFILE = /^wigolo-installed-chrome-\d{1,10}-[A-Za-z0-9]{6}$/;
const live = new Map();
let buf = '';
let reaping = false;

function take(line) {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (!m || typeof m !== 'object') return;
  if (m.op === 'add' && typeof m.dir === 'string' && isAbsolute(m.dir) && PROFILE.test(basename(m.dir))) {
    live.set(m.id, { pid: m.pid, dir: m.dir });
  } else if (m.op === 'del') {
    live.delete(m.id);
  }
}

// True when cmd names exactly this folder, not a longer path: as the profile
// switch, or as a path a helper process was handed.
function mentions(cmd, dir) {
  for (let i = cmd.indexOf(dir); i >= 0; i = cmd.indexOf(dir, i + 1)) {
    const next = cmd[i + dir.length];
    if (next === undefined || next === ' ' || next === '"' || next === '\0' || next === '/' || next === '\\') return true;
  }
  return false;
}

function processes() {
  const out = [];
  if (process.platform === 'win32') {
    const text = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)|$($_.CommandLine)" }'],
      { encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 64 * 1024 * 1024 });
    for (const line of text.split(/\r?\n/)) {
      const bar = line.indexOf('|');
      if (bar > 0) out.push({ pid: Number(line.slice(0, bar)), pgid: -1, cmd: line.slice(bar + 1) });
    }
    return out;
  }
  let names = null;
  try { names = readdirSync('/proc').filter((n) => /^\d+$/.test(n)); } catch {}
  if (names && names.length > 0) {
    for (const n of names) {
      try {
        const stat = readFileSync('/proc/' + n + '/stat', 'utf8');
        const pgid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2]);
        const cmd = readFileSync('/proc/' + n + '/cmdline', 'utf8');
        out.push({ pid: Number(n), pgid, cmd });
      } catch {}
    }
    return out;
  }
  const text = execFileSync('ps', ['-A', '-ww', '-o', 'pid=,pgid=,command='],
    { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 });
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
    if (m) out.push({ pid: Number(m[1]), pgid: Number(m[2]), cmd: m[3] });
  }
  return out;
}

function kill(pid) {
  try { process.kill(pid, 'SIGKILL'); } catch {}
}

function reap() {
  if (reaping) return;
  reaping = true;
  const entries = [...live.values()];
  let procs = [];
  if (entries.length > 0) {
    try { procs = processes(); } catch {}
  }
  for (const { pid, dir } of entries) {
    const ours = procs.filter((p) => mentions(p.cmd, dir));
    if (process.platform === 'win32') {
      for (const p of ours) {
        try { execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 }); } catch {}
      }
    } else {
      // The launcher starts Chrome as leader of its own process group. A group
      // id is not reused while any member is alive, so a group led by the
      // guarded pid with a member on this profile is this browser's, helpers
      // that never name the profile included.
      if (Number.isInteger(pid) && pid > 1 && ours.some((p) => p.pgid === pid)) kill(-pid);
      for (const p of ours) kill(p.pid);
    }
    // A killed process writes nothing more; Windows may hold its files a
    // moment longer, which the retries cover.
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }
  process.exit(0);
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
    take(buf.slice(0, nl));
    buf = buf.slice(nl + 1);
  }
});
// 'close' follows both end of input and a pipe error; an unhandled 'error'
// would end the reaper before it reaps.
process.stdin.on('error', () => {});
process.stdin.on('close', reap);
`;

interface Reaper {
  child: ChildProcess;
  ids: Set<number>;
}

let reaper: Reaper | null = null;
let nextId = 1;

function startReaper(): Reaper | null {
  let child: ChildProcess;
  try {
    child = spawn(process.execPath, ['-e', REAPER_SOURCE], {
      // Its own process group / console, so a Ctrl-C meant for wigolo does
      // not stop it before it has done its work.
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
      // In the packaged binary the executable runs the bundled app unless
      // told to act as plain Node; this keeps `-e` working there.
      env: { ...sanitizedChildEnv({ stripProxy: true }), PKG_EXECPATH: 'PKG_INVOKE_NODEJS' },
    });
  } catch (err) {
    log.warn('browser guard could not start; a hard kill may leave a browser running', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
  const r: Reaper = { child, ids: new Set() };
  const lost = (why: string) => {
    if (reaper !== r) return;
    reaper = null;
    if (r.ids.size > 0) log.warn('browser guard ended early; a hard kill may leave a browser running', { why });
  };
  child.on('error', (err) => lost(err.message));
  child.on('exit', (code, sig) => lost(`exit ${code ?? sig}`));
  child.stdin?.on('error', (err) => lost(err.message));
  // Neither the process nor the pipe may keep wigolo running.
  child.unref();
  (child.stdin as Socket | null)?.unref?.();
  return r;
}

function send(r: Reaper, msg: Record<string, unknown>): void {
  r.child.stdin?.write(JSON.stringify(msg) + '\n');
}

/**
 * Puts a browser under the guard: if wigolo ends before `release` is called,
 * the reaper ends every process running on `profileDir` and removes it. Call
 * `release` once the browser is stopped and its profile removed. Never throws.
 */
export function guardBrowser(pid: number, profileDir: string): () => void {
  reaper ??= startReaper();
  const r = reaper;
  if (!r) return () => {};
  const id = nextId++;
  r.ids.add(id);
  send(r, { op: 'add', id, pid, dir: profileDir });
  return () => {
    if (!r.ids.delete(id) || reaper !== r) return;
    send(r, { op: 'del', id });
    if (r.ids.size === 0) {
      reaper = null;
      r.child.stdin?.end();
    }
  };
}

/** Process id of the running reaper, or null when no browser is guarded. */
export function activeReaperPid(): number | null {
  return reaper?.child.pid ?? null;
}

function ownerAlive(pid: number): boolean {
  if (pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function isStale(path: string, name: string, now: number): Promise<boolean> {
  const owned = OWNED.exec(name);
  if (owned) return !ownerAlive(Number(owned[1]));
  if (!OWNERLESS.test(name)) return false;
  try {
    return now - (await lstat(path)).mtimeMs >= OWNERLESS_STALE_MS;
  } catch {
    return false;
  }
}

/**
 * Removes the temporary browser profiles in `root` that no running wigolo
 * owns: a named owner that is gone, or no owner and older than an hour.
 * Returns the folders removed. Never throws.
 */
export async function sweepStaleProfiles(root: string, now = Date.now()): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const entry of entries) {
    // isDirectory() is false for a link, so a link is never followed.
    if (!entry.name.startsWith('wigolo-') || !entry.isDirectory()) continue;
    const path = join(root, entry.name);
    if (!(await isStale(path, entry.name, now))) continue;
    try {
      await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      removed.push(path);
    } catch (err) {
      log.debug('could not remove a stale temporary browser profile', {
        dir: path,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  if (removed.length > 0) log.info('removed temporary browser profiles left by an earlier run', { count: removed.length });
  return removed;
}

const sweeps = new Map<string, Promise<string[]>>();

/** `sweepStaleProfiles` at most once per folder per process. */
export function sweepStaleProfilesOnce(root: string = tmpdir()): Promise<string[]> {
  let p = sweeps.get(root);
  if (!p) {
    p = sweepStaleProfiles(root);
    sweeps.set(root, p);
  }
  return p;
}
