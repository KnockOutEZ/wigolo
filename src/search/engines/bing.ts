import { filterBingResults, latinOnly, otherScript } from '../bing-script.js';
import { parseHTML } from 'linkedom';
import type { SearchEngine, SearchEngineOptions, RawSearchResult } from '../../types.js';
import { createLogger } from '../../logger.js';
import { EngineSession } from '../../fetch/tls-session.js';
import { engineHttpError, renewOffQuerySession } from '../core/engine-base.js';

const log = createLogger('search');

/**
 * One browser identity for every Bing request in the process, shared by all
 * BingEngine instances. Measured from a developer machine: the Windows Chrome
 * profile in one session, warmed by a home-page visit and kept across queries,
 * got on-topic results for 20 of 20 probe queries. The macOS profile got 4 of
 * 20, and a fresh session per request got unrelated pages from the second
 * query on. Bing never shows a challenge for this; it serves unrelated results.
 */
const bingSession = new EngineSession({
  engine: 'bing',
  browser: 'chrome_142',
  os: 'windows',
  warmupUrl: 'https://www.bing.com/',
  // The warm-up visit carries it too, as in the measured shape; a query's own language overrides it.
  headers: { 'Accept-Language': 'en-US,en;q=0.9' },
});

/** The session each answer came from. A plain-request answer has none. */
const answeredBy = new WeakMap<RawSearchResult[], object>();

export function _resetBingSessionForTests(): Promise<void> {
  return bingSession.discard();
}

/** Ready the Bing session at server start; see EngineSession.warm(). */
export function warmBingSession(): Promise<boolean> {
  return bingSession.warm();
}

export function decodeBingTrackerUrl(href: string): string {
  let u: URL;
  try { u = new URL(href); } catch { return href; }
  if (!u.hostname.endsWith('bing.com') || u.pathname !== '/ck/a') return href;

  const encoded = u.searchParams.get('u');
  if (!encoded || encoded.length < 4) return href;

  // Bing format: 2-char prefix (commonly "a1") + URL-safe base64 of the destination.
  const trimmed = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/');
  const padded = trimmed + '='.repeat((4 - trimmed.length % 4) % 4);
  try {
    const decoded = Buffer.from(padded, 'base64').toString('utf-8');
    new URL(decoded);
    return decoded;
  } catch {
    return href;
  }
}

// Date patterns commonly found in Bing result snippets: "Jan 15, 2025", "2025-01-15", "3 days ago"
const DATE_SNIPPET_PATTERN = /^(\w{3}\s+\d{1,2},\s+\d{4}|\d{4}-\d{2}-\d{2})\s*[·—–-]/;
const RELATIVE_DATE_PATTERN = /^(\d+)\s+(day|hour|minute|week|month)s?\s+ago/i;

function parseDateFromEl(el: { textContent?: string | null } | null): string | undefined {
  if (!el?.textContent) return undefined;
  const text = el.textContent.trim();
  const d = new Date(text);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

function parseDateFromSnippet(snippet: string): string | undefined {
  const trimmed = snippet.trim();

  const absMatch = trimmed.match(DATE_SNIPPET_PATTERN);
  if (absMatch) {
    const d = new Date(absMatch[1]);
    return isNaN(d.getTime()) ? undefined : d.toISOString();
  }

  const relMatch = trimmed.match(RELATIVE_DATE_PATTERN);
  if (relMatch) {
    const amount = parseInt(relMatch[1], 10);
    const unit = relMatch[2].toLowerCase();
    const now = new Date();
    if (unit.startsWith('day')) now.setDate(now.getDate() - amount);
    else if (unit.startsWith('hour')) now.setHours(now.getHours() - amount);
    else if (unit.startsWith('minute')) now.setMinutes(now.getMinutes() - amount);
    else if (unit.startsWith('week')) now.setDate(now.getDate() - amount * 7);
    else if (unit.startsWith('month')) now.setMonth(now.getMonth() - amount);
    return now.toISOString();
  }

  return undefined;
}

export class BingEngine implements SearchEngine {
  name = 'bing';

  /** A session that got off-topic pages gets them for every later query, so
   * the next request warms a new one. One already replaced is left alone. */
  onOffQuery(answer: RawSearchResult[]): boolean {
    const session = answeredBy.get(answer);
    return session !== undefined && bingSession.discardIfCurrent(session);
  }

  async search(query: string, options: SearchEngineOptions = {}): Promise<RawSearchResult[]> {
    const timeoutMs = options.timeoutMs ?? 10000;
    const maxResults = options.maxResults ?? 10;

    // The measured on-topic shape: English UI, form=QBRE, and no market or
    // result-count parameter. A United States country is that same shape.
    const params = new URLSearchParams({ q: query, setlang: 'en', form: 'QBRE' });
    const country = options.country?.toLowerCase();
    if (country && country !== 'us') params.set('cc', country);
    const url = `https://www.bing.com/search?${params}`;

    log.debug('scraping bing', { query });

    const response = await bingSession.fetch(url, {
      timeoutMs,
      headers: { 'Accept-Language': options.language ?? 'en-US,en;q=0.9' },
    });

    if (response.status < 200 || response.status >= 300) throw engineHttpError('Bing', response);

    const parsed = this.parseResults(response.text, maxResults);
    if (response.session) answeredBy.set(parsed, response.session);
    const caller = options.originalQuery ?? query;
    if (latinOnly(caller) && parsed.filter(otherScript).length * 2 > parsed.length &&
        renewOffQuerySession(this, parsed, options.offQueryRenewed)) {
      log.info('Bing set mostly in another script; renewing its session', { query });
    }
    if (options.rawResults) return parsed;
    const kept = filterBingResults(caller, parsed);
    if (response.session) answeredBy.set(kept, response.session);
    return kept;
  }

  parseResults(html: string, maxResults: number): RawSearchResult[] {
    const { document } = parseHTML(html);
    const results: RawSearchResult[] = [];

    const items = document.querySelectorAll('li.b_algo');
    const total = Math.min(items.length, maxResults);

    for (let i = 0; i < total; i++) {
      const item = items[i];
      const link = item.querySelector('h2 a');
      const snippetEl = item.querySelector('.b_lineclamp2, .b_lineclamp3, .b_caption p');

      const rawHref = link?.getAttribute('href');
      const href = rawHref ? decodeBingTrackerUrl(rawHref) : undefined;
      const title = link?.textContent?.trim();

      if (href && title) {
        // Bing sometimes shows dates in a <span class="news_dt"> or generic date text
        const dateEl = item.querySelector('.news_dt, span[aria-label]');
        let published_date = parseDateFromEl(dateEl);
        if (!published_date) {
          try {
            published_date = parseDateFromSnippet(snippetEl?.textContent ?? '');
          } catch (error) {
            // A relative date outside the Date range cannot be serialized.
            if (!(error instanceof RangeError)) throw error;
          }
        }

        results.push({
          title,
          url: href,
          snippet: snippetEl?.textContent?.trim() ?? '',
          relevance_score: 1 - i / Math.max(items.length, 1),
          engine: 'bing',
          ...(published_date ? { published_date } : {}),
        });
      }
    }

    return results;
  }
}
