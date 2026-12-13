// Mojeek adapter.
//
// WHY: Mojeek operates a real independent web index with no Bing/Google
// affiliation. Adding it to the general vertical dilutes brand-collision
// outcomes from the major engines and catches long-tail queries the other
// 14 adapters miss. Free, no API key required for basic HTML search.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { MojeekEngine, _resetMojeekSessionForTests } from '../../../../src/search/engines/mojeek.js';
import { _setTlsBackendForTests } from '../../../../src/fetch/tls-tier.js';
import { _resetEngineTransports, profileUserAgent } from '../../../../src/fetch/tls-session.js';
import {
  EngineChallengeError,
  resetBreakers,
  runEnginesParallel,
  wrapWithRetryAndBreaker,
} from '../../../../src/search/core/engine-base.js';
import { makeFakeBackend } from '../../../helpers/fake-tls-session.js';

const SAMPLE_HTML = `
<html><body>
<ul class="results-standard">
  <li>
    <h2><a class="title" href="https://example.com/a">First result</a></h2>
    <p class="s">First snippet text here.</p>
    <a class="url" href="https://example.com/a">example.com/a</a>
  </li>
  <li>
    <h2><a class="title" href="https://example.org/b">Second result</a></h2>
    <p class="s">Second snippet.</p>
    <a class="url" href="https://example.org/b">example.org/b</a>
  </li>
  <li>
    <h2><a class="title" href="">No URL</a></h2>
    <p class="s">Should be skipped.</p>
  </li>
</ul>
</body></html>`;

