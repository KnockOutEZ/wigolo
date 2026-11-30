import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { killGroup, renderMarkdown } from './runner.js';
import type { Report } from './types.js';

export type SizeArgs = ({ mode: 'source' } | { mode: 'published'; version: string }) & { runId?: string };

export interface SizeStep {
  id: 'install' | Component;
  ok: boolean;
  exitCode: number | null;
  durationMs: number;
  /** Bytes the step added: the installed tree for `install`, the growth of the temp HOME and install tree for a download. */
  bytes: number;
  error?: string;
}

export interface SizeInput {
  runId: string;
  version: string;
  build: string;
  npmVersion: string;
  tarballBytes: number;
  packageCount: number;
  /** Tool caches the install wrote under the temp HOME (node-gyp headers etc.); machine-dependent, not wigolo downloads. */
  homeAfterInstallBytes: number;
  steps: SizeStep[];
}

export const COMPONENTS = ['browser', 'reranker', 'embeddings'] as const;
type Component = (typeof COMPONENTS)[number];

const CUDA_NOTE = 'ONNXRUNTIME_NODE_INSTALL_CUDA=skip (as CI)';
const MB = (n: number): string => `${(n / 1e6).toFixed(1)} MB`;

/** Apparent size of every regular file below `path`. Symlinks are not followed; a hard-linked file counts once. */
export function dirBytes(path: string): number {
  const seen = new Set<string>();
  const walk = (p: string): number => {
    let st;
    try { st = lstatSync(p); } catch { return 0; }
    if (st.isDirectory()) return readdirSync(p).reduce((sum, name) => sum + walk(join(p, name)), 0);
    if (!st.isFile()) return 0;
    const key = `${st.dev}:${st.ino}`;
    if (seen.has(key)) return 0;
    seen.add(key);
    return st.size;
  };
  return walk(path);
}

export function parseSizeArgs(argv: string[]): SizeArgs {
  const value = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    if (i === -1) return undefined;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`--${name} needs a value`);
    return v;
  };
  const version = value('published');
  const runId = value('run');
  if (version !== undefined && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`--published needs a version like 0.3.4, got "${version}"`);
  return { ...(version ? { mode: 'published' as const, version } : { mode: 'source' as const }), ...(runId ? { runId } : {}) };
}

export function buildSizeReport(input: SizeInput): Report {
  const install = input.steps.find((s) => s.id === 'install');
  const downloads = input.steps.filter((s) => s.id !== 'install');
  const ok = downloads.filter((s) => s.ok);
  const metrics: Record<string, number> = {
    'size.tarballBytes': input.tarballBytes,
    ...(install?.ok ? { 'size.installBytes': install.bytes, 'size.installMs': install.durationMs, 'size.packageCount': input.packageCount } : {}),
    'size.homeAfterInstallBytes': input.homeAfterInstallBytes,
    ...Object.fromEntries(ok.map((s) => [`size.download.${s.id}Bytes`, s.bytes])),
    ...Object.fromEntries(ok.map((s) => [`size.download.${s.id}Ms`, s.durationMs])),
    ...(ok.length === COMPONENTS.length ? { 'size.firstUseTotalBytes': ok.reduce((sum, s) => sum + s.bytes, 0) } : {}),
  };
  const failed = input.steps.filter((s) => !s.ok).length;
  return {
    runId: input.runId, set: 'size', date: new Date().toISOString(), version: input.version, build: input.build,
    machine: { os: `${platform()} ${release()}`, arch: arch(), node: process.version, cpus: cpus().length },
    summary: {
      total: input.steps.length, passed: input.steps.length - failed, failed,
      durationMs: input.steps.reduce((sum, s) => sum + s.durationMs, 0), ...metrics,
    },
    tasks: input.steps.map((s) => ({
      taskId: s.id, ok: s.ok, exitCode: s.exitCode, durationMs: s.durationMs, outcome: s.ok ? 'ok' : 'failed',
      detail: [
        s.ok ? MB(s.bytes) : `failed: ${s.error ?? 'unknown error'} (${MB(s.bytes)} written before failing)`,
        ...(s.id === 'browser' ? ['download only; host dependency installation excluded'] : []),
        ...(s.id === 'install' ? [`${input.packageCount} packages`, `npm ${input.npmVersion}`, CUDA_NOTE] : []),
      ].join('; '),
    })),
  };
}

