import { parseHTML } from 'linkedom';
import type { SearchEngine, SearchEngineOptions, RawSearchResult } from '../../types.js';
import { createLogger } from '../../logger.js';
import { isCaptchaHtml } from './challenge-page.js';
import { EngineSession } from '../../fetch/tls-session.js';
import { EngineChallengeError, engineHttpError } from '../core/engine-base.js';

const log = createLogger('search');

/**
 * One browser identity for every Mojeek request in the process, shared by all
 * MojeekEngine instances. The profile is the one DuckDuckGo uses; no profile
 * was measured on Mojeek, which refused the developer machine's address for
 * plain and session requests alike. No warm-up visit: none was measured.
 */
const mojeekSession = new EngineSession({
  engine: 'mojeek',
  browser: 'chrome_142',
  os: 'macos',
  headers: { 'Accept-Language': 'en-US,en;q=0.9' },
});

export function _resetMojeekSessionForTests(): Promise<void> {
  return mojeekSession.discard();
}

// Mojeek runs a real independent web index — no Bing/Google reliance. Adding
// it to the general vertical adds an independent lexical signal that dilutes
// brand-collision outcomes from the major engines (a long-tail goal of
// S11a). Free HTML search; no API key required for basic queries.
//
// Request shape mirrors SearXNG's proven mojeek adapter: no `fmt` param
// (never sent for web search), `safe=0`, and no explicit `s` offset on page 1
// (sending `s=0` triggers rate-limiting). Mojeek 403s are IP-reputation /
// rate-limit driven.
export class MojeekEngine implements SearchEngine {
  name = 'mojeek';

  async search(query: string, options: SearchEngineOptions = {}): Promise<RawSearchResult[]> {
    const timeoutMs = options.timeoutMs ?? 10000;
    const maxResults = options.maxResults ?? 10;

    const params = new URLSearchParams({ q: query, safe: '0' });
    const url = `https://www.mojeek.com/search?${params}`;

    log.debug('scraping mojeek', { query });

    const response = await mojeekSession.fetch(url, {
      timeoutMs,
      headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    });

    const results = this.parseResults(response.text, maxResults);
    // A page that parsed to results is a result page, even if a title or
    // snippet mentions a captcha widget. A captcha page is a challenge
    // whatever its status.
    if (results.length === 0 && isCaptchaHtml(response.text)) {
      throw new EngineChallengeError('Mojeek returned captcha challenge');
    }
    if (response.status < 200 || response.status >= 300) throw engineHttpError('Mojeek', response);
    return results;
  }

  parseResults(html: string, maxResults: number): RawSearchResult[] {
    if (!html || html.length === 0) return [];
    const { document } = parseHTML(html);
    const items = document.querySelectorAll('ul.results-standard li, .results .result');
    const results: RawSearchResult[] = [];
    const total = Math.min(items.length, maxResults);
    for (let i = 0; i < total; i++) {
      const item = items[i];
      // Mojeek's anchor selector varies slightly across page variants. Try
      // the documented one first and fall back to the first <a> within the
      // <h2> heading.
      const titleAnchor =
        item.querySelector('a.title, h2 a.title, h2 a') ?? item.querySelector('a');
      const snippetEl = item.querySelector('p.s, .description');
      const href = titleAnchor?.getAttribute('href') ?? '';
      const title = titleAnchor?.textContent?.trim() ?? '';
      if (!href || !title) continue;

      results.push({
        title,
        url: href,
        snippet: snippetEl?.textContent?.trim() ?? '',
        relevance_score: 1 - i / Math.max(items.length, 1),
        engine: 'mojeek',
      });
    }
    return results;
  }
}
