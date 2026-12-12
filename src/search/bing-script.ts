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

export function filterBingResults(query: string, results: RawSearchResult[]): RawSearchResult[] {
  if (!latinOnly(query)) return results;
  return results.filter((r) => r.engine !== 'bing' || !otherScript(r));
}

// A cached expansion can also be requested as an explicit list. Only the
// list uses each dispatch's script. A string always uses the caller's text.
export function finalResults(query: string | string[], results: SearchResultItem[]): SearchResultItem[] {
  const latin = typeof query === 'string' ? latinOnly(query) : undefined;
  return results.flatMap((row) => {
    if (row._bingLatinQuery === undefined) return [row];
    const { _bingLatinQuery, ...item } = row;
    return (latin ?? _bingLatinQuery) && otherScript(item) ? [] : [item];
  });
}

export function finishSearch(query: string | string[], result: StageResult<SearchOutput>): StageResult<SearchOutput> {
  if (!result.ok) return result;
  return { ...result, data: { ...result.data, results: finalResults(query, result.data.results) } };
}
