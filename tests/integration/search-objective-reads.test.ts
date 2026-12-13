import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../src/cache/db.js';
import type { SearchContext, SearchProvider } from '../../src/providers/search-provider.js';
import { CoreSearchProvider } from '../../src/search/core/core-provider.js';
import { HybridSearchProvider } from '../../src/search/hybrid/router.js';
import { LegacySearxngProvider } from '../../src/search/legacy/searxng-provider.js';
import type { ProgressCallback, RawSearchResult, SearchInput, SearchOutput, SearchResultItem } from '../../src/types.js';

const runV1Search = vi.hoisted(() => vi.fn());
vi.mock('../../src/integrations/cloud/llm/run.js', () => ({ isLlmConfiguredWithKeyStore: async () => false }));
vi.mock('../../src/search/core/orchestrator.js', () => ({ runV1Search }));
vi.mock('../../src/search/validator.js', () => ({ validateLinks: async (pages: SearchResultItem[]) => pages }));

// WHY: objective reads must change only the response. Five review rounds broke
// the search cache by writing guided reads into it, so these tests pin the
// rows to what a keyword call writes, for every backend, while the reply's
// first result is a page that was read.

const brand = 'https://apple.com/item';
const shared = 'https://shared.example/item';
const listing = 'https://b.example/item';
const fruit = 'https://fruit.example/item';

const textFor = (url: string) => `Body of ${url} that only a page read can produce.`;
function router() {
  return {
    fetch: vi.fn(async (url: string) => ({
      url, finalUrl: url, contentType: 'text/html', statusCode: 200, method: 'http' as const, headers: {},
      html: `<html><head><title>T</title></head><body><article><h1>T</h1>${
        Array.from({ length: 12 }, (_, i) => `<p>${textFor(url)} Paragraph ${i} adds enough prose for the extractor.</p>`).join('')
      }</article></body></html>`,
    })),
    prewarmBrowser: vi.fn(async () => {}),
  };
}

const page = (url: string, title: string, snippet: string, relevance_score: number): RawSearchResult =>
  ({ url, title, snippet, relevance_score, engine: 'docs' });

function context(legacyPages: RawSearchResult[], spy = router(), onProgress?: ProgressCallback) {
  return {
    spy,
    ctx: {
      engines: [{ name: 'docs', search: async () => legacyPages }],
      router: spy as unknown as SearchContext['router'],
      ...(onProgress && { onProgress }),
    } satisfies SearchContext,
  };
}

async function run(provider: SearchProvider, input: SearchInput, corePages: RawSearchResult[], ctx: SearchContext) {
  runV1Search.mockResolvedValue({
    results: corePages, enginesUsed: ['docs'], degraded: false,
    outcomes: [{ engine: 'docs', ok: true, results: corePages, latencyMs: 1 }],
  });
  const result = await provider.search(input, ctx);
  if (!result.ok) throw new Error(result.error_reason);
  return result.data;
}

const searchRows = () =>
  getDatabase().prepare('SELECT query, results, engines_used FROM search_cache ORDER BY query').all();
const withText = (out: SearchOutput) =>
  out.results.filter(r => typeof r.markdown_content === 'string' && r.markdown_content.length > 0).map(r => r.url);

// The brand host on top of a one-word common-noun query fires the hybrid
// fallback, so all three backends take part.
const corePages = [
  page(brand, 'Apple phones tablets and computers', 'Apple products', 0.9),
  page(shared, 'Apple shared page', 'apple notes', 0.8),
];
const legacyPages = [
  page(listing, 'Apple list', 'apple list', 0.9),
  page(shared, 'Apple shared page', 'apple notes', 0.8),
];
const core = new CoreSearchProvider();
const providers: Array<[string, () => SearchProvider]> = [
  ['core', () => core],
  ['legacy', () => new LegacySearxngProvider()],
  ['hybrid', () => new HybridSearchProvider(core, new LegacySearxngProvider())],
];

