import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { buildVersion, killGroup, renderMarkdown } from './runner.js';
import type { Report } from './types.js';

/**
 * Memory, start-up and exit measurements for one build. Peak RSS comes from sampling `ps` every ~100 ms, so a peak
 * shorter than one interval can be missed: the numbers are lower bounds. POSIX only (macOS, Linux); Windows has no `ps`.
 */
export interface PsRow { pid: number; ppid: number; rssKb: number; command: string }

export interface StepResult {
  id: string;
  ok: boolean;
  exitCode: number | null;
  /** Spawn to process exit. */
  totalMs: number;
  /** Spawn to the result being fully written; unset when it never was. */
  workMs?: number;
  /** Result fully written to process exit. */
  exitLagMs?: number;
  mainPeakBytes: number;
  /** Peak of the summed RSS of every descendant (browser processes and helpers), sampled together. */
  childPeakBytes: number;
  leftovers: PsRow[];
  error?: string;
}

export function parsePs(text: string): PsRow[] {
  return text.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), rssKb: Number(m[3]), command: m[4] }] : [];
  });
}

export function treeRss(rows: PsRow[], rootPid: number): { mainBytes: number; childBytes: number; descendants: PsRow[] } {
  const kids = new Map<number, PsRow[]>();
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r]);
  const seen = new Set<number>([rootPid]);
  const descendants: PsRow[] = [];
  const stack = [...(kids.get(rootPid) ?? [])];
  for (let r = stack.pop(); r; r = stack.pop()) {
    if (seen.has(r.pid)) continue;
    seen.add(r.pid);
    descendants.push(r);
    stack.push(...(kids.get(r.pid) ?? []));
  }
  const main = rows.find((r) => r.pid === rootPid);
  return { mainBytes: (main?.rssKb ?? 0) * 1024, childBytes: descendants.reduce((s, r) => s + r.rssKb, 0) * 1024, descendants };
}

/** Index just past the first complete top-level JSON object or array, or -1 while it is still being written. */
export function jsonEnd(text: string): number {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (depth === 0 && !inStr) {
      if (/\s/.test(c)) continue;
      if (c !== '{' && c !== '[') return -1;
    }
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * Left behind: a descendant seen during the step that is still alive with the same command (pid reuse is not a match),
 * or any process whose command line points into the temp root. The build path is not a marker: unrelated shells that
 * launched the referee carry it on their command line. `exclude` holds the referee's own ancestry.
 */
export function findLeftovers(rows: PsRow[], seen: Map<number, string>, markers: string[], exclude: Set<number>): PsRow[] {
  return rows.filter((r) => !exclude.has(r.pid) && (seen.get(r.pid) === r.command || markers.some((m) => r.command.includes(m))));
}

const ALLOW = /^(PATH|TMPDIR|TEMP|TMP|LANG|LC_\w+|SystemRoot|ComSpec|PATHEXT)$/i;

/** Allowlist plus overrides: every home, cache, config and browser directory points inside the temp root. */
export function childEnv(root: string, parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(parent)) if (ALLOW.test(k)) env[k] = v;
  const home = join(root, 'home');
  return {
    ...env,
    HOME: home, USERPROFILE: home,
    WIGOLO_DATA_DIR: join(home, '.wigolo'), WIGOLO_CONFIG_PATH: join(home, '.wigolo', 'config.json'),
    PLAYWRIGHT_BROWSERS_PATH: join(root, 'browsers'),
    XDG_CACHE_HOME: join(root, 'xdg', 'cache'), XDG_CONFIG_HOME: join(root, 'xdg', 'config'), XDG_DATA_HOME: join(root, 'xdg', 'data'),
    APPDATA: join(root, 'appdata', 'roaming'), LOCALAPPDATA: join(root, 'appdata', 'local'),
    npm_config_cache: join(root, 'npm-cache'),
  };
}

const run = promisify(execFile);
const ps = async (): Promise<PsRow[]> => parsePs((await run('ps', ['-A', '-ww', '-o', 'pid=,ppid=,rss=,command='], { maxBuffer: 64 << 20 })).stdout);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

function ancestry(rows: PsRow[]): Set<number> {
  const out = new Set<number>();
  for (let pid: number | undefined = process.pid; pid && !out.has(pid); pid = rows.find((r) => r.pid === pid)?.ppid) out.add(pid);
  return out;
}

