import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkLimits } from '../../../../benchmarks/referee/limits.js';
import { LIMITS } from '../../../../benchmarks/referee/gates.js';
import { loadReport } from '../../../../benchmarks/referee/compare.js';
import type { Report } from '../../../../benchmarks/referee/types.js';

const report = (over: Record<string, number> = {}, set = 'search-qa'): Report => ({
  runId: 'r', set, date: '', version: '', build: '',
  machine: { os: '', arch: '', node: '', cpus: 1 },
  summary: { total: 100, passed: 100, failed: 0, durationMs: 1000, 'searchqa.medianMs': 1650, 'searchqa.p95Ms': 2000, ...over },
  tasks: [],
});

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const root = mkdtempSync(join(tmpdir(), 'referee-limits-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (name: string, r: unknown) => {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'report.json'), typeof r === 'string' ? r : JSON.stringify(r));
  return dir;
};
const run = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'benchmarks/referee/limits-cli.ts', ...args], {
    encoding: 'utf8',
    cwd: repoRoot,
    timeout: 60000,
  });

describe('checkLimits', () => {
  it('holds search-qa to a 3,000 ms median and an 8,000 ms p95, each with a written source', () => {
    expect(LIMITS['search-qa']).toMatchObject({
      'summary.searchqa.medianMs': { max: 3000 },
      'summary.searchqa.p95Ms': { max: 8000 },
    });
    for (const limit of Object.values(LIMITS['search-qa'])) expect(limit.source.length).toBeGreaterThan(20);
  });

  it('passes a median of exactly 3,000 ms and fails 3,001, so slower searches cannot slip under the gate', () => {
    expect(checkLimits(report({ 'searchqa.medianMs': 3000 })).failed).toBe(false);
    const c = checkLimits(report({ 'searchqa.medianMs': 3001 }));
    expect(c.failed).toBe(true);
    expect(c.rows.find((r) => r.metric === 'summary.searchqa.medianMs')).toMatchObject({ value: 3001, max: 3000, over: true });
  });

  it('passes a p95 of exactly 8,000 ms and fails 8,001, so a slow tail fails even when the median is fast', () => {
    expect(checkLimits(report({ 'searchqa.p95Ms': 8000 })).failed).toBe(false);
    const c = checkLimits(report({ 'searchqa.p95Ms': 8001 }));
    expect(c.failed).toBe(true);
    expect(c.rows.find((r) => r.metric === 'summary.searchqa.medianMs')!.over).toBe(false);
  });

  it('fails a search-qa report with no search time, so a run where every search failed cannot pass as fast', () => {
    const r = report();
    delete (r.summary as Record<string, number>)['searchqa.medianMs'];
    const c = checkLimits(r);
    expect(c.failed).toBe(true);
    expect(c.rows.find((x) => x.metric === 'summary.searchqa.medianMs')).toMatchObject({ value: undefined, over: true });
  });

  it('treats a time that is not a number as missing, so a malformed report cannot pass', () => {
    expect(checkLimits(report({ 'searchqa.p95Ms': '9000' as unknown as number })).failed).toBe(true);
    expect(checkLimits(report({ 'searchqa.medianMs': '100' as unknown as number })).failed).toBe(true);
  });

  it('checks nothing on a set with no limits, so the same CI step can run after every set', () => {
    const c = checkLimits(report({ 'searchqa.medianMs': 99999 }, 'off-topic'));
    expect(c).toEqual({ rows: [], failed: false });
  });

  it('fails every committed 0.3.4 search-qa report: 0.3.4 searches were slower than the limit on every machine', () => {
    for (const machine of ['ci-ubuntu-x64', 'ci-macos-arm64', 'ci-windows-x64', 'macos-arm64-dev']) {
      const r = loadReport(join(repoRoot, 'benchmarks', 'referee', 'reports', '0.3.4', machine, 'search-qa.report.json'));
      expect(checkLimits(r).failed, machine).toBe(true);
    }
  });

  it('passes the committed developer-Mac report of a recent source build, so the limits do not fail current search code', () => {
    const r = loadReport(join(repoRoot, 'benchmarks', 'referee', 'reports', 'source-37fa0f29', 'macos-arm64-dev', 'search-qa.report.json'));
    expect(checkLimits(r)).toMatchObject({ failed: false });
    expect(checkLimits(r).rows).toHaveLength(2);
  });
});

describe('referee:limits CLI', () => {
  it('exits 0 and prints each number beside its limit when the search set is within them', () => {
    const r = run(write('fast', report()));
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/summary\.searchqa\.medianMs\s+1650\s+3000\s+ok/);
    expect(r.stdout).toMatch(/summary\.searchqa\.p95Ms\s+2000\s+8000\s+ok/);
  });

  it('exits 1 and marks the number over its limit', () => {
    const r = run(write('slow', report({ 'searchqa.p95Ms': 9000 })));
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/summary\.searchqa\.p95Ms\s+9000\s+8000\s+OVER LIMIT/);
  });

  it('exits 1 on the committed 0.3.4 CI Ubuntu report', () => {
    const r = run('benchmarks/referee/reports/0.3.4/ci-ubuntu-x64/search-qa.report.json');
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/summary\.searchqa\.medianMs\s+6769\.5\s+3000\s+OVER LIMIT/);
  });

  it('exits 0 and says so for a set with no limits', () => {
    const r = run(write('other-set', report({}, 'surface')));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('no limits for set "surface"');
  });

  it('exits 2 on a missing argument or an unreadable report, never 0', () => {
    expect(run().status).toBe(2);
    expect(run(write('garbage', 'not json')).status).toBe(2);
    expect(run(join(root, 'does-not-exist')).status).toBe(2);
  });

  it('exits 2 on a report that names no set, so a broken search-qa report cannot pass as a set with no limits', () => {
    const { set: _set, ...noSet } = report({ 'searchqa.medianMs': 99999 });
    for (const [name, r] of [['no-set', noSet], ['empty-set', { ...noSet, set: '' }], ['number-set', { ...noSet, set: 7 }]] as const) {
      const out = run(write(name, r));
      expect(out.status, name).toBe(2);
      expect(out.stdout, name).toBe('');
    }
  });
});