beforeEach(() => { runV1Search.mockReset(); });
afterEach(() => closeDatabase());

describe.each(providers)('%s search cache rows', (_, make) => {
  it.each([
    { objective: 'Find apple notes.', why: 'an objective that reorders results' },
    { objective: 'Find zebra migration.', why: 'an objective that matches nothing' },
  ])('match the keyword call with $why because objective reads are response-only', async ({ objective }) => {
    const rowsFor = async (extra: Partial<SearchInput>) => {
      initDatabase(':memory:');
      const { ctx } = context(legacyPages);
      await run(make(), { query: 'apple', read: 1, max_results: 3, force_refresh: true, ...extra }, corePages, ctx);
      const rows = searchRows();
      closeDatabase();
      return rows;
    };
    const plain = await rowsFor({});
    expect(plain.length).toBeGreaterThan(0);
    expect(await rowsFor({ objective })).toEqual(plain);
  });

  it.each([
    { engines: legacyPages, core: corePages, why: 'engines answer again' },
    { engines: [], core: [], why: 'engines then return nothing' },
  ])('give a later keyword call the reply a keyword warm-up gives when $why', async ({ engines, core: coreAgain }) => {
    const keyword = { query: 'apple', read: 1, max_results: 3, include_full_markdown: true };
    const second = async (warmUp: Partial<SearchInput>) => {
      initDatabase(':memory:');
      await run(make(), { ...keyword, ...warmUp }, corePages, context(legacyPages).ctx);
      runV1Search.mockResolvedValue({
        results: coreAgain, enginesUsed: ['docs'], degraded: false,
        outcomes: [{ engine: 'docs', ok: true, results: coreAgain, latencyMs: 1 }],
      });
      const out = await make().search(keyword, context(engines).ctx);
      closeDatabase();
      return out.ok
        ? out.data.results.map(r => ({ url: r.url, markdown_content: r.markdown_content, cached: r.cached }))
        : out.error;
    };
    expect(await second({ objective: 'Find apple notes.' })).toEqual(await second({}));
  });
});

