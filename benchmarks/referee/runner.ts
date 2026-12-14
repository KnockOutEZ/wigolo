import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdirSync, symlinkSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { cpus, arch, platform, release, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { RefereeSet, Report, Trace } from './types.js';

export interface RunOptions {
  set: RefereeSet;
  /** Directory holding the build's index.js. */
  buildDir: string;
  runsDir: string;
  runId?: string;
  taskTimeoutMs?: number;
  taskMemoryCapKb?: number;
}

/**
 * One fetch of a very large page once grew past 15 GB and took a 16 GB CI runner down with it, so no report was written.
 * A task whose processes together pass this is ended alone and recorded as killed for memory; the run goes on.
 */
const TASK_MEMORY_CAP_KB = 4 * 1024 * 1024;
const MEMORY_SAMPLE_MS = 500;

const PS_ARGS = ['-A', '-o', 'pid=,ppid=,pgid=,rss=,lstart='];

/** Where a process sits and when it started; the start time tells a process apart from a later one that reuses its pid. */
export interface TaskProcess { pgid: number; started: string }

/**
 * The task's processes in `ps -A -o pid=,ppid=,pgid=,rss=,lstart=` output, by pid, with their resident memory in KB.
 * A task is its own group plus every descendant, because a browser engine starts in a group of its own.
 * While the task's own process is not yet reaped, its pid and so its group id cannot be reused, and every member of
 * that group is the task's. After that, processes already in `known` (same pid, group and start time) and their
 * descendants count, and so does the rest of the group while a known member of it is alive. Neither a reused pid nor a
 * new group that reuses the id is taken for the task's.
 */
export function taskProcesses(psOutput: string, rootPid: number, known: ReadonlyMap<number, TaskProcess>, rootExited: boolean): { pids: Map<number, TaskProcess>; rssKb: number } {
  const rows: Array<{ pid: number; ppid: number; rss: number } & TaskProcess> = [];
  for (const line of psOutput.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S.*?)\s*$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), rss: Number(m[4]), started: m[5] });
  }
  const same = (r: (typeof rows)[number]): boolean => {
    const was = known.get(r.pid);
    return was?.pgid === r.pgid && was.started === r.started;
  };
  const pids = new Map<number, TaskProcess>();
  const add = (r: (typeof rows)[number]): void => { pids.set(r.pid, { pgid: r.pgid, started: r.started }); };
  // A noted member still alive holds the group id, so it cannot have been reused and the group is still the task's.
  const groupHeld = !rootExited || rows.some((r) => r.pgid === rootPid && same(r));
  for (const r of rows) if (same(r) || (groupHeld && r.pgid === rootPid)) add(r);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (!pids.has(r.pid) && pids.has(r.ppid)) { add(r); grew = true; }
  }
  let rssKb = 0;
  for (const r of rows) if (pids.has(r.pid)) rssKb += r.rss;
  return { pids, rssKb };
}

const tracePath = (runDir: string, taskId: string): string => join(runDir, 'traces', `${taskId}.json`);

function writeAtomic(path: string, data: string): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function readJson<T>(path: string): T | undefined {
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return undefined; }
}

/** The newest run of exactly this set that never produced a report, so an interrupted run is picked up again. */
export function findUnfinishedRun(runsDir: string, setName: string): string | undefined {
  if (!existsSync(runsDir)) return undefined;
  return readdirSync(runsDir)
    .map((id) => ({ id, manifest: readJson<{ set?: string; createdAt?: string }>(join(runsDir, id, 'run.json')) }))
    .filter((r) => r.manifest?.set === setName && !existsSync(join(runsDir, r.id, 'report.json')))
    .sort((a, b) => (a.manifest?.createdAt ?? '').localeCompare(b.manifest?.createdAt ?? '') || a.id.localeCompare(b.id))
    .pop()?.id;
}

