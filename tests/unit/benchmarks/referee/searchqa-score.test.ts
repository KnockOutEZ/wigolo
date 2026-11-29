import { describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { containsAnswer, normalize, pageText, scoreSearchQa, searchQaScorer } from '../../../../benchmarks/referee/searchqa-score.js';
import { runSet } from '../../../../benchmarks/referee/runner.js';
import { METRICS } from '../../../../benchmarks/referee/gates.js';
import { SETS } from '../../../../benchmarks/referee/sets/index.js';
import type { RefereeTask, Trace } from '../../../../benchmarks/referee/types.js';

const task = (answer: string): RefereeTask => ({ id: 'q', args: () => ['search', 'question'], answer });
const trace = (result: unknown, exitCode: number | null = 0): Trace => ({
  taskId: 'q', args: [], ok: exitCode === 0 && result !== null, exitCode, durationMs: 9000, startedAt: '', result, stderrTail: '',
});
const hit = (url: string, snippet = '') => ({ title: 'A page', url, snippet });

async function serve(pages: Record<string, string>): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    const body = pages[req.url ?? ''];
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(body ?? '');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

describe('normalize', () => {
  it('folds case, width, punctuation and whitespace so formatting never decides a match', () => {
    expect(normalize('  Ghiyas-ud-din   Balban. ')).toBe('ghiyas ud din balban');
    expect(normalize('"Clint Eastwood."')).toBe('clint eastwood');
    expect(normalize('ＡＢＣ')).toBe('abc');
    expect(normalize('J.B.S. Haldane')).toBe(normalize('J. B. S. Haldane'));
  });

  it('drops thousands separators and keeps a decimal point, since the set writes numbers both ways', () => {
    expect(normalize('$250,000')).toBe('250000');
    expect(normalize('1,078,692')).toBe(normalize('1078692'));
    expect(normalize('1.3')).toBe('1.3');
  });

  it('reads the common English date forms as one date, because answers and pages disagree on format', () => {
    const forms = ['20 May 1992', 'May 20, 1992', 'May 20 1992', '1992-05-20', '20th May 1992', '20th of May, 1992'];
    for (const f of forms) expect(normalize(f)).toBe(normalize('20 May 1992'));
    expect(normalize('February 24th, 1953')).toBe(normalize('24 Feb 1953'));
    expect(normalize('21 May 1992')).not.toBe(normalize('20 May 1992'));
  });

  it('does not equate number words with digits: the check is strict on purpose', () => {
    expect(containsAnswer('he won 4 times', 'four times')).toBe(false);
  });
});

describe('containsAnswer', () => {
  it('matches whole words only, so "Nine" is not found inside "nineteen"', () => {
    expect(containsAnswer('there were nineteen of them', 'Nine')).toBe(false);
    expect(containsAnswer('There were nine female candidates.', 'Nine')).toBe(true);
  });

  it('finds a date written differently in the page', () => {
    expect(containsAnswer('She was born on May 20, 1992 in Lima.', '20 May 1992')).toBe(true);
  });
});

describe('pageText', () => {
  it('reads visible text, not scripts, styles or entities', () => {
    const t = pageText('<html><style>.a{}</style><script>var x="Paris"</script><p>Caf&eacute; &amp; Lima&#39;s &#x41;</p></html>');
    expect(t).not.toContain('Paris');
    expect(t).toContain("& Lima's A");
  });
});

describe('search-qa scorer', () => {
  it('counts an answer in a top-five snippet as found without fetching any page', async () => {
    const results = [hit('http://127.0.0.1:1/a'), hit('http://127.0.0.1:1/b', 'born on 20 May 1992')];
    const t = trace({ results, total_time_ms: 1200 });
    expect(await scoreSearchQa(task('20 May 1992'), t)).toBe('found_snippet');
    expect(searchQaScorer.detail?.(task('20 May 1992'), t, 'found_snippet')).toMatch(/^snippet 2; answer "20 May 1992"; 1200 ms; urls: http/);
  });

  it('ignores a snippet past the fifth result, since only the top five are read', async () => {
    const results = [1, 2, 3, 4, 5].map((n) => hit(`http://127.0.0.1:1/${n}`)).concat(hit('http://127.0.0.1:1/6', 'Nine'));
    expect(await scoreSearchQa(task('Nine'), trace({ results }))).toBe('not_found');
  });

  it('fetches the pages itself when no snippet matches, and counts an answer in page text as found', async () => {
    const { server, base } = await serve({ '/one': '<p>Nothing here</p>', '/two': '<p>The total was 1,078,692 people.</p>' });
    try {
      const t = trace({ results: [hit(`${base}/one`), hit(`${base}/missing`), hit(`${base}/two`)] });
      expect(await scoreSearchQa(task('1078692'), t)).toBe('found_page');
      expect(searchQaScorer.detail?.(task('1078692'), t, 'found_page')).toMatch(/^page 3;/);
    } finally {
      server.close();
    }
  });

  it('scores results that never contain the answer as not found', async () => {
    const { server, base } = await serve({ '/one': '<p>Something else</p>' });
    try {
      expect(await scoreSearchQa(task('Karachi, Pakistan'), trace({ results: [hit(`${base}/one`, 'Lahore')] }))).toBe('not_found');
      expect(await scoreSearchQa(task('Karachi'), trace({ results: [] }))).toBe('not_found');
    } finally {
      server.close();
    }
  });

  it('scores a crash, timeout or tool error with no results as failed, never as a clean miss', async () => {
    expect(await scoreSearchQa(task('x'), trace(null, 1))).toBe('failed');
    expect(await scoreSearchQa(task('x'), trace(null, null))).toBe('failed');
    expect(await scoreSearchQa(task('x'), trace({ error: 'boom', results: [] }, 1))).toBe('failed');
  });

  it('times the search by its own reported total, so process start and page fetches stay out', () => {
    expect(searchQaScorer.timeMs?.(trace({ results: [], total_time_ms: 800, response_time_ms: 900 }))).toBe(800);
    expect(searchQaScorer.timeMs?.(trace({ results: [], response_time_ms: 900 }))).toBe(900);
    expect(searchQaScorer.timeMs?.(trace(null, 1))).toBeUndefined();
  });

  it('summarizes found, misses and failures, with a true median and nearest-rank p95 over searches that answered', () => {
    const rows = [['found_snippet', 100], ['found_page', 300], ['not_found', 200], ['not_found', 400], ['failed', 99999]] as const;
    const s = searchQaScorer.summarize(rows.map(([outcome, durationMs]) => ({ outcome, durationMs })));
    expect(s).toEqual({ 'searchqa.found': 2, 'searchqa.notFound': 2, 'searchqa.failed': 1, 'searchqa.medianMs': 250, 'searchqa.p95Ms': 400 });
  });

  it('gates found higher-better and leaves the rest ungated', () => {
    expect(METRICS['summary.searchqa.found']).toEqual({ direction: 'higher-better', gate: true });
    for (const k of ['notFound', 'failed', 'medianMs', 'p95Ms']) expect(METRICS[`summary.searchqa.${k}`]?.gate).toBe(false);
  });
});

describe('search-qa set with the scorer', () => {
  const set = SETS['search-qa'];

  it('scores every question against its answer and forces a fresh search', () => {
    expect(set.scorer).toBe(searchQaScorer);
    for (const t of set.tasks) {
      expect(t.answer?.trim()).toBeTruthy();
      expect(t.args({ baseUrl: '' })).toContain('--force-refresh');
    }
  });

  it('writes a report that says it is a strict proxy and lists the normalisation rules', async () => {
    const root = mkdtempSync(join(tmpdir(), 'searchqa-'));
    try {
      const build = join(root, 'build');
      mkdirSync(build);
      const answer = set.tasks[0].answer ?? '';
      writeFileSync(join(build, 'index.js'), `process.stdout.write(JSON.stringify({ results: [{ title: 't', url: 'http://127.0.0.1:1/', snippet: ${JSON.stringify(answer)} }], total_time_ms: 5 }));`);
      const small = { ...set, tasks: set.tasks.slice(0, 1) };
      const { runDir, report } = await runSet({ set: small, buildDir: build, runsDir: join(root, 'runs') });
      expect(report.summary['searchqa.found']).toBe(1);
      expect(report.summary['searchqa.medianMs']).toBe(5);
      const md = readFileSync(join(runDir, 'report.md'), 'utf8');
      expect(md).toContain('strict proxy');
      expect(md).toContain('no model judges it');
      expect(md).toMatch(/thousands separators/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
