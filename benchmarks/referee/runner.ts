import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { cpus, arch, platform, release } from 'node:os';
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

/** The newest run of this set that never produced a report, so an interrupted run is picked up again. */
export function findUnfinishedRun(runsDir: string, setName: string): string | undefined {
  if (!existsSync(runsDir)) return undefined;
  return readdirSync(runsDir)
    .filter((d) => d.startsWith(`${setName}-`) && !existsSync(join(runsDir, d, 'report.json')))
    .sort()
    .pop();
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
  mkdirSync(home, { recursive: true });
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(buildDir, 'index.js'), ...args, '--json'], {
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        WIGOLO_DATA_DIR: join(home, '.wigolo'),
        WIGOLO_CONFIG_PATH: join(home, '.wigolo', 'config.json'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (exitCode) => {
      clearTimeout(timer);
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
  const buildDir = resolve(opts.buildDir);
  const runId = opts.runId ?? findUnfinishedRun(opts.runsDir, set.name) ?? `${set.name}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const runDir = join(opts.runsDir, runId);
  mkdirSync(join(runDir, 'traces'), { recursive: true });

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
      if (existsSync(file)) {
        traces.push(JSON.parse(readFileSync(file, 'utf8')) as Trace);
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
