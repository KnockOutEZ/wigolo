import type { RefereeTask, Scorer, Trace } from './types.js';
import { median, percentile } from './fetch-score.js';

/**
 * Search-answer outcomes, per task. The top five results are read; the answer is matched after `normalize`.
 * - found_snippet: the answer is in one of the top five snippets.
 * - found_page: no snippet has it, but the text of one of those five pages does. The referee fetches the pages itself
 *   (plain GET, short timeout, size cap, no browser), so the score does not depend on whether search returned page text.
 * - not_found: results (or none) came back and none of them contain the answer.
 * - failed: no parseable JSON (crash, timeout, non-JSON output) or a tool error with no results.
 */
export type SearchQaOutcome = 'found_snippet' | 'found_page' | 'not_found' | 'failed';

export const NOTES = [
  'This check is a strict proxy: it needs the exact answer string in a top-five snippet or page, and no model judges it.',
  'A paraphrase, a number written as a word, or an answer split across tags counts as not found. A short numeric answer (e.g. "7") can match by chance in page text.',
  'Search time is the search\'s own reported `total_time_ms` (else `response_time_ms`); process start and the referee\'s page fetches are not in it. Failed searches are left out of the times.',
  'Normalisation, applied to the answer and the text alike: NFKC; lowercase; dates in the forms "20 May 1992", "20th (of) May, 1992", "May 20(th), 1992" and "1992-05-20" read as one date (English month names and three-letter abbreviations only); thousands separators dropped (1,078,692 = 1078692); all punctuation removed except a decimal point between digits, which also drops surrounding quotes and a trailing period; whitespace collapsed. The answer must appear as whole words. Number words are not equated with digits ("four times" does not match "4 times").',
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\\.?';
const ORD = '(?:st|nd|rd|th)?';

function isoDate(y: string, m: number, d: string): string {
  const day = Number(d);
  if (m < 1 || m > 12 || day < 1 || day > 31) return '';
  return ` ${y} ${String(m).padStart(2, '0')} ${String(day).padStart(2, '0')} `;
}
const monthNum = (name: string): number => MONTHS.indexOf(name.slice(0, 3)) + 1;

export function normalize(s: string): string {
  return s.normalize('NFKC').toLowerCase()
    .replace(new RegExp(`\\b(\\d{1,2})${ORD}(?:\\s+of)?\\s+${MONTH},?\\s+(\\d{4})\\b`, 'g'), (m, d: string, mon: string, y: string) => isoDate(y, monthNum(mon), d) || m)
    .replace(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})${ORD},?\\s+(\\d{4})\\b`, 'g'), (m, mon: string, d: string, y: string) => isoDate(y, monthNum(mon), d) || m)
    .replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m, y: string, mo: string, d: string) => isoDate(y, Number(mo), d) || m)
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

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Visible text of an HTML page: scripts, styles and tags dropped, common entities decoded. */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    });
}

const PAGE_TIMEOUT_MS = 10_000;
const PAGE_MAX_BYTES = 3_000_000;

async function fetchText(url: string): Promise<string> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !res.body || (type && !/text\/|html|xml/i.test(type))) { await res.body?.cancel(); return ''; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= PAGE_MAX_BYTES) break;
    }
    return pageText(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return '';
  }
}

interface SearchResult { error?: unknown; results?: unknown; total_time_ms?: unknown; response_time_ms?: unknown }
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
  const pages = await Promise.all(hits.map((h) => (/^https?:/i.test(str(h.url)) ? fetchText(str(h.url)) : Promise.resolve(''))));
  const page = pages.findIndex((t) => containsAnswer(t, answer));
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
    return {
      'searchqa.found': count('found_snippet', 'found_page'),
      'searchqa.notFound': count('not_found'),
      'searchqa.failed': count('failed'),
      'searchqa.medianMs': median(times),
      'searchqa.p95Ms': percentile(times, 0.95),
    };
  },
};
