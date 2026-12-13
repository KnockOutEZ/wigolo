import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TOOL_DESCRIPTIONS } from '../../../../src/instructions.js';
import type { RawSearchResult } from '../../../../src/types.js';
import { guardOffQuery, isOffQuerySet } from '../../../../src/search/core/off-query.js';
import ubuntuResults from '../../../fixtures/search/vue-mdn-47307384964.json';
import type { Config } from '../../../../src/config.js';

const embed = vi.fn();
const getEmbedProvider = vi.fn(async () => ({ embed }));
vi.mock('../../../../src/providers/embed-provider.js', () => ({ getEmbedProvider }));

const runV1Search = vi.fn();
vi.mock('../../../../src/search/core/orchestrator.js', () => ({ runV1Search }));
vi.mock('../../../../src/search/content-fetch.js', () => ({ fetchContentForResults: vi.fn(async () => {}) }));

// Mock the cross-encoder rerank-fold so we control its OUTPUT directly. This
// is the seam guard: the fold is the step that injects tier-0 near-zero scores
// into `processed`, and the floor MUST run after it. A passthrough default
// keeps the fast-tier tests (where the fold never runs) behaving exactly as
// the real helper would on already-scored input.
type RerankModule = typeof import('../../../../src/search/core/rerank-fold.js');
const foldRerankIntoOrdering = vi.fn<RerankModule['foldRerankIntoOrdering']>(async results => results);
vi.mock('../../../../src/search/core/rerank-fold.js', async (importOriginal) => {
  const actual = await importOriginal<RerankModule>();
  return { ...actual, foldRerankIntoOrdering };
});

// Mock config so we can flip the reranker on for the deep-tier seam test
// without touching the others. Default mirrors the keyless path: reranker off
// (fast/balanced both skip the fold), no relevance threshold.
function cfg(over: Partial<Config> = {}): Config {
  // logLevel is read by createLogger() at module-load time (before any
  // beforeEach), so the default must carry it or the import graph throws.
  return { reranker: 'none', relevanceThreshold: 0, logLevel: 'error', ...over } as Config;
}

const getConfig = vi.fn(() => cfg());
vi.mock('../../../../src/config.js', () => ({ getConfig }));

const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');

function res(url: string, score: number, title = url): RawSearchResult {
  return { title, url, snippet: 's', relevance_score: score, engine: 'e1' };
}

function dispatchOf(results: RawSearchResult[]) {
  return { results, enginesUsed: ['e1'], outcomes: [], degraded: false };
}

