import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const fixtures = vi.hoisted(() => ({ links: [] as string[], entries: [] as { url: string; contentHash: string }[] }));
vi.mock('../../src/providers/embed-provider.js', () => ({ getEmbedProvider: async () => ({ embed: async (texts: string[]) => texts.map(() => new Float32Array([1, 0])) }) }));
vi.mock('../../src/embedding/embed.js', () => ({ getEmbeddingService: () => ({ isAvailable: () => false }) }));
vi.mock('../../src/cache/store.js', async (original) => ({ ...await original<typeof import('../../src/cache/store.js')>(), searchCacheFiltered: () => fixtures.entries, getCachedContent: () => null, cacheContent: () => {} }));
vi.mock('../../src/crawl/dedup.js', async (original) => ({ ...await original<typeof import('../../src/crawl/dedup.js')>(), deduplicatePages: (pages: { url: string; markdown: string }[]) => pages }));
vi.mock('node:dns', () => ({
  lookup: (host: string, _options: unknown, cb: (err: null, addresses: { address: string; family: number }[]) => void) =>
    cb(null, [{ address: host === 'public.test' ? '93.184.216.34' : '127.0.0.1', family: 4 }]),
}));
vi.mock('../../src/fetch/pinned-dispatcher.js', async (original) => {
  const real = await original<typeof import('../../src/fetch/pinned-dispatcher.js')>();
  return { ...real, createPinnedAgent: (host: string, addresses: { address: string; family: number }[]) =>
    real.createPinnedAgent(host, host === 'public.test' ? [{ address: '127.0.0.1', family: 4 }] : addresses) };
});
vi.mock('../../src/providers/extract-provider.js', () => ({ getExtractProvider: async () => ({
  extract: async (html: string) => ({ title: 'Page', markdown: html, metadata: {}, links: fixtures.links, images: [] }),
}) }));
import { httpFetch } from '../../src/fetch/http-client.js';
import { SmartRouter } from '../../src/fetch/router.js';
import { handleCrawl } from '../../src/tools/crawl.js';
import { executeAgentPlan } from '../../src/agent/executor.js';
import { planExecution } from '../../src/agent/planner.js';
import { fetchContentForResults } from '../../src/search/content-fetch.js';
import { crawlRank } from '../../src/search/find-similar/crawl-rank.js';
import { handleCache } from '../../src/tools/cache.js';
import { runResearchPipeline } from '../../src/research/pipeline.js';
import { resetConfig } from '../../src/config.js';
const FULL_HTML = `<html><body><p>${'Useful page content for local testing. '.repeat(40)}</p></body></html>`;
const servers: Server[] = [];
async function serve(handler: RequestListener): Promise<string> {
  const server = createServer(handler); servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
beforeEach(() => { fixtures.links = []; fixtures.entries = []; vi.stubEnv('CRAWL_DELAY_MS', '0'); resetConfig(); });
afterEach(async () => {
  vi.unstubAllEnvs(); resetConfig();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); })));
});
const router = () => new SmartRouter({ httpClient: { fetch: httpFetch } });
it('agent treats a planned URL as discovered unless the caller supplied it', async () => {
  let hits = 0;
  const url = await serve((_req, res) => { hits++; res.end(FULL_HTML); });
  const result = await executeAgentPlan({ searches: [], urls: [url], notes: '', samplingUsed: true }, [], router(), {
    maxPages: 1, deadlineMs: Date.now() + 1000,
  });
  expect(result.sources[0].fetched).toBe(false);
  expect(hits).toBe(0);
});
it('agent preserves caller ownership for a prompt URL', async () => {
  let hits = 0;
  const url = await serve((_req, res) => { hits++; res.end(FULL_HTML); });
  const prompt = `Read ${url}`;
  const plan = await planExecution(prompt);
  const result = await executeAgentPlan(plan, [], router(), { maxPages: 1, deadlineMs: Date.now() + 1000 }, prompt);
  expect(result.sources[0].fetched).toBe(true);
  expect(hits).toBe(1);
});
for (const strategy of ['map', 'sitemap', 'auto'] as const) {
  it(`${strategy} skips a local Sitemap directive from a public seed`, async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end('<urlset/>'); });
    const seed = await serve((req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(req.url === '/robots.txt' ? `Sitemap: ${local}/sitemap.xml` : '<html><p>Seed page</p></html>');
    });
    const result = await handleCrawl({ url: seed.replace('127.0.0.1', 'public.test'), strategy, max_pages: 2 }, router());
    expect(result.error).toBeUndefined();
    expect(hits).toBe(0);
  });
  it(`${strategy} follows a sitemap index when the seed is on this machine`, async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end('<urlset/>'); });
    let seed = '';
    seed = await serve((req, res) => {
      if (req.url === '/robots.txt') res.end(`Sitemap: ${seed}/sitemap.xml`);
      else if (req.url === '/sitemap.xml') res.end(`<sitemapindex><sitemap><loc>${local}/leaf.xml</loc></sitemap></sitemapindex>`);
      else res.end('<html><p>Seed</p></html>');
    });
    const result = await handleCrawl({ url: seed, strategy, max_pages: 2 }, router());
    expect(result.error).toBeUndefined();
    expect(hits).toBeGreaterThan(0);
  });
}

