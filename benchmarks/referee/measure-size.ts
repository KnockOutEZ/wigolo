import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { renderMarkdown } from './runner.js';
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

const PASS_THROUGH = /^(PATH|Path|TMPDIR|TEMP|TMP|LANG|LC_\w+|SystemRoot|SYSTEMROOT|ComSpec|COMSPEC|PATHEXT)$/;

/** Only an allowlist reaches the child, so a parent proxy, download host or WIGOLO_* setting cannot skew the numbers. Every cache sits in the temp root. */
export function sandboxEnv(root: string, parent: NodeJS.ProcessEnv = process.env, plat: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(parent)) if (PASS_THROUGH.test(k)) env[k] = v;
  const home = join(root, 'home');
  return {
    ...env,
    HOME: home, USERPROFILE: home, XDG_CACHE_HOME: join(home, '.cache'),
    ...(plat === 'win32' ? { APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') } : {}),
    WIGOLO_DATA_DIR: join(home, '.wigolo'), WIGOLO_CONFIG_PATH: join(home, '.wigolo', 'config.json'),
    PLAYWRIGHT_BROWSERS_PATH: join(home, '.cache', 'ms-playwright'),
    ONNXRUNTIME_NODE_INSTALL_CUDA: 'skip',
    npm_config_cache: join(root, 'npm-cache'), npm_config_update_notifier: 'false',
  };
}

let child: ChildProcess | undefined;

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd?: string): Promise<{ exitCode: number | null; stdout: string; stderr: string; ms: number }> {
  const t0 = Date.now();
  return new Promise((done) => {
    const c = spawn(cmd, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child = c;
    let stdout = '';
    let stderr = '';
    c.stdout.on('data', (d) => { stdout += d; });
    c.stderr.on('data', (d) => { stderr += d; });
    c.on('error', (e) => { stderr += String(e); });
    c.on('close', (exitCode) => { child = undefined; done({ exitCode, stdout, stderr, ms: Date.now() - t0 }); });
  });
}

const tail = (s: string): string => s.trim().split('\n').slice(-3).join(' ').slice(-300);

/** Installs the build into a fresh temp prefix and HOME, then triggers each first-use download and records what it added. */
export async function measureSize(args: SizeArgs, repoRoot: string, runsDir: string): Promise<{ runDir: string; report: Report }> {
  const root = mkdtempSync(join(tmpdir(), 'wigolo-size-'));
  // The temp root holds about 1.5 GB, so an interrupted run must not leave it behind.
  const onSignal = (code: number) => (): void => {
    child?.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
    process.exit(code);
  };
  const handlers = [['SIGINT', onSignal(130)], ['SIGTERM', onSignal(143)]] as const;
  for (const [sig, h] of handlers) process.on(sig, h);
  const npmCli = npmCliPath(process.execPath, process.platform, process.env);
  const npm = (npmArgs: string[], env: NodeJS.ProcessEnv, cwd: string) => run(process.execPath, [npmCli, ...npmArgs], env, cwd);
  try {
    const env = sandboxEnv(root);
    const home = join(root, 'home');
    const prefix = join(root, 'install');
    const packDir = join(root, 'pack');
    for (const d of [home, prefix, packDir]) mkdirSync(d, { recursive: true });
    writeFileSync(join(prefix, 'package.json'), '{"private":true}');

    // The tarball is fetched with its own cache so the install below starts cold.
    const packEnv = { ...env, npm_config_cache: join(root, 'pack-cache') };
    const pack = args.mode === 'source'
      ? await npm(['pack', '--json', '--pack-destination', packDir], packEnv, repoRoot)
      : await npm(['pack', `wigolo@${args.version}`, '--json', '--pack-destination', packDir], packEnv, packDir);
    if (pack.exitCode !== 0) throw new Error(`npm pack failed: ${tail(pack.stderr)}`);
    const tarball = join(packDir, (JSON.parse(pack.stdout) as Array<{ filename: string }>)[0].filename);
    const spec = args.mode === 'source' ? tarball : `wigolo@${args.version}`;
    const npmVersion = (await npm(['--version'], env, prefix)).stdout.trim();

    const inst = await npm(['install', spec, '--no-audit', '--no-fund', '--loglevel=error'], env, prefix);
    const modules = join(prefix, 'node_modules');
    const installed = inst.exitCode === 0 && existsSync(join(modules, 'wigolo', 'package.json'));
    const steps: SizeStep[] = [{
      id: 'install', ok: installed, exitCode: inst.exitCode, durationMs: inst.ms, bytes: dirBytes(modules),
      ...(installed ? {} : { error: tail(inst.stderr) || 'wigolo missing after install' }),
    }];
    const homeAfterInstallBytes = dirBytes(home);
    const lock = installed && existsSync(join(modules, '.package-lock.json'))
      ? (JSON.parse(readFileSync(join(modules, '.package-lock.json'), 'utf8')) as { packages?: Record<string, unknown> }) : {};

    if (installed) {
      for (const c of COMPONENTS) {
        const before = dirBytes(home) + dirBytes(prefix);
        const w = await run(process.execPath, stepCommand(c, modules), env, home);
        const bytes = dirBytes(home) + dirBytes(prefix) - before;
        const outcome = c === 'browser'
          ? (w.exitCode === 0 ? { ok: true } : { ok: false, error: w.stderr || `exit ${w.exitCode}` })
          : warmupOutcome(c, w.stdout, w.exitCode);
        steps.push({ id: c, ok: outcome.ok, exitCode: w.exitCode, durationMs: w.ms, bytes, ...(outcome.error ? { error: tail(outcome.error) } : {}) });
      }
    }

    const pkgVersion = (JSON.parse(readFileSync(join(installed ? join(modules, 'wigolo') : repoRoot, 'package.json'), 'utf8')) as { version: string }).version;
    let version = args.mode === 'published' ? args.version : pkgVersion;
    if (args.mode === 'source') {
      const sha = await run('git', ['-C', repoRoot, 'rev-parse', '--short', 'HEAD'], process.env);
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
    rmSync(root, { recursive: true, force: true });
  }
}
