import { buildEngineWarnings } from '../../../../src/search/core/engine-warnings.js';
import { parseHTML } from 'linkedom';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BingBrowserEngine, createBrowserLane, type BrowserLaneDeps } from '../../../../src/search/engines/bing-browser.js';
import { finalResults, markDispatch } from '../../../../src/search/bing-script.js';
import { scriptByUrl } from '../../../../src/search/dedup.js';
import { BingEngine } from '../../../../src/search/engines/bing.js';
import * as code from '../../../../src/search/core/verticals/code.js';
import * as general from '../../../../src/search/core/verticals/general.js';
import { CoreSearchProvider } from '../../../../src/search/core/core-provider.js';
import type { SearchContext } from '../../../../src/providers/search-provider.js';
import { readEngineRecord, restRemainingMs } from '../../../../src/search/core/engine-ledger.js';
import { getGeneralEngines, _resetGeneralEnginesForTest } from '../../../../src/search/core/verticals/general.js';
import { EngineChallengeError } from '../../../../src/search/core/engine-base.js';
import type { LaunchOptions, LaunchResult } from '../../../../src/fetch/installed-chrome.js';
import type { CdpTransport } from '../../../../src/fetch/cdp-direct.js';
import { resetConfig } from '../../../../src/config.js';
import { closeEgressProxies } from '../../../../src/fetch/egress-proxy.js';
import { installProxyDispatcher, resetProxyDispatcher } from '../../../../src/fetch/proxy-dispatcher.js';
import { closeOperatorProxies, getThrough, operatorProxy } from '../../../helpers/operator-proxy.js';
import { beginShutdown, _resetShutdownForTest } from '../../../../src/util/shutdown.js';

