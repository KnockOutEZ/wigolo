// Set-level coherence check: an engine whose whole result set shares almost
// nothing with the query is dropped before fusion, instead of being ranked
// and returned as if it were an answer.
//
// Deliberately lenient. It only fires when it can judge the set (enough
// results, a query token in a script the set actually uses, or a non-Latin
// query whose script the set never shows) and finds near-zero lexical overlap,
// after allowing for typos, numeronyms and spelling variants.

import type { EngineOutcome } from './engine-base.js';
import type { RawSearchResult } from '../../types.js';

export const OFF_QUERY_REASON = 'off_query';

/** Clause 1: fewer results than this cannot be judged as a set. */
export const MIN_SET_SIZE = 3;
/** Clause 6: a set fails when the share of results touching the query is below this. */
export const MIN_RELEVANT_SHARE = 0.2;

const STOPWORDS = new Set([
  // en
  'the', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'be', 'a', 'an',
  'how', 'what', 'why', 'when', 'where', 'who', 'with', 'by', 'at', 'as', 'it', 'this', 'that',
  'from', 'do', 'does', 'vs', 'can', 'could', 'would', 'should', 'will', 'you', 'your', 'me',
  'my', 'we', 'our', 'if', 'not', 'tell', 'please', 'about', 'which', 'have', 'has', 'but',
  // URL parts: on every pasted URL and every result URL
  'http', 'https', 'www', 'com', 'org', 'net', 'io',
  // fr
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'ou', 'en', 'au', 'aux', 'pour',
  'par', 'sur', 'dans', 'avec', 'est', 'je', 'il', 'elle', 'nous', 'vous', 'ce', 'qui', 'que',
  // es
  'el', 'los', 'las', 'una', 'del', 'al', 'y', 'con', 'por', 'para', 'como', 'es', 'lo', 'se',
  'su', 'mi', 'yo', 'cual', 'donde', 'cuando',
  // de
  'der', 'die', 'das', 'den', 'dem', 'ein', 'eine', 'einen', 'und', 'oder', 'mit', 'von', 'zu',
  'auf', 'für', 'im', 'ist', 'wie', 'ich', 'sie', 'wir', 'wo',
  // pt
  'os', 'um', 'uma', 'da', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'eu', 'ele', 'ela', 'onde',
  // it
  'gli', 'di', 'per', 'tra', 'fra', 'nel', 'della', 'che', 'come', 'sono', 'tu', 'dove',
  // ru
  'и', 'в', 'во', 'на', 'с', 'со', 'по', 'для', 'как', 'что', 'не', 'от', 'к', 'из', 'у', 'за',
  'о', 'об', 'это', 'или', 'а', 'я', 'мы', 'вы', 'он', 'она', 'они', 'мой', 'ли', 'где',
].map((w) => normalise(w)));