/** Same layout as a referee run, so `npm run referee:compare` diffs two size runs. Returns the run dir. */
export function writeSizeReport(runsDir: string, report: Report): string {
  const runDir = join(runsDir, report.runId);
  mkdirSync(runDir, { recursive: true });
  for (const [name, data] of [['report.md', renderMarkdown(report)], ['report.json', JSON.stringify(report, null, 2)]]) {
    writeFileSync(join(runDir, `${name}.tmp`), data);
    renameSync(join(runDir, `${name}.tmp`), join(runDir, name));
  }
  return runDir;
}

const WARMUP_FIELD: Record<Component, string> = { browser: 'browserEngine', reranker: 'reranker', embeddings: 'embeddings' };

/**
 * The node arguments for one download step. The browser uses the same bundled browser engine CLI and browser warmup
 * installs, but download-only: warmup itself may install OS packages (install-deps) as root or with passwordless sudo.
 */
export function stepCommand(c: Component, modules: string): string[] {
  const wigolo = join(modules, 'wigolo');
  if (c !== 'browser') return [join(wigolo, 'dist', 'index.js'), 'warmup', `--${c}`, '--json'];
  const req = createRequire(join(wigolo, 'package.json'));
  const pkgPath = req.resolve('playwright/package.json');
  const bin = (JSON.parse(readFileSync(pkgPath, 'utf8')) as { bin?: string | Record<string, string> }).bin;
  return [join(dirname(pkgPath), typeof bin === 'string' ? bin : bin?.playwright ?? 'cli.js'), 'install', 'chromium'];
}

/** npm's JS entry, run with node directly so no shell splits a path containing spaces (Windows `.cmd` shims need one). */
export function npmCliPath(execPath: string, plat: NodeJS.Platform, parent: NodeJS.ProcessEnv): string {
  const p = plat === 'win32' ? win32 : posix;
  if (parent.npm_execpath && p.basename(parent.npm_execpath) === 'npm-cli.js') return parent.npm_execpath;
  const dir = p.dirname(execPath);
  return plat === 'win32' ? p.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js') : p.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
}

/** `wigolo warmup` exits 0 even when a component fails, so the step passes only when its JSON field says `ok`. */
export function warmupOutcome(c: Component, stdout: string, exitCode: number | null): { ok: boolean; error?: string } {
  let json: Record<string, unknown> | undefined;
  try { json = JSON.parse(stdout.trim().split('\n').pop() ?? '') as Record<string, unknown>; } catch { /* handled below */ }
  const field = WARMUP_FIELD[c];
  if (exitCode === 0 && json?.[field] === 'ok') return { ok: true };
  const reason = typeof json?.[`${field}Error`] === 'string' ? String(json[`${field}Error`]) : undefined;
  return { ok: false, error: reason ?? (json ? `${field}: ${String(json[field] ?? 'missing')}, exit ${exitCode}` : `exit ${exitCode}, no JSON result`) };
}

const PASS_THROUGH = /^(PATH|Path|LANG|LC_\w+|SystemRoot|SYSTEMROOT|ComSpec|COMSPEC|PATHEXT)$/;

/**
 * Only an allowlist reaches the child, so a parent proxy, download host or WIGOLO_* setting cannot skew the numbers.
 * Every cache and the child's temp dir sit in the temp root; the temp dir is outside HOME and the install tree, so a
 * download archive is never measured and an interrupted run cannot leave one in the host temp dir.
 */
