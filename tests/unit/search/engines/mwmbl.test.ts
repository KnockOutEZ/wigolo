// mwmbl adapter.
//
// WHY: mwmbl runs its own open web index, so it is a second index family
// beside the default pool. It is opt-in: on the 20 off-topic probe queries it
// returned on-topic sets for 16, short of the 18 a default engine needs. Its
// requests ride the engine session helper like the other web engines, and a
// challenge page must reach the health ledger as a challenge so the engine
// rests instead of being asked again at once.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { MwmblEngine, _resetMwmblSessionForTests } from '../../../../src/search/engines/mwmbl.js';
import { _setTlsBackendForTests } from '../../../../src/fetch/tls-tier.js';
import { _resetEngineTransports, profileUserAgent } from '../../../../src/fetch/tls-session.js';
import {
  EngineChallengeError,
  resetBreakers,
  runEnginesParallel,
  wrapWithRetryAndBreaker,
} from '../../../../src/search/core/engine-base.js';
import { readEngineRecord } from '../../../../src/search/core/engine-ledger.js';
import { makeFakeBackend } from '../../../helpers/fake-tls-session.js';

// The shape api.mwmbl.org/api/v1/search/ returns: title and extract are lists
// of segments, with the query terms marked bold.
const BODY = JSON.stringify([
  {
    title: [{ value: 'useEffect', is_bold: true }, { value: ' – React', is_bold: false }],
    url: 'https://react.dev/reference/react/useEffect',
    extract: [{ value: 'useEffect is a React Hook ', is_bold: false }, { value: 'cleanup', is_bold: true }],
    score: 9.1,
  },
  {
    title: [{ value: 'Cleanup in effects', is_bold: false }],
    url: 'https://example.org/effects',
    extract: [],
    score: 4.2,
  },
  { title: [{ value: 'No URL', is_bold: false }], url: '', extract: [] },
  { title: [], url: 'https://example.org/untitled', extract: [] },
  { title: [{ value: 'Script link', is_bold: false }], url: 'javascript:alert(1)', extract: [] },
]);

const CAPTCHA = '<html><head><title>Captcha</title></head><body>Please verify you are human</body></html>';