describe('core-provider relevance-score floor (final-ordering seam)', () => {
  beforeEach(() => {
    runV1Search.mockReset();
    foldRerankIntoOrdering.mockReset();
    foldRerankIntoOrdering.mockImplementation(async (results: RawSearchResult[]) => results);
    getConfig.mockReset();
    getConfig.mockReturnValue(cfg());
  });

  it.each([
    { titles: ['Croissants', 'Danish pastries', 'Puff pastry'], accepted: false },
    { titles: ['Tidal power', 'Energy generation', 'Puff pastry'], accepted: true },
  ])('counts snippets only after ranking because engines must pass on titles and URLs ($accepted)', async ({ titles, accepted }) => {
    const query = 'tidal energy';
    const snippets = ['A guide to tidal energy', 'Tidal energy turns sea level changes into power', 'Tidal energy output by country'];
    const results = titles.map((title, i) => ({
      ...res(`https://example.test/${i}`, 1 - i / 10, title), snippet: snippets[i],
    }));
    const [engine] = guardOffQuery(query, [{ engine: 'e1', ok: true, results, latencyMs: 1 }]);
    expect(engine.ok).toBe(accepted);
    runV1Search.mockResolvedValue(dispatchOf(results));
    const out = await new CoreSearchProvider().search(
      { query, max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) },
    });
  });

  it('refuses pastry pages that share one tidal energy snippet because repeated text describes no page (#947)', async () => {
    const titles = ['Croissants', 'Danish pastries', 'Puff pastry'];
    const results = titles.map((title, i) => ({
      ...res(`https://example.test/${i}`, 1 - i / 10, title), snippet: 'A guide to tidal energy',
    }));
    runV1Search.mockResolvedValue(dispatchOf(results));
    const out = await new CoreSearchProvider().search(
      { query: 'tidal energy', max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'failed', reason: 'off_query', results: [] } });
  });

  it.each([
    { why: 'the version identifies the Python release', query: 'python', snippet: 'Python 3.12' },
    { why: 'the version identifies the Rust release', query: 'rust', snippet: 'Rust 1.80' },
    { why: 'plant is one deletion from planet', query: 'planet', titles: ['Gardening', 'Sowing', 'Seedlings'],
      snippet: 'Plant the seeds in damp soil' },
    { why: 'vitamin is the only judgeable term', query: 'vitamin D', titles: ['Oranges', 'Lemons', 'Limes'],
      snippet: 'Fresh citrus provides vitamin C' },
    { why: 'crust contains rust', query: 'rust', snippet: 'Bake until the crust is golden brown' },
  ])('uses the same term rule on ranked snippets because $why', async ({ query, snippet, titles = ['bread', 'pizza', 'bagels'] }) => {
    // Each page's own snippet: text repeated across pages is not evidence (#947).
    const results = titles.map((title, i) => ({
      ...res(`https://example.test/${i}`, 1 - i / 10, title), snippet: `${snippet} (${title})`,
    }));
    expect(isOffQuerySet(query, results)).toBe(true);
    runV1Search.mockResolvedValueOnce(dispatchOf(results)).mockResolvedValue(dispatchOf([]));
    const out = await new CoreSearchProvider().search(
      { query, max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) },
    });
  });

  it.each([
    { query: 'rust', snippets: ['Rust: ownership prevents data races.', 'Rust 1.80', 'Rust-based tools compile quickly.'] },
    { query: 'mountain lion', snippets: [
      'Mountain lion: native to the Americas.',
      'The mountain lion is a large wild cat native to the Americas',
      'Mountain-lion sightings rose in 2023.',
    ] },
    { query: 'mountain lion', snippets: [
      'Mountain lion populations inhabit forests and grasslands.',
      'Mountain lion — a solitary hunter.',
      'Search results for mountain lion',
    ] },
    { query: 'python', snippets: ['Python 3.12', 'Python 3.12.1 fixes a regression.', 'python3.12 -m venv .venv'] },
    { query: 'C# features', snippets: ['Use C# for managed applications', 'C# 12 adds primary constructors.', 'Records in C#'] },
    { query: 'state-of-the-art object detection', snippets: [
      'State-of-the-art object detection models such as YOLO.',
      'Object detection: state of the art in 2024.',
      'Benchmarks for state-of-the-art detectors.',
    ] },
  ])('keeps pages whose own snippets mention $query because each snippet is that page\'s text (#947)', async ({ query, snippets }) => {
    const titles = ['bread', 'pizza', 'bagels'];
    const results = titles.map((title, i) => ({
      ...res(`https://example.test/${i}`, 1 - i / 10, title), snippet: snippets[i],
    }));
    runV1Search.mockResolvedValueOnce(dispatchOf(results)).mockResolvedValue(dispatchOf([]));
    const out = await new CoreSearchProvider().search(
      { query, max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) },
    });
  });

  it('keeps bread pages that share one Rust sentence because shared text with content of its own is not an echo (#947)', async () => {
    const results = ['bread', 'pizza', 'bagels'].map((title, i) => ({
      ...res(`https://example.test/${i}`, 1 - i / 10, title), snippet: 'Rust: ownership prevents data races.',
    }));
    runV1Search.mockResolvedValueOnce(dispatchOf(results)).mockResolvedValue(dispatchOf([]));
    const out = await new CoreSearchProvider().search(
      { query: 'rust', max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'ok', results: results.map(({ url }) => ({ url })) } });
  });

  // Review probes on #1008: main accepts each set, and so must this check.
  it.each([
    { query: 'mountain lion' as string | string[], pages: [
      ['Cougar - Wikipedia', 'https://en.wikipedia.org/wiki/Cougar', 'The cougar (Puma concolor), also called the mountain lion, panther, catamount and puma, is a large cat native to the Americas.'],
      ['Cougar - Wikiwand', 'https://www.wikiwand.com/en/articles/Cougar', 'The cougar (Puma concolor), also called the mountain lion, panther, catamount and puma, is a large cat native to the Americas.'],
      ['Cougar (U.S. National Park Service)', 'https://www.nps.gov/subjects/cougar.htm', 'Mountain lions are elusive and rarely seen in national parks.'],
    ] },
    { query: 'walrus operator', pages: [
      ['What\'s New In Python 3.8', 'https://docs.python.org/3/whatsnew/3.8.html', 'There is new syntax := that assigns values to variables as part of a larger expression. It is affectionately known as the walrus operator.'],
      ['Assignment expressions explained', 'https://realpython.example/assignment-expressions', 'Assignment expressions, the walrus operator, arrived in Python 3.8.'],
      ['PEP 572', 'https://peps.python.org/pep-0572/', 'This PEP proposes creating a way to assign to variables within an expression using the walrus operator :=.'],
      ['What\'s New In Python 3.8', 'https://docs.python.org/3.12/whatsnew/3.8.html', 'There is new syntax := that assigns values to variables as part of a larger expression. It is affectionately known as the walrus operator.'],
    ] },
    { query: 'ozempic shortage', pages: [
      ['FDA says supply problems are resolved', 'https://apnews.com/article/fda-semaglutide', 'The FDA said the Ozempic shortage is over and compounders must stop making copies.'],
      ['FDA says supply problems are resolved', 'https://www.usnews.com/news/health/articles/fda-semaglutide', 'The FDA said the Ozempic shortage is over and compounders must stop making copies.'],
      ['FDA says supply problems are resolved', 'https://www.pbs.org/newshour/health/fda-semaglutide', 'The FDA said the Ozempic shortage is over and compounders must stop making copies.'],
    ] },
    { query: ['mountain lion', 'cougar habitat'], pages: [
      ['Puma (genus) - Wikipedia', 'https://en.wikipedia.org/wiki/Puma_(genus)', 'Puma is a genus in the family Felidae whose only extant species is the cougar, also known as the mountain lion.'],
      ['Puma (genus) - Wikiwand', 'https://www.wikiwand.com/en/articles/Puma_(genus)', 'Puma is a genus in the family Felidae whose only extant species is the cougar, also known as the mountain lion.'],
      ['Felidae', 'https://animals.example/felidae', 'Cats of the Americas, from the jaguar to the mountain lion and its habitat.'],
    ] },
    { query: 'url query string javascript', pages: [
      ['URL: search property - Web APIs | MDN', 'https://developer.mozilla.org/en-US/docs/Web/API/URL/search', 'The search property of the URL interface is a search string, also called a query string, that is a string containing a "?" followed by the parameters of the URL.'],
      ['Location: search property - Web APIs | MDN', 'https://developer.mozilla.org/en-US/docs/Web/API/Location/search', 'The search property of the Location interface is a search string, also called a query string; that is, a string containing a "?" followed by the parameters of the URL.'],
      ['How can I get query string values in JavaScript?', 'https://stackoverflow.com/questions/901115', 'Use URLSearchParams to read query string values in JavaScript.'],
    ] },
    { query: 'verstappen', pages: [
      ['2024 Race Results', 'https://www.formula1.com/en/results/2024/races', 'Max Verstappen won nine of the 24 Grands Prix in 2024.'],
      ['F1 Results 2024', 'https://www.espn.com/f1/results', 'Verstappen took his fourth drivers\' title with two races to spare.'],
      ['Drivers\' Championship standings', 'https://www.bbc.co.uk/sport/formula1/drivers-world-championship/standings', 'Verstappen leads Norris by 63 points.'],
    ] },
    { query: 'rust', pages: [
      ['Tags · rust-lang/rust', 'https://github.com/rust-lang/rust/tags', 'Rust 1.80.0 stabilizes LazyCell and LazyLock.'],
      ['Newest questions tagged rust', 'https://stackoverflow.com/tags/rust/info', 'Rust is a systems programming language focused on safety and performance.'],
      ['Bread', 'https://example.test/bread', 'Rust 1.80'],
    ] },
  ])('keeps review probe $query because these pages carry content beyond the query (#947)', async ({ query, pages }) => {
    const results = pages.map(([title, url, snippet], i) => ({ ...res(url, 1 - i / 10, title), snippet }));
    runV1Search.mockResolvedValue(dispatchOf(results));
    const out = await new CoreSearchProvider().search(
      { query, max_results: results.length, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'ok' } });
    if (!out.ok) throw new Error(out.error_reason);
    expect(out.data.results.length).toBeGreaterThan(0);
  });

  it.each([
    { snippet: 'panther', status: 'failed' },
    { snippet: 'panther habitat', status: 'ok' },
  ])('counts each caller separately because four terms require two matches in "$snippet"', async ({ snippet, status }) => {
    const pages = ['cougar', snippet, 'wildlife'].map((text, i) => ({
      ...res(`https://example.test/${i}`, 1, 'Field guide'), snippet: text,
    }));
    runV1Search.mockResolvedValue(dispatchOf(pages));
    const out = await new CoreSearchProvider().search({
      query: ['cougar', 'panther habitat range diet'], max_results: 3, force_refresh: true,
    }, { router: undefined } as never);
    expect(out).toMatchObject({ ok: true, data: { status } });
  });

  it('keeps pages when a caller variant has no judgeable terms', async () => {
    const titles = ['Bread', 'Pizza', 'Bagels'];
    runV1Search.mockResolvedValue(dispatchOf(titles.map((title, i) => res(`https://example.test/${i}`, 1, title))));
    const out = await new CoreSearchProvider().search(
      { query: ['The Who discography', 'The Who'], force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) } });
  });

  it.each([
    { why: 'the two caller matches cannot vouch for fishing', title: 'Fishing hook guide', shared: false, keep: false },
    { why: 'the rewrite found independent caller evidence', title: 'Using useState', shared: false, keep: true },
    { why: 'the caller also returned the fishing URL', title: 'Fishing hook guide', shared: true, keep: true },
  ])('checks rewrite provenance because $why', async ({ title, shared, keep }) => {
    const direct = ['useState examples', 'useState reference'].map((name, i) =>
      res(`https://example.test/${i}`, 1, name),
    );
    const page = { ...res('https://example.test/extra', 1, title), snippet: 'Fishing tackle and bait' };
    runV1Search.mockResolvedValueOnce(dispatchOf(shared ? [...direct, page] : direct))
      .mockResolvedValueOnce(dispatchOf([{ ...page }]));
    const out = await new CoreSearchProvider().search(
      { query: 'useState', force_refresh: true }, { router: undefined } as never,
    );
    expect(runV1Search.mock.calls.map(([input]) => input.query)).toEqual(['useState', 'usestate React hook']);
    expect(out).toMatchObject({ ok: true, data: { status: 'ok' } });
    if (!out.ok) throw new Error(out.error_reason);
    const expected = keep ? [...direct, page] : direct;
    expect(out.data.results.map(r => r.url).sort()).toEqual(expected.map(r => r.url).sort());
  });

  it('rechecks the browser minimum because removing fishing leaves only two browser pages', async () => {
    const direct = ['useState examples', 'useState reference'].map((title, i) => ({
      ...res(`https://example.test/${i}`, 1, title), engine: 'bing_browser',
    }));
    runV1Search.mockResolvedValueOnce(dispatchOf(direct))
      .mockResolvedValueOnce(dispatchOf([res('https://example.test/extra', 1, 'Fishing hook guide')]));
    const out = await new CoreSearchProvider().search(
      { query: 'useState', force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'failed', reason: 'off_query', results: [] } });
  });

  it.each([
    { why: 'a search page describes the search', urls: ['https://tackle.example/search?page=2'] },
    { why: 'two top pages share the echo', urls: ['https://tackle.example/hooks', 'https://bait.example/lures'], direct: 1 },
  ])('drops rewrite-only pages that echo the generated query because $why (#947)', async ({ urls, direct: count = 2 }) => {
    // With one caller page, two blanked echoes leave a single match: the ranked check refuses the set.
    const direct = ['useState examples', 'useState reference'].slice(0, count).map((name, i) =>
      res(`https://example.test/${i}`, 1, name),
    );
    const echoes = urls.map(url => ({ ...res(url, 1, 'Fishing hook guide'), snippet: 'Search results for usestate React hook' }));
    runV1Search.mockResolvedValueOnce(dispatchOf(direct)).mockResolvedValueOnce(dispatchOf(echoes));
    const out = await new CoreSearchProvider().search(
      { query: 'useState', max_results: 5, force_refresh: true }, { router: undefined } as never,
    );
    expect(runV1Search.mock.calls.map(([input]) => input.query)).toEqual(['useState', 'usestate React hook']);
    if (!out.ok) throw new Error(out.error_reason);
    const kept = count === 1 ? [] : direct;
    expect(out.data.results.map(r => r.url).sort()).toEqual(kept.map(r => r.url).sort());
  });

  it('keeps a rewrite-only page whose own snippet names useState because it answers the caller (#947)', async () => {
    const direct = ['useState examples', 'useState reference'].map((name, i) =>
      res(`https://example.test/${i}`, 1, name),
    );
    const page = { ...res('https://hooks.example/state', 1, 'Hook guide'), snippet: 'useState returns the current state and a setter.' };
    runV1Search.mockResolvedValueOnce(dispatchOf(direct)).mockResolvedValueOnce(dispatchOf([page]));
    const out = await new CoreSearchProvider().search(
      { query: 'useState', max_results: 5, force_refresh: true }, { router: undefined } as never,
    );
    if (!out.ok) throw new Error(out.error_reason);
    expect(out.data.results.map(r => r.url).sort()).toEqual([...direct, page].map(r => r.url).sort());
  });

  it('refuses fishing pages supplied by the hook rewrite because only the caller can accept them', async () => {
    const pages = [1, 2, 3].map(i => res(`https://example.test/${i}`, 1, 'Fishing hook'));
    runV1Search.mockResolvedValueOnce(dispatchOf([])).mockResolvedValue(dispatchOf(pages));
    const out = await new CoreSearchProvider().search(
      { query: 'useState', force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'failed', reason: 'off_query', results: [] } });
  });

  it.each([
    { query: ['mountain lion', 'cougar'] },
    { query: ['cougar', 'mountain lion'] },
  ])('keeps shared URLs because they answer the cougar dispatch in $query', async ({ query }) => {
    const shared = ['Cougar habitat', 'Cougar diet', 'Cougar range'].map((title, i) =>
      res(`https://wildlife.example/${i}`, 0.9, title),
    );
    runV1Search.mockImplementation(async ({ query: term }) => dispatchOf([
      res(`https://wildlife.example/guide-${query.indexOf(term)}`, 1, term), ...shared,
    ]));
    const out = await new CoreSearchProvider().search(
      { query, max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: shared.map(({ url }) => ({ url })) },
    });
  });

  it('keeps the fused order because two of the top three answer puma', async () => {
    const titles = ['Puma habitat', 'Brioche', 'Puma diet', 'Focaccia', 'Sourdough'];
    const pages = titles.map((title, i) => res(`https://example.test/${i}`, 1 - i / 10, title));
    runV1Search.mockResolvedValueOnce(dispatchOf([pages[0], pages[2]]))
      .mockResolvedValueOnce(dispatchOf([pages[1], pages[3], pages[4]]));
    const out = await new CoreSearchProvider().search(
      { query: ['puma', 'cougar'], max_results: 5, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) } });
  });

  it.each([
    { titles: ['Puma habitat', 'Brioche', 'Cougar diet'], status: 'ok' },
    { titles: ['Puma and cougar', 'Brioche', 'Sourdough'], status: 'failed' },
  ])('requires two distinct matching pages because each page counts once in $titles', async ({ titles, status }) => {
    const pages = titles.map((title, i) => res(`https://example.test/${i}`, 1 - i / 10, title));
    runV1Search.mockResolvedValue(dispatchOf(pages));
    const out = await new CoreSearchProvider().search(
      { query: ['puma', 'cougar'], max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: status === 'ok'
      ? { status, results: titles.map(title => ({ title })) }
      : { status, reason: 'off_query', results: [] } });
  });

  it('keeps range pages because excluding shared pastries reveals matches across caller queries', async () => {
    const query = ['puma', 'cougar', 'mountain lion'];
    const pastries = ['Croissants', 'Baguette', 'Scones'].map((title, i) =>
      res(`https://bakery.example/${i}`, 0.9 - i / 10, title),
    );
    runV1Search.mockImplementation(async ({ query: term }) => dispatchOf([
      res(`https://wildlife.example/${query.indexOf(term)}`, 1, `${term} range`),
      ...pastries,
    ]));
    const agent_context = { recent_urls: pastries.map(page => page.url) };
    const out = await new CoreSearchProvider().search(
      { query, max_results: 3, agent_context, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: query.map(term => ({ title: `${term} range` })) },
    });
  });

  it('keeps Puma range above the floor because excluded pages cannot set the score scale', async () => {
    const { foldRerankIntoOrdering: fold } = await vi.importActual<RerankModule>(
      '../../../../src/search/core/rerank-fold.js',
    );
    const pages = ['Puma habitat', 'Puma diet', 'Puma range', 'Puma tracks'].map((title, i) =>
      res(`https://example.test/${i}`, [1, 0.25, 0.1875, 0.125][i], title),
    );
    getConfig.mockReturnValue(cfg({ reranker: 'onnx' }));
    runV1Search.mockResolvedValue(dispatchOf(pages));
    foldRerankIntoOrdering.mockImplementationOnce((results, options) => fold(results, {
      ...options,
      rerank: async (_, candidates) => new Map(candidates.map(({ id, text }) => {
        const index = pages.findIndex(page => text.includes(page.title));
        return [id, [10, 0, -1, -2][index]];
      })),
    }));
    const out = await new CoreSearchProvider().search({
      query: 'puma', search_depth: 'deep', max_results: 3, force_refresh: true,
      agent_context: { recent_urls: [pages[0].url] },
    }, { router: undefined } as never);
    expect(out).toMatchObject({ ok: true, data: { results: [
      { title: 'Puma diet', relevance_score: 0.5 },
      { title: 'Puma range', relevance_score: 0.25 },
    ] } });
    expect(foldRerankIntoOrdering.mock.calls[0][0]).toEqual(pages.slice(1));
  });

  it.each([
    { label: 'scientific name', status: 'ok' },
    { label: 'scientific  name', status: 'ok' },
    { label: 'related topic', status: 'failed' },
  ])('requires an explicit alias because a $label can appear below the cutoff', async ({ label, status }) => {
    const titles = [
      'Puma concolor', 'Puma  concolor range', 'Puma concolor diet',
      `Mountain lion (${label}: Puma concolor)`, 'Mountain lion habitat',
    ];
    const pages = titles.map((title, i) => res(`https://wildlife.example/${i}`, 1 - i / 10, title));
    runV1Search.mockResolvedValue(dispatchOf(pages));
    const result = await new CoreSearchProvider().search(
      { query: 'mountain lion', max_results: 3, force_refresh: true }, { router: undefined } as never,
    );
    const results = status === 'ok' ? titles.slice(0, 3).map(title => ({ title })) : [];
    expect(result).toMatchObject({ ok: true, data: { status, results } });
  });

  it('requests embeddings only for agent context because default ranking needs no model', async () => {
    getEmbedProvider.mockClear();
    embed.mockClear();
    runV1Search.mockResolvedValue(dispatchOf([res('https://example.test/puma', 1, 'Puma habitat')]));
    const provider = new CoreSearchProvider();
    const input = { query: 'puma', max_results: 1, force_refresh: true };
    const ctx = { router: undefined } as never;

    expect(await provider.search(input, ctx)).toMatchObject({ ok: true, data: { status: 'ok' } });
    expect(getEmbedProvider).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();

    embed.mockResolvedValueOnce([Float32Array.of(1), Float32Array.of(1)]);
    await provider.search({ ...input, agent_context: { text: 'Big cats' } }, ctx);
    expect(getEmbedProvider).toHaveBeenCalledOnce();
    expect(embed).toHaveBeenCalledOnce();
    expect(embed).toHaveBeenCalledWith(['puma\n\nContext:\nBig cats', 'Puma habitat\ns']);
  });

  it('pins the search description because context ranking works at default depth', () => {
    // A restriction can be phrased anywhere, so review every edit explicitly.
    expect(TOOL_DESCRIPTIONS.search).toBe(`Title, URL, snippet. read: N adds top N excerpts + citations. include_full_markdown adds full text.

- query: string or array of 3-5 keyword variants (deduplicated).
- objective: one sentence. Keyword order determines which pages \`read\` opens and which results \`max_results\` keeps before \`objective\` reorders them.
- include_domains / exclude_domains: always scope library/framework queries.
- category: "general" | "news" | "code" | "docs" | "papers" | "images". Images: image_url, thumbnail_url, width/height.
- from_date / to_date: ISO YYYY-MM-DD. time_range: 'day' | 'week' | 'month' | 'year'.
- country: ISO 3166-1 alpha-2 boost ("us", "gb").
- exact_match: quoted-phrase search.
- max_results: 5 default.
- format: omit = results context. 'answer' | 'stream_answer' = sampling synthesis (falls back to evidence).
- search_depth: 'ultra-fast' (cache-only ≤300ms) | 'fast' | 'balanced' (default) | 'deep'.
- agent_context.text or agent_context.intent loads the embedding model for fresh results at any depth with context ranking (balanced or deep).
- include_images / include_favicon: opt-in images[] + per-result favicon.
- max_tokens_out / max_content_chars / include_full_markdown / citation_format.
- force_refresh + mode ('cache' | 'default' | 'stealth').

Always: \`engines_used\`, \`engine_telemetry\`, \`response_time_ms\`, per-result \`evidence_score\`. \`freshness_signal\` needs a parsed publication date. Brand-domain top-3 collision → \`brand_collision_warning\` with rewrites. \`query_understanding\` exposes intent/entities. Quote [N] or {citation_id}.`);
  });

  it('keeps the search context paragraph clear about which depths load embeddings', () => {
    const page = readFileSync(new URL('../../../../docs/tools.md', import.meta.url), 'utf8');
    const search = page.split(/^## search\r?$/m)[1]?.split(/^## /m)[0];
    const paragraph = search?.split(/\r?\n\r?\n/).find(text => text.includes('`agent_context.text`'));
    expect(paragraph).toBe(
      'Supplying `agent_context.text` or `agent_context.intent` loads a separate embedding model to rank fresh results at any depth with context ranking (`balanced` by default or `deep`). `fast` and `ultra-fast` skip context ranking.',
    );
  });

  it('keeps context-ranked aliases because their snippets identify mountain lions', async () => {
    const query = 'mountain lion';
    const titles = ['Mountain lion habitat', 'Mountain lion diet', 'Cougar', 'Puma concolor', 'Florida panther'];
    const pages = titles.map((title, i) => ({
      ...res(`https://wildlife.example/${i}`, 0.8 - i / 100, title),
      snippet: `${title} — a field guide to mountain lions`,
    }));
    expect(isOffQuerySet(query, pages)).toBe(false);
    expect(isOffQuerySet(query, pages.slice(2))).toBe(true);
    runV1Search.mockResolvedValue(dispatchOf(pages));
    embed.mockResolvedValueOnce([1, -1, -1, 1, 1, 1].map(x => Float32Array.of(x)));
    const out = await new CoreSearchProvider().search({
      query, max_results: 3, search_depth: 'balanced', force_refresh: true,
      agent_context: { text: 'Regional names for big cats' },
    }, { router: undefined } as never);
    expect(out).toMatchObject({ ok: true, data: { status: 'ok', results: pages.slice(2).map(
      ({ title, url, snippet }) => ({ title, url, snippet }),
    ) } });
  });

  it('keeps aliases because the fused titles name the mountain lion before recent URLs are removed', async () => {
    const titles = ['Mountain lion habitat', 'Mountain lion diet', 'Puma concolor', 'Florida panther', 'Cougar'];
    const pages = titles.map((title, i) => res(`https://example.test/${i}`, 1 - i / 10, title));
    runV1Search.mockResolvedValue(dispatchOf(pages));
    const agent_context = { recent_urls: pages.slice(0, 2).map(page => page.url) };
    const out = await new CoreSearchProvider().search(
      { query: 'mountain lion', max_results: 3, agent_context, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'ok', results: titles.slice(2).map(title => ({ title })) } });
  });

  it('refuses after an exclusion because both fusion and the remaining pages miss the query', async () => {
    const pages = ['Bread', 'Pizza', 'Bagels', 'Brioche'].map((title, i) =>
      res(`https://example.test/${i}`, 1, title));
    runV1Search.mockResolvedValue(dispatchOf(pages));
    const out = await new CoreSearchProvider().search({
      query: 'puma', max_results: 3, force_refresh: true, agent_context: { recent_urls: [pages[0].url] },
    }, { router: undefined } as never);
    expect(out).toMatchObject({ ok: true, data: { status: 'failed', reason: 'off_query', results: [] } });
  });

  it('keeps a one-page answer because the returned list is too short to judge', async () => {
    runV1Search.mockResolvedValue(dispatchOf(['Bread', 'Pizza', 'Bagels'].map((title, i) =>
      res(`https://example.test/${i}`, 1, title))));
    const out = await new CoreSearchProvider().search(
      { query: 'puma', max_results: 1, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { results: [{ title: 'Bread' }] } });
  });

  it.each([
    { recent: [], titles: ['Puma habitat', 'Cougar habitat', 'Mountain lion habitat'] },
    { recent: [2], titles: ['Puma habitat', 'Cougar habitat', 'Puma diet'] },
    { recent: [0, 1], titles: ['Mountain lion habitat', 'Puma diet', 'Cougar diet'] },
  ])('keeps diverse results because each page answers a caller query before excluding $recent', async ({ recent, titles }) => {
    const query = ['puma', 'cougar', 'mountain lion'];
    const names = ['Puma', 'Cougar', 'Mountain lion'];
    const url = (variant: number, rank: number) => `https://wildlife.example/${variant}/${rank}`;
    runV1Search.mockImplementation(async ({ query: term }) => {
      const variant = query.indexOf(term);
      return dispatchOf(['habitat', 'diet', 'range'].map((topic, i) =>
        res(url(variant, i), 1 - i / 10, `${names[variant]} ${topic}`),
      ));
    });
    const agent_context = { recent_urls: recent.map(i => url(i, 0)) };
    const out = await new CoreSearchProvider().search(
      { query, max_results: 3, agent_context, force_refresh: true }, { router: undefined } as never,
    );
    expect(out).toMatchObject({ ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) } });
  });

  it('drops the A1 near-zero tail from the returned top-N (fast tier, single dispatch)', async () => {
    // Scores mirror the post-rerank A1 distribution: 3 on-topic above the
    // floor, 2 Cambridge-dictionary results in the tier-0 near-zero band.
    runV1Search.mockResolvedValue(
      dispatchOf([
        res('https://en.wikipedia.org/wiki/Reciprocal_rank_fusion', 1.0),
        res('https://safjan.com/rrf-python', 0.71, 'Reciprocal rank fusion in Python'),
        res('https://plg.uwaterloo.ca/cormack-rrf.pdf', 0.63),
        res('https://dictionary.cambridge.org/dictionary/english/reciprocal', 0.0097),
        res('https://dictionary.cambridge.org/dictionary/english/rank', 0.0003),
      ]),
    );
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'reciprocal rank fusion explained', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const urls = out.data.results.map((r) => r.url);
    expect(urls).not.toContain('https://dictionary.cambridge.org/dictionary/english/reciprocal');
    expect(urls).not.toContain('https://dictionary.cambridge.org/dictionary/english/rank');
    expect(urls).toContain('https://en.wikipedia.org/wiki/Reciprocal_rank_fusion');
    expect(urls).toContain('https://safjan.com/rrf-python');
    expect(urls).toContain('https://plg.uwaterloo.ca/cormack-rrf.pdf');
    expect(out.data.results).toHaveLength(3);
  });

  it('keeps all results when none fall below the floor', async () => {
    runV1Search.mockResolvedValue(
      dispatchOf([res('https://a.com', 1.0, 'Query syntax'), res('https://b.com', 0.4, 'Query examples'), res('https://c.com', 0.2)]),
    );
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'some query', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results).toHaveLength(3);
  });

  it('never empties the result set even if every score is below the floor', async () => {
    runV1Search.mockResolvedValue(
      dispatchOf([res('https://a.com', 0.004), res('https://b.com', 0.002)]),
    );
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'opaque', search_depth: 'fast', include_content: false },
      { router: undefined } as never,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results).toHaveLength(1);
    expect(out.data.results[0].url).toBe('https://a.com');
  });

  it('SEAM GUARD: floor runs AFTER the rerank-fold, not before', async () => {
    // The whole point of the seam is ordering: the rerank-fold is what INJECTS
    // the tier-0 near-zero scores, so the floor only works if it runs after it.
    // Here runV1Search returns BENIGN mid-range scores that would all survive a
    // floor applied before the fold. The (mocked) fold then OUTPUTS the A1
    // near-zero distribution. With the correct ordering the floor drops the
    // tail the fold produced. If a refactor moved applyScoreFloor above
    // foldRerankIntoOrdering, the fold would re-inject the near-zero scores
    // AFTER the floor already ran (the original bug) and this test would FAIL.
    getConfig.mockReturnValue(cfg({ reranker: 'onnx' }));
    runV1Search.mockResolvedValue(
      dispatchOf([
        res('https://en.wikipedia.org/wiki/Reciprocal_rank_fusion', 0.6),
        res('https://safjan.com/rrf-python', 0.55, 'Reciprocal rank fusion in Python'),
        res('https://plg.uwaterloo.ca/cormack-rrf.pdf', 0.52),
        res('https://dictionary.cambridge.org/dictionary/english/reciprocal', 0.51),
        res('https://dictionary.cambridge.org/dictionary/english/rank', 0.5),
      ]),
    );
    // The fold reorders + rescores: on-topic up into the tier-1 band, the two
    // dictionary results down into the tier-0 near-zero band (0.0097 / 0.0003).
    foldRerankIntoOrdering.mockResolvedValue([
      res('https://en.wikipedia.org/wiki/Reciprocal_rank_fusion', 0.98),
      res('https://safjan.com/rrf-python', 0.71, 'Reciprocal rank fusion in Python'),
      res('https://plg.uwaterloo.ca/cormack-rrf.pdf', 0.63),
      res('https://dictionary.cambridge.org/dictionary/english/reciprocal', 0.0097),
      res('https://dictionary.cambridge.org/dictionary/english/rank', 0.0003),
    ]);

    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'reciprocal rank fusion explained', search_depth: 'deep', include_content: false },
      { router: undefined } as never,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // The fold actually ran (deep + onnx; the default depth ranks without it) — this guards the precondition:
    // if the fold were skipped the test would pass vacuously on the benign
    // pre-fold scores, which would NOT pin the ordering invariant.
    expect(foldRerankIntoOrdering).toHaveBeenCalledTimes(1);
    const urls = out.data.results.map((r) => r.url);
    expect(urls).not.toContain('https://dictionary.cambridge.org/dictionary/english/reciprocal');
    expect(urls).not.toContain('https://dictionary.cambridge.org/dictionary/english/rank');
    expect(urls).toContain('https://en.wikipedia.org/wiki/Reciprocal_rank_fusion');
    expect(out.data.results).toHaveLength(3);
  });
});

