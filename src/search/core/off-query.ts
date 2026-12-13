// Set-level coherence check: an engine whose result set does not carry the
// query is dropped before fusion, instead of being ranked and returned as if
// it were an answer. The off-topic referee scores with this same function.
//
// A set is on-topic when at least two of its top three results carry, in their
// title or URL, half of the query's terms (rounded down, at least one, at most
// two), or the whole name the question is about when the query has no number.
// A set matched on a single word of a query with four or more terms, such as
// dictionary pages for "error" against a Postgres error message, is off-topic.
// Matching allows for typos, numeronyms, spelling variants and word forms
// (migrate, migration); tokens in a script the set never shows cannot be
// judged and are left out.

import type { EngineOutcome } from './engine-base.js';
import type { RawSearchResult } from '../../types.js';

export const OFF_QUERY_REASON = 'off_query';

/** Fewer results than this cannot be judged as a set. */
export const MIN_SET_SIZE = 3;
/** How many of the top three results must carry the query. */
const MIN_CARRIERS = 2;
/** A carrier holds half of the query's terms, rounded down, but never needs more
 * than this: a long question is answered by a page titled with its subject.
 * Rounding down keeps a three-word query whose pages reword two of its words
 * ("Seoul attractions" for "seoul places to visit"). */
const MAX_TERMS = 2;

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

// One entry per query term, holding the tokens that stand for it: a word, a
// symbol-bearing name, or the bigrams of one run of an unspaced script (one
// Japanese or Korean word is one term, not one term per bigram).
function queryTerms(query: string): { main: string[][]; short: string[][] } {
  const terms = new Map<string, string[]>();
  const add = (tokens: string[]) => {
    if (tokens.length) terms.set(tokens.join('|'), tokens);
  };
  const q = normalise(query.slice(0, 1024));
  for (const sym of q.match(SYMBOL_RE) ?? []) add([sym]);
  // A symbol span is one term; its word part (clang in clang++) is not another.
  for (const word of q.replace(SYMBOL_RE, ' ').split(SPLIT_RE)) {
    if (!word) continue;
    for (const run of word.match(UNSPACED_RUN_RE) ?? []) {
      if (UNSPACED_TEST_RE.test(run)) {
        const chars = Array.from(run);
        const grams: string[] = [];
        // A lone Hangul syllable (시, 집) sits inside unrelated words; Han
        // characters carry meaning alone.
        if (chars.length === 1 && !/\p{Script=Hangul}/u.test(chars[0])) grams.push(chars[0]);
        for (let i = 0; i < chars.length - 1; i++) grams.push(chars[i] + chars[i + 1]);
        add(grams);
      } else if (run.length >= 2 && !STOPWORDS.has(run)) {
        add([run]);
      }
    }
  }
  // One- and two-letter words (os, js, go) match almost anything; set them
  // apart when the query has something longer to judge by.
  const all = [...terms.values()];
  if (!all.flat().some((t) => t.length > 2)) return { main: all, short: [] };
  const isShort = ([t]: string[]) => /^\p{L}{1,2}$/u.test(t) && !UNSPACED_TEST_RE.test(t);
  return { main: all.filter((g) => !isShort(g)), short: all.filter(isShort) };
}

const leadingTrim = (w: string) => w.replace(/^[^\p{L}\p{N}]+/u, '');
const isCapitalised = (w: string) => /^\p{Lu}\p{Ll}/u.test(leadingTrim(w));

// The tokens of the name a question is about: the first run of capitalised
// words that follows a lowercase word ("Chigorodó" in "the municipality of
// Chigorodó, Antioquia, Colombia", "Yasir Naqvi" in "was Yasir Naqvi, a
// Canadian politician"). A capitalised word after code or an error code is
// message text, not a name ("Java" in "OutOfMemoryError: Java heap space").
// In a query whose content words are all capitalised, case says nothing.
function subjectTokens(query: string): Set<string> {
  const words = query.slice(0, 1024).split(/\s+/).filter(Boolean);
  const hasLowerContent = words
    .slice(1)
    .some((w) => /^\p{Ll}/u.test(leadingTrim(w)) && !STOPWORDS.has(normalise(leadingTrim(w)).replace(/\P{L}+$/u, '')));
  if (!hasLowerContent) return new Set();
  const start = words.findIndex((w, i) => i > 0 && isCapitalised(w) && /^\p{Ll}+$/u.test(words[i - 1]));
  if (start < 0) return new Set();
  const run: string[] = [];
  for (const w of words.slice(start)) {
    if (!isCapitalised(w)) break;
    run.push(w);
    if (/[,;:.?!)]$/.test(w)) break;
  }
  return new Set(normalise(run.join(' ')).split(SPLIT_RE).filter(Boolean));
}

