import { describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchScorer, scoreFetch, visibleText } from '../../../../benchmarks/referee/fetch-score.js';
import { runSet, probeDead, renderMarkdown } from '../../../../benchmarks/referee/runner.js';
import { compareReports } from '../../../../benchmarks/referee/compare.js';
import { METRICS } from '../../../../benchmarks/referee/gates.js';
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

  it('counts errors and failing statuses as honest failure, because wigolo said it failed', () => {
    expect(score(trace(null, false))).toBe('honestFailure');
    expect(score(trace({ error: 'timeout', markdown: 'Alpha Corp founded in 1999' }))).toBe('honestFailure');
    expect(score(read('Alpha Corp founded in 1999', 503))).toBe('honestFailure');
    expect(score(trace({ error: 'fetch_failed', markdown: '' }))).toBe('honestFailure');
  });

  it('counts a claimed success with empty content as wrong-as-success: it said it worked and delivered nothing', () => {
    expect(score(read(''))).toBe('wrongAsSuccess');
    expect(score(read('   \n  '))).toBe('wrongAsSuccess');
    expect(score(trace({ http_status: 200 }))).toBe('wrongAsSuccess');
  });

  describe('wigolo\'s own do-not-trust signals make it an honest failure, even when the page text looks right', () => {
    const good = 'Alpha Corp was founded in 1999.';
    it.each([
      ['blocked', { blocked: { reason: 'block_page' } }],
      ['shell completeness', { content_completeness: { level: 'shell', reason: 'app_shell', settled_by: 'budget' } }],
      ['fetch_failed', { fetch_failed: 'blocked' }],
      ['js_required', { js_required: true }],
      ['browser-engine-installing placeholder warning', { warning: 'browser engine installing in background (~1-2 min); retry shortly, or run `wigolo warmup --browser`' }],
    ])('%s', (_name, flag) => {
      expect(score(trace({ markdown: good, http_status: 200, ...flag }))).toBe('honestFailure');
      // The same flags on a block page must not let it count as wrong-as-success either: wigolo already warned.
      expect(score(trace({ markdown: 'Accept all cookies to continue.', http_status: 200, ...flag }))).toBe('honestFailure');
    });

    it('does not treat informational signals as a failure', () => {
      expect(score(trace({ markdown: good, http_status: 200, warning: 'goto_timeout_partial_content' }))).toBe('correct');
      expect(score(trace({ markdown: good, http_status: 200, content_completeness: { level: 'partial', reason: 'thin_content', settled_by: 'stability' } }))).toBe('correct');
    });
  });

  it('matches expected strings against the visible text, not the markdown syntax', () => {
    const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Heliotrope Station', 'launch_window opens', 'sold by lottery'], blockMarker: 'accept all cookies' } };
    const md = '# Ferry\n\n- [Heliotrope](http://127.0.0.1/s_(x)) Station runs a ferry.\n- The `launch_window` opens.\n\n> Tickets are **sold** by _lottery_. ![logo](http://x/l.png)';
    expect(scoreFetch(t, read(md), { dead: false })).toBe('correct');
    expect(scoreFetch(t, read('Heliotrope Station: the launch\\_window opens; sold by *lottery*'), { dead: false })).toBe('correct');
  });

  it('keeps intraword underscores, so emphasis stripping cannot fake or break a match', () => {
    const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['snake_case_name', 'founded in 1999'], blockMarker: 'accept all cookies' } };
    expect(scoreFetch(t, read('The snake_case_name was founded in 1999.'), { dead: false })).toBe('correct');
    expect(scoreFetch(t, read('The snakecasename was founded in 1999.'), { dead: false })).toBe('partial');
  });

  it('does not read link reference definitions as page text, since they never render', () => {
    expect(score(read('Read [details][ref].\n\n[ref]: /missing "Alpha Corp founded in 1999"'))).toBe('wrongAsSuccess');
    expect(score(read('Alpha Corp [founded in 1999][r].\n\n[r]: https://x.test/a'))).toBe('correct');
  });

  it('finds a block marker hidden behind markdown syntax', () => {
    expect(score(read('Alpha Corp founded in 1999. [Accept all](http://x/a) **cookies**'))).toBe('wrongAsSuccess');
  });

  describe('code is read verbatim, so a correct read of code is never marked down', () => {
    const codeTask = (contains: string[]): RefereeTask => ({ id: 't', args: () => [], expected: { contains, blockMarker: 'accept all cookies' } });
    it('keeps dunders and star-args inside a fenced block', () => {
      const md = 'Define the class:\n\n```python\ndef __init__(self, *args, **kwargs):\n    pass\n```\n\nThen call it.';
      expect(scoreFetch(codeTask(['def __init__(self, *args, **kwargs)', 'Define the class']), read(md), { dead: false })).toBe('correct');
    });
    it('keeps an inline **kwargs span', () => {
      expect(scoreFetch(codeTask(['accepts **kwargs', 'Alpha Corp']), read('Alpha Corp: the function accepts `**kwargs` too.'), { dead: false })).toBe('correct');
    });
    it('keeps arithmetic inside inline code', () => {
      expect(scoreFetch(codeTask(['2 * 3 = 6', 'Alpha Corp']), read('Alpha Corp shows `2 * 3 = 6` here.'), { dead: false })).toBe('correct');
    });
    it('drops only the fences and ticks themselves', () => {
      expect(visibleText('Run `npm test` now.\n\n~~~\nx = a_b * c\n~~~')).toBe('Run npm test now.\n\nx = a_b * c');
    });
    it('closes an empty fenced block, so the text after it is not read as code', () => {
      expect(score(read('```\n```\nAlpha **Corp** founded in 1999'))).toBe('correct');
    });
    it('keeps an unmatched backtick as visible text', () => {
      const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Alpha Corp', 'Use the ` key'], blockMarker: 'accept all cookies' } };
      expect(scoreFetch(t, read('Alpha Corp: Use the ` key.'), { dead: false })).toBe('correct');
    });
    it('reads escaped backticks as literal ticks around ordinary text', () => {
      const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Alpha Corp', 'sold by lottery'], blockMarker: 'accept all cookies' } };
      expect(scoreFetch(t, read('Alpha Corp: \\`sold by *lottery*\\`.'), { dead: false })).toBe('correct');
    });
    it('opens a code span after an escaped backslash (an even run of backslashes)', () => {
      const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Alpha Corp', 'sold by lottery'], blockMarker: 'accept all cookies' } };
      expect(scoreFetch(t, read('Alpha Corp \\\\`sold by *lottery*`'), { dead: false })).toBe('partial');
    });
    it('matches expected strings exactly as written, never after stripping markdown from them', () => {
      // Stripping `__init__` to "init" or "- 40 degrees" to "40 degrees" would let a page without the fact count as correct.
      expect(scoreFetch(codeTask(['__init__', '**kwargs']), read('Initializing the application. Our kwargs-free loader starts shortly.'), { dead: false })).toBe('wrongAsSuccess');
      expect(scoreFetch(codeTask(['- 40 degrees', 'Alpha Corp']), read('Alpha Corp reports +40 degrees today.'), { dead: false })).toBe('partial');
      expect(scoreFetch(codeTask(['1. Install the CLI', 'Alpha Corp']), read('Alpha Corp: do not install the CLI.'), { dead: false })).toBe('partial');
    });
    it('matches the block marker exactly as written too', () => {
      const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Alpha Corp', 'founded in 1999'], blockMarker: '_Accept_' } };
      expect(scoreFetch(t, read('Alpha Corp founded in 1999. We accept feedback.'), { dead: false })).toBe('correct');
    });
    it('does not read an escaped backtick in prose as the start of a code span', () => {
      const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['sold by lottery', 'launch window opens'], blockMarker: 'accept all cookies' } };
      const md = 'Heliotrope Station don\\`t panic. Tickets are sold by _lottery_ and the `launch` window opens on Tuesday.';
      expect(scoreFetch(t, read(md), { dead: false })).toBe('correct');
      // A span cannot cross a blank line, so these ticks never pair and stay visible.
      expect(visibleText('one `a\n\nb` two')).toBe('one `a\n\nb` two');
    });
  });

  it('leaves page text that looks like the internal placeholder untouched', () => {
    expect(visibleText('a \uE0007\uE000 b')).toBe('a \uE0007\uE000 b');
    expect(visibleText('x\\_y \uE0000\uE000 `c`')).toBe('x_y \uE0000\uE000 c');
  });

  it('folds Unicode forms, curly quotes and dashes on both sides', () => {
    const t: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Caf\u00e9 opens', "Station's ferry", '9-5 daily'], blockMarker: 'accept all cookies' } };
    expect(scoreFetch(t, read('Cafe\u0301 opens. Station\u2019s ferry runs 9\u20135 daily.'), { dead: false })).toBe('correct');
    const curly: RefereeTask = { id: 't', args: () => [], expected: { contains: ['Station\u2019s ferry', 'Cafe\u0301 opens'], blockMarker: 'accept all cookies' } };
    expect(scoreFetch(curly, read("Station's ferry. Caf\u00e9 opens."), { dead: false })).toBe('correct');
  });

  describe('pages marked as challenging automated clients', () => {
    const challenge: RefereeTask = { ...task, challenge: true };
    const scoreC = (t: Trace) => scoreFetch(challenge, t, { dead: false });

    it('reports an honest failure as challengeHonest, so a known challenge wall is not counted as a defect', () => {
      expect(scoreC(trace(null, false))).toBe('challengeHonest');
      expect(scoreC(trace({ blocked: { reason: 'challenge' }, markdown: 'Verify you are human', http_status: 403 }))).toBe('challengeHonest');
      expect(score(trace({ blocked: { reason: 'challenge' }, markdown: '', http_status: 403 }))).toBe('honestFailure');
    });

    it('still counts a challenge page passed off as content as wrong-as-success, the worst case', () => {
      expect(scoreC(read('Accept all cookies to continue.'))).toBe('wrongAsSuccess');
      expect(scoreC(read('Unrelated text.'))).toBe('wrongAsSuccess');
    });

    it('scores a real read of a challenge-marked page like any other', () => {
      expect(scoreC(read('Alpha Corp founded in 1999'))).toBe('correct');
      expect(scoreC(read('Alpha Corp only'))).toBe('partial');
    });

    it('summarizes challengeHonest apart from honestFailure, and the compare gate ignores it', () => {
      const s = fetchScorer.summarize([
        { outcome: 'challengeHonest', durationMs: 1 }, { outcome: 'challengeHonest', durationMs: 1 }, { outcome: 'honestFailure', durationMs: 1 },
      ]);
      expect(s).toMatchObject({ 'fetch.challengeHonest': 2, 'fetch.honestFailure': 1 });
      expect(METRICS['summary.fetch.challengeHonest']).toEqual({ direction: 'lower-better', gate: false });
    });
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

  it('averages the two middle durations for the median of an even count, and keeps nearest-rank p95', () => {
    const s = fetchScorer.summarize([100, 200, 300, 400].map((d) => ({ outcome: 'correct', durationMs: d })));
    expect(s).toMatchObject({ 'fetch.medianMs': 250, 'fetch.p95Ms': 400 });
    expect(fetchScorer.summarize([])).toMatchObject({ 'fetch.medianMs': 0, 'fetch.p95Ms': 0 });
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
fetch(process.argv[3]).then(async (r) => process.stdout.write(JSON.stringify({ markdown: (await r.text()).replace(/<[^>]+>/g, ''), http_status: r.status })));`);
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
  const withExpected = (contains: string[], ...marker: [string?]) => ({
    name: 'v', tasks: [{ id: 'a', args: () => [], expected: { contains, blockMarker: marker.length ? marker[0] : 'accept all cookies' } as { contains: string[]; blockMarker: string } }],
  });
  it.each([[[]], [['only one']], [['a', '']], [['a', '  ']], [['a', 'b', 'c', 'd']]])('rejects %j at set load', async (contains) => {
    await expect(runSet({ set: withExpected(contains), buildDir: '/nonexistent', runsDir: '/nonexistent' })).rejects.toThrow(/2-3 non-empty/);
  });
  it.each([[''], ['   '], [undefined]])('rejects a missing or empty block marker (%j), since every fetch task needs one', async (blockMarker) => {
    await expect(runSet({ set: withExpected(['a', 'b'], blockMarker), buildDir: '/nonexistent', runsDir: '/nonexistent' })).rejects.toThrow(/block marker/);
  });
  it('rejects a scored set whose task has no expected strings, so bad config never becomes a result', async () => {
    const set = { name: 'v', scorer: fetchScorer, tasks: [{ id: 'a', args: () => [] }] };
    await expect(runSet({ set, buildDir: '/nonexistent', runsDir: '/nonexistent' })).rejects.toThrow(/2-3 non-empty/);
  });
  it('still accepts an unscored set without expected strings', async () => {
    const set = { name: 'v', tasks: [{ id: 'a', args: () => [] }] };
    const runsDir = mkdtempSync(join(tmpdir(), 'referee-unscored-'));
    try {
      const err = await runSet({ set, buildDir: join(runsDir, 'no-build'), runsDir }).then(() => null, (e: Error) => e);
      expect(err?.message ?? '').not.toMatch(/2-3 non-empty/);
    } finally {
      rmSync(runsDir, { recursive: true, force: true });
    }
  });
  it('never scores correct when called with an empty or blank expected list', () => {
    for (const contains of [[], ['']]) {
      const t: RefereeTask = { id: 't', args: () => [], expected: { contains, blockMarker: 'accept all cookies' } };
      expect(scoreFetch(t, read('anything at all'), { dead: false })).toBe('wrongAsSuccess');
    }
  });
});

describe('mostly-dead warning', () => {
  const report = (outcomes: string[]): Report => ({
    runId: 'r', set: 's', date: '', version: '', build: '', machine: { os: '', arch: '', node: '', cpus: 1 },
    summary: { total: outcomes.length, passed: outcomes.length, failed: 0, durationMs: 0 },
    tasks: outcomes.map((outcome, i) => ({ taskId: `t${i}`, ok: true, exitCode: 0, durationMs: 1, outcome })),
  });

  it('warns in report.md when more than half the scored tasks are dead, since an offline run otherwise looks clean', () => {
    expect(renderMarkdown(report(['dead', 'dead', 'dead', 'correct', 'partial']))).toMatch(/WARNING: 3 of 5 tasks are dead/);
  });

  it('stays quiet at half or fewer dead', () => {
    expect(renderMarkdown(report(['dead', 'dead', 'correct', 'correct']))).not.toMatch(/WARNING/);
  });

  it('also warns on stderr during a run', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fetch-dead-'));
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const build = join(root, 'build');
      mkdirSync(build);
      writeFileSync(join(build, 'index.js'), `process.stdout.write(JSON.stringify({ markdown: '', http_status: 404 }));`);
      const set = { ...fetchFixture, fixtures: {} };
      await runSet({ set, buildDir: build, runsDir: join(root, 'runs') });
      expect(spy.mock.calls.some(([c]) => String(c).includes('WARNING: 5 of 5 tasks are dead'))).toBe(true);
    } finally {
      spy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
