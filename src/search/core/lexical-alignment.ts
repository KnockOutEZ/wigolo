// Lexical alignment between a query and a result's (title + snippet).
//
// Returns the fraction of non-stopword query tokens that appear in the
// result's title or snippet token set. 0..1. Used by the core ranker to
// damp results whose surface text has near-zero overlap with the query
// (typical brand-collision pattern: query about a technology, result is
// a retail homepage with no technical tokens).

import { urlText } from './off-query.js';
import { CJK_RUN, tokenizeRankingText } from './text-tokenizer.js';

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

function tokenize(s: string): string[] {
  return tokenizeRankingText(s).filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

/**
 * Fraction of unique non-stopword query tokens that appear in (title + snippet).
 * Range: [0, 1].
 */
export function lexicalAlignment(query: string, title: string, snippet: string): number {
  const qTokens = new Set(tokenize(query));
  if (qTokens.size === 0) return 0;

  const docTokens = new Set<string>();
  for (const t of tokenize(title)) docTokens.add(t);
  for (const t of tokenize(snippet)) docTokens.add(t);
  if (docTokens.size === 0) return 0;

  let overlap = 0;
  for (const t of qTokens) {
    if (docTokens.has(t)) overlap++;
  }
  return overlap / qTokens.size;
}

// Keep identifiers and versions intact when deciding whether to bypass the score floor.
const CJK_BOUNDARIES = new RegExp('(' + CJK_RUN + ')', 'u');

function recoveryTerms(text: string): Set<string> {
  const parts = text.slice(0, 4096).normalize('NFKC').toLowerCase().split(CJK_BOUNDARIES);
  const tokens = parts.flatMap((part, index) => index % 2
    ? tokenizeRankingText(part)
    : part.match(/\.net\b|[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+)*(?:\+\+|#)?/gu) ?? []);
  return new Set(tokens.filter(t => !STOPWORDS.has(t) && t !== 'vs'));
}

export function recoveryMatcher(query: string) {
  const terms = [...recoveryTerms(query)];
  return (title: string, snippet: string, url = ''): boolean => {
    const visible = recoveryTerms(`${title} ${snippet}`);
    const missing = terms.filter(term => !visible.has(term));
    if (missing.length === terms.length) return false;
    if (!missing.length) return true;
    const words = recoveryTerms(urlText({ url }).replace(/[._-]/g, ' '));
    return missing.every(term => /^\p{L}+$/u.test(term) && words.has(term));
  };
}