/** The browser cache lives under HOME, which the sandbox replaces, so pin it to the real one to avoid a per-task browser install. */
export function browserCachePath(plat: NodeJS.Platform = platform(), env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  if (env.PLAYWRIGHT_BROWSERS_PATH) return env.PLAYWRIGHT_BROWSERS_PATH;
  if (plat === 'darwin') return join(home, 'Library', 'Caches', 'ms-playwright');
  if (plat === 'win32') return join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'ms-playwright');
  return join(env.XDG_CACHE_HOME || join(home, '.cache'), 'ms-playwright');
}

/** Inherited WIGOLO_* settings (plugins, auth state, CDP, daemon...) could reach outside the sandbox, so none are passed on. */
function childEnv(home: string, dataDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('WIGOLO_')) env[k] = v;
  return {
    ...env,
    PLAYWRIGHT_BROWSERS_PATH: browserCachePath(),
    HOME: home,
    USERPROFILE: home,
    WIGOLO_DATA_DIR: dataDir,
    WIGOLO_CONFIG_PATH: join(dataDir, 'config.json'),
  };
}

const MODEL_DIRS = ['transformers', 'fastembed'];

/**
 * Model files are large, so tasks share one per-run copy instead of each downloading its own.
 * The copy is seeded from the user's data dir (read only), then linked into every task's sandbox.
 */
function seedModels(runDir: string): void {
  const realData = process.env.WIGOLO_DATA_DIR ?? join(homedir(), '.wigolo');
  for (const name of MODEL_DIRS) {
    const shared = join(runDir, 'models', name);
    if (existsSync(shared)) continue;
    const src = join(realData, name);
    if (existsSync(src)) cpSync(src, shared, { recursive: true });
    else mkdirSync(shared, { recursive: true });
  }
}

let inFlight: ChildProcess | undefined;

