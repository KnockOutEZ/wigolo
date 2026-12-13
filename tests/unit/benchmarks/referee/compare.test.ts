import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { compareReports, formatTable } from '../../../../benchmarks/referee/compare.js';
import { METRICS, toleranceFor } from '../../../../benchmarks/referee/gates.js';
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

describe('compareReports on an off-topic set that grew', () => {
  type Task = Report['tasks'][number];
  const task = (taskId: string, outcome: string, ok = true): Task => ({ taskId, ok, exitCode: ok ? 0 : 1, durationMs: 10, outcome });
  const offTopicReport = (tasks: Task[]): Report => {
    const passed = tasks.filter((t) => t.ok).length;
    const count = (o: string) => tasks.filter((t) => t.outcome === o).length;
    return {
      ...report({ total: tasks.length, passed, failed: tasks.length - passed, durationMs: 10 * tasks.length }, 'off-topic'),
      machine: { os: 'linux', arch: 'x64', node: '', cpus: 1 },
      summary: {
        total: tasks.length, passed, failed: tasks.length - passed, durationMs: 10 * tasks.length,
        'offtopic.offTopic': count('off_topic'), 'offtopic.onTopic': count('on_topic'), 'offtopic.unjudged': count('unjudged'),
        'offtopic.noResults': count('no_results'), 'offtopic.failed': count('failed'),
      },
      tasks,
    };
  };
  const old = Array.from({ length: 30 }, (_, i) => task(`ot-${i}`, 'on_topic'));
  const added = Array.from({ length: 7 }, (_, i) => task(`ot-mix-${i}`, i === 0 ? 'off_topic' : 'failed', false));

  it('compares the tasks both reports ran, so new tasks alone cannot fail the gate', () => {
    const c = compareReports(offTopicReport(old), offTopicReport([...old, ...added]));
    expect(c.failed).toBe(false);
    expect(c.rows.find((r) => r.metric === 'summary.total')).toMatchObject({ a: 30, b: 30 });
    expect(c.rows.find((r) => r.metric === 'summary.offtopic.offTopic')).toMatchObject({ a: 0, b: 0 });
    expect(c.warnings.join('\n')).toMatch(/comparing the 30 they share .*only in B: ot-mix-0/);
  });

  it('still fails when a shared task turns off-topic', () => {
    const worse = [task('ot-0', 'off_topic'), ...old.slice(1), ...added];
    const c = compareReports(offTopicReport(old), offTopicReport(worse));
    expect(c.rows.find((r) => r.metric === 'summary.offtopic.offTopic')).toMatchObject({ a: 0, b: 1, mark: 'regression' });
    expect(c.failed).toBe(true);
  });
});

const withMetric = (metric: string, value: number, set = 'toy'): Report => {
  const r = report({}, set);
  (r.summary as Record<string, number>)[metric.replace(/^summary\./, '')] = value;
  return r;
};
const rowFor = (metric: string, a: number, b: number, set = 'toy') => {
  const c = compareReports(withMetric(metric, a, set), withMetric(metric, b, set));
  return { row: c.rows.find((r) => r.metric === metric)!, failed: c.failed };
};
const gated = Object.entries(METRICS).filter(([, rule]) => rule.gate);

// The measured tolerances, written out by hand so that raising, lowering or flipping one in gates.ts fails a test.
type Dir = 'higher-better' | 'lower-better';
const FIXED: Record<string, { direction: Dir; amount: number }> = {
  'summary.fetch.wrongAsSuccess': { direction: 'lower-better', amount: 0 },
  'summary.fetch.correct': { direction: 'higher-better', amount: 1 },
  'summary.offtopic.offTopic': { direction: 'lower-better', amount: 0 },
  'summary.runtime.leftoverProcesses': { direction: 'lower-better', amount: 0 },
  'summary.size.installBytes': { direction: 'lower-better', amount: 2972 },
};
const TASKS: Record<string, Dir> = { 'summary.passed': 'higher-better', 'summary.failed': 'lower-better' };
const TASKS_BY_SET: Record<string, number> = {
  'off-topic': 16,
  'fetch-docs-news': 1,
  'fetch-apps-shops': 1,
  runtime: 0,
  size: 0,
};

const expectEdge = (metric: string, direction: Dir, t: number, set = 'toy') => {
  const sign = direction === 'higher-better' ? -1 : 1;
  const atEdge = rowFor(metric, 50, 50 + sign * t, set);
  expect(atEdge.row.mark, `${metric} on ${set} worse by ${t}`).toBe(t === 0 ? '' : 'within tolerance');
  expect(atEdge.failed, `${metric} on ${set} worse by ${t}`).toBe(false);
  const past = rowFor(metric, 50, 50 + sign * (t + 1), set);
  expect(past.row.mark, `${metric} on ${set} worse by ${t + 1}`).toBe('regression');
  expect(past.failed, `${metric} on ${set} worse by ${t + 1}`).toBe(true);
};