export function queryTokens(query: string): string[] {
  return [...new Set(queryTerms(query).main.flat())];
}

type PageEvidence = Pick<RawSearchResult, 'title' | 'snippet' | 'url'>;

function visibleText(r: PageEvidence): string {
  return normalise(`${r.title ?? ''} ${r.snippet ?? ''}`);
}

function urlText(r: PageEvidence): string {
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

// Word forms: migrate/migration, configure/configuration, install/installation
// share a stem once one suffix is cut. Stems under five letters (migr-, inst-)
// are too short to say two words are the same word.
const SUFFIXES = ['ations', 'ation', 'ions', 'ion', 'ings', 'ing', 'ed', 'es', 'e', 's'];
function stems(w: string): string[] {
  return [w, ...SUFFIXES.filter((s) => w.endsWith(s)).map((s) => w.slice(0, -s.length))].filter(
    (s) => s.length >= 5,
  );
}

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
  const tokStems = stems(tok);
  for (const w of words) {
    if (w[0] !== tok[0]) continue;
    if (len >= 9 ? editDistance(tok, w, 2) <= 2 : oneSlip(tok, w)) return true;
    if (stems(w).some((s) => tokStems.includes(s))) return true;
  }
  return false;
}

export function withRankedSnippet(page: PageEvidence): PageEvidence {
  return { ...page, title: `${page.title ?? ''} ${page.snippet ?? ''}` };
}

const LISTING_SEGMENT_RE = /^(?:search|results|tags?)(?:\.[a-z]+)?$/i;
const LISTING_PARAMS = ['q', 'query', 's', 'search', 'keyword', 'keywords', 'term'];

// A search-results or tag page: its snippet describes the search, not a page.
function isListingPage(url: string | undefined): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url ?? '');
  } catch {
    return false;
  }
  return parsed.pathname.split('/').some(segment => LISTING_SEGMENT_RE.test(segment)) ||
    LISTING_PARAMS.some(key => parsed.searchParams.has(key));
}

// Punctuation, spacing and case differences do not make two snippets different.
function snippetKey(snippet: string | undefined): string {
  return normalise(snippet ?? '').split(SPLIT_RE).filter(Boolean).join(' ');
}

// Words a results page wraps around the query, and the suffixes a generated
// query adds ("rust guide"). Only consulted for a snippet that already sits on
// a results page or repeats on another top page.
const RESULTS_PAGE_WORDS = new Set([
  'search', 'searched', 'searching', 'results', 'result', 'showing', 'show', 'shown', 'matches', 'match',
  'matching', 'found', 'page', 'pages', 'next', 'previous', 'prev', 'first', 'last', 'more', 'posts',
  'tagged', 'tag', 'tags', 'items', 'entries', 'sort', 'sorted', 'relevance', 'filter', 'query',
  'guide', 'tutorial', 'examples', 'best', 'practices',
]);

// True when nothing is left of the snippet once the queries' own words,
// stopwords, numbers and results-page wording are removed: it adds no
// information beyond the query.
function onlyEchoes(snippet: string, queries: readonly string[]): boolean {
  const own = new Set(queries.flatMap(q => normalise(q).split(SPLIT_RE)));
  return snippetKey(snippet).split(' ').every(w =>
    own.has(w) || STOPWORDS.has(w) || RESULTS_PAGE_WORDS.has(w) || /^\p{N}+$/u.test(w) || w.length < 2);
}

// A snippet counts as ranked evidence unless it is a query echo: it sits on a
// search-results or tag page, or repeats on another of the top pages the check
// reads, AND it holds nothing beyond the query. Mirrors, wire copies and real
// pages under /search or /results carry content of their own and keep it.
// Titles and URLs are left as they are.
export function ownSnippets<T extends PageEvidence>(pages: T[], queries: readonly string[]): T[] {
  const top = pages.slice(0, MIN_SET_SIZE);
  return pages.map(page => {
    const key = snippetKey(page.snippet);
    if (!key) return page;
    const repeated = top.some(other => other.url !== page.url && snippetKey(other.snippet) === key);
    const echo = (repeated || isListingPage(page.url)) && onlyEchoes(page.snippet ?? '', queries);
    return echo ? { ...page, snippet: '' } : page;
  });
}