it('search content skips a result on this machine', async () => {
  let hits = 0;
  const url = await serve((_req, res) => { hits++; res.end(FULL_HTML); });
  const results = [{ url, title: 'Page', snippet: 'Result content', relevance_score: 1 }];
  await fetchContentForResults(results, router(), { contentMaxChars: 1000, maxTotalChars: 1000, fetchTimeoutMs: 1000, totalDeadline: Date.now() + 2000, forceRefresh: false });
  expect(hits).toBe(0);
});
it('cache refresh rereads a page the user cached from this machine, but not one a public page leads to', async () => {
  let hits = 0;
  const local = await serve((_req, res) => { hits++; res.end(FULL_HTML); });
  const mover = await serve((_req, res) => { res.writeHead(302, { location: local }); res.end(); });
  fixtures.entries = [{ url: local, contentHash: 'stored' }];
  const own = await handleCache({ check_changes: true }, router());
  expect(own.changes?.[0].error).toBeUndefined();
  expect(hits).toBe(1);
  fixtures.entries = [{ url: mover.replace('127.0.0.1', 'public.test'), contentHash: 'stored' }];
  const moved = await handleCache({ check_changes: true }, router());
  expect(moved.changes?.[0].error).toMatch(/loopback|private/);
  expect(hits).toBe(1);
});
it('find_similar skips a discovered link on this machine', async () => {
  let hits = 0;
  const local = await serve((_req, res) => { hits++; res.end('content'); });
  const seed = await serve((_req, res) => { res.end(FULL_HTML); });
  fixtures.links = [`${local}/article`];
  const result = await crawlRank(seed.replace('127.0.0.1', 'public.test'), { include_domains: ['127.0.0.1'] }, router());
  expect(result.results).toEqual([]);
  expect(hits).toBe(0);
});
it('research skips a source on this machine', async () => {
  let hits = 0;
  const local = await serve((_req, res) => { hits++; res.end('<html><p>Research content</p></html>'); });
  await runResearchPipeline({ question: 'Research content', depth: 'quick' }, [{ name: 'local', search: async () => [{ url: `${local}/article`, title: 'Research content', snippet: 'Research content', relevance_score: 1, engine: 'local' }] }], router());
  expect(hits).toBe(0);
});

it('map skips refused page URLs listed in a sitemap', async () => {
  let hits = 0;
  const local = await serve((_req, res) => { hits++; res.end(FULL_HTML); });
  const seed = await serve((req, res) => {
    if (req.url === '/robots.txt') res.end('User-agent: *');
    else if (req.url === '/sitemap.xml') res.end(`<urlset><url><loc>${local}/article</loc></url></urlset>`);
    else res.end(FULL_HTML);
  });
  const result = await handleCrawl({ url: seed.replace('127.0.0.1', 'public.test'), strategy: 'map', max_pages: 2 }, router());
  expect('urls' in result && result.urls).not.toContain(`${local}/article`);
  expect(hits).toBe(0);
});
for (const localSeed of [true, false]) {
  it(`crawl follows a page redirect to this machine only for a local seed (${localSeed})`, async () => {
    let hits = 0;
    const local = await serve((_req, res) => { hits++; res.end(FULL_HTML); });
    const seed = await serve((req, res) => {
      if (req.url === '/next') { res.writeHead(302, { location: local }); res.end(); }
      else res.end(FULL_HTML);
    });
    const url = localSeed ? seed : seed.replace('127.0.0.1', 'public.test');
    fixtures.links = [`${url}/next`];
    const result = await handleCrawl({ url, strategy: 'bfs', max_pages: 2, max_depth: 1 }, router());
    expect(result.error).toBeUndefined();
    expect(hits).toBe(localSeed ? 1 : 0);
    expect(result.crawled).toBe(localSeed ? 2 : 1);
  });
}
