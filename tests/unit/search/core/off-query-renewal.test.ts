import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDatabase, initDatabase, closeDatabase } from '../../../../src/cache/db.js';
import type { SamplingCapableServer } from '../../../../src/search/sampling.js';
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
vi.mock('../../../../src/integrations/cloud/llm/run.js', () => ({ isLlmConfiguredWithKeyStore: async () => false }));
vi.mock('../../../../src/search/content-fetch.js', () => ({ fetchContentForResults: vi.fn(async () => {}) }));
vi.mock('../../../../src/search/validator.js', () => ({ validateLinks: async (results: unknown[]) => results }));

// Every logger's info line, so a test can see whether a renewal was announced.
const logDebug = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/logger.js', () => ({
  createLogger: () => ({ debug: logDebug, info: logInfo, warn: vi.fn(), error: vi.fn() }),
}));

const { runV1Search } = await import('../../../../src/search/core/orchestrator.js');
const { HybridSearchProvider } = await import('../../../../src/search/hybrid/router.js');
const { LegacySearxngProvider } = await import('../../../../src/search/legacy/searxng-provider.js');
const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');
const { BingEngine, _resetBingSessionForTests } = await import('../../../../src/search/engines/bing.js');
const { wrapWithRetryAndBreaker, _resetBreakersForTest } = await import('../../../../src/search/core/engine-base.js');
const { _setTlsBackendForTests } = await import('../../../../src/fetch/tls-tier.js');
const { _resetEngineTransports } = await import('../../../../src/fetch/tls-session.js');

const QUERY = 'python asyncio taskgroup';
const HOME = 'https://www.bing.com/';

