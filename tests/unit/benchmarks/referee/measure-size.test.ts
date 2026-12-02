import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import {
  browserOutcome, buildSizeReport, cleanup, dirBytes, measureStep, npmCliPath, parseSizeArgs, runChild, sandboxEnv, setRoot, stepCommand, warmupOutcome,
  writeSizeReport, type SizeStep,
} from '../../../../benchmarks/referee/measure-size.js';
import { compareReports, loadReport } from '../../../../benchmarks/referee/compare.js';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'referee-size-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('dirBytes', () => {
  it('sums file bytes recursively so nested model and browser files count', () => {
    mkdirSync(join(root, 'a', 'b'), { recursive: true });
    writeFileSync(join(root, 'top.bin'), Buffer.alloc(100));
    writeFileSync(join(root, 'a', 'b', 'deep.bin'), Buffer.alloc(250));
    expect(dirBytes(root)).toBe(350);
  });

  it('is 0 for a missing dir, so a component that wrote nothing reads as 0 rather than throwing', () => {
    expect(dirBytes(join(root, 'nope'))).toBe(0);
  });

  it('does not follow symlinks and counts a hard-linked file once, so shared files are not double-counted', () => {
    const outside = mkdtempSync(join(tmpdir(), 'referee-size-out-'));
    try {
      writeFileSync(join(outside, 'big.bin'), Buffer.alloc(10_000));
      symlinkSync(outside, join(root, 'link'));
      writeFileSync(join(root, 'f.bin'), Buffer.alloc(40));
      linkSync(join(root, 'f.bin'), join(root, 'g.bin'));
      expect(dirBytes(root)).toBe(40);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('parseSizeArgs', () => {
  it('measures the current source when no version is given', () => {
    expect(parseSizeArgs([])).toEqual({ mode: 'source' });
  });

  it('measures a published version with --published', () => {
    expect(parseSizeArgs(['--published', '0.3.4', '--run', 'r1'])).toEqual({ mode: 'published', version: '0.3.4', runId: 'r1' });
  });

  it('rejects a value flag with no operand instead of silently measuring the source', () => {
    expect(() => parseSizeArgs(['--published'])).toThrow(/needs a value/);
    expect(() => parseSizeArgs(['--published', '--run', 'x'])).toThrow(/needs a value/);
  });

  it('rejects a version that is not a plain semver, since it becomes an npm spec', () => {
    expect(() => parseSizeArgs(['--published', 'latest; rm -rf'])).toThrow(/version/);
  });

  it('refuses an unknown flag or stray argument instead of measuring the source, which downloads about 1 GB', () => {
    expect(() => parseSizeArgs(['--publish', '0.3.4'])).toThrow(/unknown flag "--publish"/);
    expect(() => parseSizeArgs(['--build', 'dist'])).toThrow(/unknown flag "--build"/);
    expect(() => parseSizeArgs(['0.3.4'])).toThrow(/unexpected argument "0.3.4"/);
  });
});

const steps: SizeStep[] = [
  { id: 'install', ok: true, exitCode: 0, durationMs: 30_000, bytes: 800_000_000 },
  { id: 'browser', ok: true, exitCode: 0, durationMs: 20_000, bytes: 300_000_000 },
  { id: 'reranker', ok: false, exitCode: 1, durationMs: 5_000, bytes: 1_000, error: 'network down' },
  { id: 'embeddings', ok: true, exitCode: 0, durationMs: 8_000, bytes: 130_000_000 },
];
const input = {
  runId: 'size-x', version: '0.3.4', build: 'wigolo@0.3.4', npmVersion: '10.9.2', tarballBytes: 5_000_000, packageCount: 420, homeAfterInstallBytes: 0, steps,
};

describe('buildSizeReport', () => {
  it('reports install size, time and per-download bytes under size.* keys', () => {
    const r = buildSizeReport(input);
    expect(r.set).toBe('size');
    expect(r.summary).toMatchObject({
      total: 4, passed: 3, failed: 1, durationMs: 63_000,
      'size.tarballBytes': 5_000_000,
      'size.installBytes': 800_000_000,
      'size.installMs': 30_000,
      'size.packageCount': 420,
      'size.download.browserBytes': 300_000_000,
      'size.download.embeddingsBytes': 130_000_000,
    });
  });

  it('omits a failed download rather than reporting a partial size as if it were the real cost', () => {
    const r = buildSizeReport(input);
    expect(r.summary['size.download.rerankerBytes']).toBeUndefined();
    expect(r.summary['size.firstUseTotalBytes']).toBeUndefined();
    expect(r.tasks.find((t) => t.taskId === 'reranker')).toMatchObject({ ok: false, outcome: 'failed' });
    expect(r.tasks.find((t) => t.taskId === 'reranker')?.detail).toContain('network down');
  });

  it('totals first-use downloads only when every one succeeded, so a partial total never looks like an improvement', () => {
    const allOk = buildSizeReport({ ...input, steps: steps.map((s) => ({ ...s, ok: true })) });
    expect(allOk.summary['size.firstUseTotalBytes']).toBe(430_001_000);
  });

  it('reports a failed install as a failed step with no install metrics, instead of crashing', () => {
    const r = buildSizeReport({ ...input, steps: [{ id: 'install', ok: false, exitCode: 1, durationMs: 9, bytes: 0, error: 'E404 not found' }] });
    expect(r.summary.failed).toBe(1);
    expect(r.summary['size.installBytes']).toBeUndefined();
    expect(r.summary['size.firstUseTotalBytes']).toBeUndefined();
    expect(r.tasks[0].detail).toContain('E404 not found');
  });

  it('records the CUDA skip and the npm version, so the numbers are read with that in mind', () => {
    const detail = buildSizeReport(input).tasks.find((t) => t.taskId === 'install')?.detail;
    expect(detail).toContain('ONNXRUNTIME_NODE_INSTALL_CUDA=skip');
    expect(detail).toContain('npm 10.9.2');
    expect(buildSizeReport(input).tasks.find((t) => t.taskId === 'browser')?.detail).toContain('host dependency installation excluded');
  });
});

describe('writeSizeReport', () => {
  it('writes report.json and report.md that referee:compare can load and diff', () => {
    const a = writeSizeReport(join(root, 'runs'), buildSizeReport(input));
    const b = writeSizeReport(join(root, 'runs'), buildSizeReport({ ...input, runId: 'size-y', steps: [{ ...steps[0], bytes: 900_000_000 }, ...steps.slice(1)] }));
    const rows = compareReports(loadReport(a), loadReport(b)).rows;
    expect(rows.find((r) => r.metric === 'summary.size.installBytes')?.delta).toBe(100_000_000);
    expect(loadReport(a).runId).toBe('size-x');
  });

  // Install size is the Phase 2 target, so a bigger install fails the compare; a slower (network-bound) install does not.
  it('gates a larger install but not a slower one', () => {
    const base = buildSizeReport(input);
    const bigger = buildSizeReport({ ...input, runId: 'size-big', steps: [{ ...steps[0], bytes: 900_000_000 }, ...steps.slice(1)] });
    const slower = buildSizeReport({ ...input, runId: 'size-slow', steps: [{ ...steps[0], durationMs: 90_000 }, ...steps.slice(1)] });
    expect(compareReports(base, bigger).failed).toBe(true);
    expect(compareReports(base, slower).failed).toBe(false);
  });
});

describe('warmupOutcome', () => {
  // warmup exits 0 even when a component fails, so the exit code alone would record a failed download as ok.
  it('fails a step whose JSON says the component failed, even with exit 0', () => {
    const out = 'progress\n{"browserEngine":"skipped","searchSidecar":"skipped","reranker":"failed","rerankerError":"model host unreachable"}\n';
    expect(warmupOutcome('reranker', out, 0)).toEqual({ ok: false, error: 'model host unreachable' });
  });

  it('passes only when the component field is ok', () => {
    expect(warmupOutcome('reranker', '{"browserEngine":"skipped","reranker":"ok"}\n', 0)).toEqual({ ok: true });
    expect(warmupOutcome('embeddings', '{"browserEngine":"skipped"}\n', 0).ok).toBe(false);
  });

  it('fails on a non-zero exit or unparseable output', () => {
    expect(warmupOutcome('embeddings', '{"embeddings":"ok"}', 1).ok).toBe(false);
    expect(warmupOutcome('reranker', 'not json', 0).ok).toBe(false);
  });
});

describe('sandboxEnv', () => {
  const parent = {
    PATH: '/usr/bin', LANG: 'C', LC_ALL: 'C', TMPDIR: '/t', HOME: '/real',
    PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://proxy', NODE_OPTIONS: '--inspect',
    XDG_CONFIG_HOME: '/real/.config', WIGOLO_PLUGINS_DIR: '/real/plugins', npm_config_registry: 'http://evil',
  };

  it('passes only an allowlist from the parent, so a parent download host, proxy or wigolo setting cannot skew the numbers', () => {
    const env = sandboxEnv(join(root, 'r'), parent, 'darwin');
    expect(env).toMatchObject({ PATH: '/usr/bin', LANG: 'C', LC_ALL: 'C', HOME: join(root, 'r', 'home'), ONNXRUNTIME_NODE_INSTALL_CUDA: 'skip' });
    for (const k of ['PLAYWRIGHT_DOWNLOAD_HOST', 'HTTPS_PROXY', 'NODE_OPTIONS', 'XDG_CONFIG_HOME', 'WIGOLO_PLUGINS_DIR', 'npm_config_registry']) {
      expect(env[k]).toBeUndefined();
    }
  });

  it('points every cache inside the temp root', () => {
    const tempRoot = join(root, 'r');
    const env = sandboxEnv(tempRoot, parent, 'win32');
    for (const k of ['HOME', 'USERPROFILE', 'XDG_CACHE_HOME', 'WIGOLO_DATA_DIR', 'PLAYWRIGHT_BROWSERS_PATH', 'npm_config_cache', 'APPDATA', 'LOCALAPPDATA']) {
      expect(resolve(env[k] ?? '').startsWith(resolve(tempRoot))).toBe(true);
    }
  });

  // The browser download archive goes to the temp dir and is only removed by the CLI's own finally, so a Ctrl-C
  // mid-download would strand it in the host temp dir; inside the root, cleanup removes it, and outside HOME and the
  // install tree it never counts in the measured bytes.
  it('gives the child a temp dir inside the root but outside HOME and the install tree, whatever the parent sets', () => {
    const tempRoot = join(root, 'r');
    const env = sandboxEnv(tempRoot, { ...parent, TMP: '/t2', TEMP: '/t3' }, 'darwin');
    for (const k of ['TMPDIR', 'TMP', 'TEMP']) {
      const dir = resolve(env[k] ?? '');
      expect(dir.startsWith(resolve(tempRoot) + sep)).toBe(true);
      expect(dir.startsWith(resolve(tempRoot, 'home'))).toBe(false);
      expect(dir.startsWith(resolve(tempRoot, 'install'))).toBe(false);
    }
  });
});

describe('stepCommand', () => {
  const tree = (): string => {
    const modules = join(root, 'node_modules');
    mkdirSync(join(modules, 'wigolo', 'dist'), { recursive: true });
    mkdirSync(join(modules, 'playwright'), { recursive: true });
    writeFileSync(join(modules, 'wigolo', 'package.json'), '{"name":"wigolo"}');
    writeFileSync(join(modules, 'playwright', 'package.json'), '{"name":"playwright","bin":{"playwright":"cli.js"}}');
    return modules;
  };

  // warmup --browser can run install-deps as root or with passwordless sudo, which changes the host; the benchmark only downloads.
  it('downloads the browser with the installed browser engine CLI, never through warmup', () => {
    const modules = tree();
    expect(stepCommand('browser', modules)).toEqual([join(realpathSync(modules), 'playwright', 'cli.js'), 'install', 'chromium']);
  });

  it('runs the model downloads through warmup like a user would', () => {
    const modules = tree();
    expect(stepCommand('reranker', modules)).toEqual([join(modules, 'wigolo', 'dist', 'index.js'), 'warmup', '--reranker', '--json']);
  });
});

describe('npmCliPath', () => {
  // Spawning npm's JS entry with node avoids a shell, which on Windows would split a temp path containing spaces.
  it('prefers npm_execpath when it is npm itself', () => {
    expect(npmCliPath('/opt/node/bin/node', 'darwin', { npm_execpath: '/x/npm/bin/npm-cli.js' })).toBe('/x/npm/bin/npm-cli.js');
  });

  it('ignores npm_execpath from another package manager and finds npm next to node', () => {
    expect(npmCliPath('/opt/node/bin/node', 'linux', { npm_execpath: '/x/pnpm.cjs' })).toBe('/opt/node/lib/node_modules/npm/bin/npm-cli.js');
    expect(npmCliPath('C:\\Program Files\\nodejs\\node.exe', 'win32', {})).toBe('C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js');
  });
});

describe('browserOutcome', () => {
  it('fails a download that exited 0 but wrote nothing, since 0 bytes cannot be the real browser cost', () => {
    expect(browserOutcome(0, '', '', 0)).toEqual({ ok: false, error: 'exit 0 but nothing was downloaded' });
    expect(browserOutcome(0, '', '', 558_000_000)).toEqual({ ok: true });
  });

  it('takes the error from stdout when stderr is empty, since the browser engine CLI prints download errors there', () => {
    expect(browserOutcome(1, 'Downloading chromium\nError: download failed: host unreachable\n', '', 0).error).toContain('host unreachable');
    expect(browserOutcome(1, 'noise', 'real error', 0).error).toBe('real error');
    expect(browserOutcome(1, '', '', 0).error).toBe('exit 1');
  });
});

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (cond: () => boolean, ms = 5000): Promise<void> => {
  for (const end = Date.now() + ms; !cond(); ) {
    if (Date.now() > end) throw new Error('condition not met');
    await new Promise((r) => setTimeout(r, 25));
  }
};
const sleep = (ms: number) => new Promise<'slept'>((r) => setTimeout(() => r('slept'), ms));

describe('per-step timeout', () => {
  // A hung download (stalled mirror, a prompt) must not hang the benchmark forever.
  it('marks a hung step failed at its timeout instead of waiting for it', async () => {
    setRoot(root);
    const prefix = join(root, 'install');
    mkdirSync(join(prefix, 'node_modules', 'wigolo', 'dist'), { recursive: true });
    writeFileSync(join(prefix, 'node_modules', 'wigolo', 'dist', 'index.js'), 'setInterval(() => {}, 1000);');
    mkdirSync(join(root, 'home'));
    const t0 = Date.now();
    const s = await measureStep('reranker', prefix, { PATH: process.env.PATH }, join(root, 'home'), 500);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(s).toMatchObject({ id: 'reranker', ok: false });
    expect(s.error).toMatch(/timed out after 500 ms/);
  });

  it('resolves a step whose process could not start, instead of waiting for an exit that never comes', async () => {
    setRoot(root);
    const r = await runChild(process.execPath, ['-e', '0'], { PATH: process.env.PATH }, join(root, 'missing-cwd'), 10_000);
    expect(r.exitCode).toBeNull();
    expect(r.stderr).toMatch(/ENOENT/);
  });
});

describe('stopping', () => {
  it('starts no new step once cleanup has begun, so nothing writes into the root while it is removed', async () => {
    setRoot(join(root, 'r'));
    await cleanup();
    const marker = join(root, 'started');
    const r = runChild(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`], { PATH: process.env.PATH }, undefined, 10_000);
    expect(await Promise.race([r, sleep(1000)])).toBe('slept');
    expect(existsSync(marker)).toBe(false);
    setRoot(root);
  });
});

describe.runIf(process.platform !== 'win32')('referee:size signal handling', () => {
  // npm keeps writing its cache and logs (and its own children keep running) after the kill call returns, so removing
  // the root at once left 6-42 MB behind. The CLI must kill the whole group and wait for it before removing the root.
  it('on SIGTERM kills npm and its children, leaves no temp root and exits 143', async () => {
    const tmp = join(root, 'tmp');
    const fakeDir = join(root, 'fake-npm');
    mkdirSync(tmp);
    mkdirSync(fakeDir);
    const pidFile = join(root, 'writer.pid');
    // A fake npm whose own child keeps writing into the npm cache inside the temp root.
    writeFileSync(join(fakeDir, 'npm-cli.js'), `
      const { spawn } = require('child_process');
      const w = spawn(process.execPath, ['-e', ${JSON.stringify(
        "const fs=require('fs'),p=require('path');const d=process.argv[1];setInterval(()=>{fs.mkdirSync(d,{recursive:true});fs.appendFileSync(p.join(d,'log'),'x')},10)",
      )}, process.env.npm_config_cache], { stdio: 'ignore' });
      require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(w.pid));
      setInterval(() => {}, 1000);`);
    const cli = spawn(process.execPath, ['--import', 'tsx', join(__dirname, '../../../../benchmarks/referee/measure-size-cli.ts')], {
      env: { PATH: process.env.PATH, TMPDIR: tmp, npm_execpath: join(fakeDir, 'npm-cli.js') }, stdio: 'ignore',
    });
    const exited = new Promise<number | null>((ok) => cli.once('exit', ok));
    try {
      await until(() => readdirSync(tmp).some((d) => existsSync(join(tmp, d, 'pack-cache', 'log'))), 15_000);
      cli.kill('SIGTERM');
      expect(await exited).toBe(143);
      await sleep(300);
      expect(readdirSync(tmp).filter((d) => d.startsWith('wigolo-size-'))).toEqual([]);
      expect(alive(Number(readFileSync(pidFile, 'utf8')))).toBe(false);
    } finally {
      cli.kill('SIGKILL');
      try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch { /* gone */ }
    }
  }, 30_000);
});