async function killAll(pids: number[]): Promise<void> {
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  for (const end = Date.now() + 3000; pids.some(alive) && Date.now() < end; ) await sleep(25);
}

const active = new Set<ChildProcess>();
let tempRoot: string | undefined;

export function setRoot(root: string): void {
  tempRoot = root;
}

/** Kill every running step's group and anything pointing into the temp root, wait for them to die, then remove it. */
export async function cleanup(): Promise<void> {
  const exits = [...active].map((c) => new Promise<void>((ok) => {
    if (c.exitCode !== null || c.signalCode !== null) return ok();
    c.once('exit', () => ok());
    setTimeout(ok, 3000);
  }));
  for (const c of active) killGroup(c);
  await Promise.all(exits);
  const rows = await ps().catch(() => []);
  await killAll(findLeftovers(rows, new Map(), tempRoot ? [tempRoot] : [], ancestry(rows)).map((r) => r.pid));
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}

export interface StepOptions {
  id: string;
  buildDir: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** `json`: done when the JSON document on stdout is complete. `line`: done at the first full output line. */
  done: 'json' | 'line';
  markers: string[];
  /** Judges the parsed JSON result, since an exit code of 0 alone does not prove the work succeeded. */
  check: (result: Record<string, unknown>) => boolean;
}

export async function runStep(o: StepOptions): Promise<StepResult> {
  const t0 = Date.now();
  const child = spawn(process.execPath, [join(o.buildDir, 'index.js'), ...o.args], {
    env: o.env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
  });
  active.add(child);
  let out = '';
  let err = '';
  let doneAt: number | undefined;
  child.stdout?.on('data', (c) => {
    out += c;
    if (doneAt === undefined && (o.done === 'json' ? jsonEnd(out) >= 0 : out.includes('\n'))) doneAt = Date.now();
  });
  child.stderr?.on('data', (c) => { err = (err + c).slice(-4000); });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; killGroup(child); }, o.timeoutMs);
  const exited = new Promise<{ code: number | null; at: number }>((ok) => child.once('exit', (code) => ok({ code, at: Date.now() })));
  const closed = new Promise((ok) => child.once('close', ok));

  let mainPeak = 0;
  let childPeak = 0;
  const seen = new Map<number, string>();
  let running = true;
  const sampler = (async () => {
    while (running && child.pid) {
      try {
        const t = treeRss(await ps(), child.pid);
        mainPeak = Math.max(mainPeak, t.mainBytes);
        childPeak = Math.max(childPeak, t.childBytes);
        for (const d of t.descendants) seen.set(d.pid, d.command);
      } catch { /* ps hiccup: skip the sample */ }
      await sleep(100);
    }
  })();
  const { code, at } = await exited;
  running = false;
  clearTimeout(timer);
  await sampler;
  // A descendant holding the pipes open can keep `close` from firing.
  await Promise.race([closed, sleep(2000)]);
  active.delete(child);

  const rows = await ps().catch(() => []);
  const leftovers = findLeftovers(rows, seen, o.markers, ancestry(rows));
  if (child.pid && process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* group gone */ } }
  await killAll(leftovers.map((r) => r.pid));

  const tail = (err.trim() || out.trim()).slice(-300) || 'no output';
  let error: string | undefined;
  if (timedOut) error = `timed out after ${o.timeoutMs} ms: ${tail}`;
  else if (o.done === 'json') {
    let result: Record<string, unknown> | undefined;
    try { result = JSON.parse(out.slice(0, jsonEnd(out))) as Record<string, unknown>; } catch { /* no JSON result */ }
    if (typeof result?.error === 'string' && result.error) error = result.error;
    else if (code !== 0 || !result || !o.check(result)) error = `exit ${code}: ${tail}`;
  } else if (code !== 0 || doneAt === undefined) error = `exit ${code}: ${tail}`;
  const ok = error === undefined && doneAt !== undefined;
  return {
    id: o.id, ok, exitCode: code, totalMs: at - t0,
    ...(ok ? { workMs: doneAt! - t0, exitLagMs: at - doneAt! } : {}),
    mainPeakBytes: mainPeak, childPeakBytes: childPeak, leftovers, ...(error ? { error } : {}),
  };
}

