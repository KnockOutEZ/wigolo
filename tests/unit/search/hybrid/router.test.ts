import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildSearchContentBlocks } from '../../../../src/server/search-response.js';
import { HybridSearchProvider } from '../../../../src/search/hybrid/router.js';
import { LEGACY_NO_RESULTS_REASON } from '../../../../src/search/legacy/searxng-orchestrator.js';
import { MAX_READ } from '../../../../src/search/page-read.js';
import type {
  SearchProvider,
  SearchContext,
} from '../../../../src/providers/search-provider.js';
import type {
  SearchInput,
  SearchOutput,
  SearchResultItem,
  StageResult,
} from '../../../../src/types.js';

function makeResult(
  title: string,
  url: string,
  score = 0.5,
): SearchResultItem {
  return { title, url, snippet: '', relevance_score: score };
}

function ok(out: Partial<SearchOutput>): StageResult<SearchOutput> {
  return {
    ok: true,
    data: {
      results: [],
      query: 'q',
      engines_used: [],
      total_time_ms: 0,
      ...out,
    },
  };
}

function fail(reason: string): StageResult<SearchOutput> {
  return {
    ok: false,
    error: 'engine_failed',
    error_reason: reason,
    stage: 'search',
  };
}

function makeContext(): SearchContext {
  return {
    engines: [],
    router: {} as SearchContext['router'],
  };
}

interface MockProvider extends SearchProvider {
  search: ReturnType<typeof vi.fn>;
}

function mockProvider(
  name: 'core' | 'searxng',
  impl: (input: SearchInput) => StageResult<SearchOutput> | Promise<StageResult<SearchOutput>>,
): MockProvider {
  return {
    name,
    search: vi.fn(async (input: SearchInput) => impl(input)),
  } as MockProvider;
}

