import { lexicalAlignment } from './lexical-alignment.js';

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
  const coverage = (r: T) => Math.max(...queries.map((q) => lexicalAlignment(q, r.title, r.snippet, r.url)));
  const overflow: { result: T; coverage: number }[] = [];
  const counts = new Map<string, number>();
  for (const r of results) {
    const site = siteOf(r.url);
    if (site !== null) {
      const n = (counts.get(site) ?? 0) + 1;
      counts.set(site, n);
      if (n > maxPerSite) {
        overflow.push({ result: r, coverage: coverage(r) });
        continue;
      }
    }
    // Preserve both lists' order. Only the trailing pages with no better
    // coverage can yield to this candidate.
    if (overflow.length) {
      const score = coverage(r);
      let end = overflow.length;
      while (end > 0 && overflow[end - 1].coverage <= score) end--;
      for (const page of overflow.splice(0, end)) kept.push(page.result);
    }
    kept.push(r);
  }
  return [...kept, ...overflow.map((page) => page.result)];
}