const debug = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/logger.js', () => ({
  createLogger: () => ({ debug, info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

const HEADLESS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0';
const HINTS = {
  brands: [
    { brand: 'Microsoft Edge', version: '158' },
    { brand: 'Not.A/Brand', version: '24' },
    { brand: 'Chromium', version: '158' },
  ],
  fullVersionList: [{ brand: 'Microsoft Edge', version: '158.0.4370.33' }],
  uaFullVersion: '158.0.4370.33',
  platform: 'Windows',
  platformVersion: '19.0.0',
  architecture: 'x86',
  bitness: '64',
  model: '',
  mobile: false,
  wow64: false,
};

function bingPage(items: Array<[string, string, string]>): string {
  const lis = items
    .map(([title, url, snippet]) => `<li class="b_algo"><h2><a href="${url}">${title}</a></h2><div class="b_caption"><p>${snippet}</p></div></li>`)
    .join('');
  return `<html><head><title>Bing</title></head><body><ol id="b_results">${lis}</ol></body></html>`;
}

const RUST_PAGE = bingPage([
  ['The Rust Programming Language', 'https://doc.rust-lang.org/book/', 'Learn Rust ownership and borrowing.'],
  ['Rust ownership explained', 'https://example.com/rust-ownership', 'Ownership rules in Rust.'],
]);

interface FakeBrowser {
  name: string;
  closed: boolean;
}

interface Harness {
  deps: BrowserLaneDeps;
  sent: Array<{ method: string; params?: Record<string, unknown> }>;
  launched: Array<{ browser: string; opts: LaunchOptions }>;
  browsers: FakeBrowser[];
  maxOpen: () => number;
}

/** The egress proxy the harness's first browser was started behind. */
const launchedBehind = (h: Harness): string =>
  h.launched[0].opts.args!.find((a) => a.startsWith('--proxy-server='))!.replace('--proxy-server=', '');

function harness(cfg: {
  edge?: string | null;
  chrome?: string | null;
  edgeStarts?: boolean;
  page?: string;
  pages?: string[];
  connects?: boolean;
  version?: string;
  navDelayMs?: number;
  /** Polls that still see the previous page after a navigation. */
  commitAfterPolls?: number;
  /** Polls of a loaded Bing page before its results show. */
  resultsAfterPolls?: number;
  hintsReadable?: boolean;
  identityFailure?: 'navigation' | 'read' | 'override' | 'rejection';
  partialPage?: string;
  afterLoadPage?: string;
  afterLoadMs?: number;
  firstResultHost?: string;
} = {}): Harness {
  const sent: Harness['sent'] = [];
  const launched: Harness['launched'] = [];
  const browsers: FakeBrowser[] = [];
  let open = 0;
  let peak = 0;
  const edge = cfg.edge === undefined ? '/opt/microsoft/msedge/msedge' : cfg.edge;
  const chrome = cfg.chrome === undefined ? '/usr/bin/google-chrome' : cfg.chrome;

  const deps: BrowserLaneDeps = {
    locateEdge: async () => edge,
    locateChrome: async () => chrome,
    launch: async (opts: LaunchOptions, locate: () => Promise<string | null>): Promise<LaunchResult> => {
      const path = await locate();
      if (!path) return { ok: false, reason: 'not-installed', detail: 'not installed' };
      const name = path === edge ? 'edge' : 'chrome';
      launched.push({ browser: name, opts });
      if (name === 'edge' && cfg.edgeStarts === false) {
        return { ok: false, reason: 'launch-failed', detail: 'exited during start (code null, signal SIGABRT)', cause: 'exited', facts: { exitCode: null, signal: 'SIGABRT' } };
      }
      const b: FakeBrowser = { name, closed: false };
      browsers.push(b);
      open++;
      peak = Math.max(peak, open);
      return {
        ok: true,
        chrome: {
          pid: 4242,
          cdpUrl: 'http://127.0.0.1:9',
          wsEndpoint: 'ws://127.0.0.1:9/devtools/browser/x',
          profileDir: '/tmp/x',
          close: async () => {
            if (!b.closed) open--;
            b.closed = true;
          },
        },
      };
    },
    connect: async (): Promise<CdpTransport | null> => {
      if (cfg.connects === false) return null;
      let location = 'about:blank';
      let pending: string | null = null;
      let commitIn = 0;
      let bingPolls = 0;
      let loadedAt: number | undefined;
      return {
        close: async () => {},
        send: async (method, params) => {
          sent.push({ method, params });
          switch (method) {
            case 'Browser.getVersion':
              return { userAgent: cfg.version ?? HEADLESS_UA };
            case 'Network.setUserAgentOverride':
              if (cfg.identityFailure === 'override') return new Promise(() => {});
              if (cfg.identityFailure === 'rejection') throw new Error('Network.setUserAgentOverride: Invalid parameters');
              return {};
            case 'Page.navigate':
              if (cfg.identityFailure === 'navigation' && params?.url === 'chrome://version') return new Promise(() => {});
              if (cfg.navDelayMs) await new Promise((r) => setTimeout(r, cfg.navDelayMs));
              pending = String(params?.url);
              if (pending.startsWith('https://www.bing.com/') && cfg.navDelayMs) loadedAt = Date.now();
              commitIn = cfg.commitAfterPolls ?? 0;
              if (commitIn === 0) {
                location = pending;
                pending = null;
              }
              return { frameId: 'F' };
            case 'Page.getFrameTree':
              return { frameTree: { frame: { id: 'F' } } };
            case 'Page.createIsolatedWorld':
              return { executionContextId: 7 };
            case 'Runtime.evaluate': {
              const expr = String(params?.expression);
              if (pending !== null && --commitIn <= 0) {
                location = pending;
                pending = null;
              }
              if (expr.includes('getHighEntropyValues')) {
                if (cfg.identityFailure === 'read') return new Promise(() => {});
                const readable = cfg.hintsReadable !== false && location.startsWith('chrome://');
                return { result: { value: readable ? JSON.stringify(HINTS) : '' } };
              }
              const onBing = location.startsWith('https://www.bing.com/');
              const early = onBing && bingPolls++ < (cfg.resultsAfterPolls ?? 0);
              loadedAt ??= Date.now();
              const elapsed = Date.now() - loadedAt;
              const firstHost = onBing && elapsed < 2_100 && cfg.firstResultHost;
              const partial = onBing && elapsed < 1_800 && cfg.partialPage;
              const html = firstHost
                ? bingPage([['Wrong site', 'https://wrong.example/', '']])
                : onBing
                ? early
                  ? '<html><body><ol id="b_results"></ol></body></html>'
                  : (partial || cfg.pages?.[launched.length - 1] || cfg.page || RUST_PAGE)
                : '<html><body>version</body></html>';
              const delayed = cfg.afterLoadPage && elapsed >= (cfg.afterLoadMs ?? 1_000);
              const { document } = parseHTML(delayed ? cfg.afterLoadPage! : html);
              Object.defineProperty(document, 'readyState', { value: partial ? 'interactive' : 'complete' });
              const hostname = firstHost || new URL(location).hostname;
              const evaluate = new Function('document', 'location', `return ${expr}`);
              return { result: { value: evaluate(document, { hostname }) } };
            }
            default:
              return {};
          }
        },
      };
    },
  };
  return { deps, sent, launched, browsers, maxOpen: () => peak };
}

describe('BingBrowserEngine', () => {
  // #788 needs at least three candidates to recognize a page of generic Java links.
  // Asking for one answer must not let the first download link escape that check.
  const download = bingPage([['Download Java', 'https://www.java.com/en/download/', '']]);
  const decoys: Array<[string, string, string]> = [
    ['Download Java', 'https://www.java.com/en/download/', ''],
    ['Java | Oracle', 'https://www.java.com/', ''],
  ];
  const twoLinks = bingPage(decoys);
  const java = bingPage([
    ...decoys,
    ['Java Documentation - Get Started - Oracle Help Center', 'https://docs.oracle.com/en/java/', ''],
  ]);
  function pad(page: string, before: string, bytes: number): string {
    return page.replace(before, '<!--' + 'x'.repeat(bytes - page.length - 7) + '-->' + before);
  }

  it.each([
    ['complete', { page: java }],
    ['interactive longer than the settling window', { page: java, partialPage: download }],
    ['markup splits the set', { page: pad(java, '</li>', 4_000_415) }],
    ['links arrive a second after load', { page: pad(download, '</body>', 639), afterLoadPage: java }],
    ['links arrive 1,450 ms after load', { page: pad(download, '</body>', 639), afterLoadPage: java, afterLoadMs: 1_450 }],
  ] as const)('rejects the Java decoy before limiting to one result (%s)', async (_, cfg) => {
    await expectDecoyRejected(harness(cfg), 1, 'off_query');
  });

  describe('mixed page', () => {
    const answers: Array<[string, string, string]> = [
      ['Java CompletableFuture thenCompose vs thenApply', 'https://www.baeldung.com/java-completablefuture', ''],
      ['thenCompose vs thenApply in CompletableFuture', 'https://stackoverflow.com/questions/12345', ''],
    ];
    const mixed = pad(bingPage([...answers, ...decoys]).replaceAll('<div class="b_caption"><p></p></div>', ''), '</body>', 585);
    const excluded = ['baeldung.com', 'stackoverflow.com'];

    const query = 'java CompletableFuture thenCompose vs thenApply';
    const compound = query + ' non-blocking';
    const phrasings = [query, 'java CompletableFuture thenApply versus thenCompose'];
    const docs: [string, string, string] = ['Java Documentation', 'https://docs.oracle.com/en/java/', ''];
    const relevantAnswers: typeof answers = [
      ['Java CompletableFuture thenCompose vs thenApply non-blocking', 'https://www.baeldung.com/java', ''],
      ['Non-blocking thenCompose vs thenApply in Java CompletableFuture', 'https://stackoverflow.com/questions/1', ''],
    ];
    const five = pad(bingPage([...relevantAnswers, ...decoys, docs]), '</body>', 835);

    async function search(page: string | string[], direct: boolean, exclude_domains: string[], input: string | string[], max_results?: number) {
      const pages = Array.isArray(page) ? page : [page];
      const h = harness({ page: pages[0], pages });
      const bing = new BingEngine();
      const refused = async () => { throw new Error('403'); };
      const roster = vi.spyOn(general, 'getGeneralEngines').mockReturnValue([
        { engine: { name: 'bing', search: direct ? async () => bing.parseResults(pages[0]) : refused }, quality: 'medium' },
        { engine: { name: 'duckduckgo', search: refused }, quality: 'medium' },
        { engine: { name: 'brave', search: refused }, quality: 'medium' },
        { engine: new BingBrowserEngine(h.deps), lastResort: true, quality: 'medium' },
      ]);
      try {
        const out = await new CoreSearchProvider().search({
          query: input, category: 'general', include_engine_outcomes: true,
          max_results, exclude_domains, force_refresh: true, include_content: false,
        }, {} as SearchContext);
        if (!out.ok) throw new Error(out.error);
        const variants = Array.isArray(input) ? input.length : input === query || input === 'rust ownership' ? 1 : 2;
        expect(h.launched).toHaveLength(direct ? 0 : variants);
        return out.data;
      } finally {
        roster.mockRestore();
      }
    }

    const weather = bingPage([1, 2, 3].map(i => [
      '今日天气预报', `https://docs.rust-lang.org/rust-ownership/${i}`, '明天多云转晴，局部地区有大雨',
    ]));

    it.each([true, false])('rejects weather forecasts even when Rust URLs match the query (direct=%s)', async direct => {
      const data = await search(weather, direct, [], 'rust ownership');
      expect(data.results).toEqual([]);
    });

    it('keeps weather only with a non-Bing canonical contributor or an unmarked cache hit', () => {
      const row = new BingEngine().parseResults(weather)[0];
      const browser = markDispatch({ ...row, engine: 'bing_browser' }, true);
      const shared = { ...row, url: row.url + '#section' };
      for (const engine of ['bing', 'duckduckgo']) {
        const restore = scriptByUrl([browser, markDispatch({ ...shared, engine }, true)]);
        const fresh = restore({ ...row });
        expect(finalResults('rust ownership', [fresh])).toHaveLength(engine === 'bing' ? 0 : 1);
        expect(finalResults('rust ownership', [{ ...fresh }])).toHaveLength(1);
      }
    });

    it('filters weather on standalone browser searches but leaves raw rows for contributor checks', async () => {
      const browser = new BingBrowserEngine(harness({ page: weather }).deps);
      expect(await browser.search('rust ownership', { rawResults: true })).toHaveLength(3);
      expect(await browser.search('rust ownership')).toEqual([]);
      expect(await browser.search('天气')).toHaveLength(3);
    });

    async function titles(page: string, direct: boolean, excludedDomains: string[] = []) {
      return (await search(page, direct, excludedDomains, query)).results.map(r => r.title);
    }

    it('counts browser rows hidden before verification so the final log includes early drops', async () => {
      debug.mockClear();
      await search(weather, false, [], 'rust ownership');
      expect(debug.mock.calls.filter(([msg]) => msg === 'Bing script filter')).toEqual([
        ['Bing script filter', { dropped: 3 }],
      ]);
    });

    it('rejects generic Java links when the script filter removes both relevant answers', async () => {
      const forecast = '明天多云转晴，局部地区有大雨'.repeat(6);
      const answersWithForecasts = relevantAnswers.map(([title, url]): [string, string, string] =>
        [title, url, forecast]);
      const data = await search(bingPage([...answersWithForecasts, ...decoys, docs]), false, [], compound);
      expect(data.results).toEqual([]);
      expect(data).toMatchObject({ status: 'failed', reason: 'off_query' });
    });

    it('rejects the 835-byte page before fusion because excluded answers cannot validate generic links', async () => {
      const data = await search(five, false, excluded, compound);
      expect(data.results.map(r => r.title)).toEqual([]);
      expect(data).toMatchObject({ status: 'failed', reason: 'off_query' });
      expect(data.warning).toMatch(/browser.*query/i);
      expect(data.engine_outcomes).toContainEqual(expect.objectContaining({
        engine: 'bing_browser', ok: false, result_count: 0, error: expect.stringContaining('off_query'),
      }));
    });

    it('keeps both answers first when the rewrite can use the full 835-byte page', async () => {
      const data = await search(five, false, [], compound);
      expect(data.results.slice(0, 2).map(r => r.title)).toEqual(relevantAnswers.map(a => a[0]));
    });

    it('rejects the same 487-byte page when both caller phrasings lose their answers', async () => {
      const links = [...answers, ...decoys, docs].map(([title, url]) =>
        `<li class=b_algo><h2><a href=${new URL(url).origin}${url.includes("download") ? "/download" : ""}>${title}</a></h2>`);
      const page = pad(`<body>${links.join('')}</body>`, '</body>', 487);
      const data = await search(page, false, excluded, phrasings);
      expect(data.results.map(r => r.title)).toEqual([]);
      expect(data).toMatchObject({ status: 'failed', reason: 'off_query' });
    });

    const rustError = 'rust error[E0502] cannot borrow';

    it.each([{ domains: [] }, { domains: excluded }])(
      'cannot verify two repeated decoy URLs across phrasings (exclusions $domains)', async ({ domains }) => {
        const page = pad(twoLinks, '</body>', 487);
        const data = await search(page, false, domains, phrasings);
        expect(data.results).toEqual([]);
        expect(data).toMatchObject({ status: 'failed', reason: 'off_query' });
        expect(data.warning).toMatch(/browser.*verif/i);
      },
    );

    it.each([5, 2, 1])('rejects generic links that only form a full set after fusion before limiting to %i', async limit => {
      const pages = [decoys[1], docs].map(last =>
        pad(bingPage([decoys[0], last]), '</body>', 487));
      const data = await search(pages, false, excluded, phrasings, limit);
      expect(data.results).toEqual([]);
      expect(data).toMatchObject({ status: 'failed', reason: 'off_query' });
      expect(data.warning).toMatch(/browser.*query/i);
    });

    const catalogs = [[1, 2], [2, 3]].map(ids => bingPage(ids.map(i =>
      [`E0502 lighting catalog ${i}`, `https://lights.example/E0502/${i}`, 'Lighting fixtures'])));

    it('cannot use an automatic error-code rewrite to verify overlapping lighting catalogs', async () => {
      const data = await search(catalogs, false, [], rustError);
      expect(data.results).toEqual([]);
      expect(data).toMatchObject({ status: 'failed', reason: 'off_query' });
    });

    it('accepts a fused set when only the second caller phrasing matches', async () => {
      const data = await search(catalogs, false, [], [rustError, 'E0502']);
      expect(data.results).toHaveLength(3);
    });

    it.each([5, 2, 1])('keeps verified answers in order before limiting to %i', async limit => {
      const links: typeof answers = [1, 2, 3].map(i =>
        [`Rust ownership guide ${i}`, `https://guide${i}.example/rust-ownership`, 'Rust ownership']);
      const page = pad(bingPage(links), '</body>', 753);
      const rendered = limit === 5 ? page.replace('<body>', '<body>' + ' '.repeat(4_000_000)) : page;
      const data = await search(rendered, false, [], ['rust ownership', 'rust ownership guide'], limit);
      expect(data.results.map(r => r.url)).toEqual(links.slice(0, limit).map(a => a[1]));
    });

    it('keeps the direct answer but cannot verify a single browser survivor', async () => {
      const excludedDomains = ['stackoverflow.com', 'java.com'];
      expect(await titles(mixed, true, excludedDomains)).toEqual([answers[0][0]]);
      expect(await titles(mixed, false, excludedDomains)).toEqual([]);
    });

    it('rejects the mixed page when generic links survive normalization and dilute the answers', async () => {
      expect(await titles(mixed, true)).toEqual([]);
      expect(await titles(mixed, false)).toEqual([]);
    });

    it.each([2, 3])('does not promote %i generic links after excluding both answer domains', async count => {
      const page = count === 2 ? mixed : bingPage([...answers, ...decoys, ['Java Documentation', 'https://docs.oracle.com/en/java/', '']]);
      expect(await titles(page, false, excluded)).toEqual([]);
    });
  });

  const staticTwoLinks = pad(twoLinks.replaceAll('<div class="b_caption"><p></p></div>', ''), '</body>', 275);

  it('keeps the score floor when only Stack Overflow refused before the browser fallback', async () => {
    const h = harness({ page: staticTwoLinks });
    const search = vi.fn().mockRejectedValue(new Error('403'));
    const direct = vi.spyOn(code, 'getCodeEngines').mockReturnValue([
      { engine: { name: 'stackoverflow', search }, quality: 'high' },
    ]);
    const fallback = vi.spyOn(general, 'getGeneralEngines').mockReturnValue([
      { engine: new BingBrowserEngine(h.deps), lastResort: true, quality: 'medium' },
    ]);
    try {
      const out = await new CoreSearchProvider().search({
        query: 'java CompletableFuture thenCompose vs thenApply', category: 'code',
        search_engines: ['stackoverflow', 'bing_browser'], force_refresh: true, include_content: false,
      }, {} as SearchContext);
      expect(search).toHaveBeenCalled();
      expect(h.launched).toHaveLength(1);
      expect(out.ok && out.data.results).toEqual([]);
    } finally {
      direct.mockRestore();
      fallback.mockRestore();
    }
  });

  it.each([
    ['settled', { page: download, afterLoadPage: twoLinks }],
    ['static', { page: staticTwoLinks }],
  ] as const)('keeps the score floor because two links cannot establish relevance (%s)', async (_, cfg) => {
    await expectDecoyRejected(harness(cfg), 2, 'pool_collapsed');
  });

  async function expectDecoyRejected(h: Harness, maxResults = 1, reason = 'off_query') {
    const browser = new BingBrowserEngine(h.deps);
    const roster = vi.spyOn(general, 'getGeneralEngines').mockReturnValue([
      { engine: { name: 'bing', search: async () => { throw new Error('403'); } }, quality: 'medium' },
      { engine: { name: 'duckduckgo', search: async () => { throw new Error('403'); } }, quality: 'medium' },
      { engine: browser, lastResort: true, quality: 'medium' },
    ]);
    try {
      const out = await new CoreSearchProvider().search({
        query: 'java CompletableFuture thenCompose vs thenApply', category: 'general',
        max_results: maxResults, force_refresh: true, include_content: false,
      }, {} as SearchContext);
      expect(h.launched.length).toBeGreaterThan(0);
      expect(out.ok && out.data.results).toEqual([]);
      expect(out.ok && out.data.engine_pool?.reasons).toContain(reason);
    } finally {
      roster.mockRestore();
    }
  }

  const relevant = RUST_PAGE.replace('</ol>', '<li class="b_algo"><h2><a href="https://rust-lang.org/">Rust ownership</a></h2></li></ol>');

  describe('when a slow load leaves too little time to settle', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const slow = { version: 'Chrome/158.0.0.0', navDelayMs: 13_522 };

    it('lets #788 see the Java links that arrive 28 ms before the deadline', async () => {
      const h = harness({ ...slow, page: pad(download, '</body>', 639), afterLoadPage: java, afterLoadMs: 1_450 });
      await Promise.all([expectDecoyRejected(h), vi.advanceTimersByTimeAsync(15_001)]);
    });

    it('does not sleep through three relevant links visible 81 ms before the deadline', async () => {
      const h = harness({
        ...slow, navDelayMs: 13_298, page: pad(RUST_PAGE, '</body>', 753), afterLoadPage: relevant, afterLoadMs: 1_621,
      });
      const results = new BingBrowserEngine(h.deps).search('rust ownership');
      await Promise.all([expect(results).resolves.toHaveLength(3), vi.advanceTimersByTimeAsync(15_001)]);
    });

    it.each([download, RUST_PAGE])('times out instead of trusting an unsettled sparse page (#%#)', async page => {
      const h = harness({ ...slow, page });
      const results = new BingBrowserEngine(h.deps).search('rust ownership');
      await Promise.all([expect(results).rejects.toThrow(/timed out/), vi.advanceTimersByTimeAsync(15_001)]);
    });
  });

  it('keeps relevant links even when unrelated markup precedes every result', async () => {
    const h = harness({ page: pad(relevant, '<ol', 4_001_000) });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).resolves.toHaveLength(3);
  });

  // A pending optional read must leave enough of the lane budget to get the page.
  it.each(['navigation', 'read', 'override', 'rejection'] as const)(
    'keeps optional identity failures out of search results and errors (%s)', async identityFailure => {
      vi.useFakeTimers();
      try {
        const h = harness({ identityFailure, page: relevant });
        const started = Date.now();
        const result = new BingBrowserEngine(h.deps).search('rust ownership').then(rows => {
          expect(rows.map(r => r.url)).toContain('https://doc.rust-lang.org/book/');
          expect(Date.now() - started).toBeLessThan(3_000);
        });
        await Promise.all([expect(result).resolves.toBeUndefined(), vi.advanceTimersByTimeAsync(16_000)]);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('waits for a complete document before starting the sparse-page timer', async () => {
    const h = harness({ partialPage: download, page: relevant });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).resolves.toHaveLength(3);
  });

  it('waits for later answers before trusting a loaded page with just one link', async () => {
    const h = harness({ page: download, afterLoadPage: relevant, afterLoadMs: 1_450 });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).resolves.toHaveLength(3);
  });

  it('waits past a result page on a lookalike host', async () => {
    const h = harness({ firstResultHost: 'notbing.com' });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).resolves.toHaveLength(2);
  });

  // From datacenter addresses Bing answers Edge and refuses Chrome, so Edge
  // goes first wherever it is installed.
  it('searches Bing through the installed Edge when there is one', async () => {
    const h = harness();
    const results = await new BingBrowserEngine(h.deps).search('rust ownership', { maxResults: 10 });
    expect(h.launched.map((l) => l.browser)).toEqual(['edge']);
    expect(results.map((r) => r.url)).toEqual(['https://doc.rust-lang.org/book/', 'https://example.com/rust-ownership']);
    expect(results.every((r) => r.engine === 'bing_browser')).toBe(true);
  });

  // Edge aborts under the sandbox on some Linux images. It is never retried
  // without the sandbox: the lane moves on to Chrome.
  it('falls back to Chrome when Edge cannot start, and never turns the sandbox off', async () => {
    const h = harness({ edgeStarts: false });
    const results = await new BingBrowserEngine(h.deps).search('rust ownership');
    expect(h.launched.map((l) => l.browser)).toEqual(['edge', 'chrome']);
    expect(results).toHaveLength(2);
    for (const l of h.launched) {
      expect(l.opts.args?.some((a) => /sandbox/i.test(a))).toBe(false);
    }
  });

  it('uses Chrome when Edge is not installed', async () => {
    const h = harness({ edge: null });
    await new BingBrowserEngine(h.deps).search('rust ownership');
    expect(h.launched.map((l) => l.browser)).toEqual(['chrome']);
  });

  // No browser is downloaded for the lane; a machine without one gets a reason.
  it('fails with a clear reason, starting nothing, when no browser is installed', async () => {
    const h = harness({ edge: null, chrome: null });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).rejects.toThrow(
      /^(?!.*browser lane).*no installed Edge or Chrome/i,
    );
    expect(h.launched).toEqual([]);
  });

  it.each(['WebSocket connection closed', 'CDP connection closed'])(
    'explains a lost browser connection without exposing transport details (%s)', async (message) => {
      const h = harness();
      h.deps.connect = async () => ({
        send: async () => { throw new Error(message); },
        close: async () => {},
      });
      await expect(new BingBrowserEngine(h.deps).search('rust ownership')).rejects.toThrow(
        /^Browser search lost its connection$/,
      );
    },
  );

  it('reports why neither browser started', async () => {
    const h = harness({ edge: '/edge', chrome: null, edgeStarts: false });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).rejects.toThrow(/SIGABRT/);
  });

  // Measured: the direct search address is as good as typing into the home
  // page and about 4 s faster.
  it('opens the search address directly, with the measured parameters', async () => {
    const h = harness();
    await new BingBrowserEngine(h.deps).search('rust ownership', { country: 'DE' });
    const navs = h.sent.filter((s) => s.method === 'Page.navigate').map((s) => String(s.params?.url));
    const search = navs.find((u) => u.startsWith('https://www.bing.com/'));
    expect(search).toBeDefined();
    const u = new URL(search!);
    expect(u.pathname).toBe('/search');
    expect(u.searchParams.get('q')).toBe('rust ownership');
    expect(u.searchParams.get('setlang')).toBe('en');
    expect(u.searchParams.get('form')).toBe('QBRE');
    expect(u.searchParams.get('cc')).toBe('de');
    expect(h.sent.some((s) => s.method.startsWith('Input.'))).toBe(false);
  });

  // Headless reports "HeadlessChrome" in its browser name and an 800x600
  // screen. The name is fixed without blanking the browser's own client
  // hints, which a bare name override would do.
  it('presents the browser name without the headless marker, keeping its own client hints', async () => {
    const h = harness();
    await new BingBrowserEngine(h.deps).search('rust ownership');
    const override = h.sent.find((s) => s.method === 'Network.setUserAgentOverride');
    expect(override).toBeDefined();
    const ua = String(override!.params?.userAgent);
    expect(ua).not.toMatch(/Headless/);
    expect(ua).toContain('Chrome/158.0.0.0');
    expect(ua).toContain('Edg/158.0.0.0');
    const meta = override!.params?.userAgentMetadata as { brands: unknown; fullVersion: string; platform: string };
    expect(meta).toHaveProperty('fullVersionList', HINTS.fullVersionList);
    expect(meta.brands).toEqual(HINTS.brands);
    expect(meta.fullVersion).toBe('158.0.4370.33');
    expect(meta.platform).toBe('Windows');
    // The override is in place before Bing is asked.
    const overrideAt = h.sent.indexOf(override!);
    const bingAt = h.sent.findIndex((s) => s.method === 'Page.navigate' && String(s.params?.url).includes('bing.com'));
    expect(overrideAt).toBeLessThan(bingAt);
    const args = h.launched[0].opts.args ?? [];
    const screen = args.find((a) => a.startsWith('--screen-info='));
    expect(screen).toBeDefined();
    expect(screen).not.toContain('800x600');
    expect(args).toContain('--disable-blink-features=AutomationControlled');
    // A q-value in the list itself would show in navigator.languages.
    expect(args.find((x) => x.startsWith('--accept-lang='))).not.toContain(';q=');
  });

  // Until the search page commits, the tab still shows the version page,
  // fully loaded and with no results. That must not be read as Bing's answer.
  it('waits for the search page to replace the previous one', async () => {
    const h = harness({ commitAfterPolls: 8 });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).resolves.toHaveLength(2);
  });

  it('gives a loaded page a moment for its results to show', async () => {
    const h = harness({ resultsAfterPolls: 2 });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).resolves.toHaveLength(2);
  });

  // A name-only override would blank the client hints, a worse tell than the
  // headless name, so without readable hints the name is left as it is.
  it('keeps the headless name when the client hints cannot be read', async () => {
    const h = harness({ hintsReadable: false });
    const t0 = Date.now();
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).resolves.toHaveLength(2);
    expect(h.sent.some((s) => s.method === 'Network.setUserAgentOverride')).toBe(false);
    // It does not spend the search's time budget waiting for them.
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it('leaves a browser that is not headless-marked alone', async () => {
    const h = harness({ version: HEADLESS_UA.replace('HeadlessChrome', 'Chrome') });
    await new BingBrowserEngine(h.deps).search('rust ownership');
    expect(h.sent.some((s) => s.method === 'Network.setUserAgentOverride')).toBe(false);
  });

  it.each([
    ['browser lane: could not connect to the browser', 'Browser search could not connect to the browser.'],
    ['browser lane: navigation failed: net::ERR_NAME_NOT_RESOLVED', 'Browser search could not find the address for Bing.'],
    ['browser lane: navigation failed: net::ERR_FAILED', 'Browser search could not load Bing.'],
    ['browser lane: the installed browser could not start (Edge: exited during start (code null, signal SIGABRT); Chrome: timed out after 8000 ms waiting for the debugging port)', 'Browser search could not start an installed browser.'],
    ['browser lane: timed out waiting to start a browser', 'Browser search timed out before the browser could start.'],
    ['browser lane: timed out waiting for the browser', 'Browser search timed out waiting for the browser to respond.'],
    ['browser lane: timed out waiting for the result page', 'Browser search timed out waiting for results.'],
    ['browser lane: the configured proxy cannot be applied to the browser', 'Browser search could not use the configured proxy.'],
    ['Bing showed the browser lane a challenge', 'Bing asked the browser to complete a verification check.'],
    ['off_query: 3 results share too little with the query', 'Browser search found no results it could verify for your query.'],
    ['Browser search lost its connection', 'Browser search lost its connection.'],
    ['Browser search found no installed Edge or Chrome. No browser was downloaded.', 'Browser search found no installed Edge or Chrome. No browser was downloaded.'],
    ['ECONNRESET', 'Browser search could not complete the search.'],
  ])('explains browser failures without exposing technical details (%s)', (error, message) => {
    const warnings = buildEngineWarnings([{ name: 'bing_browser', outcome: 'error', error,
      result_count: 0, dedup_kept: 0, latency_ms: 1 }]);
    expect(warnings[0].message).toBe(message);
  });

  it('closes the browser when it cannot connect to it', async () => {
    const h = harness({ connects: false });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).rejects.toThrow(/connect/);
    expect(h.browsers).toHaveLength(1);
    expect(h.browsers[0].closed).toBe(true);
  });

  it('closes the browser after a search', async () => {
    const h = harness();
    await new BingBrowserEngine(h.deps).search('rust ownership');
    expect(h.browsers.every((b) => b.closed)).toBe(true);
  });

  // A challenge rests the lane rather than being read as "no results".
  it('reports a challenge page as a challenge', async () => {
    const h = harness({
      page: '<html><body><div class="g-recaptcha" data-sitekey="x"></div>please verify you are a human</body></html>',
    });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).rejects.toBeInstanceOf(EngineChallengeError);
    expect(h.browsers.every((b) => b.closed)).toBe(true);
  });

  it('reports a challenge page as a challenge even when it mentions the result class', async () => {
    const h = harness({
      page: '<html><head><style>.b_algo{margin:0}</style></head><body><div class="g-recaptcha"></div>please verify you are a human</body></html>',
    });
    await expect(new BingBrowserEngine(h.deps).search('rust ownership')).rejects.toBeInstanceOf(EngineChallengeError);
  });

  // The pool stops waiting at its own deadline; a search still queued then
  // must not start a browser nobody will read.
  it('does not start a browser after the pool has stopped waiting', async () => {
    const h = harness({ navDelayMs: 200 });
    const engine = new BingBrowserEngine(h.deps);
    const first = engine.search('rust ownership');
    const late = engine.search('rust ownership', { deadlineAt: Date.now() + 100 });
    await first;
    await expect(late).rejects.toThrow(/timed out/);
    expect(h.browsers).toHaveLength(1);
  });

  it('returns no results for a result page with none', async () => {
    const h = harness({ page: '<html><body><ol id="b_results"></ol></body></html>' });
    await expect(new BingBrowserEngine(h.deps).search('qwxzzv')).resolves.toEqual([]);
  });

  // Each browser costs hundreds of MB: several failing searches at once
  // (a research fan-out) must not start one browser each.
  it('runs one browser at a time', async () => {
    const h = harness({ navDelayMs: 30 });
    const engine = new BingBrowserEngine(h.deps);
    await Promise.all([engine.search('rust ownership'), engine.search('rust ownership'), engine.search('rust ownership')]);
    expect(h.browsers).toHaveLength(3);
    expect(h.maxOpen()).toBe(1);
  });

  // The browser egresses the same way every other request does; a proxy
  // that cannot be applied to it means no browser search, not a direct one.
  it('refuses to search around a proxy it cannot apply', async () => {
    const saved = { use: process.env.USE_PROXY, url: process.env.PROXY_URL };
    process.env.USE_PROXY = 'true';
    process.env.PROXY_URL = 'http://[proxy.local:8080';
    resetConfig();
    try {
      const h = harness();
      await expect(new BingBrowserEngine(h.deps).search('rust ownership')).rejects.toThrow(/proxy/);
      expect(h.launched).toEqual([]);
    } finally {
      for (const [k, v] of [['USE_PROXY', saved.use], ['PROXY_URL', saved.url]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetConfig();
    }
  });

  it('starts the browser through the proxy, credentials included, when one is set', async () => {
    const saved = { use: process.env.USE_PROXY, url: process.env.PROXY_URL };
    process.env.USE_PROXY = 'true';
    const operator = await operatorProxy();
    const withAuth = new URL(operator.url);
    withAuth.username = 'alice';
    withAuth.password = 's3cret';
    process.env.PROXY_URL = withAuth.toString();
    resetConfig();
    try {
      const h = harness();
      await new BingBrowserEngine(h.deps).search('rust ownership');
      expect(h.launched[0].opts.args.join(' ')).not.toContain('s3cret');
      await getThrough(launchedBehind(h), 'http://93.184.216.34/');
      expect(operator.requests).toEqual([{ url: 'http://93.184.216.34/', auth: `Basic ${Buffer.from('alice:s3cret').toString('base64')}` }]);
    } finally {
      await closeEgressProxies();
      await closeOperatorProxies();
      for (const [k, v] of [['USE_PROXY', saved.use], ['PROXY_URL', saved.url]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetConfig();
    }
  });

  it('starts the browser through HTTPS_PROXY, credentials included, when PROXY_URL is not set', async () => {
    const names = ['USE_PROXY', 'PROXY_URL', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'];
    const saved = names.map((k) => [k, process.env[k]] as const);
    for (const k of names) delete process.env[k];
    // Bing is https, so the browser tunnels: the operator's proxy takes a CONNECT.
    const tunnels: { url?: string; auth?: string }[] = [];
    const operator = createServer();
    operator.on('connect', (req, socket) => {
      tunnels.push({ url: req.url, auth: req.headers['proxy-authorization'] });
      socket.end('HTTP/1.1 200 Connection Established\r\n\r\n');
    });
    await new Promise<void>((r) => operator.listen(0, '127.0.0.1', r));
    process.env.HTTPS_PROXY = `http://alice:s3cret@127.0.0.1:${(operator.address() as AddressInfo).port}`;
    resetConfig();
    installProxyDispatcher();
    try {
      const h = harness();
      await new BingBrowserEngine(h.deps).search('rust ownership');
      expect(h.launched[0].opts.args.join(' ')).not.toContain('s3cret');
      const { hostname, port } = new URL(launchedBehind(h));
      const status = await new Promise<number>((resolve, reject) => {
        request({ host: hostname, port, method: 'CONNECT', path: '93.184.216.34:443', agent: false })
          .on('connect', (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); })
          .on('error', reject)
          .end();
      });
      expect(status).toBe(200);
      expect(tunnels).toEqual([{ url: '93.184.216.34:443', auth: `Basic ${Buffer.from('alice:s3cret').toString('base64')}` }]);
    } finally {
      resetProxyDispatcher();
      await closeEgressProxies();
      operator.closeAllConnections();
      await new Promise((r) => operator.close(r));
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetConfig();
    }
  });

  // A browser that stops answering must not hold the one-at-a-time lane, or
  // every later search would wait behind it with that browser still running.
  it('gives up on a browser that stops answering, and the next search runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const h = harness();
      let hang = true;
      const hung: BrowserLaneDeps = {
        ...h.deps,
        connect: async (url, signal) => {
          if (!hang) return h.deps.connect(url, signal);
          hang = false;
          return { close: () => new Promise(() => {}), send: () => new Promise(() => {}) };
        },
      };
      const engine = new BingBrowserEngine(hung);
      const first = expect(engine.search('rust ownership')).rejects.toThrow(/timed out/);
      await vi.advanceTimersByTimeAsync(16_000);
      await first;
      expect(h.browsers[0].closed).toBe(true);
      await expect(engine.search('rust ownership')).resolves.toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up within its time budget when the page never loads', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const h = harness();
      const slow: BrowserLaneDeps = {
        ...h.deps,
        connect: async () => ({
          close: async () => {},
          send: async (method) => {
            if (method === 'Browser.getVersion') return { userAgent: 'Chrome/158.0.0.0' };
            if (method === 'Page.navigate') return { frameId: 'F' };
            if (method === 'Runtime.evaluate') throw new Error('Execution context was destroyed');
            if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'F' } } };
            return { executionContextId: 1 };
          },
        }),
      };
      const p = new BingBrowserEngine(slow).search('rust ownership');
      const settled = expect(p).rejects.toThrow(/timed out/);
      await vi.advanceTimersByTimeAsync(20_000);
      await settled;
      expect(h.browsers.every((b) => b.closed)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// A server stop waits only a few seconds for calls in flight before it closes
// the database and exits. A lane search must end at once on a stop, close its
// browser, and start no other: the lane can otherwise run 15 s and outlive it.
describe('the browser lane during a server stop', () => {
  beforeEach(() => _resetShutdownForTest());
  afterEach(() => _resetShutdownForTest());

  function neverLoads(h: Harness): BrowserLaneDeps {
    return {
      ...h.deps,
      connect: async () => ({
        close: async () => {},
        send: async (method) => {
          if (method === 'Browser.getVersion') return { userAgent: 'Chrome/158.0.0.0' };
          if (method === 'Page.navigate') return { frameId: 'F' };
          if (method === 'Runtime.evaluate') throw new Error('Execution context was destroyed');
          if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'F' } } };
          return { executionContextId: 1 };
        },
      }),
    };
  }

  it('ends a search in flight and closes its browser', async () => {
    const h = harness();
    const p = new BingBrowserEngine(neverLoads(h)).search('rust ownership');
    const settled = p.then(() => 'resolved', (err: unknown) => err);
    await new Promise((r) => setTimeout(r, 400));
    expect(h.browsers).toHaveLength(1);
    const stopAt = Date.now();
    beginShutdown();
    const err = await settled;
    expect(Date.now() - stopAt).toBeLessThan(1_000);
    expect((err as Error).name).toBe('AbortError');
    expect(h.browsers[0].closed).toBe(true);
  });

  it('starts no browser for a search waiting behind the one in flight', async () => {
    const h = harness();
    const engine = new BingBrowserEngine(neverLoads(h));
    const first = engine.search('rust ownership').catch((e: unknown) => e);
    const queued = engine.search('rust borrowing').catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 400));
    beginShutdown();
    await first;
    expect((await queued as Error).name).toBe('AbortError');
    expect(h.browsers).toHaveLength(1);
  });

  // A browser start ends only when its signal fires, as the real launcher's does.
  it('cancels a browser start in progress and tries no other browser', async () => {
    const h = harness();
    const launches: string[] = [];
    const deps: BrowserLaneDeps = {
      ...h.deps,
      launch: (opts, locate) =>
        new Promise((resolve) => {
          void locate().then((path) => launches.push(String(path)));
          opts.signal?.addEventListener('abort', () =>
            resolve({ ok: false, reason: 'launch-failed', detail: 'aborted during start' }),
          );
        }),
    };
    const settled = new BingBrowserEngine(deps).search('rust ownership').catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 100));
    const stopAt = Date.now();
    beginShutdown();
    expect((await settled as Error).name).toBe('AbortError');
    expect(Date.now() - stopAt).toBeLessThan(1_000);
    expect(launches).toEqual(['/opt/microsoft/msedge/msedge']);
  });

  // A start cancelled by a stop says nothing about the browser.
  it('does not remember a start cancelled by the stop as a failed browser', async () => {
    const h = harness();
    const launches: string[] = [];
    let first = true;
    const deps: BrowserLaneDeps = {
      ...h.deps,
      launch: (opts, locate) => {
        void locate().then((path) => launches.push(String(path)));
        if (!first) return h.deps.launch(opts, locate);
        first = false;
        return new Promise((resolve) => {
          opts.signal?.addEventListener('abort', () =>
            resolve({ ok: false, reason: 'launch-failed', detail: 'aborted during start', cause: 'aborted' }),
          );
        });
      },
    };
    const engine = new BingBrowserEngine(deps);
    const settled = engine.search('rust ownership').catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 100));
    beginShutdown();
    await settled;
    _resetShutdownForTest();
    await engine.search('rust borrowing');
    expect(launches).toEqual(['/opt/microsoft/msedge/msedge', '/opt/microsoft/msedge/msedge']);
  });
});

