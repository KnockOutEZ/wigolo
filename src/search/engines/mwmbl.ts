import type { SearchEngine, SearchEngineOptions, RawSearchResult } from '../../types.js';
import { createLogger } from '../../logger.js';
import { isCaptchaHtml } from './challenge-page.js';
import { EngineSession } from '../../fetch/tls-session.js';
import { EngineChallengeError, engineHttpError } from '../core/engine-base.js';

const log = createLogger('search');

/**
 * One browser identity for every mwmbl request in the process. The profile is
 * the one the 20-query probe of this API was measured with. No warm-up visit:
 * the API sets no cookies.
 */
const mwmblSession = new EngineSession({
  engine: 'mwmbl',
  browser: 'chrome_142',
  os: 'windows',
  headers: { 'Accept-Language': 'en-US,en;q=0.9' },
});

export function _resetMwmblSessionForTests(): Promise<void> {
  return mwmblSession.discard();
}

interface MwmblSegment {
  value?: unknown;
}

function joinSegments(segments: unknown): string {
  if (!Array.isArray(segments)) return '';
  return segments
    .map((s) => (s && typeof (s as MwmblSegment).value === 'string' ? (s as MwmblSegment).value as string : ''))
    .join('')
    .trim();
}

/** An absolute http(s) URL with a host: one a caller can open. */
function isWebUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    // The parser itself rejects an http(s) URL with no host.
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

// mwmbl is a non-profit search engine with its own open, community-crawled
// index, so it shares no upstream with the default web engines. Its public
// JSON API needs no key: `GET /api/v1/search/?s=<q>` returns a list of
// `{ title: [{value, is_bold}], url, extract: [{value, is_bold}] }`.
export class MwmblEngine implements SearchEngine {
  name = 'mwmbl';

  async search(query: string, options: SearchEngineOptions = {}): Promise<RawSearchResult[]> {
    const timeoutMs = options.timeoutMs ?? 10000;
    const maxResults = options.maxResults ?? 10;

    const url = `https://api.mwmbl.org/api/v1/search/?${new URLSearchParams({ s: query })}`;
    log.debug('querying mwmbl', { query });

    const response = await mwmblSession.fetch(url, { timeoutMs, headers: { Accept: 'application/json' } });

    let body: unknown;
    try {
      body = JSON.parse(response.text);
    } catch {
      body = undefined;
    }
    const ok = response.status >= 200 && response.status < 300;
    // A result list is a result list even if a snippet quotes a captcha
    // prompt. Any other answer that is a captcha page is a challenge,
    // whatever its status.
    if (ok && Array.isArray(body)) return this.parseResults(body, maxResults);
    if (isCaptchaHtml(response.text)) throw new EngineChallengeError('mwmbl returned captcha challenge');
    if (!ok) throw engineHttpError('mwmbl', response);
    // An empty list is "no hits" and clears the failure streak; a body that is
    // not a list is a broken answer and must count as a failure.
    throw new Error(body === undefined ? 'mwmbl returned a body that is not JSON' : 'mwmbl returned an unexpected body');
  }

  parseResults(items: unknown[], maxResults: number): RawSearchResult[] {
    const results: RawSearchResult[] = [];
    for (let i = 0; i < items.length && results.length < maxResults; i++) {
      const item = items[i];
      if (!item || typeof item !== 'object') continue;
      const { url, title, extract } = item as { url?: unknown; title?: unknown; extract?: unknown };
      if (!isWebUrl(url)) continue;
      const text = joinSegments(title);
      if (!text) continue;
      results.push({
        title: text,
        url,
        snippet: joinSegments(extract),
        relevance_score: 1 - i / Math.max(items.length, 1),
        engine: 'mwmbl',
      });
    }
    return results;
  }
}
