import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { EngineEntry } from '../../../../src/search/core/engine-base.js';
import { makeFakeBackend } from '../../../helpers/fake-tls-session.js';

// The real Bing adapter, on a fake session backend, is the only engine in the
// general and docs rosters, so each search shows exactly what Bing's session did.
const rosters: { general: EngineEntry[]; docs: EngineEntry[] } = { general: [], docs: [] };

vi.mock('../../../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => rosters.general,
  _resetGeneralEnginesForTest: () => {},
}));
vi.mock('../../../../src/search/core/verticals/docs.js', () => ({
  getDocsEngines: () => rosters.docs,
  _resetDocsEnginesForTest: () => {},
}));
vi.mock('../../../../src/search/content-fetch.js', () => ({ fetchContentForResults: vi.fn(async () => {}) }));

const { runV1Search } = await import('../../../../src/search/core/orchestrator.js');
const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');
const { BingEngine, _resetBingSessionForTests } = await import('../../../../src/search/engines/bing.js');
const { wrapWithRetryAndBreaker, _resetBreakersForTest } = await import('../../../../src/search/core/engine-base.js');
const { _setTlsBackendForTests } = await import('../../../../src/fetch/tls-tier.js');
const { _resetEngineTransports } = await import('../../../../src/fetch/tls-session.js');

const QUERY = 'python asyncio taskgroup';
const HOME = 'https://www.bing.com/';

function bingPage(titles: string[]): string {
  const items = titles
    .map((t, i) => `<li class="b_algo"><h2><a href="https://site${i}.example/page">${t}</a></h2><div class="b_caption"><p>${t}.</p></div></li>`)
    .join('');
  return `<html><body><ol id="b_results">${items}</ol></body></html>`;
}

// Decoy pages: what a Bing session that has turned off-topic serves, as HTTP 200.
const OFF_TOPIC = bingPage(['Chocolate cake recipe', 'Best hiking boots', 'Weather tomorrow', 'Cheap flights', 'Garden tools']);
const ON_TOPIC = bingPage([
  'Python asyncio TaskGroup tutorial',
  'asyncio TaskGroup in Python 3.11',
  'Using TaskGroup with asyncio',
  'Python asyncio docs',
]);

function bing(searchBody: () => string) {
  const fake = makeFakeBackend((url) =>
    url === HOME ? { status: 200, body: '', setCookie: 'MUID=warm' } : { status: 200, body: searchBody() },
  );
  _setTlsBackendForTests(fake.backend);
  return fake;
}

const pathsOn = (fake: ReturnType<typeof makeFakeBackend>, sessionNo: number) =>
  fake.calls.filter((c) => c.sessionNo === sessionNo).map((c) => new URL(c.url).pathname);

