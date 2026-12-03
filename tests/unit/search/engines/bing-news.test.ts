import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { BingNewsEngine, _resetBingNewsSessionForTests } from '../../../../src/search/engines/bing-news.js';
import { _setTlsBackendForTests } from '../../../../src/fetch/tls-tier.js';
import { _resetEngineTransports, getEngineTransport, profileUserAgent } from '../../../../src/fetch/tls-session.js';
import { makeFakeBackend } from '../../../helpers/fake-tls-session.js';

describe('BingNewsEngine transport', () => {
  beforeEach(() => _resetBingNewsSessionForTests());
  afterEach(async () => {
    await _resetBingNewsSessionForTests();
    _setTlsBackendForTests(null);
    _resetEngineTransports();
    vi.unstubAllGlobals();
  });

  it('searches through one warmed Windows Chrome session and sets no browser-name header', async () => {
    // WHY: the news engine used to send a fixed Chrome 131 macOS name by hand
    // over a plain connection: a browser name the connection contradicts, on
    // the profile Bing answered off-topic. It now shares Bing's measured identity.
    const fake = makeFakeBackend(() => ({ status: 200, body: '<html></html>' }));
    _setTlsBackendForTests(fake.backend);

    await new BingNewsEngine().search('election results');
    await new BingNewsEngine().search('market news');

    expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'windows' }]);
    expect(fake.calls.map((c) => [c.sessionNo, new URL(c.url).pathname])).toEqual([
      [1, '/'],
      [1, '/search'],
      [1, '/search'],
    ]);
    for (const call of fake.calls) {
      const names = Object.keys(call.headers).map((h) => h.toLowerCase());
      expect(names.filter((h) => h === 'user-agent' || h.startsWith('sec-ch-ua'))).toEqual([]);
    }
    expect(new URL(fake.calls[1].url).searchParams.get('filters')).toBe('tnews');
  });

  it('keeps the news request parameters it had before the transport change', async () => {
    // WHY: this change moved the news engine onto a session and nothing else.
    // filters=tnews with form=YFNR is what renders the news-card layout the
    // parser reads; the English market default and the cc override for an
    // explicit country are the existing regional rules. Changing any of them
    // is a relevance change that needs its own measurement.
    const fake = makeFakeBackend(() => ({ status: 200, body: '<html></html>' }));
    _setTlsBackendForTests(fake.backend);

    await new BingNewsEngine().search('election results');
    await new BingNewsEngine().search('election results', { country: 'BD' });

    const [plain, regional] = fake.calls
      .filter((c) => c.url.includes('/search?'))
      .map((c) => Object.fromEntries(new URL(c.url).searchParams));
    expect(plain).toEqual({ q: 'election results', filters: 'tnews', form: 'YFNR', mkt: 'en-US', setlang: 'en' });
    expect(regional).toEqual({ q: 'election results', filters: 'tnews', form: 'YFNR', cc: 'bd' });
  });

  it('throws on a non-2xx answer so the retry and breaker see a failure', async () => {
    const fake = makeFakeBackend((url) =>
      url === 'https://www.bing.com/' ? { status: 200, body: '' } : { status: 429, body: 'slow down' },
    );
    _setTlsBackendForTests(fake.backend);
    await expect(new BingNewsEngine().search('election results')).rejects.toThrow('Bing News returned 429');
  });

  it('falls back to a plain request naming the same browser, reported as degraded', async () => {
    _setTlsBackendForTests({ fetch: vi.fn() });
    const plain = vi.fn(async () => new Response('<html></html>', { status: 200 }));
    vi.stubGlobal('fetch', plain);

    await new BingNewsEngine().search('election results');

    expect(getEngineTransport('bing_news')).toBe('degraded');
    const init = (plain.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['User-Agent']).toBe(profileUserAgent('chrome_142', 'windows'));
  });
});

describe('BingNewsEngine.parseResults', () => {
  const engine = new BingNewsEngine();

  it('parses a legacy .news-card layout with .news_dt date', () => {
    const html = `
      <html><body>
      <li class="news-card">
        <h3><a href="https://news.example/story-1">First story</a></h3>
        <div class="snippet">Quarterly results beat expectations.</div>
        <div class="source">
          <time class="news_dt">Jan 15, 2025</time>
        </div>
      </li>
      </body></html>
    `;

    const results = engine.parseResults(html, 5);
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('First story');
    expect(results[0].url).toBe('https://news.example/story-1');
    expect(results[0].snippet).toContain('Quarterly results');
    expect(results[0].engine).toBe('bing_news');
    expect(results[0].published_date).toMatch(/^2025-01-15/);
  });

  it('parses modern .news-card-body cards with a relative time', () => {
    const html = `
      <html><body>
      <div class="news-card-body">
        <a class="news-card-title" href="https://news.example/story-2">Second story</a>
        <div class="news-card-body-text">Major announcement today.</div>
        <span aria-label="3 hours ago">3 hours ago</span>
      </div>
      </body></html>
    `;

    const results = engine.parseResults(html, 5);
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('Second story');
    expect(results[0].published_date).toBeDefined();
  });

  it('decodes /ck/a tracker URLs in the link href', () => {
    const target = 'https://news.example/wrapped';
    const encoded = Buffer.from(target).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const trackerUrl = `https://www.bing.com/ck/a?u=a1${encoded}`;

    const html = `
      <html><body>
      <li class="news-card">
        <h3><a href="${trackerUrl}">Wrapped story</a></h3>
        <div class="snippet">Body text.</div>
      </li>
      </body></html>
    `;

    const results = engine.parseResults(html, 5);
    expect(results[0].url).toBe(target);
  });

  it('respects the maxResults cap', () => {
    const cards = Array.from({ length: 6 }, (_, i) => `
      <li class="news-card">
        <h3><a href="https://news.example/s/${i}">Story ${i}</a></h3>
        <div class="snippet">Snippet ${i}</div>
      </li>
    `).join('');
    const html = `<html><body>${cards}</body></html>`;

    const results = engine.parseResults(html, 3);
    expect(results).toHaveLength(3);
  });

  it('drops items missing either title or URL', () => {
    const html = `
      <html><body>
      <li class="news-card"><h3><a href="">No href</a></h3></li>
      <li class="news-card"><h3><a href="https://news.example/ok">OK</a></h3><div class="snippet">x</div></li>
      </body></html>
    `;

    const results = engine.parseResults(html, 5);
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('OK');
  });

  it('falls back to b_algo when the news rail renders inline', () => {
    const html = `
      <html><body>
      <li class="b_algo">
        <h2><a href="https://news.example/inline">Inline story</a></h2>
        <p class="b_caption"><span aria-label="2 days ago">2 days ago</span> Some context.</p>
      </li>
      </body></html>
    `;

    const results = engine.parseResults(html, 5);
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('Inline story');
  });
});
