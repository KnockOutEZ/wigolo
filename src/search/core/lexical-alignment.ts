// Lexical alignment between a query and a result's (title + snippet), plus
// its URL host and path when given.
//
// Returns the fraction of non-stopword query tokens that appear in the
// result's title or snippet token set. 0..1. Used by the core ranker to
// damp results whose surface text has near-zero overlap with the query
// (typical brand-collision pattern: query about a technology, result is
// a retail homepage with no technical tokens).

import { siteDocumentForms, siteQueryTerms, tokenizeRankingText } from './text-tokenizer.js';

const STOPWORDS: ReadonlySet<string> = new Set([
  'the', 'a', 'an',
  'what', 'is', 'are', 'was', 'were', 'how', 'why', 'when', 'where', 'who',
  'do', 'does', 'did',
  'for', 'of', 'to', 'in', 'on', 'with', 'and', 'or', 'but', 'as', 'at',
  'by', 'from', 'into', 'about', 'than',
  'this', 'that', 'these', 'those', 'it', 'its',
  'be', 'been', 'has', 'have', 'had',
  'can', 'could', 'should', 'would', 'may', 'might', 'must',
  'will', 'shall',
  'i', 'you', 'we', 'they', 'he', 'she', 'them',
  'my', 'your', 'our', 'their',
  'latest', 'current', 'newest', 'recent', 'best', 'top', 'most',
]);

export function hasLexicalTerms(query: string): boolean {
  return tokenize(query).length > 0;
}

function tokenize(s: string): string[] {
  return tokenizeRankingText(s).filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

// Host labels minus www and the top-level domain, plus the path. The scheme
// and query string carry tracking noise, not topic.
function urlText(url: string): string {
  try {
    const u = new URL(url);
    const labels = u.hostname.split('.').filter((l) => l !== 'www');
    return `${labels.slice(0, -1).join(' ')} ${decodeURIComponentSafe(u.pathname)}`;
  } catch {
    return '';
  }
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function overlap(query: string, title: string, snippet: string, url?: string): { shared: number; total: number } {
  const qTokens = new Set(tokenize(query));
  if (qTokens.size === 0) return { shared: 0, total: 0 };

  const docTokens = new Set<string>();
  for (const t of tokenize(title)) docTokens.add(t);
  for (const t of tokenize(snippet)) docTokens.add(t);
  if (url) for (const t of tokenize(urlText(url))) docTokens.add(t);

  let shared = 0;
  for (const t of qTokens) {
    if (docTokens.has(t)) shared++;
  }
  return { shared, total: qTokens.size };
}

/**
 * Fraction of unique non-stopword query tokens that appear in (title + snippet
 * + URL host and path when `url` is given). Range: [0, 1].
 */
export function lexicalAlignment(query: string, title: string, snippet: string, url?: string): number {
  const { shared, total } = overlap(query, title, snippet, url);
  return total === 0 ? 0 : shared / total;
}

/** Site diversity must distinguish error identifiers and versions without changing fusion scores. */
export function siteCoverage(query: string, title: string, snippet: string, url: string): number {
  const fields = [title, snippet, urlText(url)].map(siteDocumentForms);
  let shared = 0;
  let total = 0;
  for (const [term, form] of siteQueryTerms(query)) {
    if ((term.length < 2 && !/\d/.test(term)) || STOPWORDS.has(term)) continue;
    total++;
    if (fields.some((field) => field[form].has(term))) shared++;
  }
  return total === 0 ? 0 : shared / total;
}

/** Count of unique non-stopword query tokens found in the same text as `lexicalAlignment`. */
export function sharedQueryWords(query: string, title: string, snippet: string, url?: string): number {
  return overlap(query, title, snippet, url).shared;
}
