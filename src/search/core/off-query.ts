// Set-level coherence check: an engine whose whole result set shares almost
// nothing with the query is dropped before fusion, instead of being ranked
// and returned as if it were an answer.
//
// Deliberately lenient. It only fires when it can judge the set (enough
// results, a query token in a script the set actually uses) and finds
// near-zero lexical overlap. When in doubt it lets the set through.

import type { EngineOutcome } from './engine-base.js';
import type { RawSearchResult } from '../../types.js';

export const OFF_QUERY_REASON = 'off_query';

/** Clause 1: fewer results than this cannot be judged as a set. */
export const MIN_SET_SIZE = 3;
/** Clause 6: a set fails when the share of results touching the query is below this. */
export const MIN_RELEVANT_SHARE = 0.2;

const STOPWORDS = new Set([
  'the', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'be', 'a', 'an',
  'how', 'what', 'why', 'when', 'where', 'who', 'with', 'by', 'at', 'as', 'it', 'this', 'that',
  'from', 'do', 'does', 'vs',
]);

// Scripts written without word spaces are matched on character bigrams.
const UNSPACED = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]`;
const UNSPACED_RUN_RE = new RegExp(`${UNSPACED}+|[^${UNSPACED.slice(1, -1)}]+`, 'gu');
const UNSPACED_TEST_RE = new RegExp(UNSPACED, 'u');
const SPLIT_RE = /[^\p{L}\p{N}\p{M}ー]+/u;

const SCRIPTS: Array<[string, RegExp]> = [
  ['latin', /\p{Script=Latin}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['greek', /\p{Script=Greek}/u],
  ['arabic', /\p{Script=Arabic}/u],
  ['hebrew', /\p{Script=Hebrew}/u],
  ['devanagari', /\p{Script=Devanagari}/u],
  ['hangul', /\p{Script=Hangul}/u],
  ['han', /\p{Script=Han}/u],
  ['kana', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['thai', /\p{Script=Thai}/u],
];

function normalise(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

function scriptOf(token: string): string | null {
  for (const [name, re] of SCRIPTS) if (re.test(token)) return name;
  return null;
}

export function queryTokens(query: string): string[] {
  const out = new Set<string>();
  for (const word of normalise(query.slice(0, 1024)).split(SPLIT_RE)) {
    if (!word) continue;
    for (const run of word.match(UNSPACED_RUN_RE) ?? []) {
      if (UNSPACED_TEST_RE.test(run)) {
        const chars = Array.from(run);
        if (chars.length === 1) out.add(chars[0]);
        for (let i = 0; i < chars.length - 1; i++) out.add(chars[i] + chars[i + 1]);
      } else if (run.length >= 2 && !STOPWORDS.has(run)) {
        out.add(run);
      }
    }
  }
  return [...out];
}

function haystack(r: RawSearchResult): string {
  let url = r.url ?? '';
  try {
    url = decodeURIComponent(url);
  } catch {
    // keep the raw URL
  }
  return normalise(`${r.title ?? ''} ${r.snippet ?? ''} ${url}`);
}

export function isOffQuerySet(query: string, results: RawSearchResult[]): boolean {
  if (results.length < MIN_SET_SIZE) return false;
  const texts = results.map(haystack);
  const all = texts.join(' ');
  // Clause 3: a token in a script the set never uses cannot be judged
  // (cross-language results), so it is not counted against the set.
  const tokens = queryTokens(query).filter((t) => {
    const s = scriptOf(t);
    return s === null || SCRIPTS.find(([n]) => n === s)![1].test(all);
  });
  if (tokens.length === 0) return false;
  const touches = (t: string) => tokens.some((tok) => t.includes(tok));
  // Clause 7: an engine's top hit that touches the query keeps the set; fuzzy
  // engines pair one exact hit with a junk tail, and that hit is the answer.
  if (touches(texts[0])) return false;
  const relevant = texts.filter(touches).length;
  return relevant / results.length < MIN_RELEVANT_SHARE;
}

export function guardOffQuery(query: string, outcomes: EngineOutcome[]): EngineOutcome[] {
  return outcomes.map((o) =>
    o.ok && isOffQuerySet(query, o.results)
      ? {
          ...o,
          ok: false,
          results: [],
          offQuery: true,
          error: `${OFF_QUERY_REASON}: ${o.results.length} results share too little with the query`,
        }
      : o,
  );
}
