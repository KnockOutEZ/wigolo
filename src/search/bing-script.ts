import { createLogger } from '../logger.js';
import type { RawSearchResult, SearchOutput, SearchResultItem, StageResult } from '../types.js';

const SCRIPT_DATE_PREFIX = /^(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+\d{4}|\d+\s+(?:second|minute|hour|day|week|month|year)s?\s+ago)\s+[·—]\s+/i;

function letterCounts(text: string): { latin: number; other: number } {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = letters.filter((ch) => /\p{Script=Latin}/u.test(ch)).length;
  return { latin, other: letters.length - latin };
}

export function latinOnly(query: string): boolean {
  const { latin, other } = letterCounts(query);
  return latin > 0 && other === 0;
}

export function otherScript(result: Pick<RawSearchResult, 'title' | 'snippet'>): boolean {
  const snippet = result.snippet
    .replace(SCRIPT_DATE_PREFIX, '')
    .replace(/(?:\.\.\.|…)\s*Read more\s*$/i, '');
  const { latin, other } = letterCounts(result.title + ' ' + snippet);
  return other > latin;
}

const log = createLogger('search');

// Only Bing-exclusive rows have an entry. A false value distinguishes a
// non-Latin dispatch from a different engine when reusing an expanded list.
const bingOnly = new WeakMap<object, boolean>();
const mixedEngines = new WeakSet<RawSearchResult>();

export function noteMixedEngines(row: RawSearchResult): void {
  mixedEngines.add(row);
}

export function markDispatch(row: RawSearchResult, latin: boolean): RawSearchResult {
  if (row.engine !== 'bing' || mixedEngines.has(row)) return row;
  const copy = { ...row };
  bingOnly.set(copy, latin);
  return copy;
}

export function copyScript<T extends object>(target: T, source: object): T {
  const latin = bingOnly.get(source);
  if (latin !== undefined) bingOnly.set(target, latin);
  return target;
}

export function mergeScript(target: object, contributor: object): void {
  if (!bingOnly.has(contributor)) bingOnly.delete(target);
  else if (bingOnly.has(target) && !bingOnly.get(contributor)) bingOnly.set(target, false);
}

export function filterBingResults(query: string, results: RawSearchResult[]): RawSearchResult[] {
  if (!latinOnly(query)) return results;
  return results.filter((r) => r.engine !== 'bing' || mixedEngines.has(r) || !otherScript(r));
}

// Cached items have no engine names or dispatch IDs. Only infer an exclusive
// match when the entire batch and every caller query support it.
export function markCachedResults(query: string | string[], data: SearchOutput): void {
  if (data.engines_used.length !== 1 || data.engines_used[0] !== 'bing') return;
  const latin = Array.isArray(query) ? query.every(latinOnly) : latinOnly(query);
  for (const row of data.results) {
    if (row.cached && (row.evidence_score?.components.engine_consensus ?? 1) <= 1) {
      bingOnly.set(row, latin);
    }
  }
}

export function finalResults(query: string | string[], results: SearchResultItem[]): SearchResultItem[] {
  const latin = typeof query === 'string' ? latinOnly(query) : undefined;
  return results.filter(row => !bingOnly.has(row) || !(latin ?? bingOnly.get(row)) || !otherScript(row));
}

export function finishSearch(query: string | string[], result: StageResult<SearchOutput>): StageResult<SearchOutput> {
  if (!result.ok) return result;
  const results = finalResults(query, result.data.results);
  log.debug('Bing script filter', { dropped: result.data.results.length - results.length });
  return { ...result, data: { ...result.data, results } };
}
