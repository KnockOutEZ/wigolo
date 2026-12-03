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

  it('fails every committed 0.3.4 search-qa report: 0.3.4 searches were slower than the limit on every CI machine', () => {
    for (const machine of ['ci-ubuntu-x64', 'ci-macos-arm64', 'ci-windows-x64']) {
      const r = loadReport(join(repoRoot, 'benchmarks', 'referee', 'reports', '0.3.4', machine, 'search-qa.report.json'));
      expect(checkLimits(r).failed, machine).toBe(true);
    }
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
  it('checks the limits after every referee run, on every machine, even when a task failed', () => {
    const yml = readFileSync(join(repoRoot, '.github', 'workflows', 'search-benchmark.yml'), 'utf8');
    const start = yml.indexOf('- name: Check limits');
    expect(start).toBeGreaterThan(yml.indexOf('- name: Run referee'));
    const step = yml.slice(start, yml.indexOf('- name:', start + 1));
    expect(step).toMatch(/if: \$\{\{ !cancelled\(\) \}\}/);
    expect(step).toMatch(/npm run --silent referee:limits -- "\$f"\)" \|\| status=1/);
    expect(step).toContain('exit "$status"');
  });
});