export function killGroup(child: ChildProcess): void {
  try {
    if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else if (child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch { /* already gone */ }
}

/** For signal handlers: stop the running task and its descendants. */
export function killInFlight(): void {
  if (inFlight) killGroup(inFlight);
}

export function buildVersion(buildDir: string): string {
  let version = 'unknown';
  try {
    version = JSON.parse(readFileSync(join(buildDir, '..', 'package.json'), 'utf8')).version ?? version;
  } catch { /* build without a package.json next to it */ }
  let sha = 'nogit';
  try {
    sha = execFileSync('git', ['-C', buildDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { /* not a git checkout */ }
  return `${version}+${sha}`;
}

/**
 * One fresh process per task. HOME and the data dir point inside the run, never at the user's real data.
 * The tasks of a run share one home: on Windows an installed browser's first start in a never-used home opens no
 * debugging port for over 40 s, so a home per task timed out the browser search in every task. Each task keeps its
 * own data dir (cache, config, keys, engine health), outside that home, so no wigolo state carries between tasks.
 * Task ids cannot start with a dot, so `.home` never names a task.
 */
function runTask(buildDir: string, runDir: string, taskId: string, args: string[], timeoutMs: number, memoryCapKb: number): Promise<Trace> {
  const home = join(runDir, 'sandbox', '.home');
  const dataDir = join(runDir, 'sandbox', taskId, '.wigolo');
  mkdirSync(home, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  for (const name of MODEL_DIRS) {
    const link = join(dataDir, name);
    if (!existsSync(link)) symlinkSync(join(runDir, 'models', name), link, process.platform === 'win32' ? 'junction' : 'dir');
  }
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(buildDir, 'index.js'), ...args, '--json'], {
      env: childEnv(home, dataDir),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    inFlight = child;
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    let settled = false;
    let deadline: NodeJS.Timeout | undefined;
    let grace: NodeJS.Timeout | undefined;
    let sampler: NodeJS.Timeout | undefined;
    let killed: Trace['killed'];
    let note = '';
    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearTimeout(grace);
      clearTimeout(sampler);
      inFlight = undefined;
      let result: unknown = null;
      try { result = JSON.parse(out); } catch { /* non-JSON output counts as a failed task */ }
      done({
        taskId, args, exitCode, startedAt, durationMs: Date.now() - t0,
        ok: exitCode === 0 && result !== null && !killed, result, stderrTail: (err + note).slice(-1000),
        ...(killed ? { killed } : {}),
      });
    };
    const root = child.pid ?? -1;
    const tracked = process.platform !== 'win32' && child.pid !== undefined;
    const readPs = (): string => execFileSync('ps', PS_ARGS, { encoding: 'utf8', maxBuffer: 16 << 20 });
    // The task's processes as of the last look, including any it started outside its own group.
    let tree = new Map<number, TaskProcess>();
    let rootExited = false;
    child.on('exit', () => {
      // Until now the group id could not be reused, so whoever is in the group is the task's. Note them before that ends.
      if (tracked && !settled) {
        try { tree = taskProcesses(readPs(), root, tree, false).pids; } catch { /* no ps: nothing to note */ }
      }
      rootExited = true;
    });
    // A descendant holding the pipes open can keep `close` from firing; give up on it shortly after the kill.
    const end = (why: NonNullable<Trace['killed']>): void => {
      if (killed || settled) return;
      killed = why;
      clearTimeout(sampler);
      if (!tracked) {
        killGroup(child);
      } else {
        // Look again just before signalling, so the kill reaches descendants started since the last look, and signal only
        // processes that look confirms as the task's. Without it, the group is signalled only while it is surely ours.
        let now: Map<number, TaskProcess> | undefined;
        try { now = taskProcesses(readPs(), root, tree, rootExited).pids; } catch { /* no ps */ }
        if (!rootExited || [...(now?.values() ?? [])].some((p) => p.pgid === root)) killGroup(child);
        for (const [pid, p] of now ?? []) {
          if (p.pgid === root) continue;
          try { process.kill(pid === p.pgid ? -pid : pid, 'SIGKILL'); } catch { /* already gone */ }
        }
      }
      grace = setTimeout(() => finish(null), 3000);
    };
    child.on('close', (exitCode) => finish(exitCode));
    deadline = setTimeout(() => end('timeout'), timeoutMs);
    // The child leads its own process group (detached), and the sampler follows its descendants into any group they
    // start, so only processes the task started are counted or signalled. Windows has no `ps` and no groups, so the cap
    // is not enforced there.
    const sample = (): void => {
      sampler = setTimeout(() => execFile('ps', PS_ARGS, { maxBuffer: 16 << 20 }, (e, stdout) => {
        if (settled || killed) return;
        if (e) {
          note = `\nreferee: could not read memory with ps (${e.message}); no memory cap for this task\n`;
          return;
        }
        const seen = taskProcesses(stdout, root, tree, rootExited);
        tree = seen.pids;
        if (seen.rssKb <= memoryCapKb) return sample();
        note = `\nreferee: ended after its processes used ${Math.round(seen.rssKb / 1024)} MB, over the ${Math.round(memoryCapKb / 1024)} MB memory cap\n`;
        end('memory');
      }), MEMORY_SAMPLE_MS);
    };
    if (tracked) sample();
  });
}

const DEAD_CODES = new Set(['ENOTFOUND', 'ECONNREFUSED']);

function errorCodes(e: unknown): string[] {
  const err = e as { code?: unknown; cause?: unknown; errors?: unknown[] } | undefined;
  if (!err || typeof err !== 'object') return [];
  return [
    ...(typeof err.code === 'string' ? [err.code] : []),
    ...errorCodes(err.cause),
    ...(Array.isArray(err.errors) ? err.errors.flatMap(errorCodes) : []),
  ];
}

/**
 * Dead means the referee itself got 404/410, an unknown host (ENOTFOUND) or a refused connection.
 * Timeouts, resets, TLS failures, redirect loops and transient DNS errors (EAI_AGAIN) prove nothing, so they are not dead.
 */
export async function probeDead(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    return res.status === 404 || res.status === 410;
  } catch (e) {
    return errorCodes(e).some((c) => DEAD_CODES.has(c));
  }
}

async function summarize(runId: string, set: RefereeSet, buildDir: string, traces: Trace[]): Promise<Report> {
  const failed = traces.filter((t) => !t.ok).length;
  const outcomes = new Map<string, string>();
  const details = new Map<string, string>();
  if (set.scorer) {
    for (const task of set.tasks) {
      const trace = traces.find((t) => t.taskId === task.id);
      if (!trace) continue;
      const outcome = await set.scorer.score(task, trace, { dead: trace.dead === true });
      outcomes.set(task.id, outcome);
      const detail = set.scorer.detail?.(task, trace, outcome);
      if (detail) details.set(task.id, detail);
    }
  }
  const scores = set.scorer
    ? set.scorer.summarize(traces.map((t) => ({ outcome: outcomes.get(t.taskId) ?? '', durationMs: set.scorer?.timeMs?.(t) ?? t.durationMs, trace: t })))
    : {};
  return {
    runId, set: set.name, date: new Date().toISOString(), version: buildVersion(buildDir), build: buildDir,
    machine: { os: `${platform()} ${release()}`, arch: arch(), node: process.version, cpus: cpus().length },
    ...(set.scorer?.notes ? { notes: set.scorer.notes } : {}),
    summary: { total: traces.length, passed: traces.length - failed, failed, durationMs: traces.reduce((s, t) => s + t.durationMs, 0), ...scores },
    tasks: traces.map(({ taskId, ok, exitCode, durationMs, killed }) => ({
      taskId, ok, exitCode, durationMs, ...(killed ? { killed } : {}),
      ...(outcomes.has(taskId) ? { outcome: outcomes.get(taskId) } : {}),
      ...(details.has(taskId) ? { detail: details.get(taskId) } : {}),
    })),
  };
}

/** An offline run scores a clean 0 wrong-as-success, so a mostly-dead scored set is called out rather than trusted. */
export function deadWarning(r: Report): string | undefined {
  const dead = r.tasks.filter((t) => t.outcome === 'dead').length;
  return dead * 2 > r.tasks.length ? `WARNING: ${dead} of ${r.tasks.length} tasks are dead; the scores say little about the build (offline run?)` : undefined;
}

export function renderMarkdown(r: Report): string {
  const scored = r.tasks.some((t) => t.outcome !== undefined);
  const rows = r.tasks.map((t) => `| ${t.taskId} | ${t.ok ? 'pass' : 'FAIL'} | ${t.exitCode ?? (t.killed ? `killed (${t.killed})` : 'killed')} | ${t.durationMs} |${scored ? ` ${t.outcome} |` : ''}`);
  const scores = Object.entries(r.summary).filter(([k]) => k.includes('.')).map(([k, v]) => `- ${k}: ${v}`);
  const details = r.tasks.filter((t) => t.detail).map((t) => `- ${t.taskId}: ${t.detail}`);
  return [
    `# Referee run ${r.runId}`, '',
    `- Set: ${r.set}`, `- Date: ${r.date}`, `- Version: ${r.version}`,
    `- Machine: ${r.machine.os} ${r.machine.arch}, node ${r.machine.node}, ${r.machine.cpus} cpus`,
    `- Passed: ${r.summary.passed}/${r.summary.total}`, ...scores, '',
    ...(r.serverExit ? ['## Server exited', '', r.serverExit, ''] : []),
    ...(r.notes?.length ? ['## Method', '', ...r.notes.map((n) => `- ${n}`), ''] : []),
    ...(deadWarning(r) ? [`**${deadWarning(r)}**`, ''] : []),
    `| Task | Result | Exit | ms |${scored ? ' Outcome |' : ''}`, `| --- | --- | --- | --- |${scored ? ' --- |' : ''}`, ...rows, '',
    ...(details.length ? ['## Details', '', ...details, ''] : []),
  ].join('\n');
}

export async function runSet(opts: RunOptions): Promise<{ runDir: string; report: Report; skipped: string[] }> {
  const { set } = opts;
  for (const t of set.tasks) {
    if (!SAFE_ID.test(t.id)) throw new Error(`invalid task id "${t.id}" in set ${set.name}`);
    const exp = t.expected;
    if (set.scorer?.needsExpected && !exp) {
      throw new Error(`task "${t.id}" in set ${set.name} needs 2-3 non-empty expected strings and one non-empty block marker`);
    }
    if (exp && (exp.contains.length < 2 || exp.contains.length > 3 || exp.contains.some((c) => c.trim() === '') || typeof exp.blockMarker !== 'string' || exp.blockMarker.trim() === '')) {
      throw new Error(`task "${t.id}" in set ${set.name} needs 2-3 non-empty expected strings and one non-empty block marker`);
    }
  }
  const buildDir = resolve(opts.buildDir);
  const runId = opts.runId ?? findUnfinishedRun(opts.runsDir, set.name) ?? `${set.name}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const runDir = join(opts.runsDir, runId);
  mkdirSync(join(runDir, 'traces'), { recursive: true });
  const identity = { set: set.name, build: buildDir, buildVersion: buildVersion(buildDir) };
  const manifest = readJson<typeof identity & { createdAt: string }>(join(runDir, 'run.json'));
  if (manifest && manifest.set !== identity.set) {
    throw new Error(`run ${runId} belongs to set ${manifest.set}, not ${identity.set}; use a new run`);
  }
  if (!manifest && readdirSync(join(runDir, 'traces')).some((f) => f.endsWith('.json'))) {
    throw new Error(`run ${runId} has traces but no readable run.json, so its set and build are unknown; use a new run`);
  }
  if (manifest && (manifest.build !== identity.build || manifest.buildVersion !== identity.buildVersion)) {
    throw new Error(`run ${runId} was started with build ${manifest.build} (${manifest.buildVersion}), not ${identity.build} (${identity.buildVersion}); use a new run`);
  }
  if (!manifest) writeAtomic(join(runDir, 'run.json'), JSON.stringify({ ...identity, createdAt: new Date().toISOString() }));
  seedModels(runDir);

  const server = createServer((req, res) => {
    const fx = set.fixtures?.[req.url ?? ''];
    const { status, body } = fx === undefined ? { status: 404, body: '' } : typeof fx === 'string' ? { status: 200, body: fx } : fx;
    res.writeHead(status, { 'content-type': 'text/html' }).end(body);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const traces: Trace[] = [];
  const skipped: string[] = [];
  try {
    for (const task of set.tasks) {
      const file = tracePath(runDir, task.id);
      const prior = readJson<Trace>(file);
      if (prior?.taskId === task.id) {
        traces.push(prior);
        skipped.push(task.id);
        continue;
      }
      const dead = task.url ? await probeDead(task.url({ baseUrl })) : undefined;
      const trace = await runTask(buildDir, runDir, task.id, task.args({ baseUrl }), opts.taskTimeoutMs ?? 120_000, opts.taskMemoryCapKb ?? TASK_MEMORY_CAP_KB);
      if (dead) trace.dead = true;
      writeAtomic(file, JSON.stringify(trace, null, 2));
      traces.push(trace);
    }
  } finally {
    server.close();
  }

  const report = await summarize(runId, set, buildDir, traces);
  const warning = deadWarning(report);
  if (warning) process.stderr.write(`${warning}\n`);
  writeAtomic(join(runDir, 'report.md'), renderMarkdown(report));
  writeAtomic(join(runDir, 'report.json'), JSON.stringify(report, null, 2));
  return { runDir, report, skipped };
}
