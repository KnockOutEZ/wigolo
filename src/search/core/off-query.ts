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

// Scripts written without word spaces, and Hangul (whose particles and
// conjugation break whole-word matching), are matched on character bigrams.
const UNSPACED = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]`;
const UNSPACED_RUN_RE = new RegExp(`${UNSPACED}+|[^${UNSPACED.slice(1, -1)}]+`, 'gu');
const UNSPACED_TEST_RE = new RegExp(UNSPACED, 'u');
const HANGUL_RE = /\p{Script=Hangul}/u;
const SPLIT_RE = /[^\p{L}\p{N}\p{M}ー]+/u;

const SCRIPTS: Array<[string, RegExp]> = [
  ['latin', /\p{Script=Latin}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['greek', /\p{Script=Greek}/u],
  ['arabic', /\p{Script=Arabic}/u],
  ['hebrew', /\p{Script=Hebrew}/u],
  ['devanagari', /\p{Script=Devanagari}/u],
  ['hangul', /\p{Script=Hangul}/u],
  ['lao', /\p{Script=Lao}/u],
  ['khmer', /\p{Script=Khmer}/u],
  ['myanmar', /\p{Script=Myanmar}/u],
  ['han', /\p{Script=Han}/u],
  ['kana', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['thai', /\p{Script=Thai}/u],
];

// Fold case, ß and diacritics (café = Cafe) on both sides, for Latin, Greek
// and Cyrillic letters only. Other scripts keep their marks (Devanagari vowel
// signs, Thai tones, kana dakuten change the word) and Hangul stays composed.
function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]\p{M}*/gu, (c) =>
      c.normalize('NFD').replace(/\p{M}/gu, ''),
    );
}

// Symbol-bearing names (c++, c#, f#, .net) lose their meaning when split.
const SYMBOL_RE = /[a-z0-9]+(?:\+\+|#)|(?<![\p{L}\p{N}])\.net\b/gu;

function scriptOf(token: string): string | null {
  for (const [name, re] of SCRIPTS) if (re.test(token)) return name;
  return null;
}

export function queryTokens(query: string): string[] {
  const out = new Set<string>();
  const q = normalise(query.slice(0, 1024));
  for (const sym of q.match(SYMBOL_RE) ?? []) out.add(sym);
  for (const word of q.split(SPLIT_RE)) {
    if (!word) continue;
    for (const run of word.match(UNSPACED_RUN_RE) ?? []) {
      if (UNSPACED_TEST_RE.test(run)) {
        const chars = Array.from(run);
        if (chars.length === 1 || HANGUL_RE.test(run)) out.add(chars[0]);
        for (let i = 0; i < chars.length - 1; i++) out.add(chars[i] + chars[i + 1]);
      } else if (run.length >= 2 && !STOPWORDS.has(run)) {
        out.add(run);
      }
    }
  }
  return [...out];
}

function visibleText(r: RawSearchResult): string {
  return normalise(`${r.title ?? ''} ${r.snippet ?? ''}`);
}

function urlText(r: RawSearchResult): string {
  let url = r.url ?? '';
  try {
    url = decodeURIComponent(url);
  } catch {
    // keep the raw URL
  }
  // The scheme and www. are on every URL; matching them would make a query
  // like "http 502" touch every result.
  return normalise(url.replace(/^[a-z][a-z0-9+.-]*:\/\/(www\.)?/i, ''));
}

export function isOffQuerySet(query: string, results: RawSearchResult[]): boolean {
  if (results.length < MIN_SET_SIZE) return false;
  const visible = results.map(visibleText).join(' ');
  const texts = results.map((r) => `${visibleText(r)} ${urlText(r)}`);
  // Clause 3: a token in a script the set's titles and snippets never use
  // cannot be judged (cross-language results), so it is not counted against
  // the set. URLs are ignored here: Latin URLs say nothing about the language.
  const tokens = queryTokens(query).filter((t) => {
    const s = scriptOf(t);
    return s === null || SCRIPTS.find(([n]) => n === s)![1].test(visible);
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
