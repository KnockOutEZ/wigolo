import { renderCitationsXml } from './citations.js';
import { withSearchStatus } from './status.js';
import { createLogger } from '../logger.js';
import type { RawSearchResult, SearchOutput, SearchResultItem, StageResult } from '../types.js';

const HYPHEN_RELATIVE_DATE = /^\d+(?:\s+(?:second|minute|hour|day|week|month|year)s?\s+ago|\s+(?:секунд[уы]?|минут[уы]?|час(?:а|ов)?|день|дня|дней|недел[юиь]|месяц(?:а|ев)?|года?|лет)\s+назад|\s*(?:秒|分钟|分鐘|分|小时|小時|時間|天|日|周|週|个月|個月|年)前)\s+-\s+/iu;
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
    .replace(HYPHEN_RELATIVE_DATE.test(result.snippet) ? HYPHEN_RELATIVE_DATE : SCRIPT_DATE_PREFIX, '')
    .replace(/(?:\.\.\.|…)\s*Read more\s*$/i, '');
  const { latin, other } = letterCounts(result.title + ' ' + snippet);
  return other > latin;
}

const log = createLogger('search');

// Only Bing-exclusive rows have an entry. A false value distinguishes a
// non-Latin dispatch from a different engine when reusing an expanded list.
const bingOnly = new WeakMap<object, boolean>();
const mixedEngines = new WeakSet<RawSearchResult>();

export function isBingEngine(engine: string): boolean {
  return engine === 'bing' || engine === 'bing_browser';
}

export function noteMixedEngines(row: RawSearchResult): void {
  mixedEngines.add(row);
}

export function markDispatch(row: RawSearchResult, latin: boolean): RawSearchResult {
  if (!isBingEngine(row.engine) || mixedEngines.has(row)) return row;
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

export function filterBingOutcome(query: string, results: RawSearchResult[]): RawSearchResult[] {
  return latinOnly(query)
    ? results.filter((r) => !isBingEngine(r.engine) || mixedEngines.has(r) || !otherScript(r))
    : results;
}

export function filterBingResults(query: string, results: RawSearchResult[]): RawSearchResult[] {
  const kept = filterBingOutcome(query, results);
  log.debug('Bing script filter', { dropped: results.length - kept.length });
  return kept;
}

export function finalResults<T extends SearchResultItem>(query: string | string[], results: T[]): T[] {
  const latin = typeof query === 'string' ? latinOnly(query) : undefined;
  return results.filter(row => !bingOnly.has(row) || !(latin ?? bingOnly.get(row)) || !otherScript(row));
}

function retainVisibleSources(results: SearchResultItem[], resultKey: (url: string) => string) {
  const visible = new Map(results.map(r => [resultKey(r.url), r.url]));
  return function retained<T extends { url: string }>(item: T): T[] {
    const url = visible.get(resultKey(item.url));
    if (url === undefined) return [];
    return [url === item.url ? item : { ...item, url }];
  };
}

export function finishSearch(
  query: string | string[],
  result: StageResult<SearchOutput>,
  earlyDrops = 0,
  resultKey: (url: string) => string = url => url,
): StageResult<SearchOutput> {
  if (!result.ok) {
    if (result.error === 'no_results') log.debug('Bing script filter', { dropped: earlyDrops });
    return result;
  }
  const results = finalResults(query, result.data.results);
  const dropped = result.data.results.length - results.length;
  log.debug('Bing script filter', { dropped: earlyDrops + dropped });
  if (!dropped) return result;

  const data = { ...result.data, results };
  const retained = retainVisibleSources(results, resultKey);

  if (data.evidence) {
    data.evidence = data.evidence.flatMap(retained);
    if (!data.evidence.length) delete data.evidence;
  }
  if (data.citations) {
    if (data.answer) {
      const removed = new Set(result.data.results.map(row => resultKey(row.url)));
      for (const row of results) removed.delete(resultKey(row.url));
      data.citations = data.citations.filter(c => !removed.has(resultKey(c.url)));
    } else {
      data.citations = data.citations.flatMap(retained);
    }
    if (!data.citations.length) delete data.citations;
  }
  if (data.citations_xml) {
    if (data.citations) data.citations_xml = renderCitationsXml(data.citations);
    else delete data.citations_xml;
  }
  if (results.length) return { ...result, data };

  // Partial means at least one success and one failure, even when the
  // fallback or legacy engines are absent from core telemetry.
  const counts = data.status === 'partial' ? { total: 2, failed: 1 } : undefined;
  return withSearchStatus({ ...result, data }, counts);
}