export function sandboxEnv(root: string, parent: NodeJS.ProcessEnv = process.env, plat: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(parent)) if (PASS_THROUGH.test(k)) env[k] = v;
  const home = join(root, 'home');
  const tmp = join(root, 'tmp');
  return {
    ...env,
    TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    HOME: home, USERPROFILE: home, XDG_CACHE_HOME: join(home, '.cache'),
    ...(plat === 'win32' ? { APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') } : {}),
    WIGOLO_DATA_DIR: join(home, '.wigolo'), WIGOLO_CONFIG_PATH: join(home, '.wigolo', 'config.json'),
    PLAYWRIGHT_BROWSERS_PATH: join(home, '.cache', 'ms-playwright'),
    ONNXRUNTIME_NODE_INSTALL_CUDA: 'skip',
    npm_config_cache: join(root, 'npm-cache'), npm_config_update_notifier: 'false',
  };
}

/** A step that runs longer is killed and marked failed; the slowest real step (the browser) took about 35 s. */
export const STEP_TIMEOUT_MS = 15 * 60_000;

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const active = new Set<ChildProcess>();
let tempRoot: string | undefined;
let stopping = false;

export function setRoot(root: string): void {
  tempRoot = root;
  stopping = false;
}

/** Kill the child's whole process group and wait for it to close; if it has not closed in time, kill the group again. */
async function stop(c: ChildProcess): Promise<void> {
  const closed = new Promise<boolean>((ok) => c.once('close', () => ok(true)));
  killGroup(c);
  if (await Promise.race([closed, sleep(5000).then(() => false)])) return;
  killGroup(c);
  await Promise.race([closed, sleep(1000)]);
}

/**
 * Stop starting steps, kill every running step's group, wait until each has exited (npm keeps writing its cache and
 * logs until it is gone), then remove the temp root.
 */
export async function cleanup(): Promise<void> {
  stopping = true;
  await Promise.all([...active].map(stop));
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}

export interface ChildResult { exitCode: number | null; stdout: string; stderr: string; ms: number; timedOut: boolean }

/**
 * Runs one step in its own process group (POSIX), so a stop or timeout reaches npm's and the browser engine's children
 * too. Once cleanup has begun it never starts a child and never resolves: the signal handler owns the exit.
 */
export function runChild(cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd: string | undefined, timeoutMs: number): Promise<ChildResult> {
  if (stopping) return new Promise(() => {});
  const t0 = Date.now();
  return new Promise((done) => {
    const c = spawn(cmd, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    active.add(c);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killGroup(c); }, timeoutMs);
    c.stdout?.on('data', (d) => { stdout += d; });
    c.stderr?.on('data', (d) => { stderr += d; });
    const closed = new Promise((ok) => c.once('close', ok));
    let finished = false;
    const finish = (exitCode: number | null, wait: Promise<unknown>): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      // A descendant holding the pipes open can keep `close` from firing; the group is ours, so end it.
      void Promise.race([wait, sleep(2000)]).then(() => {
        killGroup(c);
        active.delete(c);
        if (!stopping) done({ exitCode, stdout, stderr, ms: Date.now() - t0, timedOut });
      });
    };
    // A child that never started (missing binary or cwd) emits `error` and no `exit`.
    c.on('error', (e) => { stderr += String(e); if (c.pid === undefined) finish(null, Promise.resolve()); });
    c.once('exit', (exitCode) => finish(exitCode, closed));
  });
}

const tail = (s: string): string => s.trim().split('\n').slice(-3).join(' ').slice(-300);

/** The browser engine CLI prints download errors on stdout, and an exit 0 that wrote nothing is not a download. */
export function browserOutcome(exitCode: number | null, stdout: string, stderr: string, bytes: number): { ok: boolean; error?: string } {
  if (exitCode !== 0) return { ok: false, error: tail(stderr) || tail(stdout) || `exit ${exitCode}` };
  return bytes > 0 ? { ok: true } : { ok: false, error: 'exit 0 but nothing was downloaded' };
}

/** Triggers one first-use download and records what it added to the temp HOME and the install tree. */
export async function measureStep(c: Component, prefix: string, env: NodeJS.ProcessEnv, home: string, timeoutMs = STEP_TIMEOUT_MS): Promise<SizeStep> {
  const before = dirBytes(home) + dirBytes(prefix);
  const w = await runChild(process.execPath, stepCommand(c, join(prefix, 'node_modules')), env, home, timeoutMs);
  const bytes = dirBytes(home) + dirBytes(prefix) - before;
  const outcome = w.timedOut
    ? { ok: false, error: `timed out after ${timeoutMs} ms` }
    : c === 'browser' ? browserOutcome(w.exitCode, w.stdout, w.stderr, bytes) : warmupOutcome(c, w.stdout, w.exitCode);
  return { id: c, ok: outcome.ok, exitCode: w.exitCode, durationMs: w.ms, bytes, ...(outcome.error ? { error: tail(outcome.error) } : {}) };
}

