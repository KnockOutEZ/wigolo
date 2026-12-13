import type { FetchOutput, CrawlInput, CrawlOutput, CrawlResultItem, LinkEdge, RawFetchResult } from '../types.js';
import { matchesPatterns, canonicalForCrawl, canonicalForOutput, stripFragment } from './url-utils.js';
import { RateLimiter } from './rate-limiter.js';
import { RobotsParser } from './robots.js';
import {
  parseSitemap,
  parseSitemapIndex,
  parseSitemapEntries,
  sortSitemapEntries,
  extractSitemapUrlFromRobots,
  type SitemapEntry,
} from './sitemap.js';
import { probeSitemap } from './sitemap-first.js';
import { isIndexingEnabled, enqueueIndexCrawl } from './index-to-vec.js';
import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { isShuttingDown } from '../util/shutdown.js';

const log = createLogger('crawl');

export type FetchFn = (url: string) => Promise<FetchOutput>;
export type RawFetchFn = (url: string) => Promise<RawFetchResult>;

export class Crawler {
  private fetchFn: FetchFn;
  private rawFetchFn: RawFetchFn;
  private rateLimiter = new RateLimiter();

  constructor(fetchFn: FetchFn, rawFetchFn: RawFetchFn) {
    this.fetchFn = fetchFn;
    this.rawFetchFn = rawFetchFn;
  }

  async crawl(input: CrawlInput): Promise<CrawlOutput> {
    const strategy = input.strategy ?? 'bfs';
    const maxDepth = input.max_depth ?? 2;
    const maxPages = input.max_pages ?? 20;

    const seedOrigin = new URL(input.url).origin;

    // Fetch and parse robots.txt if configured
    const config = getConfig();
    let robotsParser: RobotsParser | null = null;
    if (config.respectRobotsTxt) {
      robotsParser = await this.fetchRobots(seedOrigin);
    }

    if (strategy === 'auto') {
      const sitemapUrls = await probeSitemap(seedOrigin, this.rawFetchFn);
      if (sitemapUrls && sitemapUrls.length > 0) {
        log.info('auto strategy: using sitemap', { origin: seedOrigin, urls: sitemapUrls.length });
        return this.crawlFromExplicitUrls(input, sitemapUrls, maxPages, robotsParser);
      }
      log.info('auto strategy: no sitemap found, falling back to BFS', { origin: seedOrigin });
      return this.crawlTraversal(input, seedOrigin, maxDepth, maxPages, 'bfs', robotsParser);
    }

    if (strategy === 'sitemap') {
      return this.crawlSitemap(input, seedOrigin, maxPages, robotsParser);
    }

    const traversalStrategy = strategy === 'map' ? 'bfs' : strategy;
    return this.crawlTraversal(input, seedOrigin, maxDepth, maxPages, traversalStrategy, robotsParser);
  }

  private robotsTxtContent: string | null = null;

  private async fetchRobots(origin: string): Promise<RobotsParser | null> {
    try {
      const result = await this.rawFetchFn(`${origin}/robots.txt`);
      if (result.statusCode === 200 && result.html) {
        this.robotsTxtContent = result.html;
        const parser = new RobotsParser(result.html);
        const crawlDelay = parser.getCrawlDelay();
        if (crawlDelay !== null) {
          const domain = new URL(origin).hostname;
          this.rateLimiter.setRobotsCrawlDelay(domain, crawlDelay);
        }
        return parser;
      }
    } catch {
      log.debug('Could not fetch robots.txt', { origin });
    }
    return null;
  }

