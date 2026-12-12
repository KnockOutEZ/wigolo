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

// Ranking can replace rows while retaining their URLs.
export function scriptByUrl(rows: { url: string }[]) {
  const sources = new Map(rows.map(row => [row.url, row]));
  return <T extends { url: string }>(item: T): T => copyScript(item, sources.get(item.url) ?? item);
}

// Store one byte per row separately from the JSON payload.
export function scriptBytes(rows: SearchResultItem[]): Buffer | null {
  if (!rows.some(row => bingOnly.has(row))) return null;
  return Buffer.from(rows.map(row => bingOnly.has(row) ? (bingOnly.get(row) ? 2 : 1) : 0));
}

export function restoreScript(rows: SearchResultItem[], bytes: Buffer | null): SearchResultItem[] {
  if (bytes) rows.forEach((row, i) => {
    if (bytes[i]) bingOnly.set(row, bytes[i] === 2);
  });
  return rows;
}

export function filterBingResults(query: string, results: RawSearchResult[]): RawSearchResult[] {
  if (!latinOnly(query)) return results;
  return results.filter((r) => r.engine !== 'bing' || mixedEngines.has(r) || !otherScript(r));
}

export function finalResults(query: string | string[], results: SearchResultItem[]): SearchResultItem[] {
  const latin = typeof query === 'string' ? latinOnly(query) : undefined;
  const kept = results.filter(row => !bingOnly.has(row) || !(latin ?? bingOnly.get(row)) || !otherScript(row));
  log.debug('Bing script filter', { dropped: results.length - kept.length });
  return kept;
}

export function finishSearch(query: string | string[], result: StageResult<SearchOutput>): StageResult<SearchOutput> {
  if (!result.ok) return result;
  return { ...result, data: { ...result.data, results: finalResults(query, result.data.results) } };
}
