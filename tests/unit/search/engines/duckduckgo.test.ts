import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuckDuckGoEngine, _resetDuckDuckGoSessionForTests } from '../../../../src/search/engines/duckduckgo.js';
import { isCaptchaHtml } from '../../../../src/search/engines/challenge-page.js';
import { _setTlsBackendForTests } from '../../../../src/fetch/tls-tier.js';
import { _resetEngineTransports, profileUserAgent } from '../../../../src/fetch/tls-session.js';
import {
  BreakerOpenError,
  EngineChallengeError,
  resetBreakers,
  runEnginesParallel,
  wrapWithRetryAndBreaker,
} from '../../../../src/search/core/engine-base.js';
import { readEngineRecord, restRemainingMs } from '../../../../src/search/core/engine-ledger.js';
import { resetConfig } from '../../../../src/config.js';
import { makeFakeBackend } from '../../../helpers/fake-tls-session.js';

const fixtureHtml = readFileSync('tests/fixtures/search/duckduckgo-results.html', 'utf-8');

async function cleanup(): Promise<void> {
  await _resetDuckDuckGoSessionForTests();
  _setTlsBackendForTests(null);
  _resetEngineTransports();
  resetBreakers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetConfig();
}

describe('DuckDuckGoEngine', () => {
  const engine = new DuckDuckGoEngine();

  it('has name set to duckduckgo', () => {
    expect(engine.name).toBe('duckduckgo');
  });

  it('parses results from DDG lite HTML', () => {
    const results = engine.parseResults(fixtureHtml, 10);
    expect(results.length).toBe(3);
    expect(results[0].title).toBe('React – Learn');
    expect(results[0].url).toBe('https://react.dev/learn');
    expect(results[0].snippet).toContain('official React');
    expect(results[0].engine).toBe('duckduckgo');
  });

  it('assigns position-based relevance scores', () => {
    const results = engine.parseResults(fixtureHtml, 10);
    expect(results[0].relevance_score).toBeGreaterThan(results[1].relevance_score);
    expect(results[1].relevance_score).toBeGreaterThan(results[2].relevance_score);
  });

  it('respects maxResults limit', () => {
    const results = engine.parseResults(fixtureHtml, 2);
    expect(results).toHaveLength(2);
  });

  it('returns empty array for empty HTML', () => {
    const results = engine.parseResults('<html><body></body></html>', 10);
    expect(results).toEqual([]);
  });

  it('unwraps DDG redirect URLs to the canonical target', () => {
    const wrapped = [
      '<html><body><table>',
      '<tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Freact.dev%2Flearn&rut=abc">React</a></td></tr>',
      '<tr><td class="result-snippet">official React</td></tr>',
      '<tr><td><a class="result-link" href="https://lite.duckduckgo.com/l/?uddg=https%3A%2F%2Fdocs.python.org%2F3%2F">Python docs</a></td></tr>',
      '<tr><td class="result-snippet">Python documentation</td></tr>',
      '</table></body></html>',
    ].join('');
    const results = engine.parseResults(wrapped, 10);
    expect(results).toHaveLength(2);
    expect(results[0].url).toBe('https://react.dev/learn');
    expect(results[1].url).toBe('https://docs.python.org/3/');
  });

  it('leaves non-redirect URLs untouched', () => {
    const html = [
      '<html><body><table>',
      '<tr><td><a class="result-link" href="https://example.com/page">Example</a></td></tr>',
      '<tr><td class="result-snippet">Plain link</td></tr>',
      '</table></body></html>',
    ].join('');
    const results = engine.parseResults(html, 10);
    expect(results).toHaveLength(1);
    expect(results[0].url).toBe('https://example.com/page');
  });

  describe('form request through one browser session', () => {
    let fake: ReturnType<typeof makeFakeBackend>;
    beforeEach(async () => {
      await _resetDuckDuckGoSessionForTests();
      fake = makeFakeBackend((url, init) =>
        init.method === 'GET' ? { status: 200, body: '<form action="/lite/"></form>', setCookie: 'kl=wt-wt' } : { status: 200, body: fixtureHtml },
      );
      _setTlsBackendForTests(fake.backend);
    });
    afterEach(cleanup);

    it('visits the form page once, then submits the query as a POST form on the same session', async () => {
      // WHY: measured from a developer machine with a Chrome connection
      // profile, the no-script endpoint challenged the query sent as a GET
      // (2 of 2) and answered it as a POST form 20 of 20. Plain Node requests
      // were challenged at once, so the request rides the browser session.
      const results = await new DuckDuckGoEngine().search('sqlite fts5 tokenizer');

      expect(results.length).toBe(3);
      expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'macos' }]);
      expect(fake.calls.map((c) => [c.sessionNo, c.method, c.url])).toEqual([
        [1, 'GET', 'https://lite.duckduckgo.com/lite/'],
        [1, 'POST', 'https://lite.duckduckgo.com/lite/'],
      ]);
      const post = fake.calls[1];
      expect(post.cookieSent).toBe('kl=wt-wt');
      expect(Object.fromEntries(new URLSearchParams(post.body))).toEqual({ q: 'sqlite fts5 tokenizer', kl: '', df: '' });
      expect(post.headers).toMatchObject({
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://lite.duckduckgo.com',
        Referer: 'https://lite.duckduckgo.com/lite/',
        'Sec-Fetch-Site': 'same-origin',
        'Accept-Language': 'en-US,en;q=0.9',
      });
    });

    it('puts the region in the form as kl=<country>-<lang>', async () => {
      await new DuckDuckGoEngine().search('q', { country: 'GB', language: 'en-GB' });
      expect(new URLSearchParams(fake.calls.at(-1)!.body).get('kl')).toBe('gb-en');
      expect(fake.calls.at(-1)!.headers['Accept-Language']).toBe('en-GB');
    });

    it('reuses one session across queries and engine instances, and sets no browser-name header', async () => {
      // WHY: three verticals each hold a DuckDuckGoEngine. One identity for the
      // process; a hand-set User-Agent that disagrees with the connection's
      // own fingerprint is the mismatch that gets requests judged as a bot.
      const engine = new DuckDuckGoEngine();
      expect('onRetry' in engine).toBe(false);
      await engine.search('first');
      await new DuckDuckGoEngine().search('second');

      expect(fake.createSession).toHaveBeenCalledTimes(1);
      expect(fake.calls.filter((c) => c.method === 'GET')).toHaveLength(1);
      for (const call of fake.calls) {
        const names = Object.keys(call.headers).map((h) => h.toLowerCase());
        expect(names.filter((h) => h === 'user-agent' || h.startsWith('sec-ch-ua'))).toEqual([]);
      }
    });

    it('never asks for a second page', async () => {
      // WHY: a further page needs the token the first page carries. The
      // adapter reads only the first page, even when it holds fewer results
      // than asked for, so it never sends a page request without that token.
      await new DuckDuckGoEngine().search('q', { maxResults: 50 });
      const posts = fake.calls.filter((c) => c.method === 'POST');
      expect(posts).toHaveLength(1);
      expect(new URLSearchParams(posts[0].body).has('s')).toBe(false);
      expect(new URLSearchParams(posts[0].body).has('vqd')).toBe(false);
    });

    it('sends the same form as a plain request when the tier is unavailable, and reports it degraded', async () => {
      _setTlsBackendForTests({ fetch: vi.fn() });
      const plain = vi.fn(async (_url: string, _init?: RequestInit) => new Response(fixtureHtml, { status: 200 }));
      vi.stubGlobal('fetch', plain);

      const out = await runEnginesParallel([{ engine: new DuckDuckGoEngine() }], 'react hooks');

      expect(out[0]).toMatchObject({ engine: 'duckduckgo', ok: true, transport: 'degraded' });
      expect(plain).toHaveBeenCalledTimes(1);
      expect(plain.mock.calls[0][0]).toBe('https://lite.duckduckgo.com/lite/');
      expect(plain.mock.calls[0][1]).toMatchObject({ method: 'POST' });
      expect(new URLSearchParams(plain.mock.calls[0][1]!.body as string).get('q')).toBe('react hooks');
      expect((plain.mock.calls[0][1]!.headers as Record<string, string>)['User-Agent']).toBe(profileUserAgent('chrome_142', 'macos'));
    });
  });

  describe('challenge responses', () => {
    let dataDir: string;
    beforeEach(async () => {
      await _resetDuckDuckGoSessionForTests();
      dataDir = mkdtempSync(join(tmpdir(), 'wigolo-ddg-'));
      vi.stubEnv('WIGOLO_DATA_DIR', dataDir);
      resetConfig();
    });
    afterEach(async () => {
      await cleanup();
      rmSync(dataDir, { recursive: true, force: true });
    });

    function serve(search: () => { status: number; body: string }) {
      const fake = makeFakeBackend((_url, init) => (init.method === 'GET' ? { status: 200, body: '' } : search()));
      _setTlsBackendForTests(fake.backend);
      return fake;
    }

    it('a 202 challenge is not retried, is recorded in the ledger as a challenge, and rests the engine', async () => {
      // WHY: retrying at once after a challenge makes the block worse; late
      // challenges reached real browsers on the same address too, so they are
      // a limit on the address. One request, then the engine rests and later
      // searches send nothing until the rest ends.
      const fake = serve(() => ({ status: 202, body: '<html><body>Select all squares containing a duck</body></html>' }));
      const wrapped = wrapWithRetryAndBreaker(new DuckDuckGoEngine(), { retryAttempts: 3 });

      await expect(wrapped.search('q')).rejects.toBeInstanceOf(EngineChallengeError);

      expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
      const record = readEngineRecord('duckduckgo');
      expect(record).toMatchObject({ reason: 'challenge', consecutiveFailures: 1 });
      expect(restRemainingMs('duckduckgo')).toBeGreaterThan(9 * 60_000);

      await expect(wrapped.search('again')).rejects.toBeInstanceOf(BreakerOpenError);
      expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    });

    describe('the rest after a challenge', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      const posts = (fake: ReturnType<typeof serve>) =>
        fake.calls.filter((c) => c.method === 'POST').map((c) => new URLSearchParams(c.body).get('q'));

      it('a challenge followed by a query that would work still rests the engine ten minutes', async () => {
        // WHY: on shared datacenter addresses some queries alone draw a
        // challenge and the next query would work. A shorter first rest, or
        // none, was measured for #855 and did not keep the engine answering:
        // challenged queries come in runs, and one search sends both the query
        // and its bare error token, so the second challenge came at once. A real
        // block looks the same, so the rule stays ten minutes from the first
        // challenge, and the query after it is not sent.
        const fake = serve(() => {
          const q = new URLSearchParams(fake.calls.at(-1)!.body).get('q');
          return q === 'err: (x)' ? { status: 202, body: '' } : { status: 200, body: fixtureHtml };
        });
        const wrapped = wrapWithRetryAndBreaker(new DuckDuckGoEngine(), { retryAttempts: 3 });

        await expect(wrapped.search('err: (x)')).rejects.toBeInstanceOf(EngineChallengeError);
        expect(restRemainingMs('duckduckgo')).toBe(10 * 60_000);
        vi.setSystemTime(Date.now() + 9 * 60_000);
        await expect(wrapped.search('err')).rejects.toBeInstanceOf(BreakerOpenError);

        vi.setSystemTime(Date.now() + 60_000);
        await expect(wrapped.search('err')).resolves.toHaveLength(3);
        expect(readEngineRecord('duckduckgo')).toMatchObject({ consecutiveFailures: 0, restingUntil: 0 });
        expect(posts(fake)).toEqual(['err: (x)', 'err']);
      });

      it('a challenge after each rest rests the engine again: one request per ten minutes on a block', async () => {
        // WHY: on a real block every request is challenged. Each rest ends in
        // one request, and its challenge starts the next rest, so the address
        // is asked once every ten minutes and no more often.
        const fake = serve(() => ({ status: 202, body: '' }));
        const wrapped = wrapWithRetryAndBreaker(new DuckDuckGoEngine(), { retryAttempts: 3 });

        await expect(wrapped.search('a')).rejects.toBeInstanceOf(EngineChallengeError);
        await expect(wrapped.search('b')).rejects.toBeInstanceOf(BreakerOpenError);
        vi.setSystemTime(Date.now() + 10 * 60_000);
        await expect(wrapped.search('c')).rejects.toBeInstanceOf(EngineChallengeError);
        expect(readEngineRecord('duckduckgo')).toMatchObject({ reason: 'challenge', consecutiveFailures: 2 });
        expect(restRemainingMs('duckduckgo')).toBe(10 * 60_000);
        await expect(wrapped.search('d')).rejects.toBeInstanceOf(BreakerOpenError);
        expect(posts(fake)).toEqual(['a', 'c']);
      });
    });

    it('a 202 with no challenge markers in its body is still a challenge', async () => {
      // WHY: DuckDuckGo answers 202 only for its challenge; the body's wording
      // changes, the status does not.
      serve(() => ({ status: 202, body: '<html><body></body></html>' }));
      await expect(new DuckDuckGoEngine().search('q')).rejects.toBeInstanceOf(EngineChallengeError);
    });

    it('a 200 challenge page is not retried either', async () => {
      const fake = serve(() => ({
        status: 200,
        body: '<html><head><title>Captcha</title></head><body>Select all squares containing a duck</body></html>',
      }));

      await expect(wrapWithRetryAndBreaker(new DuckDuckGoEngine(), { retryAttempts: 3 }).search('q')).rejects.toBeInstanceOf(
        EngineChallengeError,
      );

      expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
      expect(readEngineRecord('duckduckgo')?.reason).toBe('challenge');
    });

    it('a challenge page served with an error status is a challenge, not a retryable error', async () => {
      // WHY: the status a challenge page comes with is DuckDuckGo's choice.
      // Read as a plain 403, it would be retried at once and rested as a
      // generic error instead of a challenge.
      const fake = serve(() => ({ status: 403, body: '<html><body><form id="challenge-form" action="/x"></form></body></html>' }));

      await expect(wrapWithRetryAndBreaker(new DuckDuckGoEngine(), { retryAttempts: 3 }).search('q')).rejects.toBeInstanceOf(
        EngineChallengeError,
      );

      expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
      expect(readEngineRecord('duckduckgo')?.reason).toBe('challenge');
    });

    it('other failures still get their one retry, on the same session', async () => {
      // WHY: only a challenge means "stop asking from here". A passing 503 is
      // worth one more try, and that try keeps the same browser identity.
      let posts = 0;
      const fake = serve(() => (++posts === 1 ? { status: 503, body: 'busy' } : { status: 200, body: fixtureHtml }));

      const results = await wrapWithRetryAndBreaker(new DuckDuckGoEngine(), { retryAttempts: 2 }).search('q');

      expect(results.length).toBe(3);
      expect(fake.calls.filter((c) => c.method === 'POST').map((c) => c.sessionNo)).toEqual([1, 1]);
      expect(fake.created).toHaveLength(1);
    });

    it('returns results when a result page also carries a captcha widget', async () => {
      // WHY: a page that parsed to results is a result page; the challenge
      // check must not throw it away and rest the engine for ten minutes.
      const page = fixtureHtml
        .replace('<body>', '<body><div class="g-recaptcha" data-sitekey="k"></div>')
        .replace('React – Learn', 'hcaptcha vs g-recaptcha – Learn');
      expect(isCaptchaHtml(page)).toBe(true);
      serve(() => ({ status: 200, body: page }));
      const results = await new DuckDuckGoEngine().search('q');
      expect(results.length).toBe(3);
      expect(results[0].title).toContain('hcaptcha');
    });
  });
});