describe('hybrid merged reply', () => {
  beforeEach(() => initDatabase(':memory:'));

  it('reads the merged leader when neither backend read it', async () => {
    const { ctx, spy } = context(legacyPages);
    const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());
    // Every result aligns equally with this objective, so the fused order
    // stands: the page both backends return second fuses first.
    const out = await run(hybrid, {
      query: 'apple', read: 1, max_results: 3, objective: 'Find zebra migration.', include_full_markdown: true, force_refresh: true,
    }, corePages, ctx);
    expect(out.fallback_signal).toBeTruthy();
    expect(out.results[0].url).toBe(shared);
    expect(out.results[0].markdown_content).toContain(textFor(shared));
    expect(withText(out)).toEqual([shared]);
    expect(spy.fetch.mock.calls.map(c => c[0])).toContain(shared);
  });

  it('keeps that page unread without an objective, as main does', async () => {
    const { ctx, spy } = context(legacyPages);
    const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());
    const out = await run(hybrid, {
      query: 'apple', read: 1, max_results: 3, include_full_markdown: true, force_refresh: true,
    }, corePages, ctx);
    expect(out.results[0].url).toBe(shared);
    expect(out.results[0].markdown_content).toBeUndefined();
    expect(spy.fetch.mock.calls.map(c => c[0])).not.toContain(shared);
  });

  it('reuses the page a backend read when the objective promotes it', async () => {
    const legacy = [page(fruit, 'Apple orchard cultivation advice', 'Growing apple trees', 0.9)];
    const { ctx, spy } = context(legacy);
    const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());
    const out = await run(hybrid, {
      query: 'apple', read: 1, max_results: 2, objective: 'Find apple orchard cultivation advice.', force_refresh: true,
    }, corePages, ctx);
    expect(out.results[0].url).toBe(fruit);
    expect((out.evidence ?? []).filter(e => e.excerpt.includes('only a page read')).map(e => e.url)).toEqual(
      expect.arrayContaining([fruit]),
    );
    expect(spy.fetch.mock.calls.filter(c => c[0] === fruit)).toHaveLength(1);
  });


  // Both backends return the promoted page below their keyword leader.
  const orchard = 'Find apple orchard cultivation advice.';
  const coreWithFruit = [...corePages, page(fruit, 'Apple orchard cultivation advice', 'Growing apple trees', 0.7)];
  const legacyWithFruit = [page(listing, 'Apple list', 'apple list', 0.9), page(fruit, 'Apple orchard cultivation advice', 'Growing apple trees', 0.8)];

  it('reads the promoted page once for both backends and the merge', async () => {
    const { ctx, spy } = context(legacyWithFruit);
    const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());
    const out = await run(hybrid, { query: 'apple', read: 1, max_results: 3, objective: orchard, include_full_markdown: true, force_refresh: true }, coreWithFruit, ctx);
    expect(out.results[0].url).toBe(fruit);
    expect(out.results[0].markdown_content).toContain(textFor(fruit));
    expect(spy.fetch.mock.calls.filter(c => c[0] === fruit)).toHaveLength(1);
  });

  it('does not read a page again when the character budget still cuts it', async () => {
    const counts = async (objective?: string) => {
      initDatabase(':memory:');
      const { ctx, spy } = context(legacyWithFruit);
      const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());
      const out = await run(hybrid, {
        query: 'apple', read: 2, max_results: 3, max_total_chars: 300, include_full_markdown: true, force_refresh: true,
        ...(objective && { objective }),
      }, coreWithFruit, ctx);
      closeDatabase();
      const total = out.results.reduce((n, r) => n + (r.markdown_content?.length ?? 0), 0);
      return { fetches: spy.fetch.mock.calls.map(c => c[0] as string), total };
    };
    const plain = await counts();
    const guided = await counts(orchard);
    // At most one extra load per promoted page, never a second load of a page.
    const extra = guided.fetches.length - plain.fetches.length;
    expect(extra).toBeLessThanOrEqual(1);
    for (const url of new Set(guided.fetches)) {
      expect(guided.fetches.filter(u => u === url).length).toBeLessThanOrEqual(plain.fetches.filter(u => u === url).length + 1);
    }
    expect(guided.total).toBeLessThanOrEqual(300 * 2);
  });

  it('reads nothing for an answer whose page text the reply drops', async () => {
    const { ctx, spy } = context(legacyPages);
    const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());
    await run(hybrid, {
      query: 'apple', read: 1, max_results: 3, objective: 'Find zebra migration.', format: 'answer', force_refresh: true,
    }, corePages, ctx);
    expect(spy.fetch.mock.calls.map(c => c[0])).not.toContain(shared);
  });

  it('still refuses a read count out of range', async () => {
    const hybrid = new HybridSearchProvider(core, new LegacySearxngProvider());
    const result = await hybrid.search({ query: 'apple', read: 9, objective: 'Find apple notes.' }, context(legacyPages).ctx);
    expect(result).toMatchObject({ ok: false, error: 'invalid_input' });
  });
});