export function matchesCaller(query: string, page: PageEvidence): boolean {
  const evidence = withRankedSnippet(page);
  return carrierFor(query, visibleText(evidence))(evidence);
}

// A lower-ranked title can explicitly pair a common name with a binomial.
// Require the full pair of words in every leading title, never just the genus.
export function namesSpecies(query: string, pages: RawSearchResult[], candidates: RawSearchResult[]): boolean {
  const compact = (text: string) => text.trim().replace(/\s+/g, ' ');
  const subject = normalise(compact(query));
  return candidates.some(page => {
    const pair = /^([^()]+) \(scientific name: ([A-Z][a-z]+ [a-z]+)\)$/i.exec(compact(page.title));
    if (!pair || normalise(pair[1]) !== subject) return false;
    const name = new RegExp('\\b' + pair[2] + '\\b', 'i');
    return pages.slice(0, 3).every(result => name.test(compact(result.title)));
  });
}

export function isOffQuerySet(
  query: string | readonly string[],
  results: PageEvidence[],
  shown: PageEvidence[] = results,
): boolean {
  if (results.length < MIN_SET_SIZE) return false;
  // A token in a script the set's titles and snippets never use cannot be
  // judged (cross-language results), so it is not counted against the set.
  // URLs are ignored here: Latin URLs say nothing about the language.
  const visible = shown.map(visibleText).join(' ');
  const queries = typeof query === 'string' ? [query] : query;
  const matches = queries.map(q => carrierFor(q, visible));
  return results.slice(0, 3).filter(page => matches.some(carries => carries(page))).length < MIN_CARRIERS;
}

function carrierFor(query: string, visible: string): (page: PageEvidence) => boolean {
  const readable = (t: string) => {
    const s = scriptOf(t);
    return s === null || SCRIPTS.find(([n]) => n === s)![1].test(visible);
  };
  const { main: allTerms, short } = queryTerms(query);
  const terms = allTerms.map((g) => g.filter(readable)).filter((g) => g.length > 0);
  // ...except that a query written only in non-Latin scripts whose set shows none
  // of them is an engine answering in the wrong language with unrelated pages.
  // A query with any Latin token is judged on what the set can show.
  if (terms.length === 0) {
    const all = allTerms.flat();
    const wrongLanguage = all.length > 0 && all.every((t) => !['latin', null].includes(scriptOf(t)));
    return () => !wrongLanguage;
  }
  const need = Math.min(Math.max(1, Math.floor(terms.length / 2)), MAX_TERMS);
  // A page titled with the question's whole subject ("Chigorodó - Wikipedia")
  // is about it; "James (band)" is not about James Zwerg. A number in the query
  // (a version, a year, a season) gives no such credit: "Download Java" names
  // Java but not Java 17 or 21.
  const subjectWords = /\p{N}/u.test(query) ? new Set<string>() : subjectTokens(query);
  const subject = terms.filter((g) => g.some((t) => subjectWords.has(t)));
  return (r: PageEvidence) => {
    // Hyphenated compounds in titles also match their joined form; URLs are
    // left alone (en-US is not a word).
    const title = normalise(r.title ?? '');
    const text = `${title} ${title.replace(/(?<=\p{L})-(?=\p{L})/gu, '')} ${urlText(r)}`;
    const words = new Set(text.split(SPLIT_RE));
    const has = (g: string[]) => g.some((tok) => tokenPresent(tok, text, words));
    const held = terms.filter(has).length;
    // A two-letter word ("go" in a Go question) counts beside a longer word,
    // never alone and never toward how many terms are needed.
    const shortHeld = held > 0 ? short.filter(([t]) => words.has(t)).length : 0;
    return held + shortHeld >= need || (subject.length > 0 && subject.every(has));
  };
}

/** The bar for engine agreement, stricter than {@link isOffQuerySet}: at least
 * 2 of the top 3 results carry at least half of the query's terms, and never
 * fewer than two of them when the query has two or more, in their title or URL. */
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
