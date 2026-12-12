import { siteCoverage } from './lexical-alignment.js';

export const MAX_RESULTS_PER_SITE = 2;

function siteOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function capPerSite<T extends { url: string; title: string; snippet: string }>(
  results: T[],
  maxPerSite: number,
  queries: readonly string[],
): T[] {
  const kept: T[] = [];
  const overflow: T[] = [];
  const counts = new Map<string, number>();
  for (const r of results) {
    const site = siteOf(r.url);
    const count = site === null ? 0 : (counts.get(site) ?? 0) + 1;
    if (site !== null) counts.set(site, count);

    const overCap = count > maxPerSite;
    if (overCap || overflow.length) {
      const full = queries.some((q) => siteCoverage(q, r.title, r.snippet, r.url) === 1);
      if (overCap && !full) {
        overflow.push(r);
        continue;
      }
      // Only a full match within its site's allowance can pass queued pages.
      if (overCap || !full) {
        kept.push(...overflow);
        overflow.length = 0;
      }
    }
    kept.push(r);
  }
  return [...kept, ...overflow];
}
