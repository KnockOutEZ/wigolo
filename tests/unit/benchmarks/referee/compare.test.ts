import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { compareReports, formatTable } from '../../../../benchmarks/referee/compare.js';
import { METRICS } from '../../../../benchmarks/referee/gates.js';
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
  it('marks a gated metric worse than its tolerance as a regression so a before/after claim cannot hide it', () => {
    const c = compareReports(report({ total: 10, passed: 10 }), report({ total: 10, passed: 6, failed: 4 }));
    const passed = c.rows.find((r) => r.metric === 'summary.passed')!;
    expect(passed).toMatchObject({ a: 10, b: 6, delta: -4, mark: 'regression' });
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

const withMetric = (metric: string, value: number): Report => {
  const r = report();
  (r.summary as Record<string, number>)[metric.replace(/^summary\./, '')] = value;
  return r;
};
const rowFor = (metric: string, a: number, b: number) => {
  const c = compareReports(withMetric(metric, a), withMetric(metric, b));
  return { row: c.rows.find((r) => r.metric === metric)!, failed: c.failed };
};
const gated = Object.entries(METRICS).filter(([, rule]) => rule.gate);

describe('compare tolerances', () => {
  it('gives every gated metric a tolerance with a written source, so no gate trips on unexplained slack', () => {
    expect(gated.length).toBeGreaterThan(0);
    for (const [metric, rule] of gated) {
      if (!rule.gate) continue;
      expect(rule.tolerance.amount, metric).toBeGreaterThanOrEqual(0);
      expect(rule.tolerance.source.length, metric).toBeGreaterThan(20);
    }
  });

  it('passes two installs of one version 1,157 bytes apart, the spread seen between two installs of 0.3.4', () => {
    const { row, failed } = rowFor('summary.size.installBytes', 754755493, 754755493 + 1157);
    expect(row).toMatchObject({ delta: 1157, mark: 'within tolerance' });
    expect(failed).toBe(false);
  });

  it('still fails an install size change well past its tolerance, so the gate keeps its teeth', () => {
    const { row, failed } = rowFor('summary.size.installBytes', 754755493, 754755493 + 10_000_000);
    expect(row.mark).toBe('regression');
    expect(failed).toBe(true);
  });

  it('passes each gated number worse by exactly its tolerance and fails it one worse than that', () => {
    const counts = gated.filter(([, rule]) => rule.gate && rule.tolerance.amount > 0);
    expect(counts.map(([m]) => m)).toContain('summary.searchqa.found');
    for (const [metric, rule] of counts) {
      if (!rule.gate) continue;
      const t = rule.tolerance.amount;
      const sign = rule.direction === 'higher-better' ? -1 : 1;
      const base = 50;
      const atEdge = rowFor(metric, base, base + sign * t);
      expect(atEdge.row.mark, metric).toBe('within tolerance');
      expect(atEdge.failed, metric).toBe(false);
      const past = rowFor(metric, base, base + sign * (t + 1));
      expect(past.row.mark, metric).toBe('regression');
      expect(past.failed, metric).toBe(true);
    }
  });

  it('keeps the honesty counts exact: one more off-topic set or wrong page claimed as success fails', () => {
    for (const metric of ['summary.offtopic.offTopic', 'summary.fetch.wrongAsSuccess']) {
      const rule = METRICS[metric];
      expect(rule.gate && rule.tolerance, metric).toMatchObject({ amount: 0 });
      const { row, failed } = rowFor(metric, 0, 1);
      expect(row.mark, metric).toBe('regression');
      expect(failed, metric).toBe(true);
    }
  });

  it('keeps leftover processes exact, since one leftover process is a defect and not run-to-run noise', () => {
    const { row, failed } = rowFor('summary.runtime.leftoverProcesses', 0, 1);
    expect(row.mark).toBe('regression');
    expect(failed).toBe(true);
  });

  it('does not apply a tolerance to a gated metric missing from one side', () => {
    const b = report();
    delete (b.summary as Partial<Report['summary']>).passed;
    expect(compareReports(report(), b).failed).toBe(true);
  });

  it('marks a better value as an improvement, never as within tolerance', () => {
    expect(rowFor('summary.searchqa.found', 10, 11).row.mark).toBe('improvement');
  });
});

describe('referee:compare CLI', () => {
  it('prints both values and the delta, exits 1 on a gated regression', () => {
    const r = run(write('a1', report({ total: 10, passed: 10 })), write('b1', report({ total: 10, passed: 6, failed: 4 })));
    expect(r.stdout).toMatch(/summary\.passed\s+10\s+6\s+-4\s+REGRESSION \(gate\)/);
    expect(r.stdout).toMatch(/summary\.failed\s+0\s+4\s+\+4\s+REGRESSION \(gate\)/);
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

  it('prints "within tolerance" and exits 0 for a gated change inside its tolerance', () => {
    const a = withMetric('summary.size.installBytes', 754755493);
    const b = withMetric('summary.size.installBytes', 754755493 + 1157);
    const r = run(write('a7', a), write('b7', b));
    expect(r.stdout).toMatch(/summary\.size\.installBytes\s+754755493\s+754756650\s+\+1157\s+within tolerance/);
    expect(r.status).toBe(0);
  }, 30000);

  it('prints delta 0 and no mark for equal values', () => {
    const r = run(write('a6', report()), write('b6', report()));
    expect(r.stdout).toMatch(/summary\.passed\s+4\s+4\s+0\s*\n/);
    expect(r.status).toBe(0);
  }, 30000);
});