describe('a Bing session that served an off-topic set is renewed', () => {
  beforeEach(async () => {
    await _resetBingSessionForTests();
    _resetBreakersForTest();
    const entry: EngineEntry = { engine: wrapWithRetryAndBreaker(new BingEngine()), weight: 1, quality: 'medium' };
    rosters.general = [entry];
    rosters.docs = [entry];
  });
  afterEach(async () => {
    await _resetBingSessionForTests();
    _setTlsBackendForTests(null);
    _resetEngineTransports();
  });

  it('an off-topic set discards the session, and the next request makes one home-page visit on a new session', async () => {
    // WHY: a Bing session that gets off-topic pages gets them for every later
    // query it sends (spike #738). Keeping it would keep every Bing result
    // off-topic until the session expires; a new warmed session is the way out.
    let body = OFF_TOPIC;
    const fake = bing(() => body);

    const dropped = await runV1Search({ query: QUERY });
    expect(dropped.outcomes.find((o) => o.engine === 'bing')?.offQuery).toBe(true);

    body = ON_TOPIC;
    const next = await runV1Search({ query: QUERY });
    expect(next.outcomes.find((o) => o.engine === 'bing')?.ok).toBe(true);

    expect(fake.closed).toEqual([1]);
    expect(fake.createSession).toHaveBeenCalledTimes(2);
    expect(pathsOn(fake, 1)).toEqual(['/', '/search']);
    // One warm-up visit, then the query, on the new session.
    expect(pathsOn(fake, 2)).toEqual(['/', '/search']);
  });

  it('a second off-topic set in the same search does not renew again', async () => {
    // WHY: a renewal costs a home-page visit and a new identity. One search can
    // reach Bing more than once (here the docs pool, then its fallback to the
    // general pool); renewing on each would churn sessions inside one search
    // and send Bing a burst of warm-ups.
    const fake = bing(() => OFF_TOPIC);

    const out = await runV1Search({ query: QUERY, category: 'docs' });
    expect(out.outcomes.filter((o) => o.engine === 'bing' && o.offQuery)).toHaveLength(2);

    expect(fake.createSession).toHaveBeenCalledTimes(2);
    expect(fake.closed).toEqual([1]);

    // The session warmed after the one renewal is still the live one.
    await runV1Search({ query: QUERY });
    expect(fake.createSession).toHaveBeenCalledTimes(2);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search', '/search']);
  });

  it('the query search and its rewrite search in one call share one renewal', async () => {
    // WHY: a single-word query also dispatches a rewrite, so one search call
    // reaches Bing twice at once. Both sets come from the same bad session;
    // renewing once is enough, and a second renewal would throw away the
    // session the first one just asked for.
    const engine = new BingEngine();
    const renew = vi.spyOn(engine, 'onOffQuery');
    const entry: EngineEntry = { engine: wrapWithRetryAndBreaker(engine), weight: 1, quality: 'medium' };
    rosters.general = [entry];
    const fake = bing(() => OFF_TOPIC);

    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'useState', search_depth: 'fast', include_content: false, include_engine_outcomes: true },
      { router: undefined } as never,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // The rewrite really ran, and both of Bing's sets were dropped.
    expect(out.data.queries_executed).toHaveLength(2);
    expect(fake.calls.filter((c) => new URL(c.url).pathname === '/search')).toHaveLength(2);

    expect(renew).toHaveBeenCalledTimes(1);
    expect(fake.closed).toEqual([1]);
  });

  it('a Bing request still in flight when its session is discarded finishes on the old session', async () => {
    // WHY: the query and rewrite dispatches run at once, so one can discard the
    // session while the other's Bing request is still out. That request must
    // still return its answer, and a cookie its late response sets must stay
    // with the dropped session: the new session's identity is only what its
    // own warm-up gave it.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let searches = 0;
    const fake = makeFakeBackend((url) =>
      url === HOME
        ? { status: 200, body: '', setCookie: 'MUID=warm' }
        : { status: 200, body: ON_TOPIC, ...(++searches === 1 ? { setCookie: 'LATE=old' } : {}) },
    );
    _setTlsBackendForTests({
      ...fake.backend,
      createSession: async (opts: { browser?: string; os?: string }) => {
        const s = await fake.createSession(opts);
        return {
          ...s,
          fetch: async (url: string, init?: { headers?: Record<string, string>; method?: string; body?: string }) => {
            const r = await s.fetch(url, init);
            if (url !== HOME && searches === 1) await gate;
            return r;
          },
        };
      },
    });

    const engine = new BingEngine();
    const inFlight = engine.search(QUERY);
    await vi.waitFor(() => expect(pathsOn(fake, 1)).toEqual(['/', '/search']));

    await engine.onOffQuery();
    expect(fake.closed).toEqual([1]);
    await engine.search(QUERY);

    release();
    const late = await inFlight;
    expect(late.map((r) => r.title)).toContain('Python asyncio TaskGroup tutorial');

    await engine.search(QUERY);
    expect(fake.createSession).toHaveBeenCalledTimes(2);
    expect(fake.closed).toEqual([1]);
    const onNew = fake.calls.filter((c) => c.sessionNo === 2);
    expect(onNew.map((c) => new URL(c.url).pathname)).toEqual(['/', '/search', '/search']);
    for (const c of onNew.slice(1)) expect(c.cookieSent).toBe('MUID=warm');
  });

  it('a set mostly in another script than an English query renews the session', async () => {
    // WHY: a stuck session can serve unrelated Chinese and Russian pages. The
    // script filter (#810) drops them inside the engine, leaving fewer than
    // the 3 results the off-topic check needs, so that check never fires and
    // the stuck session would be kept for every later query.
    let body = bingPage([
      '红烧肉的家常做法大全', '今日天气预报查询', 'Купить авиабилеты дёшево', '最新电视剧排行榜', 'Рецепт настоящего борща', 'Cheap flights',
    ]);
    const fake = bing(() => body);

    const first = await runV1Search({ query: QUERY });
    expect(first.outcomes.find((o) => o.engine === 'bing')?.results).toHaveLength(1);

    body = ON_TOPIC;
    await runV1Search({ query: QUERY });
    expect(fake.closed).toEqual([1]);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search']);
  });

  it('a set that loses only a few results to the script filter keeps the session', async () => {
    // WHY: on-topic English sets carry 1 to 4 Chinese or Russian pages (#810's
    // probe). Renewing on each would pay a warm-up and a new identity for a
    // good session, and a new session is the one most likely to go off-topic.
    const fake = bing(() => ON_TOPIC.replace('</ol>', bingPage(['异步编程入门教程', 'Асинхронное программирование']).match(/<li.*<\/li>/)![0] + '</ol>'));

    const out = await runV1Search({ query: QUERY });
    expect(out.outcomes.find((o) => o.engine === 'bing')?.results).toHaveLength(4);
    await runV1Search({ query: QUERY });
    expect(fake.closed).toEqual([]);
    expect(pathsOn(fake, 1)).toEqual(['/', '/search', '/search']);
  });

  it('an on-topic set keeps the session, with no extra warm-up', async () => {
    // WHY: the warmed session is what keeps Bing on-topic. Renewing a good one
    // would throw that away and pay a warm-up visit for nothing.
    const fake = bing(() => ON_TOPIC);

    await runV1Search({ query: QUERY });
    await runV1Search({ query: QUERY });

    expect(fake.createSession).toHaveBeenCalledTimes(1);
    expect(fake.closed).toEqual([]);
    expect(pathsOn(fake, 1)).toEqual(['/', '/search', '/search']);
  });
});