describe('MojeekEngine', () => {
  const engine = new MojeekEngine();

  it('has name set to mojeek', () => {
    expect(engine.name).toBe('mojeek');
  });

  it('parses Mojeek HTML into normalized RawSearchResult shape', () => {
    const results = engine.parseResults(SAMPLE_HTML, 10);
    expect(results.length).toBeGreaterThanOrEqual(2);
    expect(results[0]).toMatchObject({
      title: 'First result',
      url: 'https://example.com/a',
      engine: 'mojeek',
    });
    expect(results[0].snippet).toMatch(/First snippet/);
    expect(results[0].relevance_score).toBeGreaterThan(results[1].relevance_score);
  });

  it('skips entries with empty href or title', () => {
    const results = engine.parseResults(SAMPLE_HTML, 10);
    // The third entry has empty href — it must be filtered.
    expect(results.every((r) => r.url.length > 0)).toBe(true);
    expect(results.map((r) => r.title)).not.toContain('No URL');
  });

  it('respects maxResults', () => {
    expect(engine.parseResults(SAMPLE_HTML, 1)).toHaveLength(1);
  });

  it('returns empty array on empty / unparseable HTML', () => {
    expect(engine.parseResults('<html></html>', 10)).toEqual([]);
    expect(engine.parseResults('', 10)).toEqual([]);
  });

  // Mojeek 403s are IP-reputation/rate-limit driven; the SearXNG-proven
  // request shape (no fmt param, safe=0, no explicit s on page 1) is what
  // keeps the adapter off the block list. It rides one fixed browser identity
  // from an engine session: a browser name that changes on retry, or one sent
  // by hand that disagrees with the connection, is the mismatch engines judge.
  describe('request through one browser session', () => {
    let fake: ReturnType<typeof makeFakeBackend>;
    function serve(body: string, status = 200) {
      fake = makeFakeBackend(() => ({ status, body }));
      _setTlsBackendForTests(fake.backend);
    }
    beforeEach(async () => {
      await _resetMojeekSessionForTests();
      resetBreakers();
      serve(SAMPLE_HTML);
    });
    afterEach(async () => {
      await _resetMojeekSessionForTests();
      _setTlsBackendForTests(null);
      _resetEngineTransports();
      resetBreakers();
      vi.unstubAllGlobals();
    });

    it('sends SearXNG-proven param shape (no fmt, safe=0, no s on page 1) on a fixed profile', async () => {
      const results = await new MojeekEngine().search('test query');

      expect(results.map((r) => r.url)).toEqual(['https://example.com/a', 'https://example.org/b']);
      expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'macos' }]);
      expect(fake.calls).toHaveLength(1);
      const parsed = new URL(fake.calls[0].url);
      expect(parsed.origin + parsed.pathname).toBe('https://www.mojeek.com/search');
      expect(parsed.searchParams.get('q')).toBe('test query');
      expect(parsed.searchParams.get('fmt')).toBeNull();
      expect(parsed.searchParams.get('safe')).toBe('0');
      expect(parsed.searchParams.get('s')).toBeNull();
      expect(fake.calls[0].headers['Accept-Language']).toBe('en-US,en;q=0.9');
    });

    it('reuses one session across queries and instances, and sets no browser-name header', async () => {
      const engine = new MojeekEngine();
      expect('onRetry' in engine).toBe(false);
      await engine.search('first');
      await new MojeekEngine().search('second');

      expect(fake.createSession).toHaveBeenCalledTimes(1);
      expect(fake.calls.map((c) => c.sessionNo)).toEqual([1, 1]);
      for (const call of fake.calls) {
        const names = Object.keys(call.headers).map((h) => h.toLowerCase());
        expect(names.filter((h) => h === 'user-agent' || h.startsWith('sec-ch-ua'))).toEqual([]);
      }
    });

    it('a 403 retries on the same identity, never a new browser name', async () => {
      // WHY: the retry used to swap in another browser name. One identity
      // per process now; the retry may resend, but as the same browser.
      serve('<html><title>403 - Forbidden</title></html>', 403);
      const wrapped = wrapWithRetryAndBreaker(new MojeekEngine());

      await expect(wrapped.search('q', { timeoutMs: 1000 })).rejects.toThrow(/403/);
      expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'macos' }]);
      expect(fake.calls.map((c) => c.sessionNo)).toEqual([1, 1]);
    });

    it('a captcha page is a challenge: thrown as one and not retried', async () => {
      // WHY: a retry used to be worth it only because it presented a new
      // browser name. On the same identity it repeats the request the engine
      // just challenged, so the challenge ends the call and rests the engine.
      serve('<html><head><title>Captcha</title></head><body>Please verify you are human</body></html>');
      const wrapped = wrapWithRetryAndBreaker(new MojeekEngine());

      const err = await wrapped.search('q', { timeoutMs: 1000 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(EngineChallengeError);
      expect(fake.calls).toHaveLength(1);
    });

    it('a captcha page sent with an error status is still a challenge', async () => {
      // WHY: the page decides, not the status. A captcha served as a 403
      // read as a plain HTTP error was retried on the same identity and
      // recorded as a failure, not as the challenge it is.
      serve('<html><head><title>Captcha</title></head><body>Please verify you are human</body></html>', 403);
      const wrapped = wrapWithRetryAndBreaker(new MojeekEngine());

      const err = await wrapped.search('q', { timeoutMs: 1000 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(EngineChallengeError);
      expect(fake.calls).toHaveLength(1);
    });

    it('returns results when a result page mentions a captcha widget', async () => {
      serve(SAMPLE_HTML.replace('</body>', '<p>Please verify you are human with hcaptcha</p></body>'));
      const results = await new MojeekEngine().search('q', { timeoutMs: 1000 });
      expect(results.length).toBeGreaterThan(0);
    });

    it('sends the same request as a plain one when the tier is unavailable, and reports it degraded', async () => {
      _setTlsBackendForTests({ fetch: vi.fn() });
      const plain = vi.fn(async (_url: string, _init?: RequestInit) => new Response(SAMPLE_HTML, { status: 200 }));
      vi.stubGlobal('fetch', plain);

      const out = await runEnginesParallel([{ engine: new MojeekEngine() }], 'test query');

      expect(out[0]).toMatchObject({ engine: 'mojeek', ok: true, transport: 'degraded' });
      expect(plain).toHaveBeenCalledTimes(1);
      expect(new URL(plain.mock.calls[0][0]).searchParams.get('safe')).toBe('0');
      expect((plain.mock.calls[0][1]!.headers as Record<string, string>)['User-Agent']).toBe(profileUserAgent('chrome_142', 'macos'));
    });
  });
});
