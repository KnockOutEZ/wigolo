import { copyScript, mergeScript } from './bing-script.js';
import { canonicalizeUrl } from './core/canonical-url.js';
import { normalizeUrl } from '../cache/store.js';
import type { RawSearchResult } from '../types.js';
import { normalizeResultUrl } from './url-unwrap.js';

export interface MergedSearchResult {
  title: string;
  url: string;
  snippet: string;
  relevance_score: number;
  engines: string[];
  published_date?: string;
}

export function canonicalResultUrl(input: string) {
  const url = normalizeResultUrl(input);
  try {
    return { url, key: normalizeUrl(url) };
  } catch {
    return { url, key: url };
  }
}

// Share contributors before the cap without changing ranking or stored URLs.
export function scriptByUrl(rows: { url: string }[], sources = new Map<string, object>()) {
  for (const row of rows) {
    const url = canonicalizeUrl(row.url);
    const first = sources.get(url);
    if (first) mergeScript(first, row);
    else sources.set(url, copyScript({}, row));
  }
  return <T extends { url: string }>(item: T): T => copyScript(item, sources.get(canonicalizeUrl(item.url)) ?? item);
}

export function deduplicateResults(results: RawSearchResult[]): MergedSearchResult[] {
  const urlMap = new Map<string, MergedSearchResult>();

  for (const raw of results) {
    const { url, key: normalized } = canonicalResultUrl(raw.url);
    const result = url !== raw.url ? { ...raw, url } : raw;
    const existing = urlMap.get(normalized);

    if (existing) {
      mergeScript(existing, raw);
      if (result.relevance_score > existing.relevance_score) {
        existing.relevance_score = result.relevance_score;
        existing.title = result.title;
        existing.snippet = result.snippet;
      }
      if (result.published_date && !existing.published_date) {
        existing.published_date = result.published_date;
      }
      if (!existing.engines.includes(result.engine)) {
        existing.engines.push(result.engine);
      }
    } else {
      urlMap.set(normalized, copyScript({
        title: result.title,
        url: result.url,
        snippet: result.snippet,
        relevance_score: result.relevance_score,
        engines: [result.engine],
        ...(result.published_date ? { published_date: result.published_date } : {}),
      }, raw));
    }
  }

  return [...urlMap.values()].sort((a, b) => b.relevance_score - a.relevance_score);
}
