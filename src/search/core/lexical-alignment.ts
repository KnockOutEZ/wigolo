// Lexical alignment between a query and a result's (title + snippet).
//
// Returns the fraction of non-stopword query tokens that appear in the
// result's title or snippet token set. 0..1. Used by the core ranker to
// damp results whose surface text has near-zero overlap with the query
// (typical brand-collision pattern: query about a technology, result is
// a retail homepage with no technical tokens).

import { tokenizeRankingText, wholeTokens } from './text-tokenizer.js';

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

// A single name span, including connectors. A second plausible name is ambiguous.
export function namedSubject(query: string): string[] {
  if (query.length > 4096 || query.includes('/')) return [];
  const words = wholeTokens(query);
  let start = -1;
  let span: [number, number] | undefined;
  for (const [i, word] of words.entries()) {
    const lower = word.toLowerCase();
    if (/^(of|the|and)$/.test(word)) continue;
    const identifier = /^\p{L}+[_0-9]\w+$/u.test(word);
    const opener = i === 0 && (STOPWORDS.has(lower) || lower === 'which');
    if (opener || (!identifier && !/^\p{Lu}/u.test(word))) {
      start = -1;
    } else if (start < 0) {
      start = i;
    } else {
      if (span && span[0] !== start) return [];
      span = [start, i + 1];
    }
  }
  if (!span) return [];
  // Outside a question, a capitalized prefix can just be part of a task.
  const question = /^(?:in )?(?:who|what|where|when|which|how|why)\b/i.test(query);
  if (!question && (span[0] !== 0 || span[1] !== words.length)) return [];
  return words.slice(...span).map(word => word.toLowerCase());
}

export function carriesSubject(subject: string[], page: { title: string; snippet: string }): boolean {
  return [page.title, page.snippet].some(text => {
    const words = wholeTokens(text, { preserveSlashes: true }).map(word => word.toLowerCase());
    return words.some((_, i) => subject.every((word, j) => word === words[i + j]));
  });
}
