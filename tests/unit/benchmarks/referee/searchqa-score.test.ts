import { describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { containsAnswer, docHasAnswer, isShortAnswer, normalize, pageDoc, pageHasAnswer, pageText, scoreSearchQa, searchQaScorer } from '../../../../benchmarks/referee/searchqa-score.js';
import { runSet } from '../../../../benchmarks/referee/runner.js';
import { METRICS } from '../../../../benchmarks/referee/gates.js';
import { SETS } from '../../../../benchmarks/referee/sets/index.js';
import type { RefereeTask, Trace } from '../../../../benchmarks/referee/types.js';

const task = (answer: string, query = 'question'): RefereeTask => ({ id: 'q', args: () => ['search', query, '--force-refresh'], answer });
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

  it('reads a month-year answer inside a full date, since "March 1925" is answered by "25 March 1925"', () => {
    expect(containsAnswer('On 25 March 1925 the bill passed.', 'March 1925')).toBe(true);
    expect(containsAnswer('It opened on 1 March 1958 to the public.', 'March 1958.')).toBe(true);
    expect(containsAnswer('It opened on 1 April 1958.', 'March 1958')).toBe(false);
  });

  it('strips diacritics, so a plain-letter answer matches the accented spelling', () => {
    expect(containsAnswer('Damir Džumhur won the match.', 'Damir Dzumhur')).toBe(true);
  });

  it('does not equate number words with digits: the check is strict on purpose', () => {
    expect(containsAnswer('he won 4 times', 'four times')).toBe(false);
  });

  it('decodes HTML entities, since search snippets can carry them as pages do', () => {
    expect(containsAnswer('Directed by Clint&#32;Eastwood in 1992', 'Clint Eastwood')).toBe(true);
    expect(containsAnswer('Simon &amp; Garfunkel', 'Simon & Garfunkel')).toBe(true);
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

  it('decodes named entities, and drops unknown ones, so curly apostrophes and dashes still match', () => {
    expect(containsAnswer(pageText('<p>Wolf&rsquo;s Prairie</p>'), "Wolf's Prairie")).toBe(true);
    expect(containsAnswer(pageText('<p>Liverpool 2&ndash;1 Leicester</p>'), 'Liverpool 2 - 1 Leicester')).toBe(true);
    expect(pageText('a&bogus;b')).toBe('a b');
  });

  it('keeps an ordinal split by a superscript tag attached to its day', () => {
    expect(containsAnswer(pageText('<p>on 24<sup>th</sup> August 1942</p>'), '24 August 1942')).toBe(true);
    expect(containsAnswer(pageText('<p>the 24<sup>th</sup> president</p>'), '24th president')).toBe(true);
  });

  it('splits a footnote marker from the word before it, so the name is still a whole word', () => {
    expect(containsAnswer(pageText('<p>Clint Eastwood<sup>1</sup> directed it.</p>'), 'Clint Eastwood')).toBe(true);
    expect(containsAnswer(pageText('<p>Clint Eastwood<sup class="ref">[a]</sup> directed it.</p>'), 'Clint Eastwood')).toBe(true);
  });
});

describe('pageDoc', () => {
  it('leaves the document title out of the body, so an answer only in <title> is not found', () => {
    const q = 'On which day, month, and year was the SROSS-C satellite launched from the Satish Dhawan Space Centre in India?';
    const html = '<html><head><title>SROSS-C satellite launched 20 May 1992</title></head><body><p>The satellite was launched from Satish Dhawan.</p></body></html>';
    const doc = pageDoc(html);
    expect(doc.title).toContain('20 May 1992');
    expect(doc.sections.map((s) => s.text).join(' ')).not.toContain('1992');
    expect(docHasAnswer(doc, '20 May 1992', q)).toBe(false);
  });

  it('skips elements with the hidden attribute, which a reader never sees', () => {
    const doc = pageDoc('<body><div hidden><p>Clint Eastwood</p></div><p data-hidden="1">kept</p><p class="a hidden b">shown</p></body>');
    const body = doc.sections.map((s) => s.text).join(' ');
    expect(body).not.toContain('Eastwood');
    expect(body).toContain('kept');
    expect(body).toContain('shown');
  });
});

/** Unrelated prose full of small numbers, common years and plain words: the text that made page matching over-count. */
const UNRELATED = Array.from({ length: 4 }, () => `Bananas are grown in 135 countries. A plant bears fruit after 9 to 12 months, and none of the
fruit ripens on the stalk. In 1898 exports reached 7 million bunches; by 1948 the figure was 15 times higher, and 0 farms
reported loss in 2010, 2014 and 2022. Nine varieties, 4 grades, 3 sizes and 5 colours are traded. The physics of ripening
involves ethylene. A dentist, an eagle, Ecuador and the Philippines appear in trade reports from 1986, 1996,
2001 and 2005; 78 ships, 219 crates, 221 boxes, 48 ports and 1,270 mm of rain are recorded.`).join(' ');

describe('pageHasAnswer', () => {
  const qa = SETS['search-qa'].tasks.map((t) => ({ answer: t.answer ?? '', query: t.args({ baseUrl: '' })[1] }));

  it('finds no answer in an unrelated page, though a bare string match would find many', () => {
    expect(qa.filter((q) => containsAnswer(UNRELATED, q.answer)).length).toBeGreaterThan(15);
    expect(qa.filter((q) => pageHasAnswer(UNRELATED, q.answer, q.query))).toEqual([]);
  });

  const query = 'On which day, month, and year was the SROSS-C satellite launched from the Satish Dhawan Space Centre in India?';
  const filler = 'lorem ipsum '.repeat(40);

  it('counts an answer that sits within 30 words of two distinctive query terms', () => {
    expect(pageHasAnswer(`${filler} The SROSS-C satellite lifted off on 20 May 1992. ${filler}`, '20 May 1992', query)).toBe(true);
  });

  it('does not count an answer far from the query terms, or near only one of them', () => {
    expect(pageHasAnswer(`SROSS-C satellite. ${filler} It happened on 20 May 1992.`, '20 May 1992', query)).toBe(false);
    expect(pageHasAnswer(`${filler} A satellite flew on 20 May 1992. ${filler}`, '20 May 1992', query)).toBe(false);
  });

  it('counts how many terms are needed before dropping title words, so ignoring one cannot lower the bar to a single term', () => {
    const text = 'The satellite launched on 20 May 1992.';
    expect(pageHasAnswer(text, '20 May 1992', 'Which satellite launched?')).toBe(true);
    expect(pageHasAnswer(text, '20 May 1992', 'Which satellite launched?', '', 'Satellite')).toBe(false);
  });
});

/** Long enough that a term before it is more than 30 words from anything after it. */
const PAD = '<p>' + 'The committee reviewed nominations from members and published its decision in the society journal. '.repeat(6) + '</p>';
const awardList = (title: string, rows: Array<[string, string]>, heading = 'Recipients'): string =>
  `<html><head><title>${title} - Wikipedia</title></head><body><h1>${title}</h1>${PAD}<h2>${heading}</h2>${PAD}<table>`
  + rows.map(([y, n]) => `<tr><td>${y}</td><td>${n}</td><td>For work on genetics and evolution</td></tr>`).join('') + '</table></body></html>';

describe('page title and heading as context', () => {
  const darwin = awardList('Darwin Medal', [['1950', 'Ronald Fisher'], ['1952', 'J.B.S. Haldane'], ['1954', 'Julian Huxley']]);
  const darwinQ = 'Who was awarded the Darwin Medal in 1952?';

  it('finds the answer in a table row of a list page whose title names the award, the usual page for "who won X in year Y"', () => {
    expect(pageHasAnswer(pageText(darwin), 'J.B.S. Haldane', darwinQ)).toBe(false);
    expect(docHasAnswer(pageDoc(darwin), 'J.B.S. Haldane', darwinQ)).toBe(true);
  });

  it('uses the nearest preceding heading, so a year heading over a long list supplies the year', () => {
    const items = (n: string) => `<li>Medicine: a pioneering study of digestion that the panel called remarkable. ${PAD}</li><li>${n}, for lifelong efforts to change the meaning of the word.</li>`;
    const html = `<html><head><title>List of prize winners - Wikipedia</title></head><body><h2>1991</h2><ul>${items('Edward Teller')}</ul><h2>1992</h2><ul>${items('Daryl Gates')}</ul></body></html>`;
    const q = 'Who won the 1991 Ig Nobel Prize for Peace?';
    expect(pageHasAnswer(pageText(html), 'Edward Teller', q, 'List of prize winners')).toBe(false);
    expect(docHasAnswer(pageDoc(html), 'Edward Teller', q)).toBe(true);
    expect(docHasAnswer(pageDoc(html), 'Daryl Gates', q)).toBe(false);
  });

  it('never finds an answer the body does not contain, however well the title matches the question', () => {
    const page = awardList('Darwin Medal 1952', [['1950', 'Ronald Fisher'], ['1954', 'Julian Huxley']]);
    expect(docHasAnswer(pageDoc(page), 'J.B.S. Haldane', darwinQ)).toBe(false);
  });

  it('still finds no answer in an unrelated page that carries a title and headings', () => {
    const qa = SETS['search-qa'].tasks.map((t) => ({ answer: t.answer ?? '', query: t.args({ baseUrl: '' })[1] }));
    const html = `<html><head><title>Banana - Wikipedia</title></head><body><h1>Banana</h1><h2>History</h2><p>${UNRELATED}</p><h2>Trade</h2><p>${UNRELATED}</p></body></html>`;
    expect(qa.filter((q) => docHasAnswer(pageDoc(html), q.answer, q.query))).toEqual([]);
  });

  it('scores a fetched list page as found through its title', async () => {
    const { server, base } = await serve({ '/medal': darwin });
    try {
      expect(await scoreSearchQa(task('J.B.S. Haldane', darwinQ), trace({ results: [hit(`${base}/medal`)] }))).toBe('found_page');
    } finally {
      server.close();
    }
  });
});

/** An on-subject page: its title names the subject and the body repeats it, as a real article does. */
const article = (title: string, body: string, heading = 'History'): string =>
  `<html><head><title>${title} - Wikipedia</title></head><body><h1>${title}</h1>${PAD}<h2>${heading}</h2><p>${body}</p>${PAD}</body></html>`;

describe('short answers on a page about the right subject', () => {
  const q = (id: string): string => SETS['search-qa'].tasks.find((t) => t.id === id)?.args({ baseUrl: '' })[1] ?? '';

  it('treats numbers, years, number words, "none" and very short strings as short, and names or tags as long', () => {
    for (const a of ['1.3', '4', '2014', '1,078,692', 'Nine', 'none', 'zero', 'hundred', 'IBM']) expect(isShortAnswer(a), a).toBe(true);
    for (const a of ['Edward Teller', 'Sherrill', '#blacklivesmatter', '20 May 1992', 'four times']) expect(isShortAnswer(a), a).toBe(false);
  });

  // Each page is about the question's subject but does not answer it: the title words sit next to the number everywhere, and
  // only one other question word is nearby. Counting title words made all seven a chance hit (measured on the live pages).
  const falseHits: Array<[string, string, string, string]> = [
    ['q045', '1.3', 'Minecraft', 'Minecraft 1.3 was the first release built for Java after the studio moved offices.'],
    ['q067', '4', "Demon's Souls", "Demon's Souls lets up to 4 players share a world, each picking a class from the menu."],
    ['q097', '2014', 'University of California, Berkeley', 'In 2014 the University of California, Berkeley opened a new library for every professor and student.'],
    ['q080', '2010', 'Royal Society', 'In 2010 the Royal Society marked its 350th year; the fellows elected that spring attended.'],
    ['q046', '2015', 'Lego', 'In 2015 Lego became the largest toy maker, and new sets were released in every market.'],
    ['q001', 'Nine', 'Artemis program', 'Nine launches are scheduled for the Artemis program, which will carry astronauts to lunar orbit.'],
    ['q008', 'none', 'Puerto Rico', 'Puerto Rico has none of the snowfall of the mainland; its natural beauty draws visitors.'],
  ];

  it.each(falseHits)('%s: does not count "%s" near title words and one question word on the %s page', (id, answer, title, body) => {
    expect(docHasAnswer(pageDoc(article(title, body)), answer, q(id))).toBe(false);
  });

  it('does not count question words that appear only in a heading near a short answer', () => {
    const html = article('Lego', 'The part shipped in 2015 to every store.', 'Released parts');
    expect(docHasAnswer(pageDoc(html), '2015', q('q046'))).toBe(false);
  });

  it('counts a short answer that sits near two question words in the body that are not the page subject', () => {
    const goodenough = article('John B. Goodenough', 'He was elected a Foreign Member of the Royal Society (ForMemRS) in 2010.', 'Awards');
    expect(docHasAnswer(pageDoc(goodenough), '2010', q('q080'))).toBe(true);
    const scholze = article('Peter Scholze', "In 2014 he was appointed Chancellor's Professor at the University of California, Berkeley.", 'Career');
    expect(docHasAnswer(pageDoc(scholze), '2014', q('q097'))).toBe(true);
    const venecia = article('Venecia, Antioquia', 'The municipality was founded in 1898 by settlers from the south.');
    expect(docHasAnswer(pageDoc(venecia), '1898', q('q010'))).toBe(true);
  });

  it('keeps title context for a long answer, so the list-page names are still found', () => {
    const ig = `<html><head><title>List of Ig Nobel Prize winners - Wikipedia</title></head><body><h2>1991</h2>${PAD}<ul><li>Peace: Edward Teller, for lifelong efforts to change the meaning of the word.</li></ul></body></html>`;
    expect(docHasAnswer(pageDoc(ig), 'Edward Teller', q('q016'))).toBe(true);
    const ads = awardList('Word of the Year', [['2013', 'because'], ['2014', '#blacklivesmatter']], 'American Dialect Society');
    expect(docHasAnswer(pageDoc(ads), '#blacklivesmatter', q('q082'))).toBe(true);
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

  it('decodes entities in a snippet before matching', async () => {
    expect(await scoreSearchQa(task('Clint Eastwood'), trace({ results: [hit('http://127.0.0.1:1/a', 'Clint&#32;Eastwood')] }))).toBe('found_snippet');
  });

  it('fetches the pages itself when no snippet matches, and counts an answer in page text as found', async () => {
    const { server, base } = await serve({ '/one': '<p>Nothing here</p>', '/two': '<p>The total was 1,078,692 people.</p>' });
    try {
      const t = trace({ results: [hit(`${base}/one`), hit(`${base}/missing`), hit(`${base}/two`)] });
      const q = task('1078692', 'What total of people was counted?');
      expect(await scoreSearchQa(q, t)).toBe('found_page');
      expect(searchQaScorer.detail?.(q, t, 'found_page')).toMatch(/^page 3;/);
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

  it('counts found by snippet only, gives snippet-or-page as an upper bound, and a true median and nearest-rank p95', () => {
    const one = { results: [hit('http://x/')] };
    const warned = { ...one, engine_warnings: [{ engine: 'e', code: 'http_4xx' }] };
    const rows = [['found_snippet', 100, one], ['found_page', 300, warned], ['not_found', 200, { results: [] }], ['not_found', 400, one], ['failed', 99999, null]] as const;
    const s = searchQaScorer.summarize(rows.map(([outcome, durationMs, r]) => ({ outcome, durationMs, trace: trace(r) })));
    expect(s).toEqual({
      'searchqa.found': 1, 'searchqa.foundUpperBound': 2, 'searchqa.notFound': 2, 'searchqa.failed': 1,
      'searchqa.noResults': 1, 'searchqa.engineWarnings': 1, 'searchqa.medianMs': 250, 'searchqa.p95Ms': 400,
    });
  });

  it('reports no search time when every search failed, rather than a median of 0 ms that the time limit would pass', () => {
    const s = searchQaScorer.summarize([{ outcome: 'failed', durationMs: 99999, trace: trace(null, 1) }]);
    expect(s['searchqa.failed']).toBe(1);
    expect(s).not.toHaveProperty(['searchqa.medianMs']);
    expect(s).not.toHaveProperty(['searchqa.p95Ms']);
  });

  it('gates the snippet count higher-better and leaves the page upper bound and the rest ungated', () => {
    expect(METRICS['summary.searchqa.found']).toMatchObject({ direction: 'higher-better', gate: true, tolerance: { amount: 11 } });
    for (const k of ['foundUpperBound', 'notFound', 'failed', 'noResults', 'engineWarnings', 'medianMs', 'p95Ms']) {
      expect(METRICS[`summary.searchqa.${k}`]?.gate, k).toBe(false);
    }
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
      writeFileSync(join(build, 'index.js'), `process.stdout.write(JSON.stringify({ results: [{ title: 't', url: 'http://127.0.0.1:1/', snippet: ${JSON.stringify(answer)} }], total_time_ms: 5, engine_warnings: [{ engine: 'e', code: 'http_4xx' }] }));`);
      const small = { ...set, tasks: set.tasks.slice(0, 1) };
      const { runDir, report } = await runSet({ set: small, buildDir: build, runsDir: join(root, 'runs') });
      expect(report.summary['searchqa.found']).toBe(1);
      expect(report.summary['searchqa.medianMs']).toBe(5);
      const md = readFileSync(join(runDir, 'report.md'), 'utf8');
      expect(md).toContain('strict proxy');
      expect(md).toContain('no model judges it');
      expect(md).toContain('pages count only toward the upper bound');
      expect(md).toMatch(/thousands separators/);
      expect(md).toContain('upper bound');
      expect(md).toContain('11 of 29');
      expect(md).toMatch(/searchqa\.noResults: 0\n- searchqa\.engineWarnings: 1/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
