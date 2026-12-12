import { parseHTML } from 'linkedom';
import type { SearchEngine, SearchEngineOptions, RawSearchResult } from '../../types.js';
import { createLogger } from '../../logger.js';
import { normalizeResultUrl } from '../url-unwrap.js';
import { isCaptchaHtml } from './challenge-page.js';
import { EngineSession } from '../../fetch/tls-session.js';
import { EngineChallengeError, engineHttpError } from '../core/engine-base.js';

const log = createLogger('search');

const FORM_URL = 'https://lite.duckduckgo.com/lite/';

/**
 * One browser identity for every DuckDuckGo request in the process, shared by
 * all DuckDuckGoEngine instances. Measured from a developer machine: plain
 * Node requests were challenged (HTTP 202) at once; a Chrome connection
 * profile got the no-script endpoint to answer 20 of 20 probe queries sent as
 * a POST form, and 0 of 2 sent as a GET. The macOS profile is the one
 * measured. The warm-up is the visit to the form page a person would make.
 */
const ddgSession = new EngineSession({
  engine: 'duckduckgo',
  browser: 'chrome_142',
  os: 'macos',
  warmupUrl: FORM_URL,
  headers: { 'Accept-Language': 'en-US,en;q=0.9' },
});

export function _resetDuckDuckGoSessionForTests(): Promise<void> {
  return ddgSession.discard();
}

/** Ready the DuckDuckGo session at server start; see EngineSession.warm(). */
export function warmDuckDuckGoSession(): Promise<boolean> {
  return ddgSession.warm();
}

// DDG Lite sometimes prefixes snippets with dates like "Jan 15, 2025 -" or "2025-01-15 ·"
const DATE_SNIPPET_PATTERN = /^(\w{3}\s+\d{1,2},\s+\d{4}|\d{4}-\d{2}-\d{2})\s*[·—–-]/;

function parseDateFromSnippet(snippet: string): string | undefined {
  const match = snippet.trim().match(DATE_SNIPPET_PATTERN);
  if (!match) return undefined;
  const d = new Date(match[1]);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

export class DuckDuckGoEngine implements SearchEngine {
  name = 'duckduckgo';

  async search(query: string, options: SearchEngineOptions = {}): Promise<RawSearchResult[]> {
    const timeoutMs = options.timeoutMs ?? 10000;
    const maxResults = options.maxResults ?? 10;

    // The fields the no-script search form submits. Only the first page is
    // read: a further page needs the token this page carries.
    let kl = '';
    if (options.country) {
      const lang = (options.language ?? 'en').slice(0, 2).toLowerCase();
      kl = `${options.country.toLowerCase()}-${lang}`;
    }
    const body = new URLSearchParams({ q: query, kl, df: '' }).toString();

    log.debug('scraping duckduckgo', { query });

    const response = await ddgSession.fetch(FORM_URL, {
      method: 'POST',
      body,
      timeoutMs,
      headers: {
        'Accept-Language': options.language ?? 'en-US,en;q=0.9',
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://lite.duckduckgo.com',
        Referer: FORM_URL,
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-User': '?1',
      },
    });

    // 202 is DuckDuckGo's challenge page, not a result page.
    if (response.status === 202) throw new EngineChallengeError('DDG returned 202 challenge');

    const results = this.parseResults(response.text, maxResults);
    // A page that parsed to results is a result page, even if it carries a
    // captcha widget. A challenge page is a challenge whatever its status.
    if (results.length === 0 && isCaptchaHtml(response.text)) {
      throw new EngineChallengeError('DDG returned a challenge page');
    }
    if (response.status < 200 || response.status >= 300) throw engineHttpError('DDG', response);
    return results;
  }

  parseResults(html: string, maxResults: number): RawSearchResult[] {
    const { document } = parseHTML(html);
    const results: RawSearchResult[] = [];

    const links = document.querySelectorAll('a.result-link');
    const snippets = document.querySelectorAll('.result-snippet');

    const total = Math.min(links.length, maxResults);

    for (let i = 0; i < total; i++) {
      const link = links[i];
      const snippet = snippets[i];
      const href = link?.getAttribute('href');
      const title = link?.textContent?.trim();

      if (href && title) {
        const snippetText = snippet?.textContent?.trim() ?? '';
        const published_date = parseDateFromSnippet(snippetText);

        results.push({
          title,
          url: normalizeResultUrl(href),
          snippet: snippetText,
          relevance_score: 1 - i / Math.max(links.length, 1),
          engine: 'duckduckgo',
          ...(published_date ? { published_date } : {}),
        });
      }
    }

    return results;
  }
}