describe('compare tolerances', () => {
  it('gates exactly the metrics with a measured tolerance, each with the stated direction and amount', () => {
    expect(gated.map(([m]) => m).sort()).toEqual([...Object.keys(FIXED), ...Object.keys(TASKS)].sort());
    for (const [metric, want] of Object.entries(FIXED)) {
      const rule = METRICS[metric];
      expect(rule.direction, metric).toBe(want.direction);
      expect(rule.gate && rule.tolerance, metric).toMatchObject({ amount: want.amount });
    }
    for (const [metric, direction] of Object.entries(TASKS)) {
      const rule = METRICS[metric];
      expect(rule.direction, metric).toBe(direction);
      const bySet = rule.gate && 'bySet' in rule.tolerance ? rule.tolerance.bySet : {};
      expect(Object.fromEntries(Object.entries(bySet).map(([s, t]) => [s, t.amount])), metric).toEqual({
        ...TASKS_BY_SET, 'search-qa': 'report-only',
      });
    }
  });

  it('gives every tolerance a written source, so no gate carries unexplained slack', () => {
    for (const [metric, rule] of gated) {
      if (!rule.gate) continue;
      const all = 'bySet' in rule.tolerance ? Object.values(rule.tolerance.bySet) : [rule.tolerance];
      for (const t of all) expect(t.source.length, metric).toBeGreaterThan(20);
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

  it('passes each fixed-tolerance gate worse by exactly its stated tolerance and fails it one worse than that', () => {
    for (const [metric, { direction, amount }] of Object.entries(FIXED)) expectEdge(metric, direction, amount);
  });

  it('passes tasks passed/failed worse by exactly the tolerance of their set and fails one more', () => {
    for (const [set, t] of Object.entries(TASKS_BY_SET)) {
      for (const [metric, direction] of Object.entries(TASKS)) expectEdge(metric, direction, t, set);
    }
  });

  it.each([
    ['darwin 25.6.0', 4],
    ['linux 7.0.0-1020-azure', 16],
    ['win32 10.0.26100', 13],
    ['freebsd 14', 16],
  ] as const)('allows only the measured task spread or fallback on %s', (os, spread) => {
    const before = report({ total: 30, passed: 30 }, 'off-topic');
    before.machine.os = os;
    for (const loss of [spread, spread + 1]) {
      const after = report({ total: 30, passed: 30 - loss, failed: loss }, 'off-topic');
      after.machine.os = os;
      const result = compareReports(before, after);
      for (const metric of Object.keys(TASKS)) {
        expect(result.rows.find((r) => r.metric === metric)).toMatchObject({
          gated: true, mark: loss === spread ? 'within tolerance' : 'regression',
        });
      }
      expect(result.failed).toBe(loss > spread);
      expect(result.warnings).toHaveLength(os.startsWith('freebsd') ? 1 : 0);
    }
    const extra = withMetric('summary.offtopic.offTopic', 1, 'off-topic');
    const zero = withMetric('summary.offtopic.offTopic', 0, 'off-topic');
    zero.machine.os = extra.machine.os = os;
    expect(compareReports(zero, extra).failed).toBe(true);
  });

  it('warns when no single OS spread applies so a wider allowance is visible', () => {
    const a = report({ passed: 30, total: 30 }, 'off-topic');
    const b = report({ passed: 14, failed: 16, total: 30 }, 'off-topic');
    a.machine.os = 'darwin 25';
    b.machine.os = 'win32 10';
    expect(compareReports(a, b)).toMatchObject({ failed: false, warnings: [expect.stringMatching(/different OS.*16/)] });
    b.machine.os = 'darwin 24';
    expect(compareReports(a, b)).toMatchObject({ failed: true, warnings: [] });
  });

  it('shows losses without failing because the same macOS build lost 19 passes and 16 found answers', () => {
    const c = compareReports(
      report({ total: 100, passed: 41, failed: 59, 'searchqa.found': 30 }, 'search-qa'),
      report({ total: 100, passed: 22, failed: 78, 'searchqa.found': 14 }, 'search-qa'),
    );
    for (const metric of ['summary.passed', 'summary.failed', 'summary.searchqa.found']) {
      expect(c.rows.find((r) => r.metric === metric)).toMatchObject({ gated: false, mark: 'regression' });
    }
    expect(c.failed).toBe(false);
  });

  it('keeps tasks exact on a set with no measured reruns, such as surface', () => {
    expectEdge('summary.passed', 'higher-better', 0, 'surface');
    expectEdge('summary.failed', 'lower-better', 0, 'surface');
  });

  it('fails a 4-task size set where 3 of 4 downloads failed (4 passed to 1)', () => {
    const c = compareReports(report({}, 'size'), report({ passed: 1, failed: 3 }, 'size'));
    expect(c.rows.find((r) => r.metric === 'summary.passed')!.mark).toBe('regression');
    expect(c.failed).toBe(true);
  });

  it('fails a runtime set where fetch and search broke (3 passed to 1)', () => {
    const c = compareReports(report({ passed: 3, failed: 1 }, 'runtime'), report({ passed: 1, failed: 3 }, 'runtime'));
    expect(c.rows.find((r) => r.metric === 'summary.passed')!.mark).toBe('regression');
    expect(c.failed).toBe(true);
  });

  it('fails a 25-task fetch set that drops 2 passed on the tasks line itself, with fetch.correct unchanged', () => {
    const c = compareReports(
      report({ total: 25, passed: 23, failed: 2, 'fetch.correct': 15 }, 'fetch-docs-news'),
      report({ total: 25, passed: 21, failed: 4, 'fetch.correct': 15 }, 'fetch-docs-news'),
    );
    expect(c.rows.find((r) => r.metric === 'summary.fetch.correct')!.mark).toBe('');
    expect(c.rows.find((r) => r.metric === 'summary.passed')!.mark).toBe('regression');
    expect(c.rows.find((r) => r.metric === 'summary.failed')!.mark).toBe('regression');
    expect(c.failed).toBe(true);
  });

  it('uses the smaller tasks tolerance when the two reports come from different sets', () => {
    for (const [setA, setB] of [
      ['fetch-docs-news', 'off-topic'], ['off-topic', 'fetch-docs-news'],
      ['fetch-docs-news', 'search-qa'], ['search-qa', 'fetch-docs-news'],
    ]) {
      const c = compareReports(
        report({ total: 100, passed: 97, failed: 3 }, setA),
        report({ total: 100, passed: 95, failed: 5 }, setB),
      );
      expect(c.rows.find((r) => r.metric === 'summary.passed')!.mark, `${setA} vs ${setB}`).toBe('regression');
      expect(c.failed, `${setA} vs ${setB}`).toBe(true);
    }
  });

  it('lists in docs/measurements.md the same tolerance for every gate and set as gates.ts', () => {
    const doc = readFileSync(join(repoRoot, 'docs', 'measurements.md'), 'utf8');
    const start = doc.indexOf('| Gate | Set | Tolerance | Source |');
    expect(start).toBeGreaterThan(-1);
    const lines = doc.slice(start).split('\n');
    const rows = lines.slice(2, lines.findIndex((l, i) => i > 1 && !l.startsWith('| ')));
    const documented: Record<string, number | 'report-only'> = {};
    for (const line of rows) {
      const [, gate, set, tol] = line.split('|').map((c) => c.trim());
      const setName = set.match(/`([^`]+)`/)?.[1] ?? set;
      const platform = set.match(/^`off-topic` \((\w+)\)$/)?.[1];
      const key = platform && platform !== 'fallback' ? `${setName} ${platform}` : setName;
      const amount = tol === 'report-only' ? tol : Number(tol.replace(/[^0-9]/g, ''));
      for (const m of gate.matchAll(/`([^`]+)`/g)) documented[`summary.${m[1]} @ ${key}`] = amount;
    }
    const expected: Record<string, number | 'report-only'> = {};
    for (const [metric, rule] of gated) {
      if (!rule.gate) continue;
      if ('bySet' in rule.tolerance) {
        for (const [set, t] of Object.entries(rule.tolerance.bySet)) {
          expected[`${metric} @ ${set}`] = t.amount;
          if ('byOS' in t) {
            for (const [os, amount] of Object.entries(t.byOS ?? {})) expected[`${metric} @ ${set} ${os}`] = amount;
          }
        }
        expected[`${metric} @ every other set`] = toleranceFor(rule.tolerance, 'unmeasured', 'unmeasured');
      } else {
        expected[`${metric} @ all sets`] = rule.tolerance.amount;
      }
    }
    expect(documented).toEqual(expected);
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
  it('discloses the shared tolerance when older reports lack machine data', () => {
    const legacy = { set: 'off-topic', summary: { passed: 30, failed: 0 } };
    const current = report({ passed: 14, failed: 16, total: 30 }, 'off-topic');
    current.machine.os = 'darwin 25';
    const r = run(write('legacy', legacy), write('current', current));
    expect(r.stderr).toMatch(/unknown.*OS.*shared.*16/);
    expect(r.status).toBe(0);
  }, 30000);

  it('prints both values and the delta, exits 1 on a gated regression', () => {
    const r = run(write('a1', report()), write('b1', report({ passed: 3, failed: 1 })));
    expect(r.stdout).toMatch(/summary\.passed\s+4\s+3\s+-1\s+REGRESSION \(gate\)/);
    expect(r.stdout).toMatch(/summary\.failed\s+0\s+1\s+\+1\s+REGRESSION \(gate\)/);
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
