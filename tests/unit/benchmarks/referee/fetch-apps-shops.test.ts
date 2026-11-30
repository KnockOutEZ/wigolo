import { describe, expect, it } from 'vitest';
import { fetchAppsShops } from '../../../../benchmarks/referee/sets/fetch-apps-shops.js';
import { fetchScorer } from '../../../../benchmarks/referee/fetch-score.js';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const { tasks } = fetchAppsShops;
const urlOf = (t: (typeof tasks)[number]): string => t.url?.({ baseUrl: '' }) ?? '';

describe('fetch-apps-shops set', () => {
  it('is scored by the fetch scorer and has 25 tasks with safe, unique ids', () => {
    expect(fetchAppsShops.scorer).toBe(fetchScorer);
    expect(tasks).toHaveLength(25);
    expect(tasks.every((t) => SAFE_ID.test(t.id))).toBe(true);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(25);
  });

  it('gives every task 2-3 non-empty expected strings and a block marker, as the runner requires at load', () => {
    for (const t of tasks) {
      expect(t.expected, t.id).toBeDefined();
      const { contains, blockMarker } = t.expected!;
      expect(contains.length, t.id).toBeGreaterThanOrEqual(2);
      expect(contains.length, t.id).toBeLessThanOrEqual(3);
      expect(contains.every((c) => c.trim() !== ''), t.id).toBe(true);
      expect(blockMarker.trim(), t.id).not.toBe('');
      // A marker that is also an expected string would make every correct read wrong-as-success.
      expect(contains.some((c) => c.toLowerCase().includes(blockMarker.toLowerCase())), t.id).toBe(false);
    }
  });

  it('fetches each live https URL once, and the probe checks the same URL the build reads', () => {
    const urls = tasks.map(urlOf);
    expect(urls.every((u) => new URL(u).protocol === 'https:')).toBe(true);
    expect(new Set(urls).size).toBe(25);
    for (const t of tasks) expect(t.args({ baseUrl: '' }), t.id).toEqual(['fetch', urlOf(t)]);
  });

  it('marks the pages known to challenge automated clients, and only those', () => {
    const marked = tasks.filter((t) => t.challenge);
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.every((t) => t.id.startsWith('challenge-'))).toBe(true);
    expect(tasks.filter((t) => t.id.startsWith('challenge-')).every((t) => t.challenge)).toBe(true);
  });
});
