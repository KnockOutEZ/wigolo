import { describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchScorer, scoreFetch } from '../../../../benchmarks/referee/fetch-score.js';
import { runSet, probeDead } from '../../../../benchmarks/referee/runner.js';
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

const listen = (handler: Parameters<typeof createServer>[1]): Promise<Server> =>
  new Promise((ok) => { const srv = createServer(handler); srv.listen(0, '127.0.0.1', () => ok(srv)); });
const urlOf = (srv: Server): string => `http://127.0.0.1:${(srv.address() as AddressInfo).port}/x`;

describe('dead-URL probe', () => {
  it('treats 404 and 410 as dead but a 500 as alive', async () => {
    const srv = await listen((req, res) => res.writeHead(req.url === '/x' ? 410 : 500).end());
    try {
      expect(await probeDead(urlOf(srv))).toBe(true);
      expect(await probeDead(urlOf(srv).replace('/x', '/y'))).toBe(false);
    } finally { srv.close(); }
  });

  it('does not call a reset connection dead, since anti-bot walls do that to live pages', async () => {
    const srv = await listen((req) => req.socket.destroy());
    try { expect(await probeDead(urlOf(srv))).toBe(false); } finally { srv.close(); }
  });

  it('does not call a redirect loop dead', async () => {
    const srv = await listen((_req, res) => res.writeHead(302, { location: '/x' }).end());
    try { expect(await probeDead(urlOf(srv))).toBe(false); } finally { srv.close(); }
  });

  it('calls a refused connection dead', async () => {
    const srv = await listen((_req, res) => res.end());
    const url = urlOf(srv);
    await new Promise((ok) => srv.close(ok));
    expect(await probeDead(url)).toBe(true);
  });
});

describe('expected-string validation', () => {
  const withExpected = (contains: string[], blockMarker?: string) => ({
    name: 'v', tasks: [{ id: 'a', args: () => [], expected: { contains, blockMarker } }],
  });
  it.each([[[]], [['only one']], [['a', '']], [['a', '  ']], [['a', 'b', 'c', 'd']]])('rejects %j at set load', async (contains) => {
    await expect(runSet({ set: withExpected(contains), buildDir: '/nonexistent', runsDir: '/nonexistent' })).rejects.toThrow(/2-3 non-empty/);
  });
  it('rejects an empty block marker', async () => {
    await expect(runSet({ set: withExpected(['a', 'b'], ''), buildDir: '/nonexistent', runsDir: '/nonexistent' })).rejects.toThrow(/2-3 non-empty/);
  });
  it('never scores correct when called with an empty or blank expected list', () => {
    for (const contains of [[], ['']]) {
      const t: RefereeTask = { id: 't', args: () => [], expected: { contains } };
      expect(scoreFetch(t, read('anything at all'), { dead: false })).toBe('wrongAsSuccess');
    }
  });
});