describe('isCaptchaHtml', () => {
  it('matches challenge-page structure', () => {
    expect(isCaptchaHtml('<html><head><title>Captcha</title></head></html>')).toBe(true);
    expect(isCaptchaHtml('<iframe src="https://newassets.hcaptcha.com/captcha/v1/x"></iframe>')).toBe(true);
    expect(isCaptchaHtml('<script src="https://www.google.com/recaptcha/api.js"></script>')).toBe(true);
    expect(isCaptchaHtml('<div class="g-recaptcha" data-sitekey="k"></div>')).toBe(true);
    expect(isCaptchaHtml('<form id="challenge-form" action="/x"></form>')).toBe(true);
    expect(isCaptchaHtml('<body>Select all squares containing a duck</body>')).toBe(true);
  });

  it('MUST-NOT-FIRE: captcha words in titles, snippets or the query box', () => {
    const page = `<html><head><title>hcaptcha at DuckDuckGo</title></head><body>
      <input name="q" value="hcaptcha vs g-recaptcha challenge-form">
      <a class="result-link" href="https://example.com">hCaptcha vs g-recaptcha</a>
      <td class="result-snippet">How cf-challenge and challenge-form pages work.</td>
    </body></html>`;
    expect(isCaptchaHtml(page)).toBe(false);
  });
});