describe('the manual CI workflow', () => {
  const yml = readFileSync(join(repoRoot, '.github', 'workflows', 'search-benchmark.yml'), 'utf8');
  const start = yml.indexOf('- name: Check limits');
  const step = yml.slice(start, yml.indexOf('- name:', start + 1));

  /** The step's `run: |` block, dedented, with the matrix value filled in as Actions does. */
  const stepScript = () => {
    const lines = step.split('\n');
    const at = lines.findIndex((l) => /^\s*run: \|\s*$/.test(l));
    expect(at).toBeGreaterThan(-1);
    const body = lines.slice(at + 1).filter((l) => l.trim() !== '');
    const indent = Math.min(...body.map((l) => l.match(/^ */)![0].length));
    return body.map((l) => l.slice(indent)).join('\n').replaceAll('${{ matrix.os }}', 'ubuntu-latest');
  };

  /**
   * Runs the step in a fake checkout holding the given run folders. `npm` is a stand-in that accepts only the exact
   * `npm run --silent referee:limits -- <report>` call and runs the real CLI on that report.
   */
  const runStep = (runs: Record<string, unknown>) => {
    const dir = mkdtempSync(join(root, 'step-'));
    for (const [id, r] of Object.entries(runs)) {
      mkdirSync(join(dir, 'benchmarks', 'referee', 'runs', id), { recursive: true });
      writeFileSync(join(dir, 'benchmarks', 'referee', 'runs', id, 'report.json'), JSON.stringify(r));
    }
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'npm'),
      [
        '#!/bin/sh',
        '[ "$1 $2 $3 $4" = "run --silent referee:limits --" ] || { echo "unexpected npm call: $*" >&2; exit 99; }',
        'f="$(cd "$(dirname "$5")" && pwd)/$(basename "$5")"',
        'cd "$REPO_ROOT" && exec "$NODE_BIN" --import tsx benchmarks/referee/limits-cli.ts "$f"',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const script = join(dir, 'step.sh');
    writeFileSync(script, stepScript());
    const summary = join(dir, 'summary.md');
    // Actions runs a `shell: bash` step as `bash --noprofile --norc -eo pipefail {0}`.
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', script], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 120000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, REPO_ROOT: repoRoot, NODE_BIN: process.execPath, GITHUB_STEP_SUMMARY: summary },
    });
    let written = '';
    try { written = readFileSync(summary, 'utf8'); } catch { /* the step wrote no summary */ }
    return { ...r, summary: written };
  };

  const slow034 = JSON.parse(readFileSync(join(repoRoot, 'benchmarks', 'referee', 'reports', '0.3.4', 'ci-ubuntu-x64', 'search-qa.report.json'), 'utf8'));

  it('runs after the referee on every machine, even when a task failed, and nothing lets a failed check pass', () => {
    expect(start).toBeGreaterThan(yml.indexOf('- name: Run referee'));
    expect(step).toMatch(/if: \$\{\{ !cancelled\(\) \}\}/);
    expect(yml).not.toMatch(/continue-on-error/);
    expect(stepScript()).not.toMatch(/set \+e|\|\| true/);
  });

  it.runIf(process.platform !== 'win32')('fails when the run wrote no report, so a broken run cannot pass unchecked', () => {
    const r = runStep({});
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('no report to check');
  });

  it.runIf(process.platform !== 'win32')('passes a report within the limits and writes the table to the job summary', () => {
    const r = runStep({ main: report() });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/summary\.searchqa\.medianMs\s+1650\s+3000\s+ok/);
    expect(r.summary).toContain('### Limits (ubuntu-latest)');
    expect(r.summary).toMatch(/summary\.searchqa\.p95Ms\s+2000\s+8000\s+ok/);
  });

  it.runIf(process.platform !== 'win32')('passes a set with no limits beside a passing search report', () => {
    const r = runStep({ a: report(), b: report({}, 'surface') });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('no limits for set "surface"');
  });

  it.runIf(process.platform !== 'win32')('fails when one report is over, and still prints every report', () => {
    const r = runStep({ a: report(), b: slow034 });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/summary\.searchqa\.medianMs\s+1650\s+3000\s+ok/);
    expect(r.stdout).toMatch(/summary\.searchqa\.medianMs\s+6769\.5\s+3000\s+OVER LIMIT/);
  });

  it.runIf(process.platform !== 'win32')('fails when a report cannot be read', () => {
    const r = runStep({ a: report(), b: 'not a report' });
    expect(r.status).toBe(1);
  });
});
