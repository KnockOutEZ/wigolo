import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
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
    .filter((d) => readJson<{ set?: string }>(join(runsDir, d, 'run.json'))?.set === setName && !existsSync(join(runsDir, d, 'report.json')))
    .sort()
    .pop();
}

/** The browser cache lives under HOME, which the sandbox replaces, so pin it to the real one to avoid a per-task browser install. */
function browserCachePath(): string {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) return process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (platform() === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright');
  return join(homedir(), '.cache', 'ms-playwright');
}

/** Inherited WIGOLO_* settings (plugins, auth state, CDP, daemon...) could reach outside the sandbox, so none are passed on. */
function childEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('WIGOLO_')) env[k] = v;
  return {
    ...env,
    PLAYWRIGHT_BROWSERS_PATH: browserCachePath(),
    HOME: home,
    USERPROFILE: home,
    WIGOLO_DATA_DIR: join(home, '.wigolo'),
    WIGOLO_CONFIG_PATH: join(home, '.wigolo', 'config.json'),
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

function killGroup(child: ChildProcess): void {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch { /* already gone */ }
}

/** For signal handlers: stop the running task and its descendants. */
export function killInFlight(): void {
  if (inFlight) killGroup(inFlight);
}

function buildVersion(buildDir: string): string {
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

/** One fresh process per task. HOME and the data dir point inside the run, never at the user's real data. */
function runTask(buildDir: string, runDir: string, taskId: string, args: string[], timeoutMs: number): Promise<Trace> {
  const home = join(runDir, 'sandbox', taskId);
  mkdirSync(join(home, '.wigolo'), { recursive: true });
  for (const name of MODEL_DIRS) {
    const link = join(home, '.wigolo', name);
    if (!existsSync(link)) symlinkSync(join(runDir, 'models', name), link, 'dir');
  }
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(buildDir, 'index.js'), ...args, '--json'], {
      env: childEnv(home),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    inFlight = child;
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    const timer = setTimeout(() => killGroup(child), timeoutMs);
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      inFlight = undefined;
      let result: unknown = null;
      try { result = JSON.parse(out); } catch { /* non-JSON output counts as a failed task */ }
      done({
        taskId, args, exitCode, startedAt, durationMs: Date.now() - t0,
        ok: exitCode === 0 && result !== null, result, stderrTail: err.slice(-1000),
      });
    });
  });
}

function summarize(runId: string, set: RefereeSet, buildDir: string, traces: Trace[]): Report {
  const failed = traces.filter((t) => !t.ok).length;
  return {
    runId, set: set.name, date: new Date().toISOString(), version: buildVersion(buildDir), build: buildDir,
    machine: { os: `${platform()} ${release()}`, arch: arch(), node: process.version, cpus: cpus().length },
    summary: { total: traces.length, passed: traces.length - failed, failed, durationMs: traces.reduce((s, t) => s + t.durationMs, 0) },
    tasks: traces.map(({ taskId, ok, exitCode, durationMs }) => ({ taskId, ok, exitCode, durationMs })),
  };
}

export function renderMarkdown(r: Report): string {
  const rows = r.tasks.map((t) => `| ${t.taskId} | ${t.ok ? 'pass' : 'FAIL'} | ${t.exitCode ?? 'killed'} | ${t.durationMs} |`);
  return [
    `# Referee run ${r.runId}`, '',
    `- Set: ${r.set}`, `- Date: ${r.date}`, `- Version: ${r.version}`,
    `- Machine: ${r.machine.os} ${r.machine.arch}, node ${r.machine.node}, ${r.machine.cpus} cpus`,
    `- Passed: ${r.summary.passed}/${r.summary.total}`, '',
    '| Task | Result | Exit | ms |', '| --- | --- | --- | --- |', ...rows, '',
  ].join('\n');
}

export async function runSet(opts: RunOptions): Promise<{ runDir: string; report: Report; skipped: string[] }> {
  const { set } = opts;
  for (const t of set.tasks) if (!SAFE_ID.test(t.id)) throw new Error(`invalid task id "${t.id}" in set ${set.name}`);
  const buildDir = resolve(opts.buildDir);
  const runId = opts.runId ?? findUnfinishedRun(opts.runsDir, set.name) ?? `${set.name}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const runDir = join(opts.runsDir, runId);
  mkdirSync(join(runDir, 'traces'), { recursive: true });
  const identity = { set: set.name, build: buildDir, buildVersion: buildVersion(buildDir) };
  const manifest = readJson<typeof identity>(join(runDir, 'run.json'));
  if (manifest && (manifest.build !== identity.build || manifest.buildVersion !== identity.buildVersion)) {
    throw new Error(`run ${runId} was started with build ${manifest.build} (${manifest.buildVersion}), not ${identity.build} (${identity.buildVersion}); use a new run`);
  }
  if (!manifest) writeAtomic(join(runDir, 'run.json'), JSON.stringify(identity));
  seedModels(runDir);

  const server = createServer((req, res) => {
    const body = set.fixtures?.[req.url ?? ''];
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(body ?? '');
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
      const trace = await runTask(buildDir, runDir, task.id, task.args({ baseUrl }), opts.taskTimeoutMs ?? 120_000);
      writeAtomic(file, JSON.stringify(trace, null, 2));
      traces.push(trace);
    }
  } finally {
    server.close();
  }

  const report = summarize(runId, set, buildDir, traces);
  writeAtomic(join(runDir, 'report.md'), renderMarkdown(report));
  writeAtomic(join(runDir, 'report.json'), JSON.stringify(report, null, 2));
  return { runDir, report, skipped };
}
