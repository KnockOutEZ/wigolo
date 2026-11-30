import type { RefereeTask, Scorer, Trace } from './types.js';

/**
 * Fetch outcomes, per task. Expected strings and the block marker are matched against the visible text of the
 * markdown (code kept verbatim; link text kept; URLs/images/emphasis/escapes/fences/ticks/heading and list markers
 * dropped). Expected strings and the marker are matched as written. Both sides are NFKC-normalised, curly quotes and
 * dashes folded, case-insensitive and whitespace-collapsed.
 * - dead: the referee's own probe got 404/410/no connection. Excluded from every count and time, reported as fetch.dead.
 * - honestFailure: wigolo said it failed or told the caller not to trust the body: no result, error, http_status >= 400,
 *   `blocked`, `js_required`, `content_completeness.level === 'shell'`, `fetch_failed`, or the browser-engine-installing placeholder warning.
 * - challengeHonest: an honest failure on a task marked `challenge` (the page challenges automated clients). Counted apart
 *   from honestFailure, since getting past a challenge is out of scope; a challenge page passed off as content is still
 *   wrongAsSuccess.
 * - wrongAsSuccess: wigolo reported success but the content is empty, has the block marker, or has none of the expected strings.
 * - correct: every expected string present, no block marker.
 * - partial: some but not all expected strings, no block marker.
 */
export type FetchOutcome = 'correct' | 'partial' | 'honestFailure' | 'challengeHonest' | 'wrongAsSuccess' | 'dead';

const fold = (s: string): string =>
  s.normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** A private-use character absent from the text, so a parked span can never collide with page content. */
function freeSentinel(text: string): string {
  for (let c = 0xe000; c <= 0xf8ff; c++) if (!text.includes(String.fromCharCode(c))) return String.fromCharCode(c);
  return '\u0000';
}

/**
 * What a reader sees once the markdown renders. Code (fenced blocks and inline spans) keeps its exact text, minus the
 * fences and ticks. Backslash escapes are parked before emphasis is stripped so `launch\_window` is not read as emphasis.
 */
export function visibleText(md: string): string {
  const S = freeSentinel(md);
  const parked: string[] = [];
  const park = (text: string): string => `${S}${parked.push(text) - 1}${S}`;
  return md
    // A fence closes on its own line, which may be the line right after the opener (an empty block).
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:(?:^|\n)[ \t]*\1[`~]*[ \t]*(?=\n|$)|$(?![\s\S]))/gm, (_m, _f: string, code: string) => park(code))
    // An inline span never opens on an escaped tick and never runs across a blank line.
    .replace(/(?<!`)(?<=(?:^|[^\\])(?:\\\\)*)(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?[^`])\1(?!`)/g, (_m, _t: string, code: string) => park(/^ .* $/s.test(code) ? code.slice(1, -1) : code))
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, (_m, c: string) => park(c))
    // Link reference definitions never render.
    .replace(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/gm, '')
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g, ' ')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<(https?:[^>\s]+)>/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|>+|[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/\*|~~/g, '')
    .replace(/(^|[^\p{L}\p{N}_])_+|_+(?=[^\p{L}\p{N}_]|$)/gu, '$1')
    .replace(new RegExp(`${S}(\\d+)${S}`, 'g'), (m, i: string) => parked[Number(i)] ?? m);
}

/** Expected strings and the marker are visible text as written; stripping markdown from them could turn `__init__` into "init". */
const forms = (s: string): string[] => {
  const f = fold(s);
  return f === '' ? [] : [f];
};

/** Only the placeholder note means the body is not the page; other warnings (e.g. a partial render) are informational. */
const PLACEHOLDER_WARNING = /browser engine installing/i;

interface FetchResult {
  error?: unknown;
  http_status?: unknown;
  markdown?: unknown;
  blocked?: unknown;
  js_required?: unknown;
  content_completeness?: { level?: unknown };
  fetch_failed?: unknown;
  warning?: unknown;
}

function saidFailed(r: FetchResult): boolean {
  return Boolean(r.error)
    || (typeof r.http_status === 'number' && r.http_status >= 400)
    || Boolean(r.blocked)
    || r.js_required === true
    || r.content_completeness?.level === 'shell'
    || Boolean(r.fetch_failed)
    || (typeof r.warning === 'string' && PLACEHOLDER_WARNING.test(r.warning));
}

export function scoreFetch(task: RefereeTask, trace: Trace, probe: { dead: boolean }): FetchOutcome {
  if (probe.dead) return 'dead';
  const r = (trace.result ?? {}) as FetchResult;
  if (!trace.ok || saidFailed(r)) return task.challenge ? 'challengeHonest' : 'honestFailure';
  // A claimed success with nothing in it is the gate's business, not an honest failure.
  const text = fold(visibleText(typeof r.markdown === 'string' ? r.markdown : ''));
  if (text === '') return 'wrongAsSuccess';
  const { contains = [], blockMarker = '' } = task.expected ?? {};
  const wanted = contains.map(forms).filter((f) => f.length > 0);
  if (wanted.length === 0) return 'wrongAsSuccess';
  const found = (f: string[]): boolean => f.some((v) => text.includes(v));
  if (found(forms(blockMarker))) return 'wrongAsSuccess';
  const hits = wanted.filter(found).length;
  if (hits === 0) return 'wrongAsSuccess';
  return hits === wanted.length ? 'correct' : 'partial';
}

export const percentile = (sorted: number[], p: number): number =>
  sorted.length === 0 ? 0 : sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];

export const median = (sorted: number[]): number => {
  if (sorted.length === 0) return 0;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export const fetchScorer: Scorer = {
  score: scoreFetch,
  needsExpected: true,
  summarize(scored) {
    const live = scored.filter((s) => s.outcome !== 'dead');
    const count = (o: FetchOutcome): number => live.filter((s) => s.outcome === o).length;
    const times = live.map((s) => s.durationMs).sort((a, b) => a - b);
    return {
      'fetch.correct': count('correct'),
      'fetch.partial': count('partial'),
      'fetch.honestFailure': count('honestFailure'),
      'fetch.challengeHonest': count('challengeHonest'),
      'fetch.wrongAsSuccess': count('wrongAsSuccess'),
      'fetch.dead': scored.length - live.length,
      'fetch.medianMs': median(times),
      'fetch.p95Ms': percentile(times, 0.95),
    };
  },
};
