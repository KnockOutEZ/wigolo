import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSizeReport, dirBytes, parseSizeArgs, sandboxEnv, warmupOutcome, writeSizeReport, type SizeStep } from '../../../../benchmarks/referee/measure-size.js';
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
});

describe('warmupOutcome', () => {
  // warmup exits 0 even when a component fails, so the exit code alone would record a failed download as ok.
  it('fails a step whose JSON says the component failed, even with exit 0', () => {
    const out = 'progress\n{"browserEngine":"failed","searchSidecar":"skipped","browserEngineError":"download host unreachable"}\n';
    expect(warmupOutcome('browser', out, 0)).toEqual({ ok: false, error: 'download host unreachable' });
  });

  it('passes only when the component field is ok', () => {
    expect(warmupOutcome('reranker', '{"browserEngine":"skipped","reranker":"ok"}\n', 0)).toEqual({ ok: true });
    expect(warmupOutcome('embeddings', '{"browserEngine":"skipped"}\n', 0).ok).toBe(false);
  });

  it('fails on a non-zero exit or unparseable output', () => {
    expect(warmupOutcome('embeddings', '{"embeddings":"ok"}', 1).ok).toBe(false);
    expect(warmupOutcome('browser', 'not json', 0).ok).toBe(false);
  });
});

describe('sandboxEnv', () => {
  const parent = {
    PATH: '/usr/bin', LANG: 'C', LC_ALL: 'C', TMPDIR: '/t', HOME: '/real',
    PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://proxy', NODE_OPTIONS: '--inspect',
    XDG_CONFIG_HOME: '/real/.config', WIGOLO_PLUGINS_DIR: '/real/plugins', npm_config_registry: 'http://evil',
  };

  it('passes only an allowlist from the parent, so a parent download host, proxy or wigolo setting cannot skew the numbers', () => {
    const env = sandboxEnv('/root', parent, 'darwin');
    expect(env).toMatchObject({ PATH: '/usr/bin', LANG: 'C', LC_ALL: 'C', TMPDIR: '/t', HOME: join('/root', 'home'), ONNXRUNTIME_NODE_INSTALL_CUDA: 'skip' });
    for (const k of ['PLAYWRIGHT_DOWNLOAD_HOST', 'HTTPS_PROXY', 'NODE_OPTIONS', 'XDG_CONFIG_HOME', 'WIGOLO_PLUGINS_DIR', 'npm_config_registry']) {
      expect(env[k]).toBeUndefined();
    }
  });

  it('points every cache inside the temp root', () => {
    const env = sandboxEnv('/root', parent, 'win32');
    for (const k of ['HOME', 'USERPROFILE', 'XDG_CACHE_HOME', 'WIGOLO_DATA_DIR', 'PLAYWRIGHT_BROWSERS_PATH', 'npm_config_cache', 'APPDATA', 'LOCALAPPDATA']) {
      expect(env[k]?.startsWith('/root')).toBe(true);
    }
  });
});
