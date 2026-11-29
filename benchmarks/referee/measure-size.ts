import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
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
  tarballBytes: number;
  packageCount: number;
  /** Anything the install itself wrote under the temp HOME (postinstall downloads). */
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
    'size.firstUseTotalBytes': ok.reduce((sum, s) => sum + s.bytes, 0),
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
        ...(s.id === 'install' ? [`${input.packageCount} packages`, CUDA_NOTE] : []),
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

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd?: string): { exitCode: number | null; stdout: string; stderr: string; ms: number } {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { env, cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60_000 });
  return { exitCode: r.status, stdout: r.stdout ?? '', stderr: (r.stderr ?? '') + (r.error ? String(r.error) : ''), ms: Date.now() - t0 };
}

/** Inherited WIGOLO_* settings could point outside the sandbox, so none are passed on. Every cache goes under the temp root. */
function sandboxEnv(root: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('WIGOLO_') && !k.toLowerCase().startsWith('npm_config_')) env[k] = v;
  const home = join(root, 'home');
  return {
    ...env,
    HOME: home, USERPROFILE: home, XDG_CACHE_HOME: join(home, '.cache'),
    WIGOLO_DATA_DIR: join(home, '.wigolo'), WIGOLO_CONFIG_PATH: join(home, '.wigolo', 'config.json'),
    PLAYWRIGHT_BROWSERS_PATH: join(home, '.cache', 'ms-playwright'),
    ONNXRUNTIME_NODE_INSTALL_CUDA: 'skip',
    npm_config_cache: join(root, 'npm-cache'), npm_config_update_notifier: 'false',
  };
}

const tail = (s: string): string => s.trim().split('\n').slice(-3).join(' ').slice(-300);

/** Installs the build into a fresh temp prefix and HOME, then triggers each first-use download and records what it added. */
export function measureSize(args: SizeArgs, repoRoot: string, runsDir: string): { runDir: string; report: Report } {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const root = mkdtempSync(join(tmpdir(), 'wigolo-size-'));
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
      ? run(npm, ['pack', '--json', '--pack-destination', packDir], packEnv, repoRoot)
      : run(npm, ['pack', `wigolo@${args.version}`, '--json', '--pack-destination', packDir], packEnv, packDir);
    if (pack.exitCode !== 0) throw new Error(`npm pack failed: ${tail(pack.stderr)}`);
    const tarball = join(packDir, (JSON.parse(pack.stdout) as Array<{ filename: string }>)[0].filename);
    const spec = args.mode === 'source' ? tarball : `wigolo@${args.version}`;

    const inst = run(npm, ['install', spec, '--no-audit', '--no-fund', '--loglevel=error'], env, prefix);
    const modules = join(prefix, 'node_modules');
    const lock = existsSync(join(modules, '.package-lock.json'))
      ? (JSON.parse(readFileSync(join(modules, '.package-lock.json'), 'utf8')) as { packages?: Record<string, unknown> }) : {};
    const pkgVersion = (JSON.parse(readFileSync(join(modules, 'wigolo', 'package.json'), 'utf8')) as { version: string }).version;
    const steps: SizeStep[] = [{
      id: 'install', ok: inst.exitCode === 0, exitCode: inst.exitCode, durationMs: inst.ms, bytes: dirBytes(modules),
      ...(inst.exitCode === 0 ? {} : { error: tail(inst.stderr) }),
    }];
    const homeAfterInstallBytes = dirBytes(home);

    const entry = join(modules, 'wigolo', 'dist', 'index.js');
    for (const c of COMPONENTS) {
      const before = dirBytes(home) + dirBytes(prefix);
      const w = run(process.execPath, [entry, 'warmup', `--${c}`, '--json'], env, home);
      const bytes = dirBytes(home) + dirBytes(prefix) - before;
      steps.push({ id: c, ok: w.exitCode === 0, exitCode: w.exitCode, durationMs: w.ms, bytes, ...(w.exitCode === 0 ? {} : { error: tail(w.stderr || w.stdout) }) });
    }

    let version = pkgVersion;
    if (args.mode === 'source') {
      const sha = run('git', ['-C', repoRoot, 'rev-parse', '--short', 'HEAD'], process.env);
      version = `${pkgVersion}+${sha.exitCode === 0 ? sha.stdout.trim() : 'nogit'}`;
    }
    const runId = args.runId ?? `size-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const report = buildSizeReport({
      runId, version, build: args.mode === 'source' ? `source: ${basename(tarball)}` : spec,
      tarballBytes: statSync(tarball).size, packageCount: Object.keys(lock.packages ?? {}).filter((k) => k !== '').length,
      homeAfterInstallBytes, steps,
    });
    return { runDir: writeSizeReport(runsDir, report), report };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