describe('non-default ranking keeps the score floor and order', () => {
  it.each([
    { search_depth: 'fast' },
    { search_depth: 'deep' },
    { category: 'images' },
  ] as const)('does not replace high scores with a lexical gate or move a third hit for %o', async (mode) => {
    const urls = ['https://a.test/1', 'https://a.test/2', 'https://a.test/3', 'https://b.test/4'];
    getConfig.mockReturnValue(cfg());
    runV1Search.mockResolvedValue({
      ...dispatchOf(urls.map((url, i) => res(url, 1 - i / 10, 'preserve original scores'))),
      pool_degraded: { degraded: true, reasons: ['pool_collapsed'], healthy: 1, total: 5 },
    });
    const out = await new CoreSearchProvider().search(
      { query: 'preserve original scores', ...mode, force_refresh: true },
      { router: undefined } as never,
    );
    expect(out.ok && out.data.results.map((r) => r.url)).toEqual(urls);
    expect(runV1Search).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultRanking: false }),
      { rawResults: true },
    );
  });
});

describe('off-topic check on the returned order (#908)', () => {
  const query = 'vue 2 vs vue 3 composition api';
  const mdn = (title: string, path: string, score: number): RawSearchResult => ({
    title, url: `https://developer.mozilla.org/en-US/docs/Web/${path}`,
    snippet: '', relevance_score: score, engine: 'mdn',
  });
  const event = mdn('CompositionEvent', 'API/CompositionEvent', 0.64);
  const locale = mdn('CompositionEvent: locale property', 'API/CompositionEvent/locale', 0.82);
  const monitoring = mdn('Performance Monitoring: RUM vs. synthetic monitoring', 'Performance/Guides/Rum-vs-Synthetic', 0.73);
  const timing = mdn('Performance best practices', 'Performance/Guides/Fundamentals', 0.55);
  const css = mdn('animation-composition CSS property', 'CSS/Reference/Properties/animation-composition', 0.91);
  const engineOrder = [event, locale, monitoring, timing, css];

  function searchWithRanking(ranked: RawSearchResult[], dispatched = engineOrder, maxResults = 3, recent?: string) {
    getConfig.mockReturnValue(cfg({ reranker: 'onnx' }));
    runV1Search.mockResolvedValue({
      ...dispatchOf(dispatched), enginesUsed: ['mdn'],
      outcomes: [{ engine: 'mdn', ok: true, results: dispatched, latencyMs: 1 }],
    });
    foldRerankIntoOrdering.mockResolvedValue(ranked);
    return new CoreSearchProvider().search({
      query, search_depth: 'deep', max_results: maxResults, force_refresh: true,
      agent_context: recent ? { recent_urls: [recent] } : undefined,
    }, { router: undefined } as never);
  }

  it.each([undefined, 'https://unseen.example/'])(
    'refuses Vue because ranking leaves one matching page and no page was excluded (%s)', async recent => {
      const ranked = [locale, monitoring, timing, event, css];
      expect(isOffQuerySet(query, engineOrder)).toBe(false);
      expect(isOffQuerySet(query, ranked.slice(0, 3))).toBe(true);
      expect(await searchWithRanking(ranked, engineOrder, 3, recent)).toMatchObject({
        ok: true, data: { results: [], status: 'failed', reason: 'off_query' },
      });
    },
  );

  it('returns all five MDN results from Ubuntu run 47307384964 in trace order', async () => {
    // Under #788 the CSS animation-composition and CompositionEvent locale pages
    // both match, so the recorded top three pass. The refusal test changes that order and set.
    const ranked = ubuntuResults.map((result) => ({ ...result, engine: 'mdn' }));
    expect(await searchWithRanking(ranked, ranked, 5)).toMatchObject({
      ok: true, data: { status: 'ok', results: ubuntuResults },
    });
  });

  const decoys = [locale, monitoring, timing, event, css];
  const withSnippets = (snippets: string[], pages = decoys) =>
    pages.map((page, i) => ({ ...page, snippet: snippets[i % snippets.length] }));

  it.each([
    'Search results for vue 2 vs vue 3 composition api',
    'Showing matches for vue 2 vs vue 3 composition api',
    'Results 1-10 of 200 for vue 2 vs vue 3 composition api',
    'About 1,230 results for vue 2 vs vue 3 composition api',
    'vue 2 vs vue 3 composition api - Page 1/2',
    'vue  2 vs  vue 3   composition api',
    'vue 2 vs vue 3 composition api › Page 2 › Next',
    'Search results for vue 2 vs vue 3 composition api tutorial',
    'Search results for vue 2 vs. vue 3 composition api',
  ])('still refuses the Vue decoys when every page echoes "%s" because the echo is no page\'s own text (#947)', async echo => {
    const ranked = withSnippets([echo]);
    expect(isOffQuerySet(query, ranked.slice(0, 3).map(page => ({ ...page, title: `${page.title} ${page.snippet}` })))).toBe(false);
    expect(await searchWithRanking(ranked, ranked)).toMatchObject({
      ok: true, data: { results: [], status: 'failed', reason: 'off_query' },
    });
  });

  it('keeps the Vue decoys, as main does, when the repeated echo also carries other prose, because only text with nothing beyond the query is blanked (#947)', async () => {
    const ranked = withSnippets(['Search results for vue 2 vs vue 3 composition api. Bake until the crust is golden brown.']);
    expect(await searchWithRanking(ranked, ranked)).toMatchObject({ ok: true, data: { status: 'ok' } });
  });

  it('still refuses the Vue decoys when case, spacing and punctuation vary between echoes (#947)', async () => {
    const ranked = withSnippets([
      'Search results for vue 2 vs vue 3 composition api',
      'SEARCH RESULTS FOR:  Vue 2 vs Vue 3 Composition API',
      'search results for "vue 2 vs vue 3 composition api"',
    ]);
    expect(await searchWithRanking(ranked, ranked)).toMatchObject({
      ok: true, data: { results: [], status: 'failed', reason: 'off_query' },
    });
  });

  it.each([
    ['https://forum.example/search?page=2', 'https://blog.example/results/7', 'https://notes.example/tag/frontend'],
    ['https://a.example/search.html', 'https://b.example/?s=frontend', 'https://c.example/tags/javascript'],
  ])('still refuses decoys on search and tag pages whose echoes differ because those snippets describe a search (#947)', async (...urls) => {
    const echoes = [
      'Showing matches for vue 2 vs vue 3 composition api',
      'Results 1-10 of 200 for vue 2 vs vue 3 composition api',
      'vue 2 vs vue 3 composition api › Page 1/2',
    ];
    const ranked = decoys.slice(0, 3).map((page, i) => ({ ...page, url: urls[i], snippet: echoes[i] }));
    expect(await searchWithRanking([...ranked, event, css], [...ranked, event, css])).toMatchObject({
      ok: true, data: { results: [], status: 'failed', reason: 'off_query' },
    });
  });

  it('keeps the same MDN pages when their own snippets explain Vue 2 vs Vue 3 because the text is page evidence (#947)', async () => {
    const ranked = withSnippets([
      'Vue 3 adds the Composition API; Vue 2 uses the Options API with mixins.',
      'The Composition API in Vue 3 replaces mixins from Vue 2 with composable functions.',
      'Vue 2 vs Vue 3: the Composition API organizes logic by feature.',
      'Composition events fire during text input.',
      'Blend animations with composition.',
    ]);
    expect(await searchWithRanking(ranked, ranked)).toMatchObject({
      ok: true, data: { status: 'ok', results: ranked.slice(0, 3).map(({ url }) => ({ url })) },
    });
  });

  it('keeps the ranked order and scores when two of the returned MDN pages carry the Vue query', async () => {
    const ranked = [css, locale, monitoring, event, timing];
    expect(isOffQuerySet(query, ranked.slice(0, 3))).toBe(false);
    expect(await searchWithRanking(ranked)).toMatchObject({
      ok: true, data: { status: 'ok', results: [
        { url: css.url, relevance_score: 0.91 },
        { url: locale.url, relevance_score: 0.82 },
        { url: monitoring.url, relevance_score: 0.73 },
      ] },
    });
  });
});
