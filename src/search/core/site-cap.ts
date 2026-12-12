// Per-site cap for the ranked list. A site's results past the cap move below
// every other site's results instead of being dropped, so a search that only
// one site answers still fills max_results. Order within each part is kept.
export const MAX_RESULTS_PER_SITE = 2;

function siteOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function capPerSite<T extends { url: string }>(
  results: T[],
  maxPerSite: number,
  exempt?: (result: T) => boolean,
): T[] {
  const kept: T[] = [];
  const overflow: T[] = [];
  const counts = new Map<string, number>();
  for (const r of results) {
    const site = siteOf(r.url);
    if (site === null) {
      kept.push(r);
      continue;
    }
    const n = (counts.get(site) ?? 0) + 1;
    counts.set(site, n);
    (n > maxPerSite && !exempt?.(r) ? overflow : kept).push(r);
  }
  return [...kept, ...overflow];
}