const FETCH_URL = 'https://example.com/';
const hasBody = (r: Record<string, unknown>) => typeof r.markdown === 'string' && r.markdown.length > 0;
const hasResults = (r: Record<string, unknown>) => Array.isArray(r.results) && r.results.length > 0;

/**
 * Order matters: first-fetch runs on the empty root, so it includes any on-demand download; warm-fetch reuses what it
 * left. Later fetches skip the cache, else a cache hit would stand in for a real fetch.
 */
export const STEPS: Array<Pick<StepOptions, 'id' | 'args' | 'done'> & { check?: StepOptions['check'] }> = [
  { id: 'version', args: ['--version'], done: 'line' },
  { id: 'first-fetch', args: ['fetch', FETCH_URL, '--json'], done: 'json', check: hasBody },
  { id: 'warm-fetch', args: ['fetch', FETCH_URL, '--force-refresh', '--json'], done: 'json', check: hasBody },
  { id: 'browser-fetch', args: ['fetch', FETCH_URL, '--render-js', 'always', '--force-refresh', '--json'], done: 'json', check: hasBody },
  { id: 'search', args: ['search', 'node.js readable streams', '--json'], done: 'json', check: hasResults },
];

export async function measureAll(buildDir: string, root: string, timeoutMs = 300_000): Promise<StepResult[]> {
  const env = childEnv(root);
  mkdirSync(env.WIGOLO_DATA_DIR!, { recursive: true });
  const results: StepResult[] = [];
  for (const s of STEPS) {
    process.stderr.write(`runtime: ${s.id}...\n`);
    results.push(await runStep({ ...s, buildDir, env, timeoutMs, markers: [root], check: s.check ?? (() => true) }));
  }
  return results;
}

const MB = (b: number) => `${(b / 2 ** 20).toFixed(1)} MB`;

export function buildRuntimeReport(runId: string, buildDir: string, steps: StepResult[]): Report {
  const by = (id: string) => steps.find((s) => s.id === id && s.ok);
  const m: Record<string, number> = {};
  const put = (key: string, v: number | undefined) => { if (v !== undefined) m[`runtime.${key}`] = v; };
  put('versionPeakRssBytes', by('version')?.mainPeakBytes);
  put('fetchPeakRssBytes', by('warm-fetch')?.mainPeakBytes);
  put('fetchBrowserRssBytes', by('browser-fetch')?.childPeakBytes);
  put('browserFetchPeakRssBytes', by('browser-fetch')?.mainPeakBytes);
  put('searchPeakRssBytes', by('search')?.mainPeakBytes);
  put('firstFetchMs', by('first-fetch')?.workMs);
  put('warmFetchMs', by('warm-fetch')?.workMs);
  if (steps.every((s) => s.ok)) put('exitLagMs', Math.max(...steps.map((s) => s.exitLagMs ?? 0)));
  put('leftoverProcesses', steps.reduce((n, s) => n + s.leftovers.length, 0));
  const failed = steps.filter((s) => !s.ok).length;
  return {
    runId, set: 'runtime', date: new Date().toISOString(), version: buildVersion(buildDir), build: resolve(buildDir),
    machine: { os: `${platform()} ${release()}`, arch: arch(), node: process.version, cpus: cpus().length },
    summary: { total: steps.length, passed: steps.length - failed, failed, durationMs: steps.reduce((n, s) => n + s.totalMs, 0), ...m },
    tasks: steps.map((s) => ({
      taskId: s.id, ok: s.ok, exitCode: s.exitCode, durationMs: s.totalMs, outcome: s.ok ? 'ok' : 'failed',
      detail: [
        s.ok ? `main ${MB(s.mainPeakBytes)}, children ${MB(s.childPeakBytes)}, work ${s.workMs} ms, exit lag ${s.exitLagMs} ms` : `failed: ${s.error}`,
        s.leftovers.length ? `left behind: ${s.leftovers.map((r) => r.command.split(' ')[0]).join(', ')}` : '',
      ].filter(Boolean).join('; '),
    })),
  };
}

export function writeReport(runsDir: string, report: Report): string {
  const dir = join(runsDir, report.runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  writeFileSync(join(dir, 'report.md'), renderMarkdown(report));
  return dir;
}
