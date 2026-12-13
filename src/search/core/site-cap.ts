export const MAX_RESULTS_PER_SITE = 2;

export function strictWords(text: string) {
  return text.toLowerCase().normalize('NFKC').split(/\s+/u)
    .map(raw => ({ raw, token: raw.replace(/^\p{P}+|\p{P}+$/gu, '') }))
    .filter(word => word.token);
}

function tokens(text: string): string[] {
  return strictWords(text).map(word => word.token);
}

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
  const terms = queries.map(tokens).filter((query) => query.length > 0);
  const kept: T[] = [];
  const overflow: T[] = [];
  const counts = new Map<string, number>();
  for (const r of results) {
    const site = siteOf(r.url);
    const count = site === null ? 0 : (counts.get(site) ?? 0) + 1;
    if (site !== null) counts.set(site, count);

    const overCap = count > maxPerSite;
    if (overCap || overflow.length) {
      const words = new Set([...tokens(r.title), ...tokens(r.snippet)]);
      const full = terms.some((query) => query.every((term) => words.has(term)));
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
