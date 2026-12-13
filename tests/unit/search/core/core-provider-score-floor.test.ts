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
  ])('counts snippet echoes only after ranking because engines must pass on titles and URLs ($accepted)', async ({ titles, accepted }) => {
    const query = 'tidal energy';
    const results = titles.map((title, i) => ({
      ...res(`https://example.test/${i}`, 1 - i / 10, title), snippet: 'A guide to tidal energy',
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

  it.each([
    { why: 'the version identifies the Python release', query: 'python', snippet: 'Python 3.12' },
    { why: 'the version identifies the Rust release', query: 'rust', snippet: 'Rust 1.80' },
    { why: 'plant is one deletion from planet', query: 'planet', titles: ['Gardening', 'Sowing', 'Seedlings'],
      snippet: 'Plant the seeds in damp soil' },
    { why: 'vitamin is the only judgeable term', query: 'vitamin D', titles: ['Oranges', 'Lemons', 'Limes'],
      snippet: 'Fresh citrus provides vitamin C' },
    { why: 'crust contains rust', query: 'rust', snippet: 'Bake until the crust is golden brown' },
  ])('uses the same term rule on ranked snippets because $why', async ({ query, snippet, titles = ['bread', 'pizza', 'bagels'] }) => {
    const results = titles.map((title, i) => ({
      ...res(`https://example.test/${i}`, 1 - i / 10, title), snippet,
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
    runV1Search.mockResolvedValue(dispatchOf([res('https://example.test/puma', 1, 'Puma habitat')]));
    const provider = new CoreSearchProvider();
    const input = { query: 'puma', max_results: 1, force_refresh: true };
    const ctx = { router: undefined } as never;

    expect(await provider.search(input, ctx)).toMatchObject({ ok: true, data: { status: 'ok' } });
    expect(getEmbedProvider).not.toHaveBeenCalled();

    embed.mockResolvedValueOnce([Float32Array.of(1), Float32Array.of(1)]);
    await provider.search({ ...input, agent_context: { text: 'Big cats' } }, ctx);
    expect(getEmbedProvider).toHaveBeenCalledOnce();
    expect(TOOL_DESCRIPTIONS.search).toMatch(/agent_context\.text.*embedding model/);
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

describe('single-engine named subjects', () => {
  const yasir = 'In which city and country was Yasir Naqvi, a Canadian politician, born?';
  const town = 'In which year was the municipality of Motavita, Boyacá, Colombia, founded?';
  const ad = 'Windows installation services for your home';
  const decoys = [
    ...[
      'python package installation guide windows troubleshooting',
      'python package installation windows',
      'python installation guide windows',
      'python package installation guide windows',
      'python package installation windows pip/venv/conda',
      'python installation windows pip/venv/conda',
      'python installation windows',
    ].map(query => [query, ad]),
    ['python package installation guide windows troubleshooting', 'Windows installation services'],
    ['Python package installation guide', 'Python guide'],
    ['Python package installation guide', 'package guide'],
    ['solar battery charge controller repair', 'battery repair'],
    ['Python package installation guide', 'package installation guide'],
    ['java 21 migration guide', 'java 210 migration'],
    ['java 21 migration guide', 'java migration guide'],
    ['node_api package setup guide', 'node_api_extra package setup'],
    ['What city and country was Ada Lovelace born in?', 'Ada born'],
    ['What year was the town of Verona in Italy founded?', 'Verona founded'],
    ['java 17 vs 21 virtual threads', 'Download Java', 'Nov 17, 2026'],
    ['java 17 vs 21 virtual threads', 'Java Tutorial - GeeksforGeeks', 'Nov 21, 2026'],
    ['ERR_MODULE_NOT_FOUND node import package', 'node-import package', 'Import a node package from any folder.'],
    ['ERR_MODULE_NOT_FOUND package import resolution', 'ERR_MODULE_NOT_FOUND_EXTRA'],
    ['ERR_MODULE_NOT_FOUND package import resolution', 'ERR_MODULE_NOT_FOUNDATION'],
    ['error ENOENT package import resolution', 'ENOENT_EXTRA'],
    ['error TS2345 package import resolution', 'TS23450'],
    ['error[E0502] package import resolution', 'E05020'],
    ['ERR_MODULE_NOT_FOUND node import package', 'Best Buy deals'],
    ['rust borrow checker lifetimes', 'Best Buy deals', 'Save on electronics'],
    ['TypeError: Cannot read properties of undefined (reading \'map\')', "Cannot use 'in' operator"],
    ['city country', 'city country'],
    ['Windows Installation guide for python packages', ad],
    ['The Year', 'The Year'],
    ['University of Michigan', 'University Michigan'],
    ['Jordan City Council', 'Jordan City'],
    ['Yasir Naqvi and Ada Lovelace', 'Ada Lovelace'],
    [yasir, 'City and country'],
    [yasir, 'Canadian politician born'],
    [yasir, 'Yasir/Naqvi'],
    [yasir, 'Yasir Naqvi/Canadian'],
    [yasir, 'Yasir Abbas Naqvi'],
    [yasir, 'Yasir', 'Naqvi'],
    [yasir, 'Yasir Naqvian'],
    [town, 'Year - Wikipedia'],
    [town, 'Motavita, Boyacá: datos del municipio', 'fundado en 1816'],
    [town, 'Motavita', 'Modern Motavita was founded on December 23, 1816'],
  ];

  beforeEach(() => {
    getConfig.mockReturnValue(cfg());
  });

  async function search(query: string, title: string, snippet = '', score = 0.01, enginesUsed = ['e1'], limit = 2) {
    const first = res('https://first.example/', 0.8, 'Overview');
    const page = { ...res('https://second.example/Yasir/Naqvi', score, title), snippet };
    return (await ranked(query, [first, page], limit, enginesUsed)).map(r => r.title);
  }

  async function ranked(query: string, pages: RawSearchResult[], limit: number, enginesUsed = ['e1']) {
    foldRerankIntoOrdering.mockResolvedValueOnce(pages);
    runV1Search.mockResolvedValue({ ...dispatchOf(pages), enginesUsed });
    const out = await new CoreSearchProvider().search(
      { query, max_results: limit, force_refresh: true }, { router: undefined } as never,
    );
    if (!out.ok) throw new Error(out.error);
    return out.data.results;
  }

  it('requires the complete name because generic overlap, partial identifiers and URLs also match ads', async () => {
    for (const [query, title, snippet] of decoys) {
      expect(await search(query, title, snippet), query + ' / ' + title).toEqual(['Overview']);
    }
    expect(await search(yasir, 'Yasir Naqvi - Reference.org', 'Canadian politician born in Karachi, Pakistan'))
      .toEqual(['Overview', 'Yasir Naqvi - Reference.org']);
  });

  it('keeps the entire place name in one snippet because the title alone omits the location', async () => {
    expect(await search(town, 'History', 'ＭＯＴＡＶＩＴＡ,  Boyacá, Colombia: municipality founded in the year 1816.'))
      .toEqual(['Overview', 'History']);
  });

  it.each([
    ['Windows Installation guide for python packages?', 'Python packages guide', ad, 1],
    ['How does Windows Installation work for python packages?', 'Python packages guide', ad, 5],
    ['How does Battery Repair work for solar charge controllers?', 'Solar charge controllers guide', 'Car battery repair', 5],
  ] as const)('preserves every accepted guide because a task phrase can match an ad for %s', async (query, guide, title, limit) => {
    const guides = Array.from({ length: limit }, (_, i) =>
      res(`https://guide${i}.example/`, 0.375, `${guide} ${i}`));
    const pages = [...guides, res('https://ad.example/', 0.125, title)];
    expect(await ranked(query, pages, limit)).toEqual(guides.map(({ title, url, snippet, relevance_score }) =>
      ({ title, url, snippet, relevance_score })));
  });

  it.each([
    ['How does Windows Installation work for python packages today?', 'Python packages guide', ad],
    ['How does Battery Repair work for solar charge controllers today?', 'Solar charge controllers guide', 'Car battery repair'],
    ['How does Cloud Storage work for encrypted backups today?', 'Encrypted backups guide', 'Cloud storage deals'],
    ['How does Home Loan interest affect income tax today?', 'Income tax guide', 'Home loan offers'],
  ])('leaves spare slots empty because a stale ad matches only the task in %s', async (query, guide, title) => {
    const real = await vi.importActual<RerankModule>('../../../../src/search/core/rerank-fold.js');
    foldRerankIntoOrdering.mockImplementationOnce(real.foldRerankIntoOrdering);
    runV1Search.mockResolvedValue(dispatchOf([
      res('https://guide.example/', 0.8, guide),
      { ...res('https://ad.example/', 0.1, title), published_date: '2018-01-01' },
    ]));
    const out = await new CoreSearchProvider().search({ query, force_refresh: true }, { router: undefined } as never);
    if (!out.ok) throw new Error(out.error);
    expect(out.data.results).toEqual([{ title: guide, url: 'https://guide.example/', snippet: 's', relevance_score: 0.375 }]);
  });

  it('requires the surname after a particle because the first two names can match someone else', async () => {
    expect(await search('Where was Jean Claude van Damme born?', 'Jean Claude', 'Born in Paris')).toEqual(['Overview']);
  });

  it('rounds half up because one of three remaining words is too little evidence', async () => {
    const query = 'Where was Ada Lovelace born and raised originally?';
    expect(await search(query, 'Ada Lovelace', 'Born in London')).toEqual(['Overview']);
    expect(await search(query, 'Ada Lovelace born', 'Raised in London')).toEqual(['Overview', 'Ada Lovelace born']);
  });

  it.each(['?', '!', '.'])('rejects a task prefix because trailing %s adds no name evidence', async suffix => {
    expect(await search('Windows Installation guide for python packages' + suffix, ad)).toEqual(['Overview']);
  });

  it.each([
    ['Ludwig van Beethoven', 'Beethoven', 'Ludwig van Beethoven'],
    ['Leonardo da Vinci', 'Vinci', 'Leonardo da Vinci'],
    ['Jean Claude van Damme', 'Damme', 'Jean Claude van Damme'],
    ['Will Smith', 'Smith', 'Will Smith'],
    ['May Sarton', 'Sarton', 'May Sarton'],
    ['Ada Lovelace', 'Lovelace', 'Ada Lovelace'],
    ['Ada Lovelace', 'Lovelace', '𝐀𝐝𝐚 𝐋𝐨𝐯𝐞𝐥𝐚𝐜𝐞'],
    ['𝐀𝐝𝐚 𝐋𝐨𝐯𝐞𝐥𝐚𝐜𝐞', 'Lovelace', 'Ada Lovelace'],
    ['The Who', 'Who', 'The Who'],
  ])('adds %s after accepted results because %s alone is incomplete (%s)', async (name, surname, title) => {
    const partial = `Where was ${surname} born?`;
    const pages = [
      res('https://first.example/', 0.8, partial),
      { ...res('https://second.example/', 0.01, title), snippet: 'Born here' },
    ];
    expect((await ranked(`Where was ${name} born?`, pages, 2)).map(r => r.title)).toEqual([partial, title]);
  });

  it.each(['Ada/Lovelace', 'Ada / Lovelace', 'Ada/ Lovelace', 'Ada /Lovelace'])(
    'refuses %s because a slash breaks the name even beside whitespace', async title => {
      expect(await search('Where was Ada Lovelace born?', title, 'Born here')).toEqual(['Overview']);
    },
  );

  it('appends only the first complete match because accepted ranks and scores must stay intact', async () => {
    const pages = [
      res('https://first.example/', 0.8, 'Ada biography'),
      res('https://second.example/', 0.5, 'Lovelace history'),
      { ...res('https://third.example/', 0.02, 'Ada Lovelace'), snippet: 'Born in London' },
      res('https://fourth.example/', 0.01, 'Ada Lovelace biography: born in London'),
    ];
    const results = await ranked('Where was Ada Lovelace born?', pages, 4);
    expect(results.map(r => [r.title, r.relevance_score])).toEqual([
      ['Ada biography', 0.8], ['Lovelace history', 0.5], ['Ada Lovelace', 0.02],
    ]);
  });

  it('leaves spare capacity unused because an accepted page already carries the name', async () => {
    const pages = [
      res('https://first.example/', 0.8, 'Ada Lovelace'),
      res('https://second.example/', 0.01, 'Ada Lovelace biography: born in London'),
    ];
    expect((await ranked('Where was Ada Lovelace born?', pages, 3)).map(r => r.title)).toEqual(['Ada Lovelace']);
  });

  it('requires a spare slot and one responding engine because accepted pages take priority', async () => {
    expect(await search(yasir, 'Yasir Naqvi', 'Canadian politician born in Karachi', 0.01, ['e1', 'e2'])).toEqual(['Overview']);
    expect(await search(yasir, 'Yasir Naqvi', 'Canadian politician born in Karachi', 0.2, ['e1'], 1)).toEqual(['Overview']);
    expect(await search(yasir, 'Yasir Naqvi', 'Canadian politician born in Karachi', 0.01, ['e1'], 1)).toEqual(['Overview']);
  });
});
