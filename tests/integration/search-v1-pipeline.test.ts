import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { _setTlsBackendForTests } from '../../src/fetch/tls-tier.js';
import { _resetEngineTransports } from '../../src/fetch/tls-session.js';
import {
  getSearchProvider,
  _resetSearchProviderForTest,
  type SearchContext,
} from '../../src/providers/search-provider.js';
import { HybridSearchProvider } from '../../src/search/hybrid/router.js';
import { CoreSearchProvider } from '../../src/search/core/core-provider.js';
import { _resetBreakersForTest } from '../../src/search/core/engine-base.js';
import { _resetOrchestratorVerticalsForTest } from '../../src/search/core/orchestrator.js';
import type { SmartRouter } from '../../src/fetch/router.js';
import type { SearchInput } from '../../src/types.js';
import { resetConfig } from '../../src/config.js';

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function mockCtx(): SearchContext {
  return {
    engines: [],
    router: {} as SmartRouter,
  };
}

const HN_HIT = {
  objectID: '1',
  title: 'HN story',
  url: 'https://hn.example.test/a',
  story_text: null,
  points: 10,
  num_comments: 3,
  created_at_i: 1700000000,
};

const GH_ITEM = {
  name: 'foo.ts',
  path: 'src/foo.ts',
  html_url: 'https://github.example.test/foo',
  repository: { full_name: 'acme/foo', description: 'tooling' },
};

const SO_ITEM = {
  title: 'How to async iterator',
  link: 'https://stackoverflow.example.test/q/1',
  body: '<p>answer body</p>',
  creation_date: 1700000000,
};

const BING_HTML = `<html><body>
  <li class="b_algo">
    <h2><a href="https://bing.example.test/a">Cute cats gallery</a></h2>
    <div class="b_caption"><p>snippet A</p></div>
  </li>
  <li class="b_algo">
    <h2><a href="https://bing.example.test/b">Cats at home</a></h2>
    <div class="b_caption"><p>snippet B</p></div>
  </li>
</body></html>`;

function bingRoute(rows: { title: string; snippet: string }[], query?: string, group = 0): RouteSpec {
  const html = rows.map(({ title, snippet }, i) =>
    `<li class="b_algo"><h2><a href="https://wildlife.example/${group}/${i}">${title}</a></h2>
     <div class="b_caption"><p>${snippet}</p></div></li>`,
  );
  return {
    match: url => url.includes('bing.com/search') && (!query || new URL(url).searchParams.get('q') === query),
    text: `<html><body>${html.join('')}</body></html>`,
  };
}

const DDG_HTML = `<html><body>
  <a class="result-link" href="https://ddg.example.test/a">Photos of cats</a>
  <div class="result-snippet">ddg snippet A</div>
</body></html>`;

// Wikipedia opensearch shape: [query, titles[], snippets[], urls[]]. A real
// general-pool engine standing in for the removed wiby long-tail signal.
const WIKI_JSON: unknown[] = [
  'cute cats',
  ['Cat'],
  ['The cat is a domestic species.'],
  ['https://en.wikipedia.org/wiki/Cat'],
];

interface RouteSpec {
  // substring match against the request URL
  match: (url: string) => boolean;
  body?: unknown;
  text?: string;
  ok?: boolean;
  status?: number;
}

function installFetchRoutes(routes: RouteSpec[]): {
  calls: FetchCall[];
  restore: () => void;
} {
  const calls: FetchCall[] = [];
  const spy = vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    calls.push({ url, init });
    const route = routes.find((r) => r.match(url));
    if (!route) {
      // No match: simulate a network failure so the orchestrator records it
      // without throwing past the engine boundary.
      throw new Error(`no mock route for ${url}`);
    }
    return {
      ok: route.ok ?? true,
      status: route.status ?? 200,
      headers: new Headers(),
      json: async () => route.body ?? {},
      text: async () => route.text ?? JSON.stringify(route.body ?? {}),
      // Engine sessions read the body through a size cap, which takes the bytes.
      arrayBuffer: async () => new TextEncoder().encode(route.text ?? JSON.stringify(route.body ?? {})).buffer,
    } as Response;
  });
  return { calls, restore: () => spy.mockRestore() };
}

function fullReset(): void {
  // Engines with a browser session (Bing) would otherwise reach the network
  // through the native impersonation module, around the stubbed fetch below.
  // With the tier unavailable they send plain requests through that stub.
  _setTlsBackendForTests({ fetch: vi.fn() });
  _resetEngineTransports();
  _resetSearchProviderForTest();
  _resetOrchestratorVerticalsForTest();
  _resetBreakersForTest();
  resetConfig();
}

