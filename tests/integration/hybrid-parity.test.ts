import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { closeDatabase, initDatabase } from '../../src/cache/db.js';
import type { SearchContext } from '../../src/providers/search-provider.js';
import { CoreSearchProvider } from '../../src/search/core/core-provider.js';
import * as offQuery from '../../src/search/core/off-query.js';
import { HybridSearchProvider } from '../../src/search/hybrid/router.js';

const runV1Search = vi.hoisted(() => vi.fn());
const applyContextRank = vi.hoisted(() => vi.fn());
vi.mock('../../src/search/core/orchestrator.js', () => ({ runV1Search }));
vi.mock('../../src/search/core/context-rank.js', () => ({ applyContextRank }));
vi.mock('../../src/search/validator.js', () => ({ validateLinks: async (pages: unknown[]) => pages }));

beforeAll(() => { initDatabase(':memory:'); });
afterAll(() => closeDatabase());

function pages(titles: string[]) {
  return titles.map((title, i) => ({
    title, url: 'https://example.org/' + encodeURIComponent(title), snippet: title,
    relevance_score: 0.9 - i / 10, engine: 'docs',
  }));
}

const vue = ['Bread', 'Pizza', 'Vue Setup'];
const decoys = ['Cakes', 'Cookies', 'Pastries'];

// Captured on main at d29f6754 with zero logits. Freeze time to compare the entire wire response.
it.each([
  { name: 'vue', query: 'vue composition api', titles: vue },
  { name: 'tidal', query: 'tidal energy', titles: ['Croissants', 'Baguette', 'Scones'] },
  { name: 'aliases', query: ['puma', 'cougar', 'mountain lion'], titles: ['Puma range', 'Cougar diet', 'Mountain lion habitat'] },
  { name: 'motavita', query: 'Compare the founding dates of Tunja municipality and the founding dates of Motavita municipality',
    titles: ['Motavita - Wikipedia', 'Motavita - Wikidata', 'Motavita - Reference.org'] },
  { name: 'empty', query: 'cakes', titles: [] },
])('preserves main’s $name JSON because ranked refusal belongs to standalone search', async ({ name, query, titles }) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1800000000000);
  const check = vi.spyOn(offQuery, 'isOffQuerySet');
  try {
    const results = pages(name === 'vue' ? ['Vue Setup', 'Vue Composition API', 'Bread', 'Pizza'] : titles);
    runV1Search.mockResolvedValue({
      results, enginesUsed: ['docs'], degraded: false,
      outcomes: [{ engine: 'docs', ok: true, results, latencyMs: 1 }],
    });
    applyContextRank.mockResolvedValue(pages(titles));
    const search = vi.fn(async () => ({
      ok: true as const, data: { query: String(query), results: pages(decoys), engines_used: ['docs'], total_time_ms: 1 },
    }));
    const hybrid = new HybridSearchProvider(new CoreSearchProvider(), { name: 'searxng', search });
    const result = await hybrid.search({
      query, max_results: 3, agent_context: { text: 'Ranking context' }, force_refresh: true,
      citation_format: 'json', include_engine_outcomes: name !== 'empty',
    }, { engines: [], router: {} as SearchContext['router'] });
    if (!result.ok) throw new Error(result.error_reason);
    if (name === 'vue') {
      expect(result.data.results.map(page => page.title)).toEqual(vue);
      expect(result.data.fallback_signal).toBeNull();
      expect(search).not.toHaveBeenCalled();
    }
    await expect(JSON.stringify(result)).toMatchFileSnapshot('../fixtures/search/hybrid-' + name + '.json');
    expect(check.mock.calls.some(([terms]) => Array.isArray(terms))).toBe(false);
  } finally {
    clock.mockRestore();
    check.mockRestore();
  }
});
