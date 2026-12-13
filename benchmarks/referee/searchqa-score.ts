import type { RefereeTask, Scorer, Trace } from './types.js';
import { median, percentile } from './fetch-score.js';

/**
 * Search-answer outcomes, per task. The top five results are read; the answer is matched after `normalize`.
 * - found_snippet: the answer is in one of the top five snippets. Only these count toward `searchqa.found`.
 * - found_page: an upper bound, not gated. No snippet has it, but one of those five pages has it within 30 words of two distinctive question terms, counting the page
 *   title and the nearest heading above it as part of every window. For a short answer (`isShortAnswer`) only body text counts, and
 *   question terms that are also in the page title are ignored. The referee fetches the pages itself
 *   (plain GET, short timeout, size cap, no browser), so the score does not depend on whether search returned page text.
 * - not_found: results (or none) came back and none of them contain the answer.
 * - failed: no parseable JSON (crash, timeout, non-JSON output) or a tool error with no results.
 */
export type SearchQaOutcome = 'found_snippet' | 'found_page' | 'not_found' | 'failed';

export const NOTES = [
  'This check is a strict proxy: the exact answer string must be in a top-five snippet (pages count only toward the upper bound), and no model judges it.',
  'Two numbers. `searchqa.found` counts questions whose answer is in a top-five snippet; it is the headline and the gated number. `searchqa.foundUpperBound` counts questions whose answer is in a snippet or in one of those five pages; it is an upper bound and is not gated.',
  'Why the page number is only an upper bound: on a hand-checked sample of 29 on-subject pages that contained the answer string but did not answer the question, the page check still counted 11 of 29, while it found 28 of 29 pages that did answer. Page hits over-count.',
  'A snippet hit needs only the answer. A page hit also needs the answer within 30 words of two distinctive question terms (question words minus a small English stopword list, words under three letters and the answer\'s own words; all of them if the question has fewer than two), so a bare "7" or "none" elsewhere on the page does not count. So a short answer such as a year or a small number can match a snippet that does not answer the question: on 15 hand-written on-subject snippets that contained the answer string without answering, 14 counted. How often real searches return such snippets was not measured.',
  'On a list or table page the award or year is often only in the page title or a section heading, far from the row that answers. So the distinctive words of the page `<title>` and of the nearest h1-h3 heading above the answer count as present in every window. They never stand in for the answer itself, which must be in the page body. The body leaves out the title and any element with the `hidden` attribute; text hidden by a style or a class still counts.',
  'Short answers are held to the body: a number (decimals and years included), a number word (one to twenty, the tens, hundred, thousand, million, billion), "none", "zero", or anything of four characters or fewer after normalisation. For these, a page hit needs two distinctive question terms within 30 words in the body text itself. Title and heading words do not count as present, and question terms that are also in the page title do not count at all, since they name the page\'s subject and appear all over it. Without this, a year or a small number on a page about the right subject matched by chance. Longer answers (names, phrases, tags) keep the title and heading rule above.',
  'Remaining risk: a short answer can still match by chance when it sits near two question terms that are not the page subject, and a correct page that words the context differently, or whose title holds most of the question, is missed. A paraphrase or a number written as a word counts as not found.',
  'Refused searches show up as `searchqa.noResults` (questions whose search returned no results) and `searchqa.engineWarnings` (questions whose search reported at least one engine warning, such as a block or rate limit). A question with no results scores as not found; a question with an engine warning is scored on whatever results came back.',
  'Search time is the search\'s own reported `total_time_ms` (else `response_time_ms`); process start and the referee\'s page fetches are not in it. Searches that crashed, timed out or returned a tool error are left out of the times; a search that answered with an empty set is timed. When no search is timed, the report has no median or p95.',
  'Normalisation, applied to the answer and the text alike: compatibility decomposition with diacritics removed (Džumhur = Dzumhur); lowercase; HTML entities decoded in snippets and pages; an ordinal superscript joined to its number (24<sup>th</sup>) and any other superscript, such as a footnote marker, split from the word before it; dates in the forms "20 May 1992", "20th (of) May, 1992", "May 20(th), 1992" and "1992-05-20" read as one date, and "March 1925" reads as that month, so it is found inside "25 March 1925" (English month names and three-letter abbreviations only); thousands separators dropped (1,078,692 = 1078692); all punctuation removed except a decimal point between digits, which also drops surrounding quotes and a trailing period; whitespace collapsed. The answer must appear as whole words.',
  'Not normalised: number words are not equated with digits ("four times" does not match "4 times"), and a unit joined to its number is not split ("1270 mm" does not match "1,270mm").',
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\\.?';
const ORD = '(?:\\s?(?:st|nd|rd|th))?';

function isoDate(y: string, m: number, d: string): string {
  const day = Number(d);
  if (m < 1 || m > 12 || day < 1 || day > 31) return '';
  return ` ${y} ${String(m).padStart(2, '0')} ${String(day).padStart(2, '0')} `;
}
const monthNum = (name: string): number => MONTHS.indexOf(name.slice(0, 3)) + 1;

export function normalize(s: string): string {
  return decodeEntities(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(new RegExp(`\\b(\\d{1,2})${ORD}(?:\\s+of)?\\s+${MONTH},?\\s+(\\d{4})\\b`, 'g'), (m, d: string, mon: string, y: string) => isoDate(y, monthNum(mon), d) || m)
    .replace(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})${ORD},?\\s+(\\d{4})\\b`, 'g'), (m, mon: string, d: string, y: string) => isoDate(y, monthNum(mon), d) || m)
    .replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m, y: string, mo: string, d: string) => isoDate(y, Number(mo), d) || m)
    .replace(new RegExp(`\\b${MONTH}\\s+(\\d{4})\\b`, 'g'), (_m, mon: string, y: string) => ` ${y} ${String(monthNum(mon)).padStart(2, '0')} `)
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d)\.(?=\d)/g, '$1\u0000')
    .replace(/[^\p{L}\p{N}\u0000]+/gu, ' ')
    .replace(/\u0000/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

export function containsAnswer(text: string, answer: string): boolean {
  const a = normalize(answer);
  return a !== '' && ` ${normalize(text)} `.includes(` ${a} `);
}

const STOPWORDS = new Set(('about after all also and any are been before between both but can could did does during each for from had has '
  + 'have her hers him his how into its last many may more most much name named not one other our out over she some such than that the '
  + 'their them then there these they this those through under upon was were what when where which while who whom whose why will with '
  + 'within would year years month day you your').split(' '));
const WINDOW = 30;
const NUMBER_WORDS = new Set(('none zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen '
  + 'seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion').split(' '));

/** Answers that occur by chance on any page about the subject: numbers, number words, "none"/"zero", four characters or fewer. */
export function isShortAnswer(answer: string): boolean {
  const a = normalize(answer);
  return a.length <= 4 || /^\d+(\.\d+)?$/.test(a) || NUMBER_WORDS.has(a);
}

/** Distinctive question terms: normalised words of three or more letters, minus stopwords and the answer's own words. */
export function queryTerms(query: string, answer: string): string[] {
  const own = new Set(normalize(answer).split(' '));
  return [...new Set(normalize(query).split(' '))].filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !own.has(t));
}

/**
 * A page supports the answer only where it sits within WINDOW words of two distinctive question terms. Terms in `context`
 * (the page title, a heading) count as present in every window. Terms in `ignore` never count, though they still set how many are needed.
 */
export function pageHasAnswer(text: string, answer: string, query: string, context = '', ignore = ''): boolean {
  const a = normalize(answer).split(' ').filter(Boolean);
  const terms = new Set(queryTerms(query, answer));
  const need = Math.min(2, terms.size);
  if (a.length === 0 || need === 0) return false;
  for (const w of normalize(ignore).split(' ')) terms.delete(w);
  const always = normalize(context).split(' ').filter((w) => terms.has(w));
  const words = normalize(text).split(' ');
  for (let i = 0; i + a.length <= words.length; i++) {
    if (!a.every((w, j) => words[i + j] === w)) continue;
    const near = new Set([...always, ...words.slice(Math.max(0, i - WINDOW), i + a.length + WINDOW).filter((w) => terms.has(w))]);
    if (near.size >= need) return true;
  }
  return false;
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"',
  ndash: '-', mdash: '-', minus: '-', hellip: '...', shy: '',
};

/** Common entities decoded, unknown named ones dropped; used on page text and, through `normalize`, on snippets. */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? ' ';
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

/**
 * Visible text of an HTML page: scripts, styles and tags dropped, entities decoded. An ordinal in a superscript joins its number
 * (24<sup>th</sup>); any other superscript, such as a footnote marker, is split from the word before it.
 */
export function pageText(html: string): string {
  return decodeEntities(html
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<sup\b[^>]*>\s*(st|nd|rd|th)\s*<\/sup\s*>/gi, '$1')
    .replace(/<\/?sub\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, ' '));
}

/** A page's `<title>` and its body split at each h1-h3 heading; text before the first heading has an empty heading. */
export interface PageDoc { title: string; sections: Array<{ heading: string; text: string }> }

export function pageDoc(html: string): PageDoc {
  const shown = html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const title = pageText(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(shown)?.[1] ?? '');
  const visible = shown.replace(/<title\b[\s\S]*?<\/title\s*>/gi, ' ')
    .replace(/<([a-z][\w-]*)(?:\s+[^\s=>"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*?\s+hidden(?=[\s=/>])[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const sections: PageDoc['sections'] = [];
  const heading = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi;
  let last = 0;
  let current = '';
  for (let m = heading.exec(visible); m; m = heading.exec(visible)) {
    sections.push({ heading: current, text: pageText(visible.slice(last, m.index)) });
    current = pageText(m[2]);
    last = m.index + m[0].length;
  }
  sections.push({ heading: current, text: pageText(visible.slice(last)) });
  return { title, sections };
}

/**
 * `pageHasAnswer` over the whole page with its title as context, or over one section with its title and heading. A short answer is
 * checked against the body text alone, ignoring question terms that are in the title.
 */
export function docHasAnswer(doc: PageDoc, answer: string, query: string): boolean {
  if (isShortAnswer(answer)) return pageHasAnswer(doc.sections.map((s) => s.text).join(' '), answer, query, '', doc.title);
  const all = doc.sections.map((s) => `${s.heading} ${s.text}`).join(' ');
  return pageHasAnswer(all, answer, query, doc.title)
    || doc.sections.some((s) => s.heading !== '' && pageHasAnswer(s.text, answer, query, `${doc.title} ${s.heading}`));
}

const EMPTY_DOC: PageDoc = { title: '', sections: [] };

const PAGE_TIMEOUT_MS = 10_000;
const PAGE_MAX_BYTES = 3_000_000;

async function fetchDoc(url: string): Promise<PageDoc> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !res.body || (type && !/text\/|html|xml/i.test(type))) { await res.body?.cancel(); return EMPTY_DOC; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= PAGE_MAX_BYTES) break;
    }
    return pageDoc(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return EMPTY_DOC;
  }
}

interface SearchResult { error?: unknown; results?: unknown; total_time_ms?: unknown; response_time_ms?: unknown; engine_warnings?: unknown }
interface Hit { url?: unknown; snippet?: unknown }

const asResult = (trace: Trace): SearchResult | undefined =>
  trace.result !== null && typeof trace.result === 'object' ? (trace.result as SearchResult) : undefined;
const topFive = (r: SearchResult | undefined): Hit[] => (Array.isArray(r?.results) ? (r.results as Hit[]).slice(0, 5) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Where each scored trace found its answer, for the detail line written right after scoring. */
const where = new WeakMap<Trace, string>();

export async function scoreSearchQa(task: RefereeTask, trace: Trace): Promise<SearchQaOutcome> {
  const r = asResult(trace);
  const hits = topFive(r);
  if (!r || (hits.length === 0 && r.error)) return 'failed';
  const answer = task.answer ?? '';
  const snip = hits.findIndex((h) => containsAnswer(str(h.snippet), answer));
  if (snip >= 0) { where.set(trace, `snippet ${snip + 1}`); return 'found_snippet'; }
  const pages = await Promise.all(hits.map((h) => (/^https?:/i.test(str(h.url)) ? fetchDoc(str(h.url)) : Promise.resolve(EMPTY_DOC))));
  const query = task.args({ baseUrl: '' })[1] ?? '';
  const page = pages.findIndex((d) => docHasAnswer(d, answer, query));
  if (page >= 0) { where.set(trace, `page ${page + 1}`); return 'found_page'; }
  where.set(trace, 'not found');
  return 'not_found';
}

function searchTimeMs(trace: Trace): number | undefined {
  const r = asResult(trace);
  const t = r?.total_time_ms ?? r?.response_time_ms;
  return typeof t === 'number' ? t : undefined;
}

export const searchQaScorer: Scorer = {
  score: (task, trace) => scoreSearchQa(task, trace),
  timeMs: searchTimeMs,
  notes: NOTES,
  detail(task, trace, outcome) {
    const urls = topFive(asResult(trace)).map((h) => str(h.url)).filter(Boolean);
    const ms = searchTimeMs(trace);
    return `${where.get(trace) ?? outcome}; answer "${task.answer ?? ''}"; ${ms ?? '?'} ms; urls: ${urls.join(', ') || 'none'}`;
  },
  summarize(scored) {
    const count = (...o: SearchQaOutcome[]): number => scored.filter((s) => (o as string[]).includes(s.outcome)).length;
    const times = scored.filter((s) => s.outcome !== 'failed').map((s) => s.durationMs).sort((a, b) => a - b);
    const results = scored.map((s) => (s.trace ? asResult(s.trace) : undefined));
    return {
      'searchqa.found': count('found_snippet'),
      'searchqa.foundUpperBound': count('found_snippet', 'found_page'),
      'searchqa.notFound': count('not_found'),
      'searchqa.failed': count('failed'),
      'searchqa.noResults': results.filter((r) => r && topFive(r).length === 0).length,
      'searchqa.engineWarnings': results.filter((r) => Array.isArray(r?.engine_warnings) && r.engine_warnings.length > 0).length,
      ...(times.length > 0 && { 'searchqa.medianMs': median(times), 'searchqa.p95Ms': percentile(times, 0.95) }),
    };
  },
};
