import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchScorer, scoreFetch } from '../../../../benchmarks/referee/fetch-score.js';
import { runSet } from '../../../../benchmarks/referee/runner.js';
import { compareReports } from '../../../../benchmarks/referee/compare.js';
import { fetchFixture } from '../../../../benchmarks/referee/sets/fetch-fixture.js';
import type { RefereeTask, Report, Trace } from '../../../../benchmarks/referee/types.js';

const task: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Alpha Corp', 'founded in 1999'], blockMarker: 'accept all cookies' } };
const trace = (result: unknown, ok = true): Trace => ({ taskId: 't', args: [], ok, exitCode: ok ? 0 : 1, durationMs: 1, startedAt: '', result, stderrTail: '' });
const read = (markdown: string, http_status = 200) => trace({ markdown, http_status });
const score = (t: Trace, dead = false) => scoreFetch(task, t, { dead });

describe('fetch scorer', () => {
  it('scores a read with every expected string as correct, ignoring case and whitespace', () => {
    expect(score(read('ALPHA   corp was\nfounded in 1999.'))).toBe('correct');
  });

  it('scores a read with only some expected strings as partial', () => {
    expect(score(read('Alpha Corp makes widgets.'))).toBe('partial');
  });

  it('counts a block marker as wrong-as-success even when the expected text is also present', () => {
    expect(score(read('Alpha Corp founded in 1999. Accept all cookies to continue.'))).toBe('wrongAsSuccess');
  });

  it('counts a successful read with none of the expected strings as wrong-as-success', () => {
    expect(score(read('Welcome to an unrelated page.'))).toBe('wrongAsSuccess');
  });

  it('counts errors, failing statuses and empty content as honest failure, because wigolo said it failed', () => {
    expect(score(trace(null, false))).toBe('honestFailure');
    expect(score(trace({ error: 'timeout', markdown: 'Alpha Corp founded in 1999' }))).toBe('honestFailure');
    expect(score(read('Alpha Corp founded in 1999', 503))).toBe('honestFailure');
    expect(score(read('   '))).toBe('honestFailure');
  });

  it('lets a dead URL override any read, so a dead link never counts for or against wigolo', () => {
    expect(score(read('Alpha Corp founded in 1999'), true)).toBe('dead');
  });

  it('keeps dead tasks out of the counts and the timing, and uses nearest-rank percentiles', () => {
    const s = fetchScorer.summarize([
      { outcome: 'correct', durationMs: 100 }, { outcome: 'correct', durationMs: 200 },
      { outcome: 'wrongAsSuccess', durationMs: 300 }, { outcome: 'dead', durationMs: 99999 },
    ]);
    expect(s).toMatchObject({ 'fetch.correct': 2, 'fetch.wrongAsSuccess': 1, 'fetch.dead': 1, 'fetch.medianMs': 200, 'fetch.p95Ms': 300 });
  });
});

describe('fetch-fixture set', () => {
  it('exercises all four outcomes and the dead URL through the runner, and the compare gate sees a regression', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fetch-fixture-'));
    try {
      // A stand-in build that reads the fixture page over http and reports it the way fetch does.
      const build = join(root, 'build');
      mkdirSync(build);
      writeFileSync(join(build, 'index.js'), `
fetch(process.argv[3]).then(async (r) => process.stdout.write(JSON.stringify({ markdown: await r.text(), http_status: r.status })));`);
      const { report } = await runSet({ set: fetchFixture, buildDir: build, runsDir: join(root, 'runs') });
      expect(report.tasks.map((t) => t.outcome)).toEqual(['correct', 'partial', 'honestFailure', 'wrongAsSuccess', 'dead']);
      expect(report.summary).toMatchObject({ 'fetch.correct': 1, 'fetch.partial': 1, 'fetch.honestFailure': 1, 'fetch.wrongAsSuccess': 1, 'fetch.dead': 1 });

      const worse: Report = { ...report, summary: { ...report.summary, 'fetch.wrongAsSuccess': 2 } };
      const cmp = compareReports(report, worse);
      expect(cmp.failed).toBe(true);
      expect(cmp.rows.find((r) => r.metric === 'summary.fetch.wrongAsSuccess')?.mark).toBe('regression');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