describe('MwmblEngine', () => {
  const engine = new MwmblEngine();

  it('has name set to mwmbl', () => {
    expect(engine.name).toBe('mwmbl');
  });

  it('joins title and extract segments into a result in engine order', () => {
    const results = engine.parseResults(JSON.parse(BODY), 10);
    expect(results[0]).toMatchObject({
      title: 'useEffect – React',
      url: 'https://react.dev/reference/react/useEffect',
      snippet: 'useEffect is a React Hook cleanup',
      engine: 'mwmbl',
    });
    expect(results[1]).toMatchObject({ title: 'Cleanup in effects', snippet: '' });
    expect(results[0].relevance_score).toBeGreaterThan(results[1].relevance_score);
  });

  it('drops entries with no title, no URL or a non-web URL', () => {
    // WHY: a result the caller cannot open, or a script URL, must never reach
    // the result list.
    const urls = engine.parseResults(JSON.parse(BODY), 10).map((r) => r.url);
    expect(urls).toEqual(['https://react.dev/reference/react/useEffect', 'https://example.org/effects']);
  });

  it('drops a URL with no host', () => {
    const bad = ['https://', 'https://exa mple.org/', 'https://:443/'].map((url) => ({ title: [{ value: 'T' }], url }));
    expect(engine.parseResults(bad, 10)).toEqual([]);
  });

  it('respects maxResults', () => {
    expect(engine.parseResults(JSON.parse(BODY), 1)).toHaveLength(1);
  });

  it('reads malformed entries as no result rather than throwing', () => {
    expect(engine.parseResults([null, 7, { title: 'flat', url: 'https://a.example/' }], 10)).toEqual([]);
  });

  describe('request through one browser session', () => {
    let fake: ReturnType<typeof makeFakeBackend>;
    function serve(body: string, status = 200) {
      fake = makeFakeBackend(() => ({ status, body }));
      _setTlsBackendForTests(fake.backend);
    }
    beforeEach(async () => {
      await _resetMwmblSessionForTests();
      resetBreakers();
      serve(BODY);
    });
    afterEach(async () => {
      await _resetMwmblSessionForTests();
      _setTlsBackendForTests(null);
      _resetEngineTransports();
      resetBreakers();
      vi.unstubAllGlobals();
    });

    it('queries the public search API on the measured profile, one session for every call', async () => {
      const results = await new MwmblEngine().search('react useEffect cleanup');
      await new MwmblEngine().search('second');

      expect(results.map((r) => r.url)).toEqual([
        'https://react.dev/reference/react/useEffect',
        'https://example.org/effects',
      ]);
      expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'windows' }]);
      expect(fake.calls.map((c) => c.sessionNo)).toEqual([1, 1]);
      const parsed = new URL(fake.calls[0].url);
      expect(parsed.origin + parsed.pathname).toBe('https://api.mwmbl.org/api/v1/search/');
      expect(parsed.searchParams.get('s')).toBe('react useEffect cleanup');
      expect(fake.calls[0].headers.Accept).toBe('application/json');
    });

    it('a captcha page is a challenge: not retried, and the ledger rests the engine', async () => {
      // WHY: the ledger rests an engine on its first challenge. Read as a
      // plain error it would be retried at once and asked again next search.
      serve(CAPTCHA);
      const wrapped = wrapWithRetryAndBreaker(new MwmblEngine());

      const err = await wrapped.search('q', { timeoutMs: 1000 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(EngineChallengeError);
      expect(fake.calls).toHaveLength(1);
      expect(readEngineRecord('mwmbl')).toMatchObject({ reason: 'challenge' });
      expect(readEngineRecord('mwmbl')!.restingUntil).toBeGreaterThan(Date.now());
    });

    it('a captcha page sent with an error status is still a challenge', async () => {
      serve(CAPTCHA, 403);
      const err = await new MwmblEngine().search('q', { timeoutMs: 1000 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(EngineChallengeError);
    });

    it('returns results when a result snippet quotes a captcha prompt', async () => {
      // WHY: a page about bot checks is a real hit, not a challenge; reading
      // it as one would rest the engine for an answer it gave.
      serve(JSON.stringify([{ title: [{ value: 'Captcha UX' }], url: 'https://ux.example/captcha', extract: [{ value: 'Please verify you are human, it says.' }] }]));
      const results = await new MwmblEngine().search('q', { timeoutMs: 1000 });
      expect(results.map((r) => r.url)).toEqual(['https://ux.example/captcha']);
    });

    it('a 429 reaches the ledger as a rate limit', async () => {
      serve('{"detail":"Too many requests"}', 429);
      const wrapped = wrapWithRetryAndBreaker(new MwmblEngine(), { retryAttempts: 1 });
      await expect(wrapped.search('q', { timeoutMs: 1000 })).rejects.toThrow(/429/);
      expect(readEngineRecord('mwmbl')).toMatchObject({ reason: 'rate-limit', consecutiveFailures: 1 });
    });

    it('a 200 that is not the JSON list fails loudly instead of reading as no results', async () => {
      // WHY: an empty list means "no hits" and counts as a success that clears
      // the engine's failure streak. A broken or changed API must not.
      serve('<html><body>maintenance</body></html>');
      await expect(new MwmblEngine().search('q', { timeoutMs: 1000 })).rejects.toThrow(/mwmbl/i);
      serve('{"detail":"Not found"}');
      await expect(new MwmblEngine().search('q', { timeoutMs: 1000 })).rejects.toThrow(/mwmbl/i);
    });

    it('an error status fails even when its body is a list', async () => {
      // WHY: read as "no hits", a failing API would clear the failure streak
      // and never rest.
      serve('[]', 503);
      await expect(new MwmblEngine().search('q', { timeoutMs: 1000 })).rejects.toThrow(/503/);
    });

    it('an empty list is a real empty answer', async () => {
      serve('[]');
      await expect(new MwmblEngine().search('q', { timeoutMs: 1000 })).resolves.toEqual([]);
    });

    it('sends the same request as a plain one when the tier is unavailable, and reports it degraded', async () => {
      _setTlsBackendForTests({ fetch: vi.fn() });
      const plain = vi.fn(async (_url: string, _init?: RequestInit) => new Response(BODY, { status: 200 }));
      vi.stubGlobal('fetch', plain);

      const out = await runEnginesParallel([{ engine: new MwmblEngine() }], 'react useEffect cleanup');

      expect(out[0]).toMatchObject({ engine: 'mwmbl', ok: true, transport: 'degraded' });
      expect(out[0].results).toHaveLength(2);
      expect(new URL(plain.mock.calls[0][0]).searchParams.get('s')).toBe('react useEffect cleanup');
      expect((plain.mock.calls[0][1]!.headers as Record<string, string>)['User-Agent']).toBe(profileUserAgent('chrome_142', 'windows'));
    });
  });
});