/** Installs the build into a fresh temp prefix and HOME, then triggers each first-use download and records what it added. */
export async function measureSize(args: SizeArgs, repoRoot: string, runsDir: string): Promise<{ runDir: string; report: Report }> {
  const root = mkdtempSync(join(tmpdir(), 'wigolo-size-'));
  setRoot(root);
  // The temp root holds about 1.5 GB, so an interrupted run must not leave it behind.
  const onSignal = (code: number) => (): void => { void cleanup().finally(() => process.exit(code)); };
  const handlers = [['SIGINT', onSignal(130)], ['SIGTERM', onSignal(143)]] as const;
  for (const [sig, h] of handlers) process.on(sig, h);
  const npmCli = npmCliPath(process.execPath, process.platform, process.env);
  const npm = (npmArgs: string[], env: NodeJS.ProcessEnv, cwd: string, ms = STEP_TIMEOUT_MS) =>
    runChild(process.execPath, [npmCli, ...npmArgs], env, cwd, ms);
  try {
    const env = sandboxEnv(root);
    const home = join(root, 'home');
    const prefix = join(root, 'install');
    const packDir = join(root, 'pack');
    for (const d of [home, prefix, packDir, join(root, 'tmp')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(prefix, 'package.json'), '{"private":true}');

    // The tarball is fetched with its own cache so the install below starts cold.
    const packEnv = { ...env, npm_config_cache: join(root, 'pack-cache') };
    const pack = args.mode === 'source'
      ? await npm(['pack', '--json', '--pack-destination', packDir], packEnv, repoRoot)
      : await npm(['pack', `wigolo@${args.version}`, '--json', '--pack-destination', packDir], packEnv, packDir);
    if (pack.exitCode !== 0) throw new Error(`npm pack failed: ${pack.timedOut ? `timed out after ${STEP_TIMEOUT_MS} ms` : tail(pack.stderr)}`);
    const tarball = join(packDir, (JSON.parse(pack.stdout) as Array<{ filename: string }>)[0].filename);
    const spec = args.mode === 'source' ? tarball : `wigolo@${args.version}`;
    const npmVersion = (await npm(['--version'], env, prefix, 60_000)).stdout.trim();

    const inst = await npm(['install', spec, '--no-audit', '--no-fund', '--loglevel=error'], env, prefix);
    const modules = join(prefix, 'node_modules');
    const installed = inst.exitCode === 0 && existsSync(join(modules, 'wigolo', 'package.json'));
    const steps: SizeStep[] = [{
      id: 'install', ok: installed, exitCode: inst.exitCode, durationMs: inst.ms, bytes: dirBytes(modules),
      ...(installed ? {} : { error: inst.timedOut ? `timed out after ${STEP_TIMEOUT_MS} ms` : tail(inst.stderr) || 'wigolo missing after install' }),
    }];
    const homeAfterInstallBytes = dirBytes(home);
    const lock = installed && existsSync(join(modules, '.package-lock.json'))
      ? (JSON.parse(readFileSync(join(modules, '.package-lock.json'), 'utf8')) as { packages?: Record<string, unknown> }) : {};

    if (installed) {
      for (const c of COMPONENTS) steps.push(await measureStep(c, prefix, env, home));
    }

    const pkgVersion = (JSON.parse(readFileSync(join(installed ? join(modules, 'wigolo') : repoRoot, 'package.json'), 'utf8')) as { version: string }).version;
    let version = args.mode === 'published' ? args.version : pkgVersion;
    if (args.mode === 'source') {
      const sha = await runChild('git', ['-C', repoRoot, 'rev-parse', '--short', 'HEAD'], process.env, undefined, 60_000);
      version = `${pkgVersion}+${sha.exitCode === 0 ? sha.stdout.trim() : 'nogit'}`;
    }
    const runId = args.runId ?? `size-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const report = buildSizeReport({
      runId, version, build: args.mode === 'source' ? `source: ${basename(tarball)}` : spec, npmVersion,
      tarballBytes: statSync(tarball).size, packageCount: Object.keys(lock.packages ?? {}).filter((k) => k !== '').length,
      homeAfterInstallBytes, steps,
    });
    return { runDir: writeSizeReport(runsDir, report), report };
  } finally {
    for (const [sig, h] of handlers) process.off(sig, h);
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
