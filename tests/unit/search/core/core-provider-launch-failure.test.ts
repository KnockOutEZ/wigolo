import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RawSearchResult, SearchResultItem } from '../../../../src/types.js';
import type { LookupAll } from '../../../../src/watch/ssrf.js';
import { initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import { resetConfig } from '../../../../src/config.js';

// WHY: a browser engine that is installed but will not start (missing system
// libraries, a damaged or blocked binary) is a fault of this machine, not of
// the page. Before, the raw launch error became the page's fetch_failed, and
// the search cache served that failed read for a day, also after the machine
// was fixed. The search must report the machine-side code and read the page
// again on the next call. Real router and browser pool; stub browser launch and DNS.

const state = { broken: true, launches: 0 };

const PAGE_TEXT = 'Full page body text that only a browser page read can produce.';
const PAGE_HTML =
  '<html><head><title>T</title></head><body><article><h1>T</h1>' +
  Array.from({ length: 12 }, (_, i) => `<p>${PAGE_TEXT} Paragraph ${i} adds enough prose for the content extractor to keep it.</p>`).join('') +
  '</article></body></html>';

// Fake timers cannot advance the system resolver for the fixture hosts.
vi.mock('node:dns', () => ({
  lookup: ((_host, _options, callback) => callback(null, [{ address: '203.0.113.10', family: 4 }])) satisfies LookupAll,
}));

vi.mock('playwright', () => {
  const page = () => ({
    goto: vi.fn().mockResolvedValue({
      status: () => 200,
      url: () => 'https://r0.example/doc',
      headers: () => ({ 'content-type': 'text/html' }),
    }),
    waitForLoadState: vi.fn().mockResolvedValue(undefined),
    waitForFunction: vi.fn().mockResolvedValue(undefined),
    evaluate: vi.fn().mockResolvedValue({ textLen: 1000, nodes: 20 }),
    content: vi.fn().mockResolvedValue(PAGE_HTML),
    setExtraHTTPHeaders: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  });
  const launch = vi.fn(async () => {
    state.launches++;
    if (state.broken) {
      throw new Error(
        'browserType.launch: Target page, context or browser has been closed\n' +
          'Browser logs:\nchrome: error while loading shared libraries: libnss3.so',
      );
    }
    return {
      version: () => '131.0.6778.33',
      newContext: vi.fn().mockResolvedValue({
        close: vi.fn().mockResolvedValue(undefined),
        newPage: vi.fn().mockImplementation(page),
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
  });
  const stub = { launch, executablePath: () => '/nonexistent' };
  return { chromium: stub, firefox: stub, webkit: stub };
});

const runV1Search = vi.fn();
vi.mock('../../../../src/search/core/orchestrator.js', () => ({ runV1Search }));

const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');
const { SmartRouter } = await import('../../../../src/fetch/router.js');
const { MultiBrowserPool } = await import('../../../../src/fetch/browser-pool.js');

const URLS = ['https://r0.example/doc', 'https://r1.example/doc', 'https://r2.example/doc'];
const SPA_SHELL = '<html><head></head><body><div id="root"></div></body></html>';

function dispatch(): { results: RawSearchResult[]; enginesUsed: string[]; outcomes: []; degraded: boolean } {
  return {
    results: URLS.map((url, i) => ({
      title: `Engine start guide ${i}`, url, snippet: `snippet ${i}`, relevance_score: 1 - i * 0.05, engine: 'e1',
    })),
    enginesUsed: ['e1'],
    outcomes: [],
    degraded: false,
  };
}

const withText = (items: SearchResultItem[]) =>
  items.filter((r) => typeof r.markdown_content === 'string' && r.markdown_content.includes(PAGE_TEXT)).map((r) => r.url);

describe('search read when the browser engine will not start', () => {
  const saved = { ...process.env };
  let pool: InstanceType<typeof MultiBrowserPool>;

  beforeEach(() => {
    process.env = {
      ...saved,
      MAX_BROWSERS: '1',
      WIGOLO_TLS_TIER: 'off',
      WIGOLO_STEALTH: 'off',
      WIGOLO_CDP_DIRECT: 'off',
    };
    resetConfig();
    initDatabase(':memory:');
    state.broken = true;
    state.launches = 0;
    runV1Search.mockReset();
    runV1Search.mockResolvedValue(dispatch());
    // CPU contention during extraction must not spend the stage budget for the second page.
    vi.useFakeTimers();
    pool = new MultiBrowserPool();
  });
  afterEach(async () => {
    vi.useRealTimers();
    await pool.shutdown();
    closeDatabase();
    process.env = { ...saved };
    resetConfig();
  });

  it('pages carry browser_engine_unavailable, and the repeat call reads them once the engine starts', async () => {
    const httpClient = {
      fetch: vi.fn(async (url: string) => ({
        url, finalUrl: url, html: SPA_SHELL, contentType: 'text/html', statusCode: 200, headers: {},
      })),
    };
    const browserAcquirer = { ensureBrowser: vi.fn(async () => 'ready' as const) };
    const router = new SmartRouter({
      httpClient,
      browserPool: pool,
      pdfProbe: async () => false,
      browserAcquirer: browserAcquirer as never,
    });
    const input = { query: 'engine will not start', read: 2, include_full_markdown: true };

    const first = await new CoreSearchProvider().search(input, { router } as never);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.results.slice(0, 2).map((r) => r.fetch_failed)).toEqual([
      'browser_engine_unavailable',
      'browser_engine_unavailable',
    ]);
    expect(withText(first.data.results)).toEqual([]);
    expect(state.launches).toBeGreaterThan(0);

    state.broken = false;
    const second = await new CoreSearchProvider().search(input, { router } as never);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(runV1Search).toHaveBeenCalledTimes(2);
    expect(second.data.results[0].cached).not.toBe(true);
    expect(second.data.results.slice(0, 2).map((r) => r.fetch_failed)).toEqual([undefined, undefined]);
    expect(withText(second.data.results)).toEqual([URLS[0], URLS[1]]);
  });
});