function bingPage(titles: string[], firstSnippet?: string): string {
  const items = titles
    .map((t, i) => `<li class="b_algo"><h2><a href="https://site${i}.example/page">${t}</a></h2><div class="b_caption"><p>${i === 0 && firstSnippet ? firstSnippet : t + '.'}</p></div></li>`)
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

function bing(searchBody: (url: string) => string) {
  const fake = makeFakeBackend((url) =>
    url === HOME ? { status: 200, body: '', setCookie: 'MUID=warm' } : { status: 200, body: searchBody(url) },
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

  it.each(['cache', 'default'] as const)('logs zero drops so an empty fresh legacy search is counted in %s mode', async mode => {
    const engine = new BingEngine();
    const search = vi.spyOn(engine, 'search').mockResolvedValue([]);
    logDebug.mockClear();
    const out = await new LegacySearxngProvider().search(
      { query: QUERY, mode, force_refresh: true, search_engines: ['bing'] },
      { engines: [engine], router: {} as never },
    );
    expect(search).toHaveBeenCalled();
    expect(out).toMatchObject({ ok: false, error: 'no_results' });
    expect(logDebug.mock.calls.filter(([msg]) => msg === 'Bing script filter')).toEqual([
      ['Bing script filter', { dropped: 0 }],
    ]);
  });

  for (const path of ['legacy', 'hybrid']) {
    it.each([{ value: QUERY }, { value: [QUERY] }])(`${path} excludes cake because the full Bing batch fails the language check (%j)`, async ({ value }) => {
      const weather = ['北京', '上海', '广州', '深圳'].map((city) => city + '今日天气预报和未来一周气温降雨变化情况');
      bing(() => bingPage([...weather, 'Easy chocolate birthday cake recipe']));
      const tutorial = 'Python asyncio TaskGroup tutorial';
      const duck = {
        name: 'duckduckgo',
        async search() {
          return [{ title: tutorial, url: 'https://docs.example/tutorial', snippet: tutorial,
            engine: 'duckduckgo', relevance_score: 1 }];
        },
      };
      const legacy = new LegacySearxngProvider();
      const provider = path === 'legacy' ? legacy : new HybridSearchProvider(new CoreSearchProvider(), legacy);
      const out = await provider.search(
        { query: value, search_depth: 'fast', include_content: false, force_refresh: true },
        { engines: [new BingEngine(), duck], router: {} as never },
      );
      expect(out.ok && out.data.results.map((r) => r.title)).toEqual([tutorial]);
    });
  }

  const guides = ['基础', '进阶'].map((level) => 'SQLAlchemy session ' + level + '数据库会话管理事务处理和连接池配置详细使用指南');
  it.each([{ query: ['error TS2345 如何解决'] }, { query: 'error TS2345 如何解决' }])(
    'keeps the guide because the bare error code inherits its caller script (%j)', async ({ query }) => {
      const guide = 'TS2345 类型错误的原因和解决方法详细指南';
      bing((url) => bingPage(new URL(url).searchParams.get('q') === '"TS2345"' ? [guide] : []));
      const out = await new CoreSearchProvider().search(
        { query, search_depth: 'fast', force_refresh: true },
        { engines: [new BingEngine()], router: {} as never },
      );
      expect(out.ok && out.data.results.map((r) => r.title)).toEqual([guide]);
    });

  const shared = '3000 端口冲突的排查方法';
  for (const path of ['core', 'legacy', 'hybrid']) {
    it.each([['port 3000', '端口 3000'], ['端口 3000', 'port 3000']])(
      path + ' keeps a shared guide because one caller uses Han (%s first)', async (a, b) => {
        bing(() => bingPage([shared]));
        const core = new CoreSearchProvider();
        const legacy = new LegacySearxngProvider();
        const provider = path === 'core' ? core : path === 'legacy' ? legacy : new HybridSearchProvider(core, legacy);
        const out = await provider.search(
          { query: [a, b], language: 'zh', search_depth: 'fast', force_refresh: true },
          { engines: [new BingEngine()], router: {} as never },
        );
        expect(out.ok && out.data.results.map((r) => r.title)).toEqual([shared]);
      });
  }

  for (const path of ['core', 'legacy', 'hybrid', 'hybrid fallback']) {
    const variants = ['example:443/page', 'example/page#setup', 'example/page?ref_src=bing', 'example/page/amp'];
    it.each(variants.flatMap(url => [
      [url, 'port 3000', '端口 3000'], [url, '端口 3000', 'port 3000'],
    ]))(
      path + ' keeps the capped guide because %s identifies the same Han contribution (%s first)', async (variant, a, b) => {
        bing((url) => {
          const page = bingPage([shared]);
          return new URL(url).searchParams.get('q') === '端口 3000'
            ? page.replace('example/page', variant) : page;
        });
        const core = new CoreSearchProvider();
        const legacy = new LegacySearxngProvider();
        if (path === 'hybrid fallback') rosters.general = [];
        const provider = path === 'core' ? core : path === 'legacy' ? legacy : new HybridSearchProvider(core, legacy);
        const out = await provider.search(
          { query: [a, b], max_results: 1, language: 'zh', search_depth: 'fast', force_refresh: true },
          { engines: [new BingEngine()], router: {} as never },
        );
        expect(out.ok && out.data.results.map((r) => r.title)).toEqual([shared]);
      });
  }

  const page = 'https://site0.example/page';
  const variants = ['#setup', '#:~:text=port', '?ref_src=ddg', '/amp'];
  function duckGuide(suffix: string, onlyQuery?: string) {
    return {
      name: 'duckduckgo',
      async search(query: string) {
        if (onlyQuery && query !== onlyQuery) return [];
        return [{ title: shared, url: page + suffix, snippet: shared,
          engine: 'duckduckgo', relevance_score: 1 }];
      },
    };
  }

  it.each(variants)('keeps the core guide because fallback also found it at %s before the hybrid cap', async suffix => {
    bing(() => bingPage([shared]));
    const provider = new HybridSearchProvider(new CoreSearchProvider(), new LegacySearxngProvider());
    const out = await provider.search(
      { query: ['port 3000'], language: 'zh', include_domains: ['site0.example'], max_results: 1, search_depth: 'fast', force_refresh: true },
      { engines: [duckGuide(suffix)], router: {} as never },
    );
    expect(out.ok && out.data.engines_used).toContain('duckduckgo');
    expect(out.ok && out.data.results).toMatchObject([{ url: page, title: shared }]);
  });

  it('keeps the guide because fallback found it below its own result cap', async () => {
    bing(() => bingPage([shared]));
    const duck = duckGuide('/amp');
    const fallback = new LegacySearxngProvider();
    const search = vi.spyOn(fallback, 'search');
    const provider = new HybridSearchProvider(new CoreSearchProvider(), fallback);
    const out = await provider.search(
      { query: ['port 3000'], language: 'zh', include_domains: ['site0.example'],
        max_results: 1, search_depth: 'fast', force_refresh: true },
      { engines: [{ ...duck, async search(query: string) {
        const [guide] = await duck.search(query);
        return [{ ...guide, title: 'port 3000', url: page + '2' }, { ...guide, relevance_score: 0.1 }];
      } }], router: {} as never },
    );
    const capped = await search.mock.results[0].value;
    expect(capped.data.results).toMatchObject([{ url: page + '2' }]);
    expect(out.ok && out.data.results).toMatchObject([{ url: page, title: shared }]);
  });

  it.each(variants)('keeps the warm guide because the cache loses the second query contribution at %s', async suffix => {
    bing(() => bingPage([shared]));
    const duck = duckGuide(suffix, 'port 3000 setup');
    rosters.general.push({ engine: duck, quality: 'medium' });
    const provider = new CoreSearchProvider();
    const input = { query: ['port 3000', 'port 3000 setup'], language: 'zh', max_results: 1,
      search_depth: 'fast' as const, include_content: false };
    const ctx = { engines: [new BingEngine(), duck], router: {} as never };
    initDatabase(':memory:');
    try {
      const cold = await provider.search(input, ctx);
      const warm = await provider.search(input, ctx);
      expect(cold.ok && cold.data.results).toMatchObject([{ url: page, title: shared }]);
      expect(warm.ok && warm.data.results).toMatchObject([{ url: page, title: shared, cached: true }]);
    } finally {
      closeDatabase();
    }
  });

  it('keeps the guide because a second engine independently returned its URL', async () => {
    bing(() => bingPage([shared]));
    const duck = {
      name: 'duckduckgo',
      async search() {
        return [{ title: shared, url: 'https://site0.example/page', snippet: shared,
          engine: 'duckduckgo', relevance_score: 1 }];
      },
    };
    rosters.general.push({ engine: duck, quality: 'medium' });
    const out = await new CoreSearchProvider().search(
      { query: 'port 3000', search_depth: 'fast', force_refresh: true },
      { engines: [new BingEngine(), duck], router: {} as never },
    );
    expect(out.ok && out.data.results.map((r) => r.title)).toEqual([shared]);
  });

  function datedBing(rows = guides, secondUrl = 'https://site1.example/page') {
    const titles = [...rows, 'Chocolate birthday cake recipe'];
    return bing(() => {
      let i = 0;
      return bingPage(titles).replace('https://site1.example/page', secondUrl).replace(/<p>/g, () => '<p>' + (i++ < 2 ? 'Dec 1, 2026' : 'Jan 1, 2019') + ' · ');
    });
  }

  const samplingWarning = 'Client does not support MCP sampling; returning heuristic key-point summary instead of synthesized answer | ' +
    'WIGOLO_LLM_PROVIDER not set and no provider API key detected (ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY / GROQ_API_KEY, or WIGOLO_LLM_API_KEY with WIGOLO_LLM_PROVIDER set)';

  async function readGuides(
    rows: string[], mode?: 'core' | 'hybrid' | 'legacy',
    fallback?: 'real' | 'same' | 'different' | 'unavailable',
    format: 'answer' | 'stream_answer' = 'answer',
    warning?: string,
    samplingServer?: SamplingCapableServer,
    maxResults = 1,
    includeXml = true,
    urls: { second?: string; fallback?: string } = {},
  ) {
    const core = new CoreSearchProvider();
    const legacy = new LegacySearxngProvider();
    const provider = mode === 'hybrid' ? new HybridSearchProvider(core, legacy, fallback !== 'unavailable') : mode === 'legacy' ? legacy : core;
    if (fallback && fallback !== 'unavailable' && fallback !== 'real') {
      vi.spyOn(legacy, 'search').mockResolvedValue({
        ok: true,
        data: {
          query: 'sqlalchemy session', warning, engines_used: ['duckduckgo'], total_time_ms: 1,
          results: [{ url: urls.fallback ?? (fallback === 'same' ? page : page + '/different'), title: guides[0],
            snippet: guides[0], engine: 'duckduckgo', relevance_score: 0.5 }],
        },
      });
    }
    datedBing(rows, urls.second);
    const engine = new BingEngine();
    if (fallback === 'real') {
      vi.spyOn(engine, 'search').mockResolvedValue([{
        url: page, title: rows[0], engine: 'bing', relevance_score: 1, published_date: '2026-12-01',
        snippet: 'Learn how to use a SQLAlchemy session to save changes to the database.',
      }]);
    }
    const { fetchContentForResults } = await import('../../../../src/search/content-fetch.js');
    vi.mocked(fetchContentForResults).mockImplementationOnce(async items => {
      for (const item of items) {
        item.markdown_content = 'SQLAlchemy session management uses a transaction to commit changes to the database.';
      }
    });
    const out = await provider.search(
      { query: 'sqlalchemy session', from_date: '2026-11-12', search_engines: ['bing'],
        ...(fallback && { include_domains: rows.slice(0, maxResults).map((_, i) => `site${i}.example`), max_results: maxResults }),
        search_depth: 'balanced', read: 2, format: mode ? format : undefined, citation_format: includeXml ? 'anthropic_tags' : undefined, force_refresh: true },
      { engines: [engine], router: {} as never, samplingServer },
    );
    if (!out.ok) throw new Error(out.error);
    return out.data;
  }

  it('reports failure when the last visible row disappears because a fallback failure is absent from core telemetry', async () => {
    const { markDispatch, finishSearch } = await import('../../../../src/search/bing-script.js');
    const row = markDispatch({ engine: 'bing', title: shared, snippet: '', url: page, relevance_score: 1 }, true);
    const out = finishSearch('port 3000', { ok: true, data: {
      query: 'port 3000', results: [row], status: 'partial', reason: 'some_engines_failed',
      total_time_ms: 1, engines_used: ['bing'],
    } });
    expect(out.ok && out.data).toMatchObject({ results: [], status: 'failed', reason: 'some_engines_failed' });
  });

  it('reports an empty search because neither dated guide is visible to the reader', async () => {
    const data = await readGuides(guides);
    expect(data).toMatchObject({ results: [], status: 'empty', reason: 'no_results' });
    expect(data.evidence).toBeUndefined();
    expect(data.citations).toBeUndefined();
    expect(data.citations_xml).toBeUndefined();
  });

  it('keeps only the visible guide in passages and XML so readers can follow every citation', async () => {
    const data = await readGuides([guides[0], 'SQLAlchemy session tutorial']);
    const url = 'https://site1.example/page';
    expect(data.results.map(r => r.url)).toEqual([url]);
    expect(data.status).toBe('ok');
    expect(data.evidence?.map(e => e.url)).toEqual([url]);
    expect(data.citations?.map(c => c.url)).toEqual([url]);
    expect(data.citations_xml).toContain(url);
    expect(data.citations_xml).not.toContain('site0.example');
  });

  function sampler(budget: number, citation: number | string = 1) {
    const reference = typeof citation === 'number' ? `[${citation}]` : citation;
    let calls = 0;
    return {
      getClientCapabilities: () => ({ sampling: {} }),
      createMessage: vi.fn(async () => {
        if (++calls > budget) throw new Error('Sampling budget exhausted');
        return { model: 'test', content: { type: 'text', text: `Sample ${calls} ${reference}` } };
      }),
    };
  }

  it('replaces a sampled answer citing a hidden guide without spending another request', async () => {
    const server = sampler(2);
    const data = await readGuides([guides[0], 'SQLAlchemy session tutorial'], 'hybrid', undefined, 'answer', undefined, server);
    expect(server.createMessage).toHaveBeenCalledTimes(1);
    expect(data.answer).toContain('[1] SQLAlchemy session tutorial — https://site1.example/page');
    expect(data.answer).not.toContain(guides[0]);
    expect(data.citations).toMatchObject([{ index: 1, url: 'https://site1.example/page' }]);
    expect(data.citations_xml).not.toContain('site0.example');
  });

  it('preserves the sampled source number when only an uncited guide is hidden', async () => {
    const server = sampler(2, 2);
    const data = await readGuides([guides[0], 'SQLAlchemy session tutorial'], 'hybrid', undefined, 'answer', undefined, server);
    expect(server.createMessage).toHaveBeenCalledTimes(1);
    expect(data.answer).toBe('Sample 1 [2]');
    expect(data.citations).toMatchObject([{ index: 2, url: 'https://site1.example/page' }]);
  });

  it('rebuilds despite a valid numbered citation because a second link points to a hidden guide', async () => {
    const server = sampler(1, `[2] and [tutorial](${page})`);
    const data = await readGuides([guides[0], 'SQLAlchemy session tutorial'], 'hybrid', undefined, 'answer', undefined, server);
    expect(server.createMessage).toHaveBeenCalledTimes(1);
    expect(data.answer).toContain('[1] SQLAlchemy session tutorial — https://site1.example/page');
    expect(data.answer).not.toContain(page);
    expect(data.citations_xml).not.toContain(page);
  });

  const hiddenGuides = guides.map(title => title + ' guide to using transactions in Python 数据库事务管理会话配置详细教程与使用示例数据库事务管理会话配置详细教程');
  const caps = [
    ['answer', 2],
    ['stream_answer', 2],
    ['answer', 3],
    ['stream_answer', 3],
  ] as const;

  describe.each(caps)('%s at cap %i', (format, cap) => {
    const hidden = 'https://site1.example/page';
    it.each([
      `**${hidden}**`,
      `*${hidden}*`,
      `_${hidden}_`,
      `__${hidden}__`,
      `'${hidden}'`,
      `(~//www.site1.example/page///~)!;`,
      `[the tutorial](${hidden})`,
      `**[guide](${hidden})**`,
      `*[guide](${hidden})*`,
      `\`${hidden}\``,
      `(${hidden})`,
      `"${hidden}"`,
      `See ${hidden}.`,
      `See ${hidden}, please.`,
      `<${hidden}>`,
      `<a href="${hidden}">tutorial</a>`,
      `${hidden}/?utm_source=sample`,
      `${hidden}?edition=2`,
      `${hidden}#examples`,
      'http://site1.example/page',
      'https://www.site1.example/page',
      'SITE1.EXAMPLE/Page',
      `${hidden}s and ${hidden}`,
    ])('rebuilds because %s links a hidden source even without a numbered citation', async link => {
      const server = sampler(1, link);
      const data = await readGuides(hiddenGuides, 'hybrid', 'different', format, undefined, server, cap, false);
      expect(server.createMessage).toHaveBeenCalledTimes(1);
      expect(data.answer).toContain('[1] ' + guides[0] + ' — ' + page + '/different');
      expect(data.citations).toMatchObject([{ index: 1, url: page + '/different' }]);
      expect(data.answer).not.toContain(hidden);
      expect(data.streaming).toBe(format === 'stream_answer' ? true : undefined);
    });

    it.each([
      ['_', hidden + '_'],
      ['_(book)', hidden + '_(book)'],
      ['_(book)', '[guide](' + hidden + '_(book)).'],
      ['/amp', hidden + '/amp'],
      ['.amp', hidden + '.amp'],
      ['/amp', hidden],
    ])('rebuilds because the removed %s guide can be cited as %s', async (suffix, link) => {
      const server = sampler(1, link);
      const data = await readGuides(hiddenGuides, 'hybrid', 'different', format, undefined, server, cap, false,
        { second: hidden + suffix });
      expect(server.createMessage).toHaveBeenCalledTimes(1);
      expect(data.answer).toContain('[1] ' + guides[0] + ' — ' + page + '/different');
    });

    it.each(['_', '~', '!', 's'])('keeps /page%s because the visible path wins over removed /page', async suffix => {
      const visible = page + suffix;
      const server = sampler(1, visible);
      const data = await readGuides(hiddenGuides, 'hybrid', 'different', format, undefined, server, cap, false,
        { fallback: visible });
      expect(data.results.map(row => row.url)).toEqual([visible]);
      expect(data.answer).toBe('Sample 1 ' + visible);
    });

    it('keeps balanced parentheses because they belong to the path', async () => {
      const link = hidden + '_(book)';
      const data = await readGuides(hiddenGuides, 'hybrid', 'different', format, undefined, sampler(1, link), cap, false,
        { second: hidden + '_(book' });
      expect(data.answer).toBe('Sample 1 ' + link);
    });

    it.each(['mysite0.example/page', 'site0.example/pages', 'site0.example/page/extra', 'never.example/page'])(
      'keeps %s because only a complete removed host and path invalidate the answer', async link => {
        const visible = 'https://mysite0.example/page';
        const server = sampler(1, link);
        const data = await readGuides(hiddenGuides, 'hybrid', 'different', format, undefined, server, cap, false,
          { fallback: visible });
        expect(data.results.map(row => row.url)).toEqual([visible]);
        expect(data.answer).toBe('Sample 1 ' + link);
      },
    );

    it('keeps links to visible and unrelated pages because neither was removed', async () => {
      const links = `${page}/different, ${hidden}-other, ${hidden}s, ${hidden}/child and https://never.example/page`;
      const server = sampler(1, links);
      const data = await readGuides(hiddenGuides, 'hybrid', 'different', format, undefined, server, cap);
      expect(data.answer).toBe('Sample 1 ' + links);
      expect(server.createMessage).toHaveBeenCalledTimes(1);
    });
  });

  it.each(caps)('rebuilds %s at cap %i because a script drop makes displaced citations unsafe', async (format, cap) => {
    const server = sampler(1, 2);
    logDebug.mockClear();
    const data = await readGuides(hiddenGuides, 'hybrid', 'different', format, undefined, server, cap);
    const visible = page + '/different';
    expect(data.results.map(r => r.url)).toEqual([visible]);
    expect(logDebug).toHaveBeenCalledWith('Bing script filter', { dropped: cap - 1 });
    expect(server.createMessage).toHaveBeenCalledTimes(1);
    expect(data.answer).toContain('[1] ' + guides[0] + ' — ' + visible);
    expect(data.answer).not.toContain('[2]');
    expect(data.citations).toMatchObject([{ index: 1, url: visible }]);
    expect(data.citations_xml).toContain(visible);
    expect(data.citations_xml).not.toContain('site1.example');
    expect(data.streaming).toBe(format === 'stream_answer' ? true : undefined);
  });

  describe.each(['answer', 'stream_answer'] as const)('zero-drop hybrid %s', format => {
    it('keeps inline links when only the cap displaced a guide', async () => {
      const link = 'https://site1.example/page';
      const server = sampler(1, link);
      const rows = ['guide', 'tutorial'].map(kind => `SQLAlchemy session ${kind} for managing database transactions in Python`);
      const data = await readGuides(rows, 'hybrid', 'different', format, undefined, server, 2, false);
      expect(data.answer).toBe('Sample 1 ' + link);
      expect(server.createMessage).toHaveBeenCalledTimes(1);
    });

    it('keeps the sample because the result cap alone displaced its cited guide', async () => {
      const server = sampler(1, 2);
      const rows = ['guide', 'tutorial'].map(kind => `SQLAlchemy session ${kind} for managing database transactions in Python`);
      logDebug.mockClear();
      const data = await readGuides(rows, 'hybrid', 'different', format, undefined, server, 2);
      expect(data.results.map(r => r.url)).toEqual([page, page + '/different']);
      expect(logDebug).toHaveBeenCalledWith('Bing script filter', { dropped: 0 });
      expect(data.answer).toBe('Sample 1 [2]');
      expect(data.citations).toMatchObject([{ index: 2, url: 'https://site1.example/page' }]);
      expect(data.streaming).toBe(format === 'stream_answer' ? true : undefined);
    });

    it.each([1, 2])('keeps the first sample because core gets priority with a budget of %i', async budget => {
      const server = sampler(budget);
      const data = await readGuides(['SQLAlchemy session guide', 'SQLAlchemy session tutorial'], 'hybrid', 'real', format, undefined, server);
      expect(server.createMessage).toHaveBeenCalledTimes(2);
      expect(data.answer).toBe('Sample 1 [1]');
      expect(data.citations).toMatchObject([{ index: 1, url: page }]);
      expect(data.warning).toBe(budget === 1 ? samplingWarning : undefined);
      expect(data.streaming).toBe(format === 'stream_answer' ? true : undefined);
    });

    it.each([
      ['identical', 'same', samplingWarning],
      ['different', 'same', 'Fallback service degraded'],
      ['unavailable', 'unavailable', undefined],
    ] as const)('ignores %s fallback warning because synthesis takes precedence', async (_, fallback, warning) => {
      const data = await readGuides(['SQLAlchemy session guide', 'SQLAlchemy session tutorial'], 'hybrid', fallback, format, warning);
      expect(data.results.map(r => r.url)).toEqual([page]);
      expect(data.fallback_signal).toBe('include_domains_over_filter');
      expect(data.warning).toBe(samplingWarning);
      expect(data.engine_warnings).toEqual([]);
      expect(data.brand_collision_warning).toBeUndefined();
      expect(data.notice).toBeUndefined();
      expect(data.streaming).toBe(format === 'stream_answer' ? true : undefined);
    });
  });

  it('keeps the dated guide in the answer because fallback independently found the same page', async () => {
    const data = await readGuides(guides, 'hybrid', 'same');
    expect(data.engines_used).toContain('duckduckgo');
    expect(data.results.map(r => r.url)).toEqual([page]);
    expect(data.answer).toContain('[1] ' + guides[0] + ' — ' + page);
    expect(data.citations).toMatchObject([{ index: 1, url: page }]);
    expect(data.citations_xml).toContain(page);
  });

  it('omits the dated guide from the answer because fallback found a different page', async () => {
    const data = await readGuides(guides, 'hybrid', 'different');
    expect(data.engines_used).toContain('duckduckgo');
    expect(data.results.map(r => r.url)).not.toContain(page);
    expect(data.answer).toBeUndefined();
    expect(data.citations).toBeUndefined();
    expect(data.citations_xml).toBeUndefined();
  });

  describe.each(['core', 'hybrid', 'legacy'] as const)('%s answer sources', mode => {
    it('leaves the answer absent when no dated guide can be shown', async () => {
      const data = await readGuides(guides, mode);
      expect(data).toMatchObject({ results: [], status: 'empty', reason: 'no_results' });
      expect(data.answer).toBeUndefined();
      expect(data.citations).toBeUndefined();
      expect(data.citations_xml).toBeUndefined();
    });

    it('numbers the surviving guide from one so the answer and citations agree', async () => {
      const data = await readGuides([guides[0], 'SQLAlchemy session tutorial'], mode);
      const url = 'https://site1.example/page';
      expect(data.results.map(r => r.url)).toEqual([url]);
      expect(data.answer).toContain('[1] SQLAlchemy session tutorial — ' + url);
      expect(data.answer).not.toContain('[2]');
      expect(data.answer).not.toContain('site0.example');
      expect(data.answer).not.toContain(guides[0]);
      expect(data.citations).toMatchObject([{ index: 1, url }]);
      if (mode !== 'legacy') {
        expect(data.citations_xml).toContain(url);
        expect(data.citations_xml).not.toContain('site0.example');
      }
    });

    it('keeps both source numbers when both guides are visible', async () => {
      const data = await readGuides(['SQLAlchemy session basics', 'SQLAlchemy session tutorial'], mode);
      expect(data.citations?.map(c => c.url)).toEqual(data.results.map(r => r.url));
      expect(data.citations?.map(c => c.index)).toEqual([1, 2]);
      expect(data.answer).toContain('[1]');
      expect(data.answer).toContain('[2]');
    });
  });

  async function datedSearch() {
    datedBing();
    const out = await new CoreSearchProvider().search(
      { query: 'sqlalchemy session', from_date: '2026-11-12', search_engines: ['bing'],
        search_depth: 'fast', include_content: false, force_refresh: true },
      { engines: [new BingEngine()], router: {} as never },
    );
    return out.ok && out.data.results.map((r) => r.title);
  }

  it('keeps the old recipe excluded because the two guides satisfied the date window', async () => {
    expect(await datedSearch()).toEqual([]);
  });

  it('matches the two guides returned by main when the final filter is disabled', async () => {
    const script = await import('../../../../src/search/bing-script.js');
    const filter = vi.spyOn(script, 'finishSearch').mockImplementation((_query, result) => result);
    try {
      expect(await datedSearch()).toEqual(guides);
      expect(filter).toHaveBeenCalledOnce();
    } finally {
      filter.mockRestore();
    }
  });

  it('avoids a warm hybrid fallback because the date window still contains both hidden guides', async () => {
    const legacy = new LegacySearxngProvider();
    const fallback = vi.spyOn(legacy, 'search');
    const provider = new HybridSearchProvider(new CoreSearchProvider(), legacy);
    const input = { query: 'sqlalchemy session', from_date: '2026-11-12', search_engines: ['bing'],
      search_depth: 'fast' as const, include_content: false };
    const ctx = { engines: [new BingEngine()], router: {} as never };
    const fake = datedBing();
    initDatabase(':memory:');
    try {
      const cold = await provider.search(input, ctx);
      const calls = fake.calls.length;
      const warm = await provider.search(input, ctx);
      expect(cold.ok && cold.data).toMatchObject({ results: [], fallback_signal: null, status: 'empty', reason: 'no_results' });
      expect(warm.ok && warm.data).toMatchObject({
        results: guides.map(title => ({ title, cached: true })), fallback_signal: null, status: 'ok',
      });
      expect(fallback).not.toHaveBeenCalled();
      expect(fake.calls).toHaveLength(calls);
      const row = getDatabase().prepare('SELECT results FROM search_cache').get() as { results: string };
      expect(JSON.parse(row.results).map((r: { title: string }) => r.title)).toEqual(guides);
    } finally {
      closeDatabase();
    }
  });

  it.each(['legacy', 'core'])('%s keeps cached guides because stored rows lack per-query attribution', async path => {
    const provider = path === 'legacy' ? new LegacySearxngProvider() : new CoreSearchProvider();
    const fake = bing(() => bingPage(['port 3000 configuration', shared]));
    const input = { query: ['port 3000'], language: 'zh', search_depth: 'fast' as const, include_content: false };
    const ctx = { engines: [new BingEngine()], router: {} as never };
    initDatabase(':memory:');
    try {
      const cold = await provider.search(input, ctx);
      const calls = fake.calls.length;
      const warm = await provider.search(input, ctx);
      expect(cold.ok && cold.data.results.map(r => r.title)).toEqual(['port 3000 configuration']);
      expect(warm.ok && warm.data.results).toMatchObject([
        { title: 'port 3000 configuration', cached: true }, { title: shared, cached: true },
      ]);
      expect(fake.calls).toHaveLength(calls);
      const row = getDatabase().prepare('SELECT results FROM search_cache').get() as { results: string };
      expect(JSON.parse(row.results)).toHaveLength(2);
    } finally {
      closeDatabase();
    }
  });

  it('keeps the survey in a 30-day window because the opening sentence dates the research', async () => {
    const titles = ['Python TaskGroup adoption survey', 'Python TaskGroup release notes'];
    bing(() => bingPage(titles, "2 years ago we began tracking Python TaskGroup adoption. Here are this month's results."));
    const fromDate = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const out = await runV1Search({ query: 'Python TaskGroup', fromDate, engineFilter: ['bing'] });
    expect(out.results.map((r) => r.title).sort()).toEqual(titles);
    expect(out.results.find((r) => r.title === titles[0])?.published_date).toBeUndefined();
  });

  it('keeps both fossil pages because a prehistoric event is not a publication date', async () => {
    const titles = ['Early human fossils in Africa', 'Early human fossils timeline'];
    bing(() => bingPage(titles, '300000 years ago modern humans lived in Africa.'));
    const out = await runV1Search({ query: 'early human fossils', engineFilter: ['bing'] });
    expect(out.results.map((r) => r.title).sort()).toEqual(titles);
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

  it('waits for TaskGroup because removing Han pages can promote generic titles into agreement', async () => {
    bing(() => bingPage([
      'Python 编程语言入门教程详解',
      'Python 开发环境安装与配置指南',
      'Python asyncio event loops',
      'Python asyncio futures',
      'Python asyncio transports',
    ]));
    const delayed = (name: string, topics: string[], ms: number): EngineEntry => ({
      engine: {
        name,
        async search() {
          await new Promise((resolve) => setTimeout(resolve, ms));
          return topics.map((topic, i) => ({
            title: `Python asyncio ${topic}`, url: `https://${name}${i}.example/${topic}`,
            snippet: '', engine: name, relevance_score: 1,
          }));
        },
      },
      quality: 'medium',
    });
    const topics = ['TaskGroup', 'TaskGroup-examples', 'TaskGroup-cancellation'];
    rosters.general.push(
      delayed('wikipedia', ['overview', 'coroutines', 'streams'], 200),
      delayed('duckduckgo', topics, 1_100),
    );

    vi.useFakeTimers();
    try {
      const start = Date.now();
      const pending = runV1Search({ query: QUERY, maxResults: 5 }).then((out) => ({ out, elapsed: Date.now() - start }));
      await vi.advanceTimersByTimeAsync(1_100);
      const { out, elapsed } = await pending;
      const urls = out.results.map((r) => r.url);
      expect.soft(urls.slice(0, 3).sort()).toEqual(topics.map((topic, i) => `https://duckduckgo${i}.example/${topic}`));
      expect.soft(urls.filter((url) => url.includes('TaskGroup'))).toHaveLength(3);
      expect.soft(out.outcomes.find((o) => o.engine === 'bing')?.results.map((r) => r.url)).toEqual(
        [2, 3, 4].map((i) => `https://site${i}.example/page`),
      );
      expect.soft(elapsed).toBe(1_100);
      expect(out.outcomes.find((o) => o.engine === 'duckduckgo')?.notAwaited ?? false).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  const english = [
    'Python asyncio TaskGroup tutorial',
    'Structured concurrency with task groups',
    'Cancelling a group of coroutines together',
  ];
  const mixed = bingPage(['Python asyncio 异步编程任务组使用方法详细介绍', ...english]);

  it('keeps the three English pages because removing a topic match must not change the verdict', async () => {
    const fake = bing(() => mixed);
    const out = await runV1Search({ query: QUERY });

    expect(out.outcomes[0].results.map((r) => r.title)).toEqual(english);
    expect(fake.closed).toEqual([]);
  });

  it('matches the core topic verdict on the parsed answer even when the survivors would fail', async () => {
    const topic = await import('../../../../src/search/core/off-query.js');
    const { isOffQuerySet } = topic;
    const parsed = new BingEngine().parseResults(mixed, 10);
    expect(isOffQuerySet(QUERY, parsed)).toBe(false);
    expect(isOffQuerySet(QUERY, parsed.slice(1))).toBe(true);
    bing(() => mixed);

    const guard = vi.spyOn(topic, 'guardOffQuery');
    try {
      const out = await runV1Search({ query: QUERY, maxResults: 4 });

      expect(Boolean(out.outcomes[0].offQuery)).toBe(isOffQuerySet(QUERY, parsed));
      expect(guard).toHaveBeenCalledTimes(1);
      expect(guard.mock.calls[0][1][0].results).toEqual(parsed);
    } finally {
      guard.mockRestore();
    }
  });

  it.each(['legacy', 'hybrid'])('%s keeps generated guide results because only caller text determines script', async (path) => {
    const base = '3000 端口配置说明';
    const guide = '3000 端口冲突的排查方法';
    bing((url) => {
      const query = new URL(url).searchParams.get('q');
      if (query === '3000') return bingPage([base]);
      return query === '3000 guide' ? bingPage([guide]).replace('site0', 'site1') : bingPage([]);
    });
    const legacy = new LegacySearxngProvider();
    const provider = path === 'legacy' ? legacy : new HybridSearchProvider(new CoreSearchProvider(), legacy);
    const ctx = { engines: [new BingEngine()], router: {} as never };
    const options = {
      language: 'zh', search_depth: 'fast' as const, include_content: false,
      // One core result across these domains triggers hybrid fallback.
      include_domains: ['site0.example', 'site1.example'],
    };
    const queries = ['3000', '3000 guide', '3000 tutorial', '3000 examples', '3000 best practices'];

    initDatabase(':memory:');
    try {
      const seed = await legacy.search({ ...options, query: queries }, ctx);
      expect(seed.ok && seed.data.results.map((r) => r.title)).toEqual([base]);
      const out = await provider.search({ ...options, query: '3000' }, ctx);
      if (path === 'hybrid') expect(out.ok && out.data.fallback_signal).toBeTruthy();
      expect(out.ok && out.data.results.map((r) => r.title).sort()).toEqual([base, guide].sort());
      expect(out.ok && out.data.results.find(r => r.title === guide)?.cached).toBe(true);
      const repeated = await provider.search({ ...options, query: '3000' }, ctx);
      const cachedGuide = repeated.ok && repeated.data.results.find((r) => r.title === guide);
      expect(cachedGuide).toMatchObject({ cached: true });
      expect(cachedGuide).not.toHaveProperty('_bingLatinQuery');
    } finally {
      closeDatabase();
    }
  });

  it('keeps a Han page found only by hybrid expansion because guide is generated text', async () => {
    const title = '3000 端口冲突的排查方法';
    const fake = bing((url) => bingPage(new URL(url).searchParams.get('q') === '3000 guide' ? [title] : []));
    const provider = new HybridSearchProvider(new CoreSearchProvider(), new LegacySearxngProvider());

    const out = await provider.search(
      { query: '3000', language: 'zh', search_depth: 'fast', include_content: false, force_refresh: true },
      { engines: [new BingEngine()], router: {} as never },
    );

    expect(fake.calls.map((c) => new URL(c.url).searchParams.get('q'))).toContain('3000 guide');
    expect(out.ok && out.data.results.map((r) => r.title)).toEqual([title]);
    expect(fake.closed).toEqual([]);
  });

  it('preserves the hybrid fallback verdict because only core applies the topic guard on main', async () => {
    let searches = 0;
    const fake = bing(() => ++searches === 1 ? bingPage([]) : OFF_TOPIC);
    const provider = new HybridSearchProvider(new CoreSearchProvider(), new LegacySearxngProvider());

    const out = await provider.search(
      { query: [QUERY], search_depth: 'fast', include_content: false, force_refresh: true },
      { engines: [new BingEngine()], router: {} as never },
    );

    expect(searches).toBe(2);
    expect(out.ok && out.data.results).toHaveLength(5);
    expect(fake.closed).toEqual([]);
  });

  it('rejects three decoys before script filtering can hide the third result from the topic check', async () => {
    const fake = bing(() => bingPage(['Weather tomorrow', '巧克力蛋糕食谱', 'Cheap flights']));

    const out = await runV1Search({ query: QUERY });

    expect(out.results).toEqual([]);
    expect(out.outcomes[0]).toMatchObject({ engine: 'bing', ok: false, offQuery: true, results: [] });
    expect(fake.closed).toEqual([1]);
  });

  it('keeps a Chinese answer when an automatic rewrite removes the Chinese part of the query', async () => {
    const title = 'TS2345 参数类型不兼容的原因和解决方法';
    const fake = bing((url) => bingPage(new URL(url).searchParams.get('q') === '"TS2345"' ? [title] : []));

    const out = await new CoreSearchProvider().search(
      { query: 'error TS2345 如何解决', search_depth: 'fast', include_content: false, force_refresh: true },
      { engines: [], router: {} as never },
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.queries_executed).toContain('TS2345');
    expect(out.data.results.map((r) => r.title)).toEqual([title]);
    expect(fake.closed).toEqual([]);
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

  it('discards exactly one session when core and the hybrid fallback both get off-topic Bing answers', async () => {
    // Core drops an unrelated set. The fallback gets a new session whose
    // answer would independently trigger Bing's script check.
    const otherScript = bingPage(['今日天气预报', '最新电视剧排行榜', '巧克力蛋糕食谱']);
    let searches = 0;
    const fake = bing(() => ++searches === 1 ? OFF_TOPIC : otherScript);
    const provider = new HybridSearchProvider(new CoreSearchProvider(), new LegacySearxngProvider());

    const out = await provider.search(
      { query: [QUERY], search_depth: 'fast', include_content: false, force_refresh: true },
      { engines: [new BingEngine()], router: {} as never },
    );

    expect(out.ok && out.data.fallback_signal).toContain('all_engines_failed');
    expect(pathsOn(fake, 1)).toEqual(['/', '/search']);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search']);
    expect(fake.closed).toEqual([1]);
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

    await _resetBingSessionForTests();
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

  it('keeps a Han page for a numeric query scoped to a Latin domain', async () => {
    const title = '3000 端口冲突的排查方法';
    const fake = bing(() => bingPage([title]));
    const out = await runV1Search({ query: '3000', includeDomains: ['site0.example'] });

    expect(new URL(fake.calls[1].url).searchParams.get('q')).toBe('3000 site:site0.example');
    // Check the scoped answer before an unscoped fill can recover the page.
    expect(out.outcomes[0].results.map((r) => r.title)).toEqual([title]);
  });

  it('drops a mostly-Han page for a Latin query scoped to a Han domain and a Latin domain', async () => {
    const fake = bing(() => bingPage(['SQL guide 数据库入门指南与常见问题解答']));
    const out = await runV1Search({ query: 'SQL guide', includeDomains: ['site0.example', '例子.中国'] });

    expect(new URL(fake.calls[1].url).searchParams.get('q')).toContain('site:例子.中国');
    expect(out.outcomes[0].results).toEqual([]);
  });

  it('a set mostly in another script than an English query renews the session', async () => {
    // The full set passes the topic check, so only script drops can trigger renewal.
    let body = bingPage([
      'Python 异步编程入门教程', 'Python asyncio', 'asyncio 异步任务管理的使用方法', '最新电视剧排行榜', 'Рецепт настоящего борща',
    ]);
    const fake = bing(() => body);

    const first = await runV1Search({ query: QUERY });
    expect(first.outcomes.find((o) => o.engine === 'bing')?.results).toHaveLength(1);

    body = ON_TOPIC;
    await runV1Search({ query: QUERY });
    expect(fake.closed).toEqual([1]);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search']);
  });

  const foreignDocs = bingPage(['红烧肉的家常做法', '今日天气预报', '最新电视剧排行榜', 'Прогноз погоды']);

  it('avoids general fallback because the docs batch was nonempty before presentation', async () => {
    const fake = bing(() => foreignDocs);
    const out = await runV1Search({ query: QUERY, category: 'docs' });
    expect(out.results).toEqual([]);
    expect(out.outcomes).toHaveLength(1);
    expect(fake.createSession).toHaveBeenCalledOnce();
    expect(fake.closed).toEqual([1]);
  });

  it('mostly-Han docs and general fallback answers discard only the first session', async () => {
    // The missing exact phrase triggers fallback even with the full batch.
    const fake = bing(() => foreignDocs);
    const out = await runV1Search({ query: QUERY, category: 'docs', exactMatch: true });
    expect(out.outcomes.filter((o) => o.engine === 'bing').map((o) => o.results)).toEqual([[], []]);
    expect(pathsOn(fake, 1)).toEqual(['/', '/search']);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search']);
    expect(fake.closed).toEqual([1]);
  });

  it('keeps the session when exactly half the results are dropped', async () => {
    // Half the set still answers the query. Only a strict majority of drops
    // warrants spending this search's renewal on the script filter.
    const body = bingPage(['Python asyncio', '今日天气预报', 'Python TaskGroup', '最新电视剧排行榜']);
    const fake = bing(() => body);

    const out = await runV1Search({ query: QUERY });
    expect(out.outcomes.find((o) => o.engine === 'bing')?.results).toHaveLength(2);
    expect(fake.closed).toEqual([]);
  });

  it('counts hidden pages once because engine outcomes repeat the same search results', async () => {
    const english = Array.from({ length: 7 }, (_, i) => 'Python asyncio TaskGroup tutorial ' + i);
    const han = ['基础', '进阶', '实例'].map(level => level + '异步编程入门教程');
    bing(() => bingPage([...english, ...han]));
    logDebug.mockClear();
    const out = await runV1Search({ query: QUERY });
    expect(out.results).toHaveLength(7);
    expect(out.outcomes.find(o => o.engine === 'bing')?.results).toHaveLength(7);
    expect(logDebug.mock.calls.filter(([msg]) => msg === 'Bing script filter')).toEqual([
      ['Bing script filter', { dropped: 3 }],
    ]);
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

  it('two concurrent searches whose answers came from the same session cause one warm-up, not two', async () => {
    // WHY: parallel calls to one server share Bing's session. When two of them
    // get off-topic sets from it, the first renewal replaces it; the second
    // must not throw away the replacement too, or the next request pays a
    // second warm-up for a session that never answered off-topic.
    const gates = new Map<number, () => void>();
    let searches = 0;
    const fake = makeFakeBackend((url) =>
      url === HOME ? { status: 200, body: '', setCookie: 'MUID=warm' } : { status: 200, body: ++searches <= 2 ? OFF_TOPIC : ON_TOPIC },
    );
    _setTlsBackendForTests({
      ...fake.backend,
      createSession: async (opts: { browser?: string; os?: string }) => {
        const s = await fake.createSession(opts);
        return {
          ...s,
          fetch: async (url: string, init?: { headers?: Record<string, string>; method?: string; body?: string }) => {
            const r = await s.fetch(url, init);
            const n = searches;
            if (url !== HOME && n <= 2) await new Promise<void>((done) => gates.set(n, done));
            return r;
          },
        };
      },
    });
    // Unpaced, so both searches are on the wire at once.
    rosters.general = [{ engine: new BingEngine(), weight: 1, quality: 'medium' }];

    const first = runV1Search({ query: QUERY });
    const second = runV1Search({ query: QUERY });
    await vi.waitFor(() => expect(gates.size).toBe(2));
    expect(pathsOn(fake, 1)).toEqual(['/', '/search', '/search']);

    gates.get(1)!();
    expect((await first).outcomes.find((o) => o.engine === 'bing')?.offQuery).toBe(true);
    await vi.waitFor(() => expect(fake.closed).toEqual([1]));
    // A request after the renewal warms the new session.
    await runV1Search({ query: QUERY });

    gates.get(2)!();
    expect((await second).outcomes.find((o) => o.engine === 'bing')?.offQuery).toBe(true);
    await runV1Search({ query: QUERY });

    expect(fake.createSession).toHaveBeenCalledTimes(2);
    expect(fake.closed).toEqual([1]);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search', '/search']);
  });

  it('an off-topic answer from an already-replaced session leaves the new session in place', async () => {
    // WHY: an answer can arrive after its session was replaced (renewed by
    // another search, or aged out). Its renewal is stale: the live session
    // never answered off-topic, and dropping it costs a warm-up for nothing.
    const fake = bing(() => OFF_TOPIC);
    const engine = new BingEngine();

    const oldAnswer = await engine.search(QUERY);
    await _resetBingSessionForTests();
    await engine.search(QUERY);
    expect(fake.createSession).toHaveBeenCalledTimes(2);

    await engine.onOffQuery(oldAnswer);
    await engine.search(QUERY);

    expect(fake.closed).toEqual([1]);
    expect(fake.createSession).toHaveBeenCalledTimes(2);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search', '/search']);
  });

  it('a fallback answer logs no renewal', async () => {
    // WHY: over the plain-request fallback there is no session to renew. A
    // "renewing its session" line there would send whoever reads the logs
    // after a session problem that does not exist.
    logInfo.mockClear();
    _setTlsBackendForTests({ fetch: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(OFF_TOPIC, { status: 200 })));
    try {
      const out = await runV1Search({ query: QUERY });
      const bingOutcome = out.outcomes.find((o) => o.engine === 'bing');
      expect(bingOutcome?.offQuery).toBe(true);
      expect(bingOutcome?.transport).toBe('degraded');
      expect(logInfo.mock.calls.map(([msg]) => msg)).not.toContain('engine answered off the query; renewing its session');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a stale site-scoped answer leaves the renewal available for the broad fill', async () => {
    // Another search can replace the session before the site-scoped answer arrives.
    // The fill can then be the first answer in this search that actually needs a discard.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fake = makeFakeBackend(async (url) => {
      if (url === HOME) return { status: 200, body: '' };
      if (new URL(url).searchParams.get('q')?.includes('site:')) await gate;
      return { status: 200, body: OFF_TOPIC };
    });
    _setTlsBackendForTests(fake.backend);
    rosters.general = [{ engine: new BingEngine(), weight: 1, quality: 'medium' }];

    const scoped = runV1Search({ query: QUERY, includeDomains: ['docs.python.org'] });
    try {
      await vi.waitFor(() => expect(pathsOn(fake, 1)).toEqual(['/', '/search']));
      await runV1Search({ query: QUERY });
      await vi.waitFor(() => expect(fake.closed).toEqual([1]));
    } finally {
      release();
    }
    const out = await scoped;

    expect(out.outcomes.filter((o) => o.engine === 'bing' && o.offQuery)).toHaveLength(2);
    expect(pathsOn(fake, 2)).toEqual(['/', '/search']);
    await vi.waitFor(() => expect(fake.closed).toEqual([1, 2]));
  });

  it('a plain answer logs no renewal when a concurrent request uses a session', async () => {
    // The fallback can finish after another request has overwritten Bing's last transport.
    // Only the dropped answer knows whether it has a session to renew.
    logInfo.mockClear();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const plainFetch = vi.fn(async () => {
      await gate;
      return new Response(OFF_TOPIC);
    });
    vi.stubGlobal('fetch', plainFetch);
    _setTlsBackendForTests({ fetch: vi.fn() });
    rosters.general = [{ engine: new BingEngine(), weight: 1, quality: 'medium' }];
    const plain = runV1Search({ query: QUERY });
    try {
      await vi.waitFor(() => expect(plainFetch).toHaveBeenCalledOnce());
      const fake = bing(() => ON_TOPIC);
      await runV1Search({ query: QUERY });
      expect(pathsOn(fake, 1)).toEqual(['/', '/search']);
      release();
      const out = await plain;

      expect(out.outcomes.find((o) => o.engine === 'bing')?.offQuery).toBe(true);
      expect(fake.closed).toEqual([]);
      expect(logInfo.mock.calls.map(([msg]) => msg)).not.toContain('engine answered off the query; renewing its session');
    } finally {
      release();
      vi.unstubAllGlobals();
    }
  });

  it('a site-scoped search renews Bing when its broad fill answers off-topic', async () => {
    // WHY: a site-scoped search that finds too few pages asks the same engines
    // again without the site: group, through a wrapper. If that wrapper drops
    // the hook, an off-topic broad answer keeps the bad session for every
    // later query.
    // On-topic but off the domain with the site: group; off-topic without it.
    const fake = makeFakeBackend((url) =>
      url === HOME
        ? { status: 200, body: '', setCookie: 'MUID=warm' }
        : { status: 200, body: new URL(url).searchParams.get('q')?.includes('site:') ? ON_TOPIC : OFF_TOPIC },
    );
    _setTlsBackendForTests(fake.backend);

    const out = await runV1Search({ query: QUERY, includeDomains: ['docs.python.org'] });

    const bingOutcomes = out.outcomes.filter((o) => o.engine === 'bing');
    expect(bingOutcomes).toHaveLength(2);
    expect(bingOutcomes[0].offQuery).toBeFalsy();
    expect(bingOutcomes[1].offQuery).toBe(true);
    await vi.waitFor(() => expect(fake.closed).toEqual([1]));
  });
});
