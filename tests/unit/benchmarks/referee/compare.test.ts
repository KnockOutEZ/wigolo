import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { compareReports, formatTable } from '../../../../benchmarks/referee/compare.js';
import type { Report } from '../../../../benchmarks/referee/types.js';

const report = (over: Partial<Report['summary']> = {}, set = 'toy'): Report => ({
  runId: 'r', set, date: '', version: '', build: '',
  machine: { os: '', arch: '', node: '', cpus: 1 },
  summary: { total: 4, passed: 4, failed: 0, durationMs: 1000, ...over },
  tasks: [],
});

const root = mkdtempSync(join(tmpdir(), 'referee-compare-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (name: string, r: unknown) => {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'report.json'), typeof r === 'string' ? r : JSON.stringify(r));
  return dir;
};
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const run = (a: string, b: string) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'benchmarks/referee/compare-cli.ts', a, b], {
    encoding: 'utf8',
    cwd: repoRoot,
    timeout: 60000,
  });

describe('compareReports', () => {
  it('marks a worse gated metric as a regression so a before/after claim cannot hide it', () => {
    const c = compareReports(report(), report({ passed: 3, failed: 1 }));
    const passed = c.rows.find((r) => r.metric === 'summary.passed')!;
    expect(passed).toMatchObject({ a: 4, b: 3, delta: -1, mark: 'regression' });
    expect(c.failed).toBe(true);
  });

  it('does not gate on a worse ungated metric', () => {
    const c = compareReports(report(), report({ durationMs: 5000 }));
    expect(c.rows.find((r) => r.metric === 'summary.durationMs')!.mark).toBe('regression');
    expect(c.failed).toBe(false);
  });

  it('prints unknown metrics but never gates on them', () => {
    const a = report(); const b = report();
    (a.summary as Record<string, number>).mystery = 1;
    (b.summary as Record<string, number>).mystery = 9;
    const c = compareReports(a, b);
    expect(c.rows.find((r) => r.metric === 'summary.mystery')).toMatchObject({ delta: 8, mark: '' });
    expect(c.failed).toBe(false);
  });

  it('treats a gated metric missing from one side as a regression', () => {
    const b = report();
    delete (b.summary as Partial<Report['summary']>).passed;
    const c = compareReports(report(), b);
    expect(c.rows.find((r) => r.metric === 'summary.passed')).toMatchObject({ b: undefined, mark: 'regression' });
    expect(c.failed).toBe(true);
    expect(formatTable(c.rows)).toContain('missing');
  });

  it('warns on different sets', () => {
    expect(compareReports(report({}, 'a'), report({}, 'b')).warnings[0]).toMatch(/different sets/);
  });
});

describe('referee:compare CLI', () => {
  it('prints both values and the delta, exits 1 on a gated regression', () => {
    const r = run(write('a1', report()), write('b1', report({ passed: 3, failed: 1 })));
    expect(r.stdout).toMatch(/summary\.passed\s+4\s+3\s+-1\s+REGRESSION \(gate\)/);
    expect(r.stdout).toMatch(/summary\.failed\s+0\s+1\s+\+1/);
    expect(r.status).toBe(1);
  }, 30000);

  it('exits 0 when nothing gated got worse', () => {
    const r = run(write('a2', report()), write('b2', report({ durationMs: 900 })));
    expect(r.stdout).toMatch(/summary\.durationMs\s+1000\s+900\s+-100\s+improvement/);
    expect(r.status).toBe(0);
  }, 30000);

  it('exits 2 on unreadable input', () => {
    expect(run(write('a3', report()), write('b3', 'not json')).status).toBe(2);
    expect(run(join(root, 'nope'), join(root, 'nope2')).status).toBe(2);
  }, 30000);

  it('treats valid JSON that is not a report as bad input, not a pass', () => {
    expect(run(write('a4', {}), write('b4', {})).status).toBe(2);
    expect(run(write('a5', report()), write('b5', [])).status).toBe(2);
  }, 30000);

  it('prints delta 0 and no mark for equal values', () => {
    const r = run(write('a6', report()), write('b6', report()));
    expect(r.stdout).toMatch(/summary\.passed\s+4\s+4\s+0\s*\n/);
    expect(r.status).toBe(0);
  }, 30000);
});
