import type { SearchEngine, SearchEngineOptions, RawSearchResult } from '../../types.js';
import { createLogger } from '../../logger.js';
import { EngineChallengeError, engineHttpError, engineJson, engineText } from '../core/engine-base.js';

const log = createLogger('search');

// DDG embeds the vqd token in two shapes depending on the page variant.
// `vqd='3-12345abcdef'` is the most common bootstrap shape; the alternate
// `vqd="..."` quoted form is occasionally returned by the JS-disabled route.
const VQD_PATTERN = /vqd=(?:['"])(\d+-[A-Za-z0-9_-]+)(?:['"])/;

interface DdgImageRawResult {
  title?: string;
  image?: string;
  thumbnail?: string;
  url?: string;
  width?: number;
  height?: number;
  source?: string;
}

interface DdgImageBody {
  results?: DdgImageRawResult[];
}

// DuckDuckGo image search. Plain requests that name no browser: measured from
// a developer machine, the token page and i.js answered 4 of 4 queries this
// way (as with a fixed Chrome name), while every browser identity tried on an
// engine session got a 202 challenge from i.js.
//
// Zero-key path: the i.js JSON endpoint needs a `vqd` token bootstrapped from
// a regular DDG search page. The flow is:
//   1. GET https://duckduckgo.com/?q=<query>  → scrape vqd token from HTML
//   2. GET https://duckduckgo.com/i.js?q=<query>&vqd=<token>&o=json → JSON
// We surface the asset URL on `image_url`, the preview on `thumbnail_url`,
// and the SOURCE page on `url` so callers can navigate. Ensures
// category=images is supported on core (it previously returned unsupported).
export class DdgImageEngine implements SearchEngine {
  name = 'ddg-image';

  async search(query: string, options: SearchEngineOptions = {}): Promise<RawSearchResult[]> {
    const timeoutMs = options.timeoutMs ?? 10000;
    const maxResults = options.maxResults ?? 10;

    log.debug('ddg-image: bootstrapping vqd token', { query });
    const bootstrapUrl = `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`;
    const bootstrap = await fetch(bootstrapUrl, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Accept': 'text/html' },
    });
    if (!bootstrap.ok) throw engineHttpError('DDG image bootstrap', bootstrap);
    const html = await engineText(bootstrap);
    const vqd = this.extractVqd(html);
    if (!vqd) throw new Error('DDG image bootstrap missing vqd token');

    // Build the i.js URL. Region+locale `kl` is wired from options.country if
    // present, falling back to us-en — matches the DuckDuckGoEngine pattern.
    const lang = (options.language ?? 'en').slice(0, 2).toLowerCase();
    const region = options.country ? `${options.country.toLowerCase()}-${lang}` : 'us-en';
    const ijsUrl =
      `https://duckduckgo.com/i.js?l=${region}` +
      `&o=json&q=${encodeURIComponent(query)}&vqd=${vqd}&f=,,,,,&p=1`;

    log.debug('ddg-image: fetching i.js', { region });
    const response = await fetch(ijsUrl, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Accept': 'application/json',
        // DDG sets a strict referer check on i.js; without it the endpoint
        // returns an HTML error page that breaks JSON parsing.
        'Referer': 'https://duckduckgo.com/',
      },
    });
    // i.js answers a bot check with 202 and a JSON challenge body, which would
    // otherwise parse as a page with no results.
    if (response.status === 202) throw new EngineChallengeError('DDG image returned 202 challenge');
    if (!response.ok) throw engineHttpError('DDG image', response);

    const body = (await engineJson(response)) as DdgImageBody;
    return this.parseResults(body, maxResults);
  }

  /**
   * Extract the vqd bootstrap token from a DDG HTML page. Returns null when
   * the page does not carry one — callers should treat that as a hard
   * failure (no token, no JSON endpoint access).
   */
  extractVqd(html: string): string | null {
    const m = html.match(VQD_PATTERN);
    return m ? m[1] : null;
  }

  parseResults(body: unknown, maxResults: number): RawSearchResult[] {
    if (!body || typeof body !== 'object') return [];
    const items = (body as DdgImageBody).results;
    if (!Array.isArray(items)) return [];

    const total = Math.min(items.length, maxResults);
    const out: RawSearchResult[] = [];
    for (let i = 0; i < total; i++) {
      const item = items[i];
      if (!item) continue;
      const image = typeof item.image === 'string' ? item.image : '';
      const source = typeof item.url === 'string' ? item.url : '';
      if (!image || !source) continue;

      // Width+height only emitted when BOTH are present — a single dimension
      // can't drive layout and partial data is more confusing than useful.
      const hasW = typeof item.width === 'number' && item.width > 0;
      const hasH = typeof item.height === 'number' && item.height > 0;
      const bothDims = hasW && hasH;

      const result: RawSearchResult = {
        title: item.title || item.source || image,
        url: source,
        snippet: item.source ?? '',
        relevance_score: 1 - i / Math.max(items.length, 1),
        engine: 'ddg-image',
        image_url: image,
      };
      if (typeof item.thumbnail === 'string' && item.thumbnail.length > 0) {
        result.thumbnail_url = item.thumbnail;
      }
      if (bothDims) {
        result.width = item.width;
        result.height = item.height;
      }
      out.push(result);
    }
    return out;
  }
}