// On some Linux machines the installed browsers abort at every start. Each
// attempt costs about 15 s, so the lane must not pay it again on every search.
describe('the browser lane remembers browsers that could not start', () => {
  function failing(fail: (name: string, opts: LaunchOptions) => Promise<LaunchResult> | null, h = harness()) {
    const launched: string[] = [];
    const deps: BrowserLaneDeps = {
      ...h.deps,
      launch: async (opts, locate) => {
        const path = await locate();
        if (!path) return h.deps.launch(opts, locate);
        const name = path === '/opt/microsoft/msedge/msedge' ? 'edge' : 'chrome';
        launched.push(name);
        return (await fail(name, opts)) ?? h.deps.launch(opts, locate);
      },
    };
    return { deps, launched };
  }
  // As measured on CI: Edge aborts under the sandbox; Chrome's debugging port never opens in the full start time.
  const abort = (name: string): LaunchResult =>
    name === 'edge'
      ? { ok: false, reason: 'launch-failed', detail: 'Edge exited during start (code null, signal SIGABRT)', cause: 'exited', facts: { exitCode: null, signal: 'SIGABRT' } }
      : { ok: false, reason: 'launch-failed', detail: 'timed out after 8000 ms waiting for the debugging port', cause: 'timeout' };
  const slow = (opts: LaunchOptions): LaunchResult => ({
    ok: false, reason: 'launch-failed', detail: `timed out after ${opts.timeoutMs} ms waiting for the debugging port`, cause: 'timeout',
  });

  it('stops launching once Edge has crashed and Chrome has timed out twice, then fails at once', async () => {
    const { deps, launched } = failing(async (name) => abort(name));
    const engine = new BingBrowserEngine(deps);
    await expect(engine.search('rust ownership')).rejects.toThrow(/could not start/);
    await expect(engine.search('rust borrowing')).rejects.toThrow(/could not start/);
    expect(launched).toEqual(['edge', 'chrome', 'chrome']);

    const t0 = Date.now();
    const err = await engine.search('rust lifetimes').catch((e: unknown) => e as Error);
    expect(Date.now() - t0).toBeLessThan(100);
    expect(launched).toEqual(['edge', 'chrome', 'chrome']);
    expect(err.message).toMatch(/installed browser could not start/);
    expect(err.message).toMatch(/SIGABRT/);
    expect(err.message).toMatch(/debugging port/);
  });

  it('goes straight to Chrome after Edge crashed during start once', async () => {
    const { deps, launched } = failing(async (name) => (name === 'edge' ? abort(name) : null));
    const engine = new BingBrowserEngine(deps);
    await engine.search('rust ownership');
    await engine.search('rust borrowing');
    await engine.search('rust lifetimes');
    expect(launched).toEqual(['edge', 'chrome', 'chrome', 'chrome']);
  });

  // Review probe: a cold disk makes one start take the full time, and the next starts are normal. One slow start
  // must not take the browser away for half an hour: the second search answers, as it does without the ledger.
  it('answers the next search after a single slow start, as the lane did before it kept a ledger', async () => {
    const { deps, launched } = failing(async (_name, opts) => (launched.length === 1 ? slow(opts) : null), harness({ chrome: null }));
    const engine = new BingBrowserEngine(deps);
    await expect(engine.search('rust ownership')).rejects.toThrow(/could not start/);
    const second = await engine.search('rust borrowing');

    const baseline = await new BingBrowserEngine(harness({ chrome: null }).deps).search('rust borrowing');
    expect(second).toEqual(baseline);
    expect(launched).toEqual(['edge', 'edge']);
    expect(restRemainingMs('bing_browser-edge')).toBe(0);
  });

  // The count lives in the ledger, so two slow starts in two processes rest the browser too.
  it('rests a browser after its second full-length port timeout in a row, across processes', async () => {
    const edgeOnly = () => failing(async (_name, opts) => slow(opts), harness({ chrome: null }));
    const first = edgeOnly();
    await new BingBrowserEngine(first.deps).search('rust ownership').catch(() => {});
    expect(restRemainingMs('bing_browser-edge')).toBe(0);
    const second = edgeOnly();
    await new BingBrowserEngine(second.deps).search('rust borrowing').catch(() => {});
    expect(restRemainingMs('bing_browser-edge')).toBeGreaterThan(29 * 60_000);
    const third = edgeOnly();
    await new BingBrowserEngine(third.deps).search('rust lifetimes').catch(() => {});
    expect(third.launched).toEqual([]);
  });

  it('forgets a slow start once the browser starts normally', async () => {
    const pattern = [true, false, true, false];
    const { deps, launched } = failing(async (_name, opts) => (pattern[launched.length - 1] ? slow(opts) : null), harness({ chrome: null }));
    const engine = new BingBrowserEngine(deps);
    for (const q of ['a1', 'a2', 'a3', 'a4']) await engine.search(`rust ${q}`).catch(() => {});
    expect(launched).toEqual(['edge', 'edge', 'edge', 'edge']);
    expect(restRemainingMs('bing_browser-edge')).toBe(0);
  });

  // A start the search's own deadline cut short says nothing about the browser.
  it('tries a browser again after its start was cut by the deadline', async () => {
    const { deps, launched } = failing((_name, opts) =>
      launched.length > 1
        ? null
        : new Promise((resolve) => {
            setTimeout(() => resolve(slow(opts)), opts.timeoutMs);
            opts.signal?.addEventListener('abort', () =>
              resolve({ ok: false, reason: 'launch-failed', detail: 'aborted during start', cause: 'aborted' }),
            );
          }),
    );
    const engine = new BingBrowserEngine(deps);
    await expect(engine.search('rust ownership', { deadlineAt: Date.now() + 3_200 })).rejects.toThrow();
    expect(launched).toEqual(['edge']);
    const results = await engine.search('rust borrowing');
    expect(launched).toEqual(['edge', 'edge']);
    expect(results).toHaveLength(2);
    expect(readEngineRecord('bing_browser-edge')).toBeUndefined();
  });

  // Each search may run in a fresh process (a CLI call, a new MCP server), so
  // the failure and its reason are kept in the engine health ledger.
  it('skips a browser that crashed during start in an earlier process, and says why', async () => {
    const first = failing(async (name) => abort(name), harness({ chrome: null }));
    await new BingBrowserEngine(first.deps).search('rust ownership').catch(() => {});
    const later = failing(async (name) => abort(name), harness({ chrome: null }));
    const t0 = Date.now();
    const err = await new BingBrowserEngine(later.deps).search('rust borrowing').catch((e: unknown) => e as Error);
    expect(Date.now() - t0).toBeLessThan(100);
    expect(later.launched).toEqual([]);
    expect(err.message).toMatch(/installed browser could not start \(Edge: Edge exited during start \(code none, signal SIGABRT\); next try in 30 min/);
  });

  // The ledger is shared and shown by doctor, and the reason reaches the caller: a start error naming the browser's
  // location must carry no part of it, a user name with a space or a share name included.
  it.each([
    'C:\\Users\\Jane Doe\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/home/jane doe/.local/opt/msedge/msedge',
    '\\\\share\\tools\\msedge.exe',
  ])('keeps no part of the browser location in the record or the reason (%s)', async (path) => {
    const { deps } = failing(async () => ({
      ok: false, reason: 'launch-failed', detail: `Edge could not be started: Error: spawn ${path} EACCES`, cause: 'error', facts: { errorCode: 'EACCES' },
    }), harness({ chrome: null }));
    const err = await new BingBrowserEngine(deps).search('rust ownership').catch((e: unknown) => e as Error);
    const later = await new BingBrowserEngine(deps).search('rust borrowing').catch((e: unknown) => e as Error);
    const detail = readEngineRecord('bing_browser-edge')?.detail ?? '';
    expect(detail).toBe('Edge could not be run (EACCES)');
    for (const text of [detail, err.message, later.message]) {
      for (const piece of ['Jane', 'Doe', 'jane', 'doe', 'Users', 'Program', 'x86', 'home', 'share', 'tools', 'AppData', '.exe', '\\', '/']) {
        expect(text).not.toContain(piece);
      }
    }
    expect(restRemainingMs('bing_browser-edge')).toBeGreaterThan(29 * 60_000);
  });

  it('gives no system error code it cannot vouch for', async () => {
    const { deps } = failing(async () => ({
      ok: false, reason: 'launch-failed', detail: 'Edge could not be started: odd', cause: 'error', facts: { errorCode: 'C:\\Users\\Jane Doe' },
    }), harness({ chrome: null }));
    await new BingBrowserEngine(deps).search('rust ownership').catch(() => {});
    expect(readEngineRecord('bing_browser-edge')?.detail).toBe('Edge could not be run (unknown error)');
  });

  it('tries a failed browser again after thirty minutes', async () => {
    const realNow = Date.now.bind(Date);
    let skipped = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skipped);
    const { deps, launched } = failing(async (name) => (name === 'edge' ? abort(name) : null));
    const engine = new BingBrowserEngine(deps);
    try {
      await engine.search('rust ownership');
      skipped += 29 * 60_000;
      await engine.search('rust borrowing');
      skipped += 61_000;
      await engine.search('rust lifetimes');
    } finally {
      clock.mockRestore();
    }
    expect(launched).toEqual(['edge', 'chrome', 'chrome', 'edge', 'chrome']);
  });
});

describe('the browser lane in the engine roster', () => {
  it('is in the general roster as a last resort only', () => {
    _resetGeneralEnginesForTest();
    const lanes = getGeneralEngines().filter((e) => e.lastResort === true);
    expect(lanes.map((e) => e.engine.name)).toEqual(['bing_browser']);
    expect(lanes[0].optIn).not.toBe(true);
  });

  // The reason a user sees must stay "no browser", not turn into a rest
  // after a few searches.
  it('reports a missing browser on every search and is not rested for it', async () => {
    const h = harness({ edge: null, chrome: null });
    const lane = createBrowserLane(h.deps);
    for (let i = 0; i < 4; i++) {
      await expect(lane.search('rust ownership')).rejects.toThrow(/no installed Edge or Chrome/);
    }
    expect(restRemainingMs('bing_browser')).toBe(0);
    expect(h.launched).toEqual([]);
  });

  it('is rested when the browser keeps failing to start', async () => {
    const h = harness({ edge: '/edge', chrome: null, edgeStarts: false });
    const lane = createBrowserLane(h.deps);
    for (let i = 0; i < 4; i++) await lane.search('rust ownership').catch(() => {});
    expect(restRemainingMs('bing_browser')).toBeGreaterThan(0);
  });
});
