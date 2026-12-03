// WHY: a crawl still running when the server stops used to keep fetching page
// after page for the whole grace period, against a database already closed.
// It must end at the stop with the pages it has, and a polite wait between two
// requests (up to the cooldown ceiling) must not hold the stop open.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Crawler, type FetchFn, type RawFetchFn } from '../../../src/crawl/crawler.js';
import { RateLimiter } from '../../../src/crawl/rate-limiter.js';
import { beginShutdown, _resetShutdownForTest } from '../../../src/util/shutdown.js';
import { resetConfig } from '../../../src/config.js';
import type { FetchOutput } from '../../../src/types.js';

// An endless site: every page links to two new ones.
function endlessFetch(onPage: (n: number) => void): FetchFn {
  let pages = 0;
  return vi.fn(async (url: string): Promise<FetchOutput> => {
    pages++;
    onPage(pages);
    const n = Number(new URL(url).pathname.split('/').pop() || 0);
    return {
      url,
      title: `Page ${n}`,
      markdown: `# Page ${n}\n\nSome text for page ${n}.`,
      metadata: {},
      links: [`https://site.test/p/${n * 2 + 1}`, `https://site.test/p/${n * 2 + 2}`],
      images: [],
      cached: false,
    };
  });
}

const sitemap = `<?xml version="1.0"?><urlset>${Array.from({ length: 50 }, (_, i) => `<url><loc>https://site.test/p/${i}</loc></url>`).join('')}</urlset>`;
const rawFetch: RawFetchFn = vi.fn(async (url: string) => ({
  url,
  finalUrl: url,
  html: url.endsWith('/sitemap.xml') ? sitemap : '',
  contentType: url.endsWith('/sitemap.xml') ? 'application/xml' : 'text/plain',
  statusCode: url.endsWith('/sitemap.xml') ? 200 : 404,
  method: 'http' as const,
  headers: {},
}));

beforeEach(() => {
  process.env.RESPECT_ROBOTS_TXT = 'false';
  process.env.CRAWL_DELAY_MS = '0';
  resetConfig();
  _resetShutdownForTest();
});

afterEach(() => {
  delete process.env.RESPECT_ROBOTS_TXT;
  delete process.env.CRAWL_DELAY_MS;
  resetConfig();
  _resetShutdownForTest();
});

describe('a crawl running when the server stops', () => {
  it('BFS: fetches no page after the stop and returns the pages it has', async () => {
    const fetchFn = endlessFetch((n) => { if (n === 2) beginShutdown(); });
    const result = await new Crawler(fetchFn, rawFetch).crawl({
      url: 'https://site.test/p/0', strategy: 'bfs', max_depth: 10, max_pages: 100,
    });

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result.pages).toHaveLength(2);
  });

  it('sitemap: fetches no listed page after the stop', async () => {
    const fetchFn = endlessFetch((n) => { if (n === 3) beginShutdown(); });
    const result = await new Crawler(fetchFn, rawFetch).crawl({
      url: 'https://site.test/', strategy: 'sitemap', max_pages: 50,
    });

    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(result.pages).toHaveLength(3);
  });
});

describe('the polite wait between two requests', () => {
  it('ends as soon as the server starts to stop', async () => {
    const limiter = new RateLimiter({ jitterPct: 0 });
    limiter.setRobotsCrawlDelay('site.test', 60);
    const first = await limiter.acquire('https://site.test/a');
    first();

    const started = Date.now();
    const second = limiter.acquire('https://site.test/b');
    setTimeout(() => beginShutdown(), 20);
    (await second)();

    expect(Date.now() - started).toBeLessThan(1000);
  });
});