  private async crawlTraversal(
    input: CrawlInput,
    seedOrigin: string,
    maxDepth: number,
    maxPages: number,
    strategy: 'bfs' | 'dfs',
    robotsParser: RobotsParser | null,
  ): Promise<CrawlOutput> {
    const visited = new Set<string>();
    const pages: CrawlResultItem[] = [];
    const allLinks: LinkEdge[] = [];
    // track which (from, fragment-stripped to) pairs we've already emitted
    // into the link graph so /foo, /foo#a, /foo#b collapse to ONE edge.
    const seenEdges = new Set<string>();
    const indexing = isIndexingEnabled();
    // visited is keyed on requested URLs; a redirect can land two of them on
    // the same page, so also track each emitted final URL and the shallowest
    // depth it was reached at. A page is emitted once, but a later, shallower
    // visit (possible under DFS) still expands its links.
    const emittedDepth = new Map<string, number>();

    // seedOrigin comes from the pre-redirect input URL. Re-anchored to the
    // seed's final origin below once it has been fetched, so a seed that
    // redirects (apex -> www, http -> https) doesn't reject every link on the
    // page it actually landed on.
    let scopeOrigin = seedOrigin;

    // Queue: [url, depth]
    const queue: Array<[string, number]> = [[input.url, 0]];
    visited.add(canonicalForCrawl(input.url));

    while (queue.length > 0 && pages.length < maxPages) {
      const next = strategy === 'dfs' ? queue.pop()! : queue.shift()!;
      const [url, depth] = next;

      // Already reached as another URL's redirect target, at this depth or shallower.
      const reachedAt = emittedDepth.get(canonicalForCrawl(url));
      if (reachedAt !== undefined && reachedAt <= depth) continue;

      // Check robots.txt
      if (robotsParser && !robotsParser.isAllowed(new URL(url).pathname)) {
        log.debug('Blocked by robots.txt', { url });
        continue;
      }

      // Rate limit
      const release = await this.rateLimiter.acquire(url);
      // A server shutdown ends the crawl with the pages fetched so far.
      if (isShuttingDown()) {
        release();
        break;
      }

      let fetchResult: FetchOutput;
      try {
        fetchResult = await this.fetchFn(url);
      } catch (err) {
        log.warn('Fetch failed during crawl', { url, error: String(err) });
        release();
        continue;
      }

      release();

      // Feed the response status back so the limiter adapts pace per-domain:
      // 403/429 back off, sustained success decays toward the base delay.
      if (typeof fetchResult.http_status === 'number') {
        this.rateLimiter.recordResponse(new URL(url).hostname, fetchResult.http_status);
      }

      if (fetchResult.error) {
        log.warn('Fetch returned error', { url, error: fetchResult.error });
        continue;
      }

      // depth 0 is only ever the seed: scope the crawl to where it landed.
      if (depth === 0) {
        try {
          scopeOrigin = new URL(fetchResult.url).origin;
        } catch {
          // unparseable final URL — keep the origin we started with
        }
      }

      const finalCanonical = canonicalForCrawl(fetchResult.url);
      const emittedAt = emittedDepth.get(finalCanonical);
      if (emittedAt !== undefined && emittedAt <= depth) continue;
      emittedDepth.set(finalCanonical, depth);

      const item: CrawlResultItem = {
        url: canonicalForOutput(fetchResult.url),
        title: fetchResult.title,
        markdown: fetchResult.markdown,
        depth,
        // Carry the per-page render-completeness through from the fetch so
        // crawl consumers can skip shell pages. Absent for non-browser tiers.
        ...(fetchResult.content_completeness ? { content_completeness: fetchResult.content_completeness } : {}),
        // Carry the solve-ladder provenance through so a page cleared via a
        // solve rung (e.g. solve_method:'auto-pass') is auditable. Absent on
        // pages that never hit a challenge.
        ...(fetchResult.challenge_class !== undefined ? { challenge_class: fetchResult.challenge_class } : {}),
        ...(fetchResult.solve_method !== undefined ? { solve_method: fetchResult.solve_method } : {}),
      };
      // A shallower revisit only re-expands links; the page is already out.
      if (emittedAt === undefined) {
        pages.push(item);
        if (indexing) await enqueueIndexCrawl(item);
      }

      // Discover links for traversal
      if (depth < maxDepth) {
        const newLinks = this.filterLinks(fetchResult.links, scopeOrigin, visited, input.include_patterns, input.exclude_patterns, robotsParser);

        // filterLinks() runs against the visited snapshot before this loop,
        // so two outbound links with the same canonical (e.g. /page#a and
        // /page#b — different anchors, same target) both pass. Re-check
        // here so we don't queue the same canonical twice and fetch the
        // same page repeatedly under different fragments.
        for (const link of newLinks) {
          const canonical = canonicalForCrawl(link);
          if (visited.has(canonical)) continue;
          visited.add(canonical);
          queue.push([link, depth + 1]);
        }

        if (input.extract_links) {
          // anchor fragments are intra-page navigation, not page
          // identity. Strip `#section-a` / `#section-b` before adding to
          // the link graph so /foo, /foo#a, /foo#b collapse to ONE edge.
          addUniqueEdges(allLinks, seenEdges, url, fetchResult.links);
        }
      }
    }

    // total_found = all unique URLs discovered (visited set), including unvisited queue items
    return {
      pages,
      total_found: visited.size,
      crawled: pages.length,
      ...(input.extract_links ? { links: allLinks } : {}),
    };
  }

