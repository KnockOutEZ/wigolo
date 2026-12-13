// Lexical alignment between a query and a result's (title + snippet).
//
// Returns the fraction of non-stopword query tokens that appear in the
// result's title or snippet token set. 0..1. Used by the core ranker to
// damp results whose surface text has near-zero overlap with the query
// (typical brand-collision pattern: query about a technology, result is
// a retail homepage with no technical tokens).

import { subjectTokens } from './off-query.js';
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

export function wholeWords(text: string): string[] {
  return text.normalize('NFKC').split(/\s+/u)
    .map((word) => word.replace(/^\p{P}+|\p{P}+$/gu, ''))
    .filter(Boolean);
}

type Page = { title: string; snippet: string };

function visibleWords(page: Page): Set<string> {
  return new Set(wholeWords((page.title + ' ' + page.snippet).toLowerCase()));
}

export function anchorMatcher(query: string, anchors: Page[], threshold: number): (page: Page) => boolean {
  const relevant = anchors.filter(r => lexicalAlignment(query, r.title, r.snippet) >= threshold);
  if (!relevant.length) return () => false;

  const terms = wholeWords(query).filter(word => !STOPWORDS.has(word.toLowerCase()));
  const content = [...new Set(terms.map(word => word.toLowerCase()))];
  const identifiers = terms.filter(word => /^\p{Lu}|[\p{N}_]/u.test(word)).map(word => word.toLowerCase());
  const required = relevant.map(anchor => {
    const words = visibleWords(anchor);
    return identifiers.filter(word => words.has(word));
  });

  // A question's titles can name the subject without repeating its qualifiers.
  const subject = query.endsWith('?') && !/[\p{N}_]/u.test(query) ? [...subjectTokens(query)] : [];
  const namesSubject = (page: Page) => {
    const words = new Set(wholeWords(page.title.toLowerCase()));
    return subject.every(word => words.has(word));
  };
  const named = subject.length > 0 && relevant.some(namesSubject);

  return page => {
    const visible = visibleWords(page);
    const shared = content.filter(word => visible.has(word)).length;
    if (shared < 2 || overlap(query, page.title, page.snippet).shared < 2) return false;
    if (named && namesSubject(page)) return true;
    return shared * 2 >= content.length && required.some(group => group.every(word => visible.has(word)));
  };
}
