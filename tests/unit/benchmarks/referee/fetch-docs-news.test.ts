import { describe, expect, it } from 'vitest';
import { FETCH_DOCS_NEWS_KINDS, fetchDocsNews } from '../../../../benchmarks/referee/sets/fetch-docs-news.js';

const urls = fetchDocsNews.tasks.map((t) => t.url?.({ baseUrl: 'http://unused' }) ?? '');

describe('fetch-docs-news set', () => {
  it('has 25 tasks with unique ids the runner accepts as file names', () => {
    expect(fetchDocsNews.tasks).toHaveLength(25);
    const ids = fetchDocsNews.tasks.map((t) => t.id);
    expect(new Set(ids).size).toBe(25);
    expect(ids.every((id) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id))).toBe(true);
  });

  it('is scored by the fetch scorer, which refuses tasks without expected strings', () => {
    expect(fetchDocsNews.scorer?.needsExpected).toBe(true);
  });

  it('gives every task 2-3 non-empty expected strings and a block marker that is not one of them', () => {
    for (const t of fetchDocsNews.tasks) {
      const exp = t.expected;
      expect(exp, t.id).toBeDefined();
      expect(exp!.contains.length, t.id).toBeGreaterThanOrEqual(2);
      expect(exp!.contains.length, t.id).toBeLessThanOrEqual(3);
      expect(exp!.contains.every((c) => c.trim() !== ''), t.id).toBe(true);
      expect(exp!.blockMarker.trim(), t.id).not.toBe('');
      const marker = exp!.blockMarker.toLowerCase();
      expect(exp!.contains.some((c) => c.toLowerCase().includes(marker)), t.id).toBe(false);
    }
  });

  it('points at unique https URLs, fetched as given, never at the local fixture server', () => {
    expect(urls.every((u) => u.startsWith('https://'))).toBe(true);
    expect(new Set(urls).size).toBe(25);
    expect(fetchDocsNews.fixtures).toBeUndefined();
    fetchDocsNews.tasks.forEach((t, i) => expect(t.args({ baseUrl: 'http://unused' })).toEqual(['fetch', urls[i]]));
  });

  it('mixes the four page kinds: 7 docs, 6 news, 6 code hosting, 6 PDFs', () => {
    const counts: Record<string, number> = {};
    for (const t of fetchDocsNews.tasks) counts[FETCH_DOCS_NEWS_KINDS[t.id]] = (counts[FETCH_DOCS_NEWS_KINDS[t.id]] ?? 0) + 1;
    expect(counts).toEqual({ docs: 7, news: 6, code: 6, pdf: 6 });
  });

  it('marks the two code hosts that serve a bot check as challenge pages, so an honest failure there is not a defect', () => {
    const marked = fetchDocsNews.tasks.filter((t) => t.challenge).map((t) => t.id).sort();
    expect(marked).toEqual(['code-codeberg-forgejo-readme', 'code-kernel-git-readme']);
  });
});