  private filterLinks(
    links: string[],
    seedOrigin: string,
    visited: Set<string>,
    includePatterns: string[] | undefined,
    excludePatterns: string[] | undefined,
    robotsParser: RobotsParser | null,
  ): string[] {
    const filtered = links.filter((link) => {
      try {
        const parsed = new URL(link);
        if (parsed.origin !== seedOrigin) return false;
        if (visited.has(canonicalForCrawl(link))) return false;
        if (!matchesPatterns(link, includePatterns, excludePatterns)) return false;
        if (robotsParser && !robotsParser.isAllowed(parsed.pathname)) return false;
        return true;
      } catch {
        return false;
      }
    });

    // Prioritize documentation pages over marketing/nav pages
    return filtered.sort((a, b) => {
      const aDoc = isDocPage(a) ? 0 : 1;
      const bDoc = isDocPage(b) ? 0 : 1;
      return aDoc - bDoc;
    });
  }

  async crawlSitemap(
    input: CrawlInput,
    seedOrigin: string,
    maxPages: number,
    robotsParser: RobotsParser | null,
  ): Promise<CrawlOutput> {
    // Discover sitemap URLs (pass already-fetched robots.txt content)
    const sitemapUrls = await this.discoverSitemapUrls(seedOrigin, this.robotsTxtContent);

    if (sitemapUrls.length === 0) {
      log.info('No sitemap found, falling back to BFS');
      return this.crawlTraversal(input, seedOrigin, input.max_depth ?? 2, maxPages, 'bfs', robotsParser);
    }

    return this.crawlFromExplicitUrls(input, sitemapUrls, maxPages, robotsParser);
  }