// Scripts written without word spaces, and Hangul (whose particles and
// conjugation break whole-word matching), are matched on character bigrams.
const UNSPACED = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]`;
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
// Arabic harakat, tatweel and Hebrew niqqud are optional in normal writing, and
// alef carries optional hamza marks, so those fold too; Turkish dotless ı folds to i.
function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ı/g, 'i')
    .replace(/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]\p{M}*/gu, (c) =>
      c.normalize('NFD').replace(/\p{M}/gu, ''),
    )
    .replace(/[\u064B-\u065F\u0670\u0640\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, '')
    .replace(/[أإآٱ]/g, 'ا');
}

// Symbol-bearing names (c++, c#, f#, .net) lose their meaning when split.
const SYMBOL_RE = /[a-z0-9]+(?:\+\+|#)|(?<![\p{L}\p{N}])\.net\b/gu;

function scriptOf(token: string): string | null {
  for (const [name, re] of SCRIPTS) if (re.test(token)) return name;
  return null;
}

// Letters per script, kana counted as Han: Japanese writes the two together.
// Letters in a script the table lacks count under null.
function letterScripts(text: string): Map<string | null, number> {
  const counts = new Map<string | null, number>();
  for (const ch of text.match(/\p{L}/gu) ?? []) {
    const s = scriptOf(ch);
    const key = s === 'kana' ? 'han' : s;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The script most of the text's letters are in; null when that cannot be told. */
export function mainScript(text: string): string | null {
  let best: string | null = null;
  let bestCount = 0;
  for (const [s, n] of letterScripts(text)) if (n > bestCount) [best, bestCount] = [s, n];
  return best;
}

/** Share of the text's letters written in `script` (kana counts as Han); null when it has no letters. */
export function scriptShare(text: string, script: string): number | null {
  const counts = letterScripts(text);
  let total = 0;
  for (const n of counts.values()) total += n;
  return total === 0 ? null : (counts.get(script) ?? 0) / total;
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
        // A lone Hangul syllable (시, 집) sits inside unrelated words; Han
        // characters carry meaning alone.
        if (chars.length === 1 && !/\p{Script=Hangul}/u.test(chars[0])) out.add(chars[0]);
        for (let i = 0; i < chars.length - 1; i++) out.add(chars[i] + chars[i + 1]);
      } else if (run.length >= 2 && !STOPWORDS.has(run)) {
        out.add(run);
      }
    }
  }
  // One- and two-letter words (os, js, de) match almost anything; drop them
  // when the query has something longer to judge by.
  const all = [...out];
  if (!all.some((t) => t.length > 2)) return all;
  return all.filter((t) => !/^\p{L}{1,2}$/u.test(t) || UNSPACED_TEST_RE.test(t));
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

// Optimal string alignment distance (adjacent transpositions count as one edit),
// abandoned once it exceeds max.
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      cur.push(d);
      rowMin = Math.min(rowMin, d);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

// One insertion, deletion or adjacent transposition; a substituted letter
// usually makes a different word (react/reach, spring/string).
function oneSlip(a: string, b: string): boolean {
  if (a === b) return false;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (l.length - s.length > 1) return false;
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  if (s.length < l.length) return s.slice(i) === l.slice(i + 1);
  return s[i] === l[i + 1] && s[i + 1] === l[i] && s.slice(i + 2) === l.slice(i + 2);
}

const NUMERONYM_RE = /^([a-z])(\d+)([a-z])$/;

function tokenPresent(tok: string, text: string, words: Set<string>): boolean {
  if (UNSPACED_TEST_RE.test(tok)) return text.includes(tok);
  if (words.has(tok)) return true;
  // k8s = kubernetes, i18n = internationalization; low counts (e2e, b2b, k3s)
  // are ordinary abbreviations.
  const num = NUMERONYM_RE.exec(tok);
  if (num && Number(num[2]) >= 5) {
    const len = Number(num[2]) + 2;
    for (const w of words) if (w.length === len && w[0] === num[1] && w[len - 1] === num[3]) return true;
    return false;
  }
  // Short Latin tokens (new, os, api) only as whole words: "new" is not "news".
  if (/^\p{Script=Latin}{1,3}$/u.test(tok)) return false;
  if (text.includes(tok)) return true;
  // Engines silently correct typos (pyhton, javascirpt). Numbers are never
  // typos of each other, and the first letter is rarely the slip.
  const len = Array.from(tok).length;
  if (len < 5 || /\p{N}/u.test(tok)) return false;
  for (const w of words) {
    if (w[0] !== tok[0]) continue;
    if (len >= 9 ? editDistance(tok, w, 2) <= 2 : oneSlip(tok, w)) return true;
  }
  return false;
}

export function isOffQuerySet(query: string, results: RawSearchResult[]): boolean {
  if (results.length < MIN_SET_SIZE) return false;
  const visible = results.map(visibleText).join(' ');
  const texts = results.map((r) => {
    const v = visibleText(r);
    // Hyphenated compounds in titles and snippets also match their joined form;
    // URLs are left alone (en-US is not a word).
    return `${v} ${v.replace(/(?<=\p{L})-(?=\p{L})/gu, '')} ${urlText(r)}`;
  });
  // Clause 3: a token in a script the set's titles and snippets never use
  // cannot be judged (cross-language results), so it is not counted against
  // the set. URLs are ignored here: Latin URLs say nothing about the language.
  const all = queryTokens(query);
  const tokens = all.filter((t) => {
    const s = scriptOf(t);
    return s === null || SCRIPTS.find(([n]) => n === s)![1].test(visible);
  });
  // ...except that a query written only in non-Latin scripts whose set shows none
  // of them is an engine answering in the wrong language with unrelated pages.
  // A query with any Latin token is judged on what the set can show.
  if (tokens.length === 0) {
    return all.length > 0 && all.every((t) => !['latin', null].includes(scriptOf(t)));
  }
  const touches = (t: string) => {
    const words = new Set(t.split(SPLIT_RE));
    return tokens.some((tok) => tokenPresent(tok, t, words));
  };
  // Clause 7: a top-three hit that touches the query keeps the set; fuzzy
  // engines pair a few exact hits with a junk tail, and those hits are the answer.
  if (texts.slice(0, 3).some(touches)) return false;
  const relevant = texts.filter(touches).length;
  return relevant / results.length < MIN_RELEVANT_SHARE;
}

/** Stricter reading than {@link isOffQuerySet}: at least 2 of the top 3 results
 * carry at least half of the query's terms, and never fewer than two of them
 * when the query has two or more, in their title or URL. A set matched on one
 * query word fails it. */
export function isStrictOnTopicSet(query: string, results: RawSearchResult[]): boolean {
  if (results.length < MIN_SET_SIZE) return false;
  const tokens = queryTokens(query);
  if (tokens.length === 0) return false;
  const need = tokens.length === 1 ? 1 : Math.max(2, Math.ceil(tokens.length / 2));
  const carries = (r: RawSearchResult) => {
    const t = `${normalise(r.title ?? '')} ${urlText(r)}`;
    const words = new Set(t.split(SPLIT_RE));
    return tokens.filter((tok) => tokenPresent(tok, t, words)).length >= need;
  };
  return results.slice(0, 3).filter(carries).length >= 2;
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