describe('legacy search', () => {
  beforeEach(() => initDatabase(':memory:'));

  const legacy = [
    page(listing, 'Apple list', 'apple list', 0.9),
    page(fruit, 'Apple orchard cultivation advice', 'Growing apple trees', 0.8),
  ];

  it('reads the objective leader so the first displayed result is a read page', async () => {
    const { ctx, spy } = context(legacy);
    const out = await run(new LegacySearxngProvider(), {
      query: 'apple', read: 1, objective: 'Find apple orchard cultivation advice.', include_full_markdown: true, force_refresh: true,
    }, [], ctx);
    expect(out.results[0].url).toBe(fruit);
    expect(out.results[0].markdown_content).toContain(textFor(fruit));
    expect(withText(out)).toEqual([fruit]);
    expect(spy.fetch.mock.calls.map(c => c[0]).sort()).toEqual([listing, fruit].sort());
  });

  it('emits the same progress events with and without an objective', async () => {
    const messages = async (objective?: string) => {
      const events: string[] = [];
      const { ctx } = context(legacy, router(), async (p) => { events.push(p.message ?? ''); });
      await run(new LegacySearxngProvider(), {
        query: 'apple', read: 1, format: 'stream_answer', force_refresh: true, ...(objective && { objective }),
      }, [], ctx);
      return events;
    };
    const plain = await messages();
    expect(plain.length).toBeGreaterThan(0);
    expect(await messages('Find apple orchard cultivation advice.')).toEqual(plain);
  });
});

// WHY: page loads share a pool of three browser slots, and time spent waiting
// for a slot counts against each page's timeout. Promoted reads that take
// slots first can time out a keyword-order read, and that failed read is then
// written to the cache row and served to later keyword calls.
describe.each([
  ['core', () => new CoreSearchProvider()],
  ['legacy', () => new LegacySearxngProvider()],
] as const)('%s search under page-load contention', (_, make) => {
  const env = {
    SEARCH_STAGE_BUDGET_BALANCED_MS: '400',
    SEARCH_FETCH_TIMEOUT_BALANCED_MS: '400',
    SEARCH_FETCH_TIMEOUT_MS: '400',
    SEARCH_PREWARM_BROWSER: 'false',
  };
  const saved: Record<string, string | undefined> = {};
  beforeEach(async () => {
    const { resetConfig } = await import('../../src/config.js');
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    resetConfig();
  });
  afterEach(async () => {
    const { resetConfig } = await import('../../src/config.js');
    for (const k of Object.keys(env)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetConfig();
  });

  const orchard = 'https://e.example/orchard';
  const pages = [
    page(brand, 'Apple phones tablets and computers', 'Apple products', 0.9),
    page(shared, 'Apple shared page', 'apple notes', 0.85),
    page(fruit, 'Apple orchard cultivation advice', 'Growing apple trees', 0.8),
    page(orchard, 'Apple orchard cultivation guide', 'apple orchard advice', 0.75),
    page(listing, 'Apple list', 'apple list', 0.7),
  ];

  function slottedRouter() {
    const spy = router();
    let busy = 0;
    const waiting: Array<() => void> = [];
    const inner = spy.fetch.getMockImplementation()!;
    spy.fetch.mockImplementation(async (url: string, opts?: { signal?: AbortSignal }) => {
      if (busy >= 3) await new Promise<void>(res => waiting.push(res));
      busy++;
      try {
        await new Promise((res, rej) => {
          const timer = setTimeout(res, 250);
          opts?.signal?.addEventListener('abort', () => { clearTimeout(timer); rej(opts.signal?.reason); });
        });
        return await inner(url);
      } finally {
        busy--;
        waiting.shift()?.();
      }
    });
    return spy;
  }

  it('writes the cache row a keyword call writes', async () => {
    const rowFor = async (objective?: string) => {
      initDatabase(':memory:');
      const spy = slottedRouter();
      const ctx = { engines: [{ name: 'docs', search: async () => pages }], router: spy as unknown as SearchContext['router'] };
      await run(make(), {
        query: 'apple', read: 2, max_results: 5, force_refresh: true, ...(objective && { objective }),
      }, pages, ctx);
      const rows = searchRows() as Array<{ results: string }>;
      closeDatabase();
      return rows;
    };
    const plain = await rowFor();
    const stored = JSON.parse(plain[0].results) as SearchResultItem[];
    expect(stored.filter(r => r.fetch_failed)).toEqual([]);
    expect(await rowFor('Find apple orchard cultivation advice.')).toEqual(plain);
  });
});