  /**
   * Crawl an explicit list of URLs (e.g. from a sitemap probe). Applies
   * include/exclude patterns, robots.txt, max_pages, and rate limits the
   * same way as crawlSitemap.
   */
  private async crawlFromExplicitUrls(
    input: CrawlInput,
    urls: string[],
    maxPages: number,
    robotsParser: RobotsParser | null,
  ): Promise<CrawlOutput> {
    // De-duplicate by canonical form first so /foo and /foo/ collapse before
    // pattern filtering, then keep the first occurrence's original URL for
    // the network fetch (some servers 404 on the slash-stripped variant).
    const seenCanonical = new Set<string>();
    const dedupedUrls: string[] = [];
    for (const url of urls) {
      const canonical = canonicalForCrawl(url);
      if (seenCanonical.has(canonical)) continue;
      seenCanonical.add(canonical);
      dedupedUrls.push(url);
    }

    const filtered = dedupedUrls.filter((url) =>
      matchesPatterns(url, input.include_patterns, input.exclude_patterns),
    );

    const totalFound = filtered.length;
    const pages: CrawlResultItem[] = [];
    const allLinks: LinkEdge[] = [];
    // see crawlTraversal — same dedup key used here so the sitemap path
    // emits one edge per (from, canonical-to) pair.
    const seenEdges = new Set<string>();
    const indexing = isIndexingEnabled();
    // see crawlTraversal — two listed URLs can redirect to the same page.
    const emitted = new Set<string>();
    // Each listed URL uses one of max_pages slots (a failed or robots-blocked
    // one too), except a redirect duplicate of a page already emitted. Fetches
    // are capped at twice max_pages, so a sitemap whose URLs all redirect to
    // one page cannot fetch every listed URL.
    let slots = maxPages;
    const maxFetches = maxPages * 2;
    let fetches = 0;

    for (const url of filtered) {
      if (slots <= 0 || pages.length >= maxPages || fetches >= maxFetches) break;
      if (emitted.has(canonicalForCrawl(url))) continue;
      slots--;

      if (robotsParser && !robotsParser.isAllowed(new URL(url).pathname)) continue;
      fetches++;

      const release = await this.rateLimiter.acquire(url);
      if (isShuttingDown()) {
        release();
        break;
      }

      try {
        const result = await this.fetchFn(url);
        release();

        if (typeof result.http_status === 'number') {
          this.rateLimiter.recordResponse(new URL(url).hostname, result.http_status);
        }

        const finalCanonical = canonicalForCrawl(result.url);
        if (!result.error && emitted.has(finalCanonical)) {
          slots++;
        } else if (!result.error) {
          emitted.add(finalCanonical);
          const item: CrawlResultItem = {
            url: canonicalForOutput(result.url),
            title: result.title,
            markdown: result.markdown,
            depth: 0,
            // Carry solve-ladder provenance through so a page cleared via a
            // solve rung is auditable on the sitemap/explicit-urls path too.
            ...(result.challenge_class !== undefined ? { challenge_class: result.challenge_class } : {}),
            ...(result.solve_method !== undefined ? { solve_method: result.solve_method } : {}),
          };
          pages.push(item);

          if (indexing) await enqueueIndexCrawl(item);

          if (input.extract_links) {
            // dedupe fragment variants in the link graph.
            addUniqueEdges(allLinks, seenEdges, url, result.links);
          }
        }
      } catch (err) {
        release();
        log.warn('Sitemap fetch failed', { url, error: String(err) });
      }
    }

    return {
      pages,
      total_found: totalFound,
      crawled: pages.length,
      ...(input.extract_links ? { links: allLinks } : {}),
    };
  }

  private async discoverSitemapUrls(origin: string, robotsTxt: string | null | undefined): Promise<string[]> {
    const sitemapLocations: string[] = [];

    // Check robots.txt for sitemap references (reuses already-fetched content)
    if (robotsTxt) {
      sitemapLocations.push(...extractSitemapUrlFromRobots(robotsTxt));
    }

    // Try default location
    if (sitemapLocations.length === 0) {
      sitemapLocations.push(`${origin}/sitemap.xml`);
    }

    const allEntries: SitemapEntry[] = [];

    for (const sitemapUrl of sitemapLocations) {
      try {
        const result = await this.rawFetchFn(sitemapUrl);
        if (result.statusCode !== 200) continue;

        // Check if it's a sitemap index
        const indexUrls = parseSitemapIndex(result.html);
        if (indexUrls.length > 0) {
          // Fetch each sub-sitemap
          for (const subUrl of indexUrls) {
            try {
              const subResult = await this.rawFetchFn(subUrl);
              if (subResult.statusCode === 200) {
                allEntries.push(...parseSitemapEntries(subResult.html));
              }
            } catch {
              // skip failed sub-sitemaps
            }
          }
        } else {
          allEntries.push(...parseSitemapEntries(result.html));
        }
      } catch {
        // skip failed sitemap fetches
      }
    }

    // Sort so the most recently modified pages survive the max_pages cap.
    // Document order is usually alphabetical, which buried fresh content
    // under stale glossary pages.
    return sortSitemapEntries(allEntries).map(e => e.url);
  }
}

const DOC_PATH_PATTERNS = ['/docs/', '/guide/', '/api/', '/reference/'];

function isDocPage(url: string): boolean {
  const path = new URL(url).pathname.toLowerCase();
  return DOC_PATH_PATTERNS.some(p => path.includes(p));
}

// emit one LinkEdge per (from, fragment-stripped to). For example,
// /foo, /foo#section-a, /foo#section-b previously created three distinct
// edges; collapse to one by keying off the fragment-stripped target.
function addUniqueEdges(
  edges: LinkEdge[],
  seen: Set<string>,
  from: string,
  links: string[],
): void {
  for (const link of links) {
    const canonicalTo = stripFragment(link);
    const key = `${from} ${canonicalTo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ from, to: canonicalTo });
  }
}
