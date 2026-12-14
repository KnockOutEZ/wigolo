import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BingEngine, _resetBingSessionForTests } from '../../../../src/search/engines/bing.js';
import { _setTlsBackendForTests } from '../../../../src/fetch/tls-tier.js';
import { _resetEngineTransports, getEngineTransport, profileUserAgent } from '../../../../src/fetch/tls-session.js';
import { runEnginesParallel, wrapWithRetryAndBreaker } from '../../../../src/search/core/engine-base.js';
import { isDatedOutOfWindow } from '../../../../src/search/core/time-range.js';
import { resetConfig } from '../../../../src/config.js';
import type { SearchEngineOptions } from '../../../../src/types.js';
import { makeFakeBackend } from '../../../helpers/fake-tls-session.js';

const debug = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/logger.js', () => ({
  createLogger: () => ({ debug, info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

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

  describe('results in another script', () => {
    // A Bing page whose results carry these titles and snippets.
    function page(rows: Array<[title: string, snippet: string]>): string {
      const items = rows.map(([title, snippet], i) =>
        `<li class="b_algo"><h2><a href="https://example${i}.test/">${title}</a></h2><div class="b_caption"><p>${snippet}</p></div></li>`,
      );
      return `<html><body><ol id="b_results">${items.join('')}</ol></body></html>`;
    }

    async function searchPage(query: string, html: string) {
      _setTlsBackendForTests(makeFakeBackend(() => ({ status: 200, body: html })).backend);
      return new BingEngine().search(query);
    }

    beforeEach(async () => {
      await _resetBingSessionForTests();
    });
    afterEach(cleanup);

    const english: Array<[string, string]> = Array.from({ length: 7 }, (_, i) => [
      `SQLAlchemy session.execute guide part ${i + 1}`,
      'Use Session.execute with select() and call scalars() to get ORM objects.',
    ]);
    const han: Array<[string, string]> = [
      ['SQLAlchemy 2.0 中文文档 会话执行', '使用 select 语句和 scalars 方法获取对象列表的完整说明'],
      ['session.execute 用法详解', '本文介绍如何在新版本中执行查询并返回标量结果'],
      ['scalars() 返回值说明 CSDN博客', '查询结果转换为对象的常见问题与解决方法汇总'],
    ];

    const cyrillic: Array<[string, string]> = [
      ['SQLAlchemy: выполнение запросов в сессии', 'Как вызвать метод и получить список объектов через новый интерфейс'],
    ];

    it('keeps all 7 English results and drops all 3 Han results for an English query', async () => {
      const out = await searchPage('sqlalchemy 2.0 session.execute select scalars', page([...english, ...han]));
      expect(out.map((r) => r.title)).toEqual(english.map(([t]) => t));
    });

    it('logs one drop count so a mixed page can be distinguished from a short response', async () => {
      debug.mockClear();
      await searchPage('sqlalchemy', page([...english, ...han]));
      expect(debug.mock.calls.filter(([msg]) => msg === 'Bing script filter')).toEqual([
        ['Bing script filter', { dropped: 3 }],
      ]);
    });

    it.each(['2 минуты назад', '3 小时前', '5 分鐘前'])('keeps short Latin text because %s before a hyphen is metadata', async prefix => {
      const out = await searchPage('api', page([['1', prefix + ' - Go']]));
      expect(out.map(r => r.snippet)).toEqual([prefix + ' - Go']);
    });

    it('drops short Han text because the English relative date before a hyphen is metadata', async () => {
      const out = await searchPage('api', page([['1', '2 hours ago - 指南']]));
      expect(out).toEqual([]);
    });

    it('drops the Han and Cyrillic results of an English query and keeps the 7 English ones', async () => {
      // WHY: even in its on-topic shape, Bing mixes Chinese and Russian pages
      // into English sets (1 to 4 per set in 3 to 7 of 20 probe sets). The
      // reader of an English query cannot use them, and they take its places.
      // Each dropped page names SQLAlchemy in Latin, but most of its letters are not Latin.
      const out = await searchPage('sqlalchemy 2.0 session.execute select scalars', page([
        ...english.slice(0, 3), han[0], ...english.slice(3, 5), han[1], cyrillic[0], ...english.slice(5),
      ]));
      expect(out.map((r) => r.title)).toEqual(english.map(([t]) => t));
    });

    it('keeps a result with an exact tie of Latin and non-Latin letters', async () => {
      // The title and snippet each contribute three letters. Neither script dominates.
      const out = await searchPage('SQL guide', page([['SQL', '数据库']]));
      expect(out.map((r) => r.title)).toEqual(['SQL']);
    });

    it('keeps English results that carry a stray CJK brand name', async () => {
      // WHY: English pages quote names in their own script (a ramen chain).
      // A few such letters do not make a page unreadable to an English
      // reader, so only a page mostly in another script is dropped.
      const rows: Array<[string, string]> = [
        ['Ichiran (一蘭) ramen review: is it worth the queue?', 'We tried the solo booths at the Shibuya branch and ranked the broth.'],
        ['Best ramen in Tokyo for first-timers', 'From 一蘭 to Afuri, the shops worth a detour and what to order.'],
      ];
      const out = await searchPage('best ramen tokyo', page(rows));
      expect(out).toHaveLength(rows.length);
    });

    const survey = "December 3, 2025–December 12, 2026 is the observation period covered by this week's Python TaskGroup survey.";

    it.each([
      [survey, undefined],
      ['Dec 3, 2025 · ', new Date(2025, 11, 3).toISOString()],
      ['December 3, 2025 — ', undefined],
      ['2025-12-03 - ', '2025-12-03T00:00:00.000Z'],
      ['2 years ago · ', undefined],
      ['Top 10, 2025 —', undefined],
    ])('preserves parseDateFromSnippet for "%s" because script counting must not change publication dates', (snippet, expected) => {
      const [result] = new BingEngine().parseResults(page([['Survey', snippet]]), 1);
      expect(result.published_date).toBe(expected);
    });

    it('keeps the survey because its observation period does not date the article', async () => {
      const out = await searchPage('Python TaskGroup', page([['Python TaskGroup survey', survey]]));
      expect(out.filter((r) => !isDatedOutOfWindow(r.published_date, '2026-11-12', undefined))).toHaveLength(1);
    });

    it.each([
      ['beijing eats', 'Beijing Eats', 'Top 10, 2025 — 北京十大餐厅排名及订位攻略'],
      ['reading habits', '如何养成阅读习惯', 'How to read more'],
      ['survey dates', '调查时间范围', 'December 3, 2025–北京'],
      ['seed dispersal', '种子与花粉的传播距离对比', 'Why seeds spread more'],
    ])('keeps %s because the snippet contains prose that resembles Bing metadata', async (query, title, snippet) => {
      const out = await searchPage(query, page([[title, snippet]]));
      expect(out.map((r) => r.title)).toEqual([title]);
    });

    it.each(['Dec 3, 2025 —', 'December 3, 2025 —', '2 years ago ·', '2 years ago —'])(
      'ignores "%s" because Bing adds the date regardless of page language',
      async (prefix) => {
        const out = await searchPage('sqlalchemy', page([
          ['SQLAlchemy', `${prefix} 使用新版本执行查询并返回`],
          english[0],
        ]));
        expect(out.map((r) => r.title)).toEqual([english[0][0]]);
      },
    );

    it.each(['...', '…'])('ignores "%s Read more" because Bing adds it to truncated snippets', async (ellipsis) => {
      const out = await searchPage('sqlalchemy session execute', page([
        ['SQLAlchemy', `Jan 15, 2025 · 使用新版本执行查询并返回${ellipsis} Read more`],
        english[0],
      ]));
      expect(out.map((r) => r.title)).toEqual([english[0][0]]);
    });

    it('counts prose because the relative date has no Bing separator', async () => {
      const out = await searchPage('sqlalchemy', page([
        ['SQLAlchemy', '2 years ago 使用新版本执行查询并返回对象列表'],
      ]));
      expect(out).toHaveLength(1);
    });

    it('keeps the page undated when a day count exceeds the date range', async () => {
      const out = await searchPage('sqlalchemy', page([
        ['SQLAlchemy', '999999999 days ago · Release notes'],
      ]));
      expect(out).toHaveLength(1);
      expect(out[0].published_date).toBeUndefined();
    });

    const units = ['second', 'minute', 'hour', 'day', 'week', 'month', 'year'];
    it.each(['', ...units.flatMap((unit) => [`1 ${unit} ago · `, `2 ${unit}s ago · `])])(
      'drops a mostly-Chinese result because "%s" contributes no page letters',
      async (prefix) => {
        const out = await searchPage('sqlalchemy session execute', page([
          ['SQLAlchemy', `${prefix}使用新版本执行查询并返回对象列表`],
          english[0],
        ]));
        expect(out.map((r) => r.title)).toEqual([english[0][0]]);
      },
    );

    it('keeps every result of a Chinese query that names a Latin product', async () => {
      // WHY: "python 异步 编程 教程" is a Chinese query with as many Latin
      // letters as Han ones. Classed Latin by letter count, it lost all 10 live
      // Chinese results, which read like these; any non-Latin letter in the
      // query makes it non-Latin, and a non-Latin query keeps its set.
      const rows: Array<[string, string]> = [
        ['Python 异步编程入门教程_协程与事件循环详解', '本文从零讲解协程、事件循环和任务的基本用法，并附上完整的示例代码'],
        ['Python异步编程完全指南 - 知乎', '异步编程是什么？为什么要用它？一文看懂并发与并行的区别'],
        ['廖雪峰的官方网站 异步编程教程', '用简单的例子说明如何编写异步代码，以及新手最常犯的错误'],
      ];
      const out = await searchPage('python 异步 编程 教程', page(rows));
      expect(out).toHaveLength(rows.length);
    });

    it('keeps the results of a Russian query that carry Latin product names', async () => {
      // WHY: Russian pages about Python quote its API in Latin (asyncio,
      // async/await). An 80% same-script rule lost 5 of 10 good live pages
      // for this query; a Cyrillic query now keeps its set.
      const rows: Array<[string, string]> = [
        ['Asyncio в Python: полное руководство', 'Разбираем async/await, asyncio.run, asyncio.gather и event loop на примерах'],
        ['Python asyncio: async def, await, Task, Future', 'Учебник по asyncio с примерами кода'],
        ['Асинхронное программирование в Python', 'Корутины, задачи и цикл событий простыми словами'],
      ];
      const out = await searchPage('асинхронное программирование python учебник', page(rows));
      expect(out).toHaveLength(rows.length);
    });

    it('keeps the Han-script results of a Han-script query, Latin site names included', async () => {
      // WHY: #810's Done-when. For a Chinese query the Chinese pages are the
      // answer; an 80% same-script rule lost 4 of 10 live ones to site names.
      const rows: Array<[string, string]> = [
        ['北京天气预报 一周天气', '北京今天多云转晴，气温三到十二度，北风二级'],
        ['Beijing Weather Forecast - 北京天气 - AccuWeather', 'Hourly and 10-day forecast, 空气质量 AQI'],
        ['北京天气 十五天预报', '查看北京未来十五天的天气变化和穿衣建议'],
      ];
      const out = await searchPage('北京 天气 预报', page(rows));
      expect(out).toHaveLength(rows.length);
    });

    it('keeps an English result whose snippet is empty', async () => {
      // WHY: Bing sometimes shows a real answer (the TypeScript docs) with no
      // snippet. A missing snippet is no sign of another script: the result is
      // judged on its title, which is Latin, so it is kept.
      const out = await searchPage('typescript 5.5 release notes', page([
        ['TypeScript: Documentation - TypeScript 5.5', ''],
        ...english.slice(0, 2),
      ]));
      expect(out.map((r) => r.title)).toContain('TypeScript: Documentation - TypeScript 5.5');
      expect(out).toHaveLength(3);
    });

    it('leaves the set unchanged when the query has only digits and symbols', async () => {
      // WHY: a query like an error code or port number has no script, so
      // there is nothing to judge a result's script against.
      const rows = [...english.slice(0, 2), ...han];
      const out = await searchPage(':::3000 127.0.0.1:8080', page(rows));
      expect(out).toHaveLength(rows.length);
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