describe('HybridSearchProvider', () => {
  let ctx: SearchContext;

  beforeEach(() => {
    ctx = makeContext();
  });

  it('has name "hybrid"', () => {
    const core = mockProvider('core', () => ok({ results: [] }));
    const sx = mockProvider('searxng', () => ok({ results: [] }));
    const hybrid = new HybridSearchProvider(core, sx);
    expect(hybrid.name).toBe('hybrid');
  });

  it('returns core results unchanged when no signal fires', async () => {
    const coreOut: SearchOutput = {
      results: [
        makeResult('Kubernetes Operators', 'https://kubernetes.io/operators', 0.8),
        makeResult('Operator Framework', 'https://operatorframework.io/', 0.7),
        makeResult('OpenShift Operators', 'https://openshift.com/operators', 0.6),
      ],
      query: 'kubernetes operator',
      engines_used: ['bing', 'ddg'],
      total_time_ms: 100,
    };
    const core = mockProvider('core', () => ({ ok: true, data: coreOut }));
    const sx = mockProvider('searxng', () => ok({ results: [makeResult('x', 'https://x.com/')] }));
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search(
      { query: 'kubernetes operator' },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(sx.search).not.toHaveBeenCalled();
    expect(out.data.results.map((r) => r.url)).toEqual(
      coreOut.results.map((r) => r.url),
    );
  });

  it('runs searxng and merges when a signal fires (include_domains over-filter)', async () => {
    const core = mockProvider('core', () =>
      ok({
        results: [makeResult('only-one', 'https://example.com/a', 0.8)],
        engines_used: ['bing'],
      }),
    );
    const sx = mockProvider('searxng', () =>
      ok({
        results: [
          makeResult('two', 'https://example.com/b', 0.7),
          makeResult('three', 'https://example.com/c', 0.6),
        ],
        engines_used: ['searxng:google'],
      }),
    );
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search(
      { query: 'q', include_domains: ['example.com'] },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(sx.search).toHaveBeenCalledTimes(1);
    expect(out.data.results.length).toBeGreaterThan(1);
    expect(new Set(out.data.engines_used)).toEqual(
      new Set(['bing', 'searxng:google']),
    );
  });

  describe('fallback after core refuses off-topic results', () => {
    const search = (input: SearchInput, fallbackOutput: Partial<SearchOutput>) => {
      const core = mockProvider('core', () => ok({
        warning: input.format ? 'synthesis failed: No sources returned content for this query' : 'all engines failed or no results',
        engine_outcomes: input.include_engine_outcomes
          ? [{ engine: 'mdn', ok: true, latency_ms: 1, result_count: 5 }]
          : undefined,
        status: 'failed', reason: 'off_query',
        engine_pool: { healthy: 1, total: 1, degraded: true, reasons: ['off_query'] },
      }));
      const fallback = mockProvider('searxng', () => ok(fallbackOutput));
      return new HybridSearchProvider(core, fallback).search(input, ctx);
    };

    const guide = makeResult('Vue Composition API FAQ', 'https://vuejs.org/faq');
    const citations = [{ index: 1, url: guide.url, title: guide.title, snippet: guide.snippet }];
    const answer = 'Vue 2.7 supports the Composition API [1].';
    const warning = 'Answer based on snippets.';

    it('drops unrelated evidence because every recovered passage must belong to a returned page', async () => {
      const passage = {
        title: guide.title, url: guide.url, section_heading: null, excerpt: answer,
        score: 1, citation_id: 'guide', source_span: { start: 0, end: answer.length },
      };
      const result = await search({ query: 'vue composition api' }, {
        results: [guide],
        evidence: [passage, { ...passage, url: 'https://example.org/other', citation_id: 'other' }],
      });
      expect(result).toMatchObject({ ok: true, data: { evidence: [passage] } });
    });

    async function recoveredPayload(format?: SearchInput['format'], citationFormat?: SearchInput['citation_format']) {
      const input = { query: 'vue composition api', format, citation_format: citationFormat };
      const result = await search(input, {
        results: [guide],
        ...(format ? { answer, citations, warning } : {}),
      });
      if (!result.ok) throw new Error(result.error_reason);
      return JSON.parse(buildSearchContentBlocks(input, result.data)[0].text);
    }

    it('returns the fallback answer and citations so callers can verify its sources', async () => {
      expect(await recoveredPayload('answer')).toMatchObject({ status: 'ok', answer, citations, notice: warning });
    });

    it('renders the fallback source for callers that consume XML citations', async () => {
      const payload = await recoveredPayload('answer', 'anthropic_tags');
      expect(payload.citations_xml).toMatch(/<source id="[a-f0-9]{12}">Vue Composition API FAQ\nhttps:\/\/vuejs\.org\/faq\n<\/source>/);
    });

    it('streams the fallback answer so a recovered search delivers text to the caller', async () => {
      expect(await recoveredPayload('stream_answer')).toMatchObject({ status: 'ok', stream: answer, citations });
    });

    it('keeps the core diagnostics without telling list callers that recovery found no results', async () => {
      const payload = await recoveredPayload();
      expect(payload).toMatchObject({
        status: 'ok', results: [{ url: guide.url }], fallback_signal: 'all_engines_failed',
        engine_pool: { reasons: ['off_query'] },
      });
      expect(payload.notice).toBeUndefined();
    });

    it('preserves the tidal energy refusal because a successful engine rules out failure fallback', async () => {
      const results = ['Croissants', 'Baguette', 'Scones'].map((title, i) =>
        makeResult(title, `https://example.test/${i}`),
      );
      expect(await search({ query: 'tidal energy', include_engine_outcomes: true }, { results })).toMatchObject({
        ok: true, data: {
          status: 'failed', reason: 'off_query', results: [], fallback_signal: null,
          engine_outcomes: [expect.objectContaining({ ok: true })],
        },
      });
    });

    it.each([
      { query: 'tidal energy', snippet: '', titles: ['Tidal energy', 'Tidal power', 'Tidal energy resources'] },
      { query: 'vue 2 vs vue 3 composition api', snippet: '' },
      { query: 'planet', titles: ['Gardening', 'Sowing', 'Seedlings'], snippet: 'Plant the seeds in damp soil' },
      { query: 'vitamin D', titles: ['Oranges', 'Lemons', 'Limes'], snippet: 'Fresh citrus provides vitamin C' },
      { query: 'rust', snippet: 'Bake until the crust is golden brown' },
      { query: ['The Who discography', 'The Who'], snippet: 'Kitchen tips' },
    ])('preserves fallback order because only core checks relevance for $query', async ({
      query, snippet, titles = ['bread', 'pizza', 'bagels'],
    }) => {
      const results = titles.map((title, i) => ({
        ...makeResult(title, `https://example.test/${i}`), snippet,
      }));
      expect(await search({ query }, { results })).toMatchObject({
        ok: true, data: { status: 'ok', results: titles.map(title => ({ title })) },
      });
    });

    it.each([false, true])('keeps synonyms when only snippets say mountain lion (exact_match=%s)', async exact_match => {
      const results = ['Cougar habitat', 'Puma concolor', 'Florida panther'].map((title, i) => ({
        ...makeResult(title, `https://example.test/${i}`), snippet: 'Mountain lion habitat',
      }));
      expect(await search({ query: 'mountain lion', exact_match }, { results })).toMatchObject({
        ok: true, data: { status: 'ok', results: results.map(({ title }) => ({ title })) },
      });
    });

    it('recovers exactly as an empty core would because refusal supplies no pages to merge', async () => {
      const input = { query: 'tidal energy' };
      const results = ['bread', 'pizza', 'bagels'].map(title =>
        makeResult(title, `https://example.test/${title}`),
      );
      const fallback = mockProvider('searxng', () => ok({ results }));
      const run = (output: Partial<SearchOutput>) =>
        new HybridSearchProvider(mockProvider('core', () => ok(output)), fallback).search(input, ctx);
      const empty = await run({});
      expect(empty).toMatchObject({ ok: true, data: { status: 'ok', results: results.map(({ url }) => ({ url })) } });
      expect(await run({ status: 'failed', reason: 'off_query' })).toEqual(empty);
    });

    it('keeps the top three when each fallback page answers a different caller variant', async () => {
      const query = ['cougar', 'puma', 'mountain lion'];
      const results = query.map((term, i) =>
        makeResult(`${term} habitat`, `https://wildlife.example/${i}`, 1 - i / 10),
      );
      expect(await search({ query, max_results: 3 }, { results })).toMatchObject({
        ok: true, data: {
          status: 'ok', fallback_signal: 'all_engines_failed',
          results: results.map(({ title }) => ({ title })),
        },
      });
    });

    const motavita = 'In which year was the municipality of Motavita, Boyacá, Colombia, founded?';
    it.each([
      { query: [motavita, 'Puma'] },
      { query: [motavita.toLowerCase(), 'puma'] },
      { query: ['Puma', motavita] },
    ])('keeps Motavita pages because the caller names the subject even when fallback lowercases $query', async ({ query }) => {
      const results = [
        makeResult('Motavita - Wikipedia', 'https://en.wikipedia.org/wiki/Motavita', 0.91),
        makeResult('Motavita - Wikidata', 'https://www.wikidata.org/wiki/Q1577790', 0.82),
        makeResult('Motavita - Reference.org', 'https://reference.org/facts/Motavita/AAk3ge9b', 0.73),
      ];
      expect(await search({ query }, { results })).toMatchObject({
        ok: true, data: { status: 'ok', results: results.map(({ url }) => ({ url })) },
      });
    });

    it('keeps the merged order when fallback pages answer a caller query variant', async () => {
      const guides = [
        makeResult('Composition API FAQ', 'https://vuejs.org/faq', 0.91),
        makeResult('Vue 3 guide', 'https://vuejs.org/guide', 0.82),
        makeResult('Vue 2 guide', 'https://v2.vuejs.org/guide', 0.73),
      ];
      expect(await search({ query: ['react hooks', 'vue composition api'] }, {
        results: guides,
      })).toMatchObject({
        ok: true, data: {
          status: 'ok', fallback_signal: 'all_engines_failed',
          results: guides.map(({ url }) => ({ url })),
        },
      });
    });
  });

  it.each([
    { query: ['mountain lion', 'cougar'] },
    { query: ['cougar', 'mountain lion'] },
  ])('keeps shared URLs because both providers return the same pages in $query', async ({ query }) => {
    const pages = ['Cougar habitat', 'Cougar diet', 'Cougar range'].map((title, i) =>
      makeResult(title, `https://example.com/${i}`),
    );
    const core = mockProvider('core', () => ok({
      results: [makeResult('Wildlife guide', 'https://example.com/guide', 1), ...pages],
    }));
    const fallback = mockProvider('searxng', () => ok({ results: pages }));
    const out = await new HybridSearchProvider(core, fallback).search({
      query, max_results: 3,
    }, ctx);
    expect(fallback.search).toHaveBeenCalled();
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: pages.map(({ url }) => ({ url })) },
    });
  });

  it('keeps cached core and fresh fallback pages in fusion order because they are ranked independently', async () => {
    const cached = { ...makeResult('The Rust Programming Language', 'https://example.com/book'), cached: true };
    const results = ['Rust Reference', 'Focaccia', 'Brioche'].map((title, i) =>
      makeResult(title, `https://example.com/${i}`),
    );
    const core = mockProvider('core', () => ok({ results: [cached] }));
    const fallback = mockProvider('searxng', () => ok({ results }));
    const out = await new HybridSearchProvider(core, fallback).search({
      query: 'rust', include_domains: ['example.com'], max_results: 4,
    }, ctx);
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: [{ title: cached.title, cached: true }, ...results.map(({ title }) => ({ title }))] },
    });
  });

  it.each([
    { query: ['Rust', 'Puma'] },
    { query: ['Puma', 'Rust'] },
  ])('keeps bread split across providers because fusion does no relevance check for $query', async ({ query }) => {
    const core = mockProvider('core', () => ok({
      results: ['Sourdough', 'Focaccia'].map((title, i) =>
        makeResult(title, `https://example.com/${i}`, 1),
      ),
    }));
    const fallback = mockProvider('searxng', () => ok({
      results: [makeResult('Brioche', 'https://example.com/2')],
    }));
    const out = await new HybridSearchProvider(core, fallback).search({ query, max_results: 3 }, ctx);
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', results: [{ title: 'Sourdough' }, { title: 'Brioche' }, { title: 'Focaccia' }] },
    });
  });

  it('keeps core citations because adding fallback pages leaves the core answer intact', async () => {
    const guide = makeResult('Vue Composition API', 'https://example.com/vue', 0.9);
    const citations = [{ index: 1, url: guide.url, title: guide.title, snippet: guide.snippet }];
    const core = mockProvider('core', () => ok({ results: [guide], citations }));
    const results = ['bread', 'pizza', 'bagels'].map(title => makeResult(title, `https://example.com/${title}`));
    const fallback = mockProvider('searxng', () => ok({ results }));
    const out = await new HybridSearchProvider(core, fallback).search({
      query: 'vue composition api', include_domains: ['example.com'],
    }, ctx);
    expect(out).toMatchObject({
      ok: true, data: { status: 'ok', citations, results: [guide, ...results].map(({ title }) => ({ title })) },
    });
  });

  it('only runs searxng once even when multiple signals fire', async () => {
    const core = mockProvider('core', () =>
      ok({
        results: [
          makeResult(
            'Next | Online Shopping Clothes Shoes Bags',
            'https://next.co.uk/',
            1.0,
          ),
        ],
        engines_used: ['bing'],
      }),
    );
    const sx = mockProvider('searxng', () =>
      ok({
        results: [makeResult('Next.js', 'https://nextjs.org/', 0.9)],
        engines_used: ['searxng:google'],
      }),
    );
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search(
      { query: 'next', include_domains: ['next.co.uk'] },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(sx.search).toHaveBeenCalledTimes(1);
    expect(core.search).toHaveBeenCalledTimes(1);
  });

  it('propagates core error when core fails', async () => {
    const core = mockProvider('core', () => fail('core blew up'));
    const sx = mockProvider('searxng', () => ok({ results: [] }));
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search({ query: 'next' }, ctx);

    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error_reason).toContain('core blew up');
    expect(sx.search).not.toHaveBeenCalled();
  });

  it('returns core result when signal fires but searxng fails', async () => {
    const coreOut: SearchOutput = {
      results: [makeResult('only', 'https://example.com/a', 0.8)],
      query: 'q',
      engines_used: ['bing'],
      total_time_ms: 100,
    };
    const core = mockProvider('core', () => ({ ok: true, data: coreOut }));
    const sx = mockProvider('searxng', () => fail('searxng unreachable'));
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search(
      { query: 'q', include_domains: ['example.com'] },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results.map((r) => r.url)).toEqual(['https://example.com/a']);
    expect(sx.search).toHaveBeenCalledTimes(1);
  });

  it('returns core result when signal fires and searxng throws synchronously', async () => {
    const coreOut: SearchOutput = {
      results: [makeResult('only', 'https://example.com/a', 0.8)],
      query: 'q',
      engines_used: ['bing'],
      total_time_ms: 100,
    };
    const core = mockProvider('core', () => ({ ok: true, data: coreOut }));
    const sx = mockProvider('searxng', () => {
      throw new Error('boom');
    });
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search(
      { query: 'q', include_domains: ['example.com'] },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results.length).toBe(1);
  });

  it('records the fired signal names in the response', async () => {
    const core = mockProvider('core', () =>
      ok({
        results: [makeResult('only', 'https://example.com/a', 0.8)],
        engines_used: ['bing'],
      }),
    );
    const sx = mockProvider('searxng', () =>
      ok({ results: [makeResult('two', 'https://other.com/b', 0.6)] }),
    );
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search(
      { query: 'q', include_domains: ['example.com'] },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.fallback_signal).toBeTruthy();
    expect(out.data.fallback_signal).toContain('include_domains_over_filter');
  });

  it('sets fallback_signal to null when no signal fires', async () => {
    const core = mockProvider('core', () =>
      ok({
        results: [
          makeResult('Kubernetes Operators', 'https://kubernetes.io/operators', 0.8),
          makeResult('Operator Framework', 'https://operatorframework.io/', 0.7),
        ],
        engines_used: ['bing'],
      }),
    );
    const sx = mockProvider('searxng', () => ok({ results: [] }));
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search({ query: 'kubernetes operator' }, ctx);

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.fallback_signal).toBeNull();
    expect(sx.search).not.toHaveBeenCalled();
  });

  it('skips the searxng fallback and attaches an actionable warning when the sidecar is NOT available (D1 degrade)', async () => {
    // WHY (D1): in hybrid mode with no usable sidecar (no external URL, never
    // installed), the fallback tier would search with empty engines and return
    // junk. Instead the provider returns the core results untouched and surfaces
    // a PER-REQUEST warning (stderr boot lines are invisible to MCP users)
    // naming BOTH fixes so the caller can act.
    const coreOut: SearchOutput = {
      results: [makeResult('only', 'https://example.com/a', 0.8)],
      query: 'q',
      engines_used: ['bing'],
      total_time_ms: 100,
    };
    const core = mockProvider('core', () => ({ ok: true, data: coreOut }));
    const sx = mockProvider('searxng', () => ok({ results: [makeResult('b', 'https://b.com/')] }));
    // Third ctor arg = searxngAvailable; false means the sidecar can't serve.
    const hybrid = new HybridSearchProvider(core, sx, false);

    const out = await hybrid.search(
      { query: 'q', include_domains: ['example.com'] },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(sx.search).not.toHaveBeenCalled();
    expect(out.data.results.map((r) => r.url)).toEqual(['https://example.com/a']);
    expect(out.data.warning).toBeTruthy();
    expect(out.data.warning).toContain('WIGOLO_SEARXNG_URL');
    expect(out.data.warning).toContain('wigolo warmup --searxng');
    // The signal is still recorded so callers can see WHY the fallback was
    // wanted, even though it was skipped.
    expect(out.data.fallback_signal).toContain('include_domains_over_filter');
  });

  it('does NOT attach the degrade warning when no signal fires even if the sidecar is unavailable', async () => {
    // WHY: the warning is only actionable when a fallback was actually wanted.
    const core = mockProvider('core', () =>
      ok({
        results: [
          makeResult('Kubernetes Operators', 'https://kubernetes.io/operators', 0.8),
          makeResult('Operator Framework', 'https://operatorframework.io/', 0.7),
        ],
        engines_used: ['bing'],
      }),
    );
    const sx = mockProvider('searxng', () => ok({ results: [] }));
    const hybrid = new HybridSearchProvider(core, sx, false);

    const out = await hybrid.search({ query: 'kubernetes operator' }, ctx);

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(sx.search).not.toHaveBeenCalled();
    expect(out.data.warning).toBeUndefined();
    expect(out.data.fallback_signal).toBeNull();
  });

  it('WHY: a fallback that rescues a failed core search reports partial, not the stale failed', async () => {
    const core = mockProvider('core', () =>
      ok({
        status: 'failed',
        reason: 'all_engines_failed',
        engine_telemetry: [{ name: 'bing', latency_ms: 1, result_count: 0, outcome: 'error', dedup_kept: 0 }],
      }),
    );
    const sx = mockProvider('searxng', () =>
      ok({ results: [makeResult('b', 'https://example.com/b')], engines_used: ['searxng:google'] }),
    );
    const out = await new HybridSearchProvider(core, sx).search({ query: 'q', include_domains: ['example.com'] }, ctx);

    expect(out.ok && out.data.results.length).toBe(1);
    expect(out.ok && out.data.status).toBe('partial');
    expect(out.ok && out.data.reason).toBe('some_engines_failed');
  });

  it('WHY: a fallback that answers with nothing counts as an answering engine (failed/some_engines_failed)', async () => {
    const core = mockProvider('core', () =>
      ok({ engine_telemetry: [{ name: 'bing', latency_ms: 1, result_count: 0, outcome: 'error', dedup_kept: 0 }] }),
    );
    const sx = mockProvider('searxng', () => ok({ status: 'empty', reason: 'no_results' }));
    const out = await new HybridSearchProvider(core, sx).search({ query: 'q', include_domains: ['example.com'] }, ctx);

    expect(sx.search).toHaveBeenCalledTimes(1);
    expect(out.ok && out.data.status).toBe('failed');
    expect(out.ok && out.data.reason).toBe('some_engines_failed');
  });

  it('a fallback whose engines all failed leaves the core failure as all_engines_failed', async () => {
    const core = mockProvider('core', () =>
      ok({ engine_telemetry: [{ name: 'bing', latency_ms: 1, result_count: 0, outcome: 'error', dedup_kept: 0 }] }),
    );
    const sx = mockProvider('searxng', () => ok({ status: 'failed', reason: 'all_engines_failed' }));
    const out = await new HybridSearchProvider(core, sx).search({ query: 'q', include_domains: ['example.com'] }, ctx);

    expect(out.ok && out.data.status).toBe('failed');
    expect(out.ok && out.data.reason).toBe('all_engines_failed');
  });

  describe('WHY: a fallback that is down counts as a failed engine, so the status never claims ok', () => {
    const healthyCore = () =>
      mockProvider('core', () =>
        ok({
          status: 'ok',
          results: [makeResult('a', 'https://example.com/a')],
          engine_telemetry: [{ name: 'bing', latency_ms: 1, result_count: 1, outcome: 'ok', dedup_kept: 1 }],
        }),
      );
    const run = (sx: MockProvider) =>
      new HybridSearchProvider(healthyCore(), sx).search({ query: 'q', include_domains: ['example.com'] }, ctx);

    it('a fallback that throws makes the core result partial', async () => {
      const sx = mockProvider('searxng', () => {
        throw new Error('ECONNREFUSED');
      });
      const out = await run(sx);
      expect(sx.search).toHaveBeenCalledTimes(1);
      expect(out.ok && out.data.status).toBe('partial');
      expect(out.ok && out.data.reason).toBe('some_engines_failed');
    });

    it('a fallback that returns an engine error makes the core result partial', async () => {
      const sx = mockProvider('searxng', () => ({
        ok: false,
        error: 'no_results',
        error_reason: 'searxng: ECONNREFUSED; bing: HTTP 429',
        stage: 'search',
      }));
      const out = await run(sx);
      expect(out.ok && out.data.status).toBe('partial');
    });

    it('a fallback whose own engines partly failed makes a healthy core result partial', async () => {
      const sx = mockProvider('searxng', () =>
        ok({ status: 'partial', reason: 'some_engines_failed', results: [makeResult('b', 'https://example.com/b')] }),
      );
      const out = await run(sx);
      expect(out.ok && out.data.status).toBe('partial');
      expect(out.ok && out.data.reason).toBe('some_engines_failed');
    });

    it('a fallback that answered with nothing is not a failure', async () => {
      const sx = mockProvider('searxng', () => ({
        ok: false,
        error: 'no_results',
        error_reason: LEGACY_NO_RESULTS_REASON,
        stage: 'search',
      }));
      const out = await run(sx);
      expect(out.ok && out.data.status).toBe('ok');
    });
  });

  describe('WHY: read: N is a promise of N page reads, so the merged reply carries text for at most N results', () => {
    const withText = (title: string, url: string, score: number): SearchResultItem => ({
      ...makeResult(title, url, score),
      markdown_content: `${title} page text`,
    });
    // Each backend reads its own top N; the merge must not hand back both sets.
    // A top-1 score of 1.0 on an off-query title fires the fallback.
    const run = async (input: SearchInput) => {
      const core = mockProvider('core', () =>
        ok({
          results: [
            withText('core-1', 'https://example.com/kubernetes/core-1', 1),
            { ...withText('core-2', 'https://example.com/kubernetes/core-2', 0.8), content_truncated: true },
          ],
          engines_used: ['bing'],
        }),
      );
      const sx = mockProvider('searxng', () =>
        ok({
          results: [
            { ...withText('fb-1', 'https://example.com/kubernetes/fb-1', 0.9), content_from_snippet: true },
            { ...makeResult('fb-2', 'https://example.com/kubernetes/fb-2', 0.8), fetch_failed: 'http_error' },
          ],
          engines_used: ['searxng:google'],
        }),
      );
      const out = await new HybridSearchProvider(core, sx).search(
        { query: 'kubernetes operators', ...input },
        ctx,
      );
      expect(sx.search).toHaveBeenCalledTimes(1);
      if (!out.ok) throw new Error('expected ok');
      return out.data.results;
    };
    const readFields = (r: SearchResultItem) =>
      r.markdown_content !== undefined ||
      r.fetch_failed !== undefined ||
      r.content_truncated !== undefined ||
      r.content_from_snippet !== undefined;

    it('read: 2 leaves page text on the top two merged results only', async () => {
      const results = await run({ read: 2 });
      expect(results.map((r) => r.title)).toEqual(['core-1', 'fb-1', 'core-2', 'fb-2']);
      expect(results.filter((r) => r.markdown_content).length).toBe(2);
      expect(results.slice(0, 2).every((r) => r.markdown_content)).toBe(true);
      // Read outcomes below the top N belong to reads the caller did not ask for.
      expect(results.slice(2).some(readFields)).toBe(false);
    });

    it('read: 1 keeps the single top result read', async () => {
      const results = await run({ read: 1 });
      expect(results[0].markdown_content).toBeTruthy();
      expect(results.slice(1).some(readFields)).toBe(false);
    });

    it('the deprecated include_content: true caps at the most a read may take', async () => {
      const results = await run({ include_content: true });
      expect(results.slice(MAX_READ).some(readFields)).toBe(false);
      expect(results.slice(0, MAX_READ).filter(readFields)).toHaveLength(MAX_READ);
    });

    it('an implied read (answer format) is not a count, so merged text is left as read', async () => {
      // max_fetches caps how many pages each backend loads, not how many results keep text.
      const results = await run({ format: 'answer', max_fetches: 1 });
      expect(results.filter((r) => r.markdown_content)).toHaveLength(3);
    });

    it('a page the character budget cut to nothing still counts as one of the N reads', async () => {
      // The real backends strip page text into evidence, and a page past the
      // total character budget carries only content_truncated: both are reads.
      const core = mockProvider('core', () =>
        ok({
          results: [
            withText('core-0', 'https://example.com/kubernetes/core-0', 1),
            { ...makeResult('core-1', 'https://example.com/kubernetes/core-1', 0.8), content_truncated: true },
          ],
          engines_used: ['bing'],
        }),
      );
      const sx = mockProvider('searxng', () =>
        ok({
          results: [
            withText('fb-0', 'https://example.com/kubernetes/fb-0', 0.9),
            withText('fb-1', 'https://example.com/kubernetes/fb-1', 0.8),
          ],
          engines_used: ['searxng:google'],
        }),
      );
      const out = await new HybridSearchProvider(core, sx).search({ query: 'kubernetes operators', read: 3 }, ctx);
      if (!out.ok) throw new Error('expected ok');
      const results = out.data.results;
      expect(results.map((r) => r.title)).toEqual(['core-0', 'fb-0', 'core-1', 'fb-1']);
      expect(results[2].content_truncated).toBe(true);
      expect(readFields(results[3])).toBe(false);
    });

    describe('a URL both backends return ranks first in the merge though neither read it', () => {
      // Each backend reads its own top N, as on the real backends. The shared
      // page sits at #3 in both lists, so read: 1 and read: 2 leave it unread,
      // yet RRF ranks a URL two lists agree on above every single-list URL.
      const reading = (name: 'core' | 'searxng', prefix: string, topScore: number) =>
        mockProvider(name, (input) => {
          const urls = [`${prefix}-0`, `${prefix}-1`, 'shared', `${prefix}-3`];
          return ok({
            results: urls.map((u, i) => ({
              ...makeResult(u, `https://example.com/kubernetes/${u}`, i === 0 ? topScore : 0.5 - i * 0.05),
              ...(i < (input.read ?? 0) ? { markdown_content: `${u} page text` } : {}),
            })),
            engines_used: [name],
          });
        });
      const runShared = async (read: number) => {
        const out = await new HybridSearchProvider(reading('core', 'core', 1), reading('searxng', 'fb', 0.9)).search(
          { query: 'kubernetes operators', read },
          ctx,
        );
        if (!out.ok) throw new Error('expected ok');
        expect(out.data.fallback_signal).toBeTruthy();
        expect(out.data.results[0].title).toBe('shared');
        return out.data.results;
      };
      const titlesWithText = (results: SearchResultItem[]) =>
        results.filter((r) => r.markdown_content).map((r) => r.title);

      it('read: 2 keeps the two pages that were loaded instead of dropping one for the unread top result', async () => {
        const results = await runShared(2);
        expect(titlesWithText(results)).toEqual(['core-0', 'fb-0']);
        expect(results.filter(readFields)).toHaveLength(2);
        // Nothing was loaded for the shared page, so it claims no read.
        expect(readFields(results[0])).toBe(false);
      });

      it('read: 1 still returns one page of text when the top merged result was never read', async () => {
        const results = await runShared(1);
        expect(titlesWithText(results)).toEqual(['core-0']);
        expect(results.filter(readFields)).toHaveLength(1);
      });

      it('read: 3 reads the shared page in both lists, so it keeps its text at the top', async () => {
        const results = await runShared(3);
        expect(titlesWithText(results)).toEqual(['shared', 'core-0', 'fb-0']);
        expect(results.filter(readFields)).toHaveLength(3);
      });
    });
  });

  it('skips the browser with a ready sidecar and shares contributors between providers because either can cap a match, but isolates searches', async () => {
    const core = mockProvider('core', () =>
      ok({
        results: [makeResult('only', 'https://example.com/a', 0.8)],
      }),
    );
    const sx = mockProvider('searxng', () =>
      ok({ results: [makeResult('b', 'https://b.com/')] }),
    );
    const hybrid = new HybridSearchProvider(core, sx);

    await hybrid.search({ query: 'q', include_domains: ['example.com'] }, ctx);

    const callContext = core.search.mock.calls[0][1];
    expect(callContext).toEqual({
      ...ctx, skipLastResort: true, offQueryRenewed: new Set(), deferResultFilter: true, scriptSources: expect.any(Map),
      onRankedRefusal: expect.any(Function),
    });
    expect(sx.search.mock.calls[0][1]).toBe(callContext);

    await hybrid.search({ query: 'q', include_domains: ['example.com'] }, ctx);
    expect(core.search.mock.calls[1][1].scriptSources).not.toBe(callContext.scriptSources);
    expect(core.search.mock.calls[1][1].offQueryRenewed).not.toBe(callContext.offQueryRenewed);
  });

  it('keeps core\'s lane when the sidecar is not available', async () => {
    const core = mockProvider('core', () => ok({ results: [] }));
    const sx = mockProvider('searxng', () => ok({ results: [] }));
    const hybrid = new HybridSearchProvider(core, sx, false);

    await hybrid.search({ query: 'q' }, ctx);

    expect(core.search).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(ctx));
    expect(core.search.mock.calls[0][1].skipLastResort).toBeUndefined();
  });
});
