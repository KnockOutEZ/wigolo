import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BingEngine, _resetBingSessionForTests } from '../../../../src/search/engines/bing.js';
import { _setTlsBackendForTests } from '../../../../src/fetch/tls-tier.js';
import { _resetEngineTransports, getEngineTransport, profileUserAgent } from '../../../../src/fetch/tls-session.js';
import { runEnginesParallel, wrapWithRetryAndBreaker } from '../../../../src/search/core/engine-base.js';
import { resetConfig } from '../../../../src/config.js';
import type { SearchEngineOptions } from '../../../../src/types.js';
import { makeFakeBackend } from '../../../helpers/fake-tls-session.js';

const fixtureHtml = readFileSync('tests/fixtures/search/bing-results.html', 'utf-8');

async function cleanup(): Promise<void> {
  await _resetBingSessionForTests();
  _setTlsBackendForTests(null);
  _resetEngineTransports();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetConfig();
}

describe('BingEngine', () => {
  const engine = new BingEngine();

  it('has name set to bing', () => {
    expect(engine.name).toBe('bing');
  });

  describe('request shape', () => {
    // A recording fake of the impersonation backend, so these tests see the
    // exact URL and headers the adapter sends through its session.
    let fake: ReturnType<typeof makeFakeBackend>;
    beforeEach(async () => {
      await _resetBingSessionForTests();
      fake = makeFakeBackend();
      _setTlsBackendForTests(fake.backend);
    });
    afterEach(cleanup);

    async function searchedUrl(options: SearchEngineOptions = {}): Promise<URL> {
      await new BingEngine().search('React 19 useOptimistic hook', options);
      const searches = fake.calls.filter((c) => c.url.includes('/search?'));
      expect(searches).toHaveLength(1);
      return new URL(searches[0].url);
    }

    it('sends setlang=en and form=QBRE, and no market, result-count or country parameter', async () => {
      // WHY: measured from a developer machine, this is the one request shape
      // (20 of 20 on-topic probe sets) Bing answered on-topic. Adding mkt=
      // (the old shape) or count= got off-topic pages served as HTTP 200,
      // with nothing in the response to say so.
      const url = await searchedUrl();
      expect(url.searchParams.get('setlang')).toBe('en');
      expect(url.searchParams.get('form')).toBe('QBRE');
      expect(url.searchParams.get('q')).toBe('React 19 useOptimistic hook');
      expect(url.searchParams.has('mkt')).toBe(false);
      expect(url.searchParams.has('count')).toBe(false);
      expect(url.searchParams.has('cc')).toBe(false);
    });

    it.each(['US', 'us'])('country %s adds no country parameter', async (country) => {
      // WHY: a United States country is the shape that measured on-topic; a
      // cc=us parameter is not, so "US" in any case must send nothing extra.
      const url = await searchedUrl({ country });
      expect(url.searchParams.has('cc')).toBe(false);
      expect(url.searchParams.has('mkt')).toBe(false);
      expect(url.searchParams.get('form')).toBe('QBRE');
    });

    it('any other country adds cc=<code> lowercased and still no market', async () => {
      // WHY: an explicit country is the caller asking for regional results.
      const url = await searchedUrl({ country: 'BD' });
      expect(url.searchParams.get('cc')).toBe('bd');
      expect(url.searchParams.has('mkt')).toBe(false);
      expect(url.searchParams.get('setlang')).toBe('en');
    });
  });

  describe('session transport', () => {
    beforeEach(async () => {
      await _resetBingSessionForTests();
    });
    afterEach(cleanup);

    it('uses the Windows Chrome profile, visits the home page once, then searches on the same session', async () => {
      // WHY: measured from a developer machine, the Windows Chrome profile in a
      // warmed session got 20 of 20 on-topic sets; the macOS profile got 4 of
      // 20, and an unwarmed session got unrelated pages from the second query
      // on. The profile and OS are pinned so a helper default cannot change them.
      const fake = makeFakeBackend((url) =>
        url === 'https://www.bing.com/'
          ? { status: 200, body: '<html></html>', setCookie: 'MUID=warm' }
          : { status: 200, body: fixtureHtml },
      );
      _setTlsBackendForTests(fake.backend);

      const first = await new BingEngine().search('react hooks');
      expect(first.length).toBe(3);
      expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'windows' }]);
      expect(fake.calls.map((c) => [c.sessionNo, new URL(c.url).pathname])).toEqual([
        [1, '/'],
        [1, '/search'],
      ]);
      expect(fake.calls[1].cookieSent).toBe('MUID=warm');
      expect(fake.calls[0].headers['Accept-Language']).toBe('en-US,en;q=0.9');
    });

    it('reuses one warmed session across queries and across engine instances', async () => {
      // WHY: the general and docs verticals each hold a BingEngine. A session
      // per instance, or per query, is the fresh-session shape that measured
      // unrelated results from the second query on.
      const fake = makeFakeBackend((url) =>
        url === 'https://www.bing.com/'
          ? { status: 200, body: '', setCookie: 'MUID=warm' }
          : { status: 200, body: fixtureHtml },
      );
      _setTlsBackendForTests(fake.backend);

      await new BingEngine().search('first query');
      await new BingEngine().search('second query');

      expect(fake.createSession).toHaveBeenCalledTimes(1);
      const warmups = fake.calls.filter((c) => c.url === 'https://www.bing.com/');
      expect(warmups).toHaveLength(1);
      const searches = fake.calls.filter((c) => c.url.includes('/search?'));
      expect(searches.map((c) => c.sessionNo)).toEqual([1, 1]);
      expect(searches[1].cookieSent).toBe('MUID=warm');
    });

    it('shares one session and one warm-up between searches that start together', async () => {
      // WHY: the general and docs verticals can call Bing at the same moment on
      // a cold start. Each minting its own session would be the fresh-session
      // shape again, and would double the requests sent to Bing.
      const fake = makeFakeBackend((url) =>
        url === 'https://www.bing.com/' ? { status: 200, body: '' } : { status: 200, body: fixtureHtml },
      );
      _setTlsBackendForTests(fake.backend);

      await Promise.all([1, 2, 3, 4].map((i) => new BingEngine().search(`query ${i}`)));

      expect(fake.createSession).toHaveBeenCalledTimes(1);
      expect(fake.calls.filter((c) => c.url === 'https://www.bing.com/')).toHaveLength(1);
      expect(fake.calls.filter((c) => c.url.includes('/search?'))).toHaveLength(4);
    });

    it('sets no browser-name header; the profile names the browser', async () => {
      // WHY: a hand-set User-Agent that disagrees with the connection's own
      // fingerprint is the shape Bing answered with off-topic pages.
      const fake = makeFakeBackend(() => ({ status: 200, body: fixtureHtml }));
      _setTlsBackendForTests(fake.backend);

      await new BingEngine().search('react hooks', { language: 'en-GB,en;q=0.8' });

      for (const call of fake.calls) {
        const names = Object.keys(call.headers).map((h) => h.toLowerCase());
        expect(names.filter((h) => h === 'user-agent' || h.startsWith('sec-ch-ua'))).toEqual([]);
      }
      expect(fake.calls.at(-1)!.headers['Accept-Language']).toBe('en-GB,en;q=0.8');
    });

    it('keeps the same session and profile when a retry follows a refusal', async () => {
      // WHY: rotating to another browser name on retry breaks the one-identity
      // rule that made Bing answer on-topic. A retry goes out on the same session.
      let searches = 0;
      const fake = makeFakeBackend((url) => {
        if (url === 'https://www.bing.com/') return { status: 200, body: '' };
        searches += 1;
        return searches === 1 ? { status: 403, body: 'refused' } : { status: 200, body: fixtureHtml };
      });
      _setTlsBackendForTests(fake.backend);
      const engine = new BingEngine();
      expect('onRetry' in engine).toBe(false);

      const results = await wrapWithRetryAndBreaker(engine, { retryAttempts: 2 }).search('react hooks');

      expect(results.length).toBe(3);
      expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'windows' }]);
      expect(fake.calls.filter((c) => c.url.includes('/search?')).map((c) => c.sessionNo)).toEqual([1, 1]);
    });

    it('throws on a non-2xx answer so the retry and breaker see a failure', async () => {
      const fake = makeFakeBackend((url) =>
        url === 'https://www.bing.com/' ? { status: 200, body: '' } : { status: 503, body: 'busy' },
      );
      _setTlsBackendForTests(fake.backend);
      await expect(new BingEngine().search('react hooks')).rejects.toThrow('Bing returned 503');
    });

    it('gives up at the engine timeout, warm-up included', async () => {
      // WHY: the pool budgets each engine by its timeoutMs. A session that
      // ignored it would hold a search for the page-fetch timeout instead.
      // The shared warm-up runs on under its own (page-fetch) bound; keep that
      // short so the teardown is not left waiting on it.
      vi.stubEnv('FETCH_TIMEOUT_MS', '300');
      resetConfig();
      _setTlsBackendForTests({
        fetch: vi.fn(),
        createSession: vi.fn(async () => ({
          fetch: (_url: string, init?: { signal?: AbortSignal }) =>
            new Promise<never>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
            }),
          close: async () => {},
        })),
      });
      const started = Date.now();
      await expect(new BingEngine().search('react hooks', { timeoutMs: 100 })).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(2000);
    });

    it('carries the warm-up cookie through the session and writes nothing to the data directory', async () => {
      // WHY: Bing's cookies are a tracking identity. They live in memory for
      // one session and must never land in the data directory. This uses the
      // test backend, so it shows wigolo's side only; the native module's side
      // is tls-session-native-cookies.test.ts.
      const dataDir = mkdtempSync(join(tmpdir(), 'wigolo-bing-'));
      vi.stubEnv('WIGOLO_DATA_DIR', dataDir);
      resetConfig();
      try {
        const fake = makeFakeBackend((url) =>
          url === 'https://www.bing.com/'
            ? { status: 200, body: '', setCookie: 'MUID=secret' }
            : { status: 200, body: fixtureHtml },
        );
        _setTlsBackendForTests(fake.backend);
        await new BingEngine().search('first query');
        await new BingEngine().search('second query');
        await _resetBingSessionForTests();
        expect(fake.calls.at(-1)!.cookieSent).toBe('MUID=secret');
        expect(readdirSync(dataDir, { recursive: true })).toEqual([]);
      } finally {
        rmSync(dataDir, { recursive: true, force: true });
      }
    });

    it('sends the same request as a plain request when the tier is unavailable, and telemetry reports it degraded', async () => {
      // WHY: without the native module Bing still answers, but that lane
      // measured far worse. The request shape must not change, and the
      // engine telemetry must say the transport was degraded.
      _setTlsBackendForTests({ fetch: vi.fn() });
      const plain = vi.fn(async () => new Response(fixtureHtml, { status: 200 }));
      vi.stubGlobal('fetch', plain);

      const out = await runEnginesParallel([{ engine: new BingEngine() }], 'react hooks', { country: 'us' });

      expect(out[0]).toMatchObject({ engine: 'bing', ok: true, transport: 'degraded' });
      expect(getEngineTransport('bing')).toBe('degraded');
      expect(plain).toHaveBeenCalledTimes(1);
      const [calledUrl, init] = plain.mock.calls[0] as unknown as [string, RequestInit];
      const url = new URL(calledUrl);
      expect(url.searchParams.get('setlang')).toBe('en');
      expect(url.searchParams.get('form')).toBe('QBRE');
      expect(url.searchParams.has('mkt')).toBe(false);
      expect(url.searchParams.has('cc')).toBe(false);
      // The plain request names the same Windows Chrome browser the session would.
      expect((init.headers as Record<string, string>)['User-Agent']).toBe(profileUserAgent('chrome_142', 'windows'));
    });
  });

  it('parses results from Bing HTML', () => {
    const results = engine.parseResults(fixtureHtml, 10);
    expect(results.length).toBe(3);
    expect(results[0].title).toBe('React');
    expect(results[0].url).toBe('https://react.dev/');
    expect(results[0].snippet).toContain('library for web');
    expect(results[0].engine).toBe('bing');
  });

  it('assigns position-based relevance scores', () => {
    const results = engine.parseResults(fixtureHtml, 10);
    expect(results[0].relevance_score).toBeGreaterThan(results[2].relevance_score);
  });

  it('respects maxResults limit', () => {
    const results = engine.parseResults(fixtureHtml, 1);
    expect(results).toHaveLength(1);
  });
});