describe('search v1 pipeline — factory + provider integration', () => {
  let originalEnv: string | undefined;

  beforeEach(() => {
    originalEnv = process.env.WIGOLO_SEARCH;
    process.env.WIGOLO_SEARCH = 'v1';
    fullReset();
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.WIGOLO_SEARCH;
    else process.env.WIGOLO_SEARCH = originalEnv;
    fullReset();
    vi.restoreAllMocks();
  });

  it('factory resolves to CoreSearchProvider when WIGOLO_SEARCH=v1', async () => {
    const provider = await getSearchProvider();
    expect(provider).toBeInstanceOf(CoreSearchProvider);
    expect(provider.name).toBe('core');
  });

  it.each(['core', 'hybrid'])('%s keeps exact matches when only the snippets name the species', async (mode) => {
    const titles = ['Cougar habitat', 'Puma concolor', 'Florida panther'];
    installFetchRoutes([bingRoute([
      { title: 'Mountain wildlife', snippet: 'Wildlife guide' },
      { title: 'Lion conservation', snippet: 'Wildlife guide' },
      ...titles.map(title => ({ title, snippet: 'Learn about the mountain lion.' })),
    ])]);
    const core = new CoreSearchProvider();
    const provider = mode === 'core' ? core : new HybridSearchProvider(core, {
      name: 'searxng',
      search: async () => ({
        ok: true, data: { query: 'mountain lion', results: [], engines_used: [], total_time_ms: 1 },
      }),
    });
    const result = await provider.search({
      query: 'mountain lion', exact_match: true, max_results: 3, search_engines: ['bing'], force_refresh: true,
    }, mockCtx());
    expect(result).toMatchObject({ ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) } });
  });

  describe.each(['core', 'hybrid'])('%s dispatch isolation', mode => {
    function search(query: string | string[]) {
      const core = new CoreSearchProvider();
      const provider = mode === 'core' ? core : new HybridSearchProvider(core, {
        name: 'searxng',
        search: async () => ({
          ok: true, data: { query: 'empty', results: [], engines_used: [], total_time_ms: 1 },
        }),
      });
      return provider.search({ query, include_engine_outcomes: true, max_results: 3, search_engines: ['bing'], force_refresh: true }, mockCtx());
    }

    it('refuses fishing pages because only the rewrite mentions hook', async () => {
      const titles = ['Fishing hook sizes', 'Bait hook guide', 'Fly fishing hook'];
      installFetchRoutes([bingRoute(titles.map(title => ({ title, snippet: 'Fishing' })), 'useState')]);
      expect(await search('useState')).toMatchObject({
        ok: true, data: {
          status: 'failed', reason: 'off_query', results: [],
          engine_outcomes: expect.arrayContaining([expect.objectContaining({ error: expect.stringContaining('off_query') })]),
        },
      });
    });

    it('keeps albums from The Who because only the first dispatch requires discography', async () => {
      const titles = ['Tommy', 'Quadrophenia', "Who's Next"];
      installFetchRoutes([bingRoute(titles.map(title => ({ title, snippet: 'Album' })))]);
      expect(await search(['The Who discography', 'The Who'])).toMatchObject({
        ok: true, data: { results: titles.map(title => ({ title })) },
      });
    });

    it('keeps three pages when no individual dispatch has three ranked survivors', async () => {
      const query = ['cougar', 'puma', 'mountain lion'];
      installFetchRoutes(query.map((term, i) => bingRoute(['habitat', 'diet', 'range'].map(topic => ({
        title: `${term} ${topic}`, snippet: 'Wildlife guide',
      })), term, i)));
      expect(await search(query)).toMatchObject({
        ok: true, data: { status: 'ok', results: query.map(term => ({ title: `${term} habitat` })) },
      });
    });
  });

  it('runs a general-vertical query and returns populated results via factory', async () => {
    installFetchRoutes([
      { match: (u) => u.includes('bing.com/search'), text: BING_HTML },
      { match: (u) => u.includes('lite.duckduckgo.com'), text: DDG_HTML },
      { match: (u) => u.includes('wikipedia.org'), body: WIKI_JSON },
    ]);

    const provider = await getSearchProvider();
    const input: SearchInput = { query: 'cute cats', max_results: 5 };
    const result = await provider.search(input, mockCtx());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.query).toBe('cute cats');
    expect(result.data.results.length).toBeGreaterThan(0);
    expect(result.data.engines_used.length).toBeGreaterThan(0);
    // engines_used should be a subset of the general pool's mocked engines.
    // wiby was removed; the unmocked pool members (mojeek/marginalia)
    // simply fail their fetch and never enter engines_used.
    for (const name of result.data.engines_used) {
      expect(['bing', 'duckduckgo', 'wikipedia']).toContain(name);
    }
    expect(typeof result.data.total_time_ms).toBe('number');
  });

  it('routes category=code to the code vertical engines (github + stackoverflow)', async () => {
    // github-code only joins the code vertical when a token is configured (#649).
    const originalToken = process.env.WIGOLO_GITHUB_TOKEN;
    process.env.WIGOLO_GITHUB_TOKEN = 'test-token';
    resetConfig();
    try {
      const { calls } = installFetchRoutes([
        { match: (u) => u.includes('api.github.com/search/code'), body: { items: [GH_ITEM] } },
        { match: (u) => u.includes('api.stackexchange.com'), body: { items: [SO_ITEM] } },
        // Defensive: if any general-vertical engine slips through, fail loudly.
        { match: (u) => u.includes('bing.com'), text: BING_HTML },
        { match: (u) => u.includes('duckduckgo.com'), text: DDG_HTML },
        { match: (u) => u.includes('wikipedia.org'), body: [] },
      ]);

      const provider = await getSearchProvider();
      const input: SearchInput = {
        query: 'something generic',
        category: 'code',
        max_results: 5,
      };
      const result = await provider.search(input, mockCtx());

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const hitGithub = calls.some((c) => c.url.includes('api.github.com/search/code'));
      const hitSo = calls.some((c) => c.url.includes('api.stackexchange.com'));
      const hitBing = calls.some((c) => c.url.includes('bing.com'));
      expect(hitGithub).toBe(true);
      expect(hitSo).toBe(true);
      expect(hitBing).toBe(false);

      const used = result.data.engines_used.sort();
      expect(used).toContain('github-code');
      expect(used).toContain('stackoverflow');
      expect(used).not.toContain('bing');
    } finally {
      if (originalToken === undefined) delete process.env.WIGOLO_GITHUB_TOKEN;
      else process.env.WIGOLO_GITHUB_TOKEN = originalToken;
      resetConfig();
    }
  });

  it('returns ok:false invalid_input for an empty query', async () => {
    const provider = await getSearchProvider();
    const result = await provider.search({ query: '   ' }, mockCtx());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe('invalid_input');
    expect(result.stage).toBe('search');
  });

  it('threads from_date through to the HN Algolia engine as numericFilters', async () => {
    const { calls } = installFetchRoutes([
      { match: (u) => u.includes('hn.algolia.com'), body: { hits: [HN_HIT] } },
      // A date bound no longer filters out
      // the date-naive news engines. They still run and contribute recall —
      // their results are freshness-filtered client-side. Provide routes so
      // they don't blow up the test; the assertion below confirms Lobsters is
      // now dispatched (was previously skipped under a date bound).
      { match: (u) => u.includes('lobste.rs'), body: [] },
      { match: (u) => u.includes('lite.duckduckgo.com'), text: DDG_HTML },
      { match: (u) => u.includes('mojeek.com'), text: '<html></html>' },
      { match: (u) => u.includes('bing.com'), text: BING_HTML },
    ]);

    const provider = await getSearchProvider();
    const input: SearchInput = {
      query: 'latest AI breakthroughs',
      from_date: '2024-01-01',
      max_results: 5,
    };
    const result = await provider.search(input, mockCtx());
    expect(result.ok).toBe(true);

    // The date-aware engine still receives the server-side date filter.
    const hnCall = calls.find((c) => c.url.includes('hn.algolia.com'));
    expect(hnCall).toBeDefined();
    expect(hnCall!.url).toContain('numericFilters=');

    // The date-naive engine is now dispatched too (recall fix) rather than
    // being silently dropped the moment a date-aware engine exists.
    const lobstersCall = calls.find((c) => c.url.includes('lobste.rs'));
    expect(lobstersCall).toBeDefined();
  });

  it('returns degraded warning when every engine fails', async () => {
    installFetchRoutes([
      { match: () => true, ok: false, status: 500, body: {} },
    ]);

    const provider = await getSearchProvider();
    const result = await provider.search({ query: 'foo bar baz' }, mockCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.results).toEqual([]);
    expect(result.data.engines_used).toEqual([]);
    expect(result.data.warning).toBe('all engines failed or no results');
  });

  it('honors max_results by truncating fused output', async () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      `<li class="b_algo"><h2><a href="https://bing.example.test/${i}">R${i}</a></h2><div class="b_caption"><p>s${i}</p></div></li>`,
    ).join('');
    installFetchRoutes([
      { match: (u) => u.includes('bing.com'), text: `<html><body>${many}</body></html>` },
      { match: (u) => u.includes('duckduckgo.com'), text: '<html></html>' },
      { match: (u) => u.includes('wikipedia.org'), body: [] },
    ]);

    const provider = await getSearchProvider();
    const result = await provider.search({ query: 'general query', max_results: 3 }, mockCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.results.length).toBeLessThanOrEqual(3);
  });
});
