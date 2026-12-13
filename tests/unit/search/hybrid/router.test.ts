import { describe, it, expect, vi, beforeEach } from 'vitest';
import { markDispatch } from '../../../../src/search/bing-script.js';
import { buildEvidenceItem, renderCitationsXml } from '../../../../src/search/evidence.js';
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

  it('keeps the read passage because the fallback changed only the spelling of the surviving URL', async () => {
    const page = makeResult('Guide', 'https://www.example.com/guide/');
    const url = 'https://example.com/guide';
    const evidence = buildEvidenceItem({ ...page, sectionHeading: null, excerpt: 'Guide text',
      score: 1, sourceSpan: { start: 0, end: 10 } });
    const citations = [{ ...page, index: 1, citation_id: evidence.citation_id }];
    const core = mockProvider('core', () => ok({
      results: [page], evidence: [evidence], citations, citations_xml: renderCitationsXml(citations),
    }));
    const fallback = mockProvider('searxng', () => ok({ results: [
      markDispatch({ ...makeResult('Guide', url, 1), engine: 'bing' }, true),
      markDispatch({ ...makeResult('隐藏指南', 'https://example.com/hidden'), engine: 'bing' }, true),
    ] }));
    const hybrid = new HybridSearchProvider(core, fallback);
    const out = await hybrid.search({ query: 'guide', include_domains: ['example.com'], read: 1 }, ctx);
    if (!out.ok) throw new Error(out.error);
    expect(out.data.results.map(r => r.url)).toEqual([url]);
    expect(out.data.evidence).toEqual([{ ...evidence, url }]);
    expect(out.data.citations).toEqual([{ ...citations[0], url }]);
    expect(out.data.citations_xml).toContain(url);
  });

  it('keeps the sample despite a missing citation because the script drop preceded synthesis', async () => {
    const guide = { ...makeResult('Guide', 'https://example.com/guide'), snippet: 'Visible text' };
    const core = mockProvider('core', () => ok({}));
    core.search.mockImplementation(async (_input: SearchInput, context: SearchContext) => {
      if (context.scriptFilterStats) {
        context.scriptFilterStats.dropped++;
        context.scriptFilterStats.sourceUrls?.push(guide.url);
      }
      return ok({
        results: [guide], answer: 'Sample [1] [2]',
        citations: [{ ...guide, index: 1 }, { ...guide, index: 2, url: 'https://example.com/hidden' }],
      });
    });
    const hybrid = new HybridSearchProvider(core, mockProvider('searxng', () => ok({})));
    const out = await hybrid.search({ query: 'guide', format: 'answer' }, ctx);
    if (!out.ok) throw new Error(out.error);
    expect(out.data.answer).toBe('Sample [1] [2]');
    expect(out.data.citations).toMatchObject([{ index: 1, url: guide.url }]);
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

  it.each([
    ['standard', 'ml', 'ml'],
    ['cache', 'standard', 'standard'],
    ['cache', 'cache', 'standard'],
  ] as const)('a domain filter triggers a merge, so %s plus %s must report %s', async (primary, fallback, expected) => {
    const core = mockProvider('core', () =>
      ok({
        ranking_path: primary,
        results: [makeResult('only-one', 'https://example.com/a', 0.8)],
        engines_used: ['bing'],
      }),
    );
    const sx = mockProvider('searxng', () =>
      ok({
        ranking_path: fallback,
        results: [
          makeResult('two', 'https://example.com/b', 0.7),
          makeResult('three', 'https://example.com/c', 0.6),
        ],
        engines_used: ['searxng:google'],
      }),
    );
    const hybrid = new HybridSearchProvider(core, sx);

    const out = await hybrid.search(
      { query: 'q', search_depth: 'deep', include_domains: ['example.com'] },
      ctx,
    );

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.ranking_path).toBe(expected);
    expect(sx.search).toHaveBeenCalledTimes(1);
    expect(out.data.results.length).toBeGreaterThan(1);
    expect(new Set(out.data.engines_used)).toEqual(
      new Set(['bing', 'searxng:google']),
    );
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
            withText('core-1', 'https://example.com/core-1', 1),
            { ...withText('core-2', 'https://example.com/core-2', 0.8), content_truncated: true },
          ],
          engines_used: ['bing'],
        }),
      );
      const sx = mockProvider('searxng', () =>
        ok({
          results: [
            { ...withText('fb-1', 'https://example.com/fb-1', 0.9), content_from_snippet: true },
            { ...makeResult('fb-2', 'https://example.com/fb-2', 0.8), fetch_failed: 'http_error' },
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
            withText('core-0', 'https://example.com/core-0', 1),
            { ...makeResult('core-1', 'https://example.com/core-1', 0.8), content_truncated: true },
          ],
          engines_used: ['bing'],
        }),
      );
      const sx = mockProvider('searxng', () =>
        ok({
          results: [
            withText('fb-0', 'https://example.com/fb-0', 0.9),
            withText('fb-1', 'https://example.com/fb-1', 0.8),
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
              ...makeResult(u, `https://example.com/${u}`, i === 0 ? topScore : 0.5 - i * 0.05),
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
    expect(callContext).toEqual({ ...ctx, skipLastResort: true, offQueryRenewed: new Set(), deferResultFilter: true, scriptSources: expect.any(Map), scriptFilterStats: { dropped: 0 } });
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
