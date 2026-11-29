import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSizeReport, dirBytes, parseSizeArgs, writeSizeReport, type SizeStep } from '../../../../benchmarks/referee/measure-size.js';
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
  runId: 'size-x', version: '0.3.4', build: 'wigolo@0.3.4', tarballBytes: 5_000_000, packageCount: 420, homeAfterInstallBytes: 0, steps,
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
    expect(r.summary['size.firstUseTotalBytes']).toBe(430_000_000);
    expect(r.tasks.find((t) => t.taskId === 'reranker')).toMatchObject({ ok: false, outcome: 'failed' });
    expect(r.tasks.find((t) => t.taskId === 'reranker')?.detail).toContain('network down');
  });

  it('records that CUDA downloads were skipped, so the numbers are read with that in mind', () => {
    expect(buildSizeReport(input).tasks.find((t) => t.taskId === 'install')?.detail).toContain('ONNXRUNTIME_NODE_INSTALL_CUDA=skip');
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
