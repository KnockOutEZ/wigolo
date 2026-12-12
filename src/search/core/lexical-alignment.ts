// Lexical alignment between a query and a result's (title + snippet).
//
// Returns the fraction of non-stopword query tokens that appear in the
// result's title or snippet token set. 0..1. Used by the core ranker to
// damp results whose surface text has near-zero overlap with the query
// (typical brand-collision pattern: query about a technology, result is
// a retail homepage with no technical tokens).

import { tokenizeRankingText } from './text-tokenizer.js';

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

function overlap(query: string, title: string, snippet: string): { shared: number; total: number } {
  const qTokens = new Set(tokenize(query));
  if (qTokens.size === 0) return { shared: 0, total: 0 };

  const docTokens = new Set<string>();
  for (const t of tokenize(title)) docTokens.add(t);
  for (const t of tokenize(snippet)) docTokens.add(t);

  let shared = 0;
  for (const t of qTokens) {
    if (docTokens.has(t)) shared++;
  }
  return { shared, total: qTokens.size };
}

/**
 * Fraction of unique non-stopword query tokens that appear in the title or snippet. Range: [0, 1].
 */
export function lexicalAlignment(query: string, title: string, snippet: string): number {
  const { shared, total } = overlap(query, title, snippet);
  return total === 0 ? 0 : shared / total;
}

/** Count of unique non-stopword query tokens found in the same text as `lexicalAlignment`. */
export function sharedQueryWords(query: string, title: string, snippet: string): number {
  return overlap(query, title, snippet).shared;
}
