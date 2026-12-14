import { describe, it, expect, vi, beforeEach } from 'vitest';
import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../../src/types.js';
import type { EngineEntry } from '../../../src/search/core/engine-base.js';
import { makeFakeBackend } from '../../helpers/fake-tls-session.js';

const verticalState: {
  general: EngineEntry[];
  news: EngineEntry[];
  code: EngineEntry[];
  docs: EngineEntry[];
  papers: EngineEntry[];
} = { general: [], news: [], code: [], docs: [], papers: [] };

vi.mock('../../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => {
    verticalState.general = [];
  },
}));
vi.mock('../../../src/search/core/verticals/news.js', () => ({
  getNewsEngines: () => verticalState.news,
  _resetNewsEnginesForTest: () => {
    verticalState.news = [];
  },
}));
vi.mock('../../../src/search/core/verticals/code.js', () => ({
  getCodeEngines: () => verticalState.code,
  _resetCodeEnginesForTest: () => {
    verticalState.code = [];
  },
}));
vi.mock('../../../src/search/core/verticals/docs.js', () => ({
  getDocsEngines: () => verticalState.docs,
  _resetDocsEnginesForTest: () => {
    verticalState.docs = [];
  },
}));
vi.mock('../../../src/search/core/verticals/papers.js', () => ({
  getPapersEngines: () => verticalState.papers,
  _resetPapersEnginesForTest: () => {
    verticalState.papers = [];
  },
}));

const { CoreSearchProvider } = await import('../../../src/search/core/core-provider.js');

function makeResult(engineName: string, url: string): RawSearchResult {
  return { title: 'T', url, snippet: 'S', relevance_score: 1, engine: engineName };
}

function makeEntry(name: string, results: RawSearchResult[]): EngineEntry {
  const engine: SearchEngine = {
    name,
    search: vi.fn(async (_q: string, _opts?: SearchEngineOptions) => results),
  };
  return { engine };
}

function makeFailingEntry(name: string): EngineEntry {
  const engine: SearchEngine = {
    name,
    search: vi.fn(async () => {
      throw new Error('boom');
    }),
  };
  return { engine };
}

beforeEach(() => {
  verticalState.general = [];
  verticalState.news = [];
  verticalState.code = [];
  verticalState.docs = [];
  verticalState.papers = [];
});

describe('engine_telemetry (sub-ticket 3.13)', () => {
  it('always emits engine_telemetry on SearchOutput', async () => {
    verticalState.general = [
      makeEntry('bing', [
        makeResult('bing', 'https://a.com/x'),
        makeResult('bing', 'https://b.com/x'),
      ]),
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'q', include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(Array.isArray(out.data.engine_telemetry)).toBe(true);
    const ent = out.data.engine_telemetry!.find((e) => e.name === 'bing');
    expect(ent).toBeDefined();
    expect(ent!.outcome).toBe('ok');
    expect(ent!.result_count).toBe(2);
    expect(typeof ent!.latency_ms).toBe('number');
    expect(typeof ent!.dedup_kept).toBe('number');
  });

  it('marks breaker-skipped engine with reason=breaker_open and remaining cooldown', async () => {
    // WHY: two engines can sit behind open breakers for a whole run with zero
    // caller-visible signal. `reason` + `cooldown_remaining_ms` make the
    // skip distinguishable from a plain error and tell callers when the
    // engine will be retried.
    const { BreakerOpenError } = await import('../../../src/search/core/engine-base.js');
    const breakerEngine: SearchEngine = {
      name: 'mojeek',
      search: vi.fn(async () => {
        throw new BreakerOpenError('mojeek', 42_000);
      }),
    };
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
      { engine: breakerEngine },
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'q', include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const ent = out.data.engine_telemetry!.find((e) => e.name === 'mojeek');
    expect(ent).toBeDefined();
    expect(ent!.outcome).toBe('skipped');
    expect(ent!.reason).toBe('breaker_open');
    expect(ent!.cooldown_remaining_ms).toBe(42_000);
  });

  it('merges a breaker_open skip into an existing engine entry on multi-query', async () => {
    // WHY: multi-query aggregates per-dispatch outcomes by engine name. When
    // the same engine succeeds on one query and is breaker-skipped on the
    // next, the merge branch must mark the merged entry skipped and attach
    // reason/cooldown — otherwise the skip is invisible behind the ok row.
    const { BreakerOpenError } = await import('../../../src/search/core/engine-base.js');
    const flaky: SearchEngine = {
      name: 'mojeek',
      search: vi.fn(async (q: string) => {
        if (q === 'q1') return [makeResult('mojeek', 'https://m.com/x')];
        throw new BreakerOpenError('mojeek', 42_000);
      }),
    };
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
      { engine: flaky },
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: ['q1', 'q2'], include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const rows = out.data.engine_telemetry!.filter((e) => e.name === 'mojeek');
    expect(rows).toHaveLength(1); // aggregated, not one row per dispatch
    expect(rows[0].outcome).toBe('skipped');
    expect(rows[0].reason).toBe('breaker_open');
    expect(rows[0].cooldown_remaining_ms).toBe(42_000);
    expect(rows[0].result_count).toBe(1); // q1 results still counted
  });

  it('reports a resting engine as skipped with the ledger reason and the time left, single and merged', async () => {
    // WHY: a caller should see WHY an engine sat out (a challenge, a timeout
    // streak) and when it will be called again, not just that it was skipped.
    const { BreakerOpenError } = await import('../../../src/search/core/engine-base.js');
    const resting: SearchEngine = {
      name: 'mojeek',
      search: vi.fn(async (q: string) => {
        if (q === 'q1') return [makeResult('mojeek', 'https://m.com/x')];
        throw new BreakerOpenError('mojeek', 540_000, 'challenge');
      }),
    };
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
      { engine: resting },
    ];
    const provider = new CoreSearchProvider();
    const ctx = { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never };
    for (const query of ['q2', ['q1', 'q2']] as const) {
      const out = await provider.search({ query: query as string | string[], include_content: false }, ctx);
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      const ent = out.data.engine_telemetry!.find((e) => e.name === 'mojeek');
      expect(ent).toMatchObject({ outcome: 'skipped', reason: 'challenge', cooldown_remaining_ms: 540_000 });
    }
  });

  it('keeps the first-seen reason and cooldown when both dispatches are breaker-skipped', async () => {
    // First-seen-wins, mirroring how `error` merges: the earliest dispatch's
    // cooldown is the one callers saw first and the one closest to reality.
    const { BreakerOpenError } = await import('../../../src/search/core/engine-base.js');
    const cooldowns: Record<string, number> = { q1: 42_000, q2: 17_000 };
    const dark: SearchEngine = {
      name: 'mojeek',
      search: vi.fn(async (q: string) => {
        throw new BreakerOpenError('mojeek', cooldowns[q] ?? 0);
      }),
    };
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
      { engine: dark },
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: ['q1', 'q2'], include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const ent = out.data.engine_telemetry!.find((e) => e.name === 'mojeek');
    expect(ent).toBeDefined();
    expect(ent!.outcome).toBe('skipped');
    expect(ent!.reason).toBe('breaker_open');
    expect(ent!.cooldown_remaining_ms).toBe(42_000);
  });

  it('reports a paced skip as paced, not as a rest, and raises no engine warning', async () => {
    // WHY: a request that pacing kept out of the time budget says nothing about
    // the engine's health. Reporting it as breaker_open (documented as a rest)
    // blamed engines that answered every request they were sent.
    const { ThrottledError } = await import('../../../src/search/core/engine-base.js');
    const busy: SearchEngine = {
      name: 'mojeek',
      search: vi.fn(async (q: string) => {
        if (q === 'q1') return [makeResult('mojeek', 'https://m.com/x')];
        throw new ThrottledError('mojeek', 800);
      }),
    };
    verticalState.general = [makeEntry('bing', [makeResult('bing', 'https://a.com/x')]), { engine: busy }];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: ['q1', 'q2'], include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const ent = out.data.engine_telemetry!.find((e) => e.name === 'mojeek');
    expect(ent).toMatchObject({ reason: 'paced', cooldown_remaining_ms: 800, result_count: 1 });
    expect(out.data.engine_warnings).toEqual([]);
  });

  it('leaves a variant that reached no engine out of queries_executed', async () => {
    // WHY: on a wide array query the last variants can be paced out of every
    // engine. Listing them as run tells the caller they were searched when no
    // request was ever sent for them.
    const { ThrottledError } = await import('../../../src/search/core/engine-base.js');
    const pacedOn = (name: string, unsent: string[]): SearchEngine => ({
      name,
      search: vi.fn(async (q: string) => {
        if (unsent.includes(q)) throw new ThrottledError(name, 500);
        return [makeResult(name, `https://${name}.com/${q}`)];
      }),
    });
    // q2 reaches bing only; q3 reaches neither engine.
    verticalState.general = [{ engine: pacedOn('bing', ['q3']) }, { engine: pacedOn('mojeek', ['q2', 'q3']) }];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: ['q1', 'q2', 'q3'], include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.queries_executed).toEqual(['q1', 'q2']);
  });

  it('asks an engine that was only paced once per search', async () => {
    // WHY: a paced engine has no free slot in this search. Asking it again,
    // as a reserve or a fill, only sends the request later than the search's
    // time budget allows.
    const { ThrottledError } = await import('../../../src/search/core/engine-base.js');
    const paced = vi.fn(async () => {
      throw new ThrottledError('mojeek', 500);
    });
    verticalState.general = [{ engine: { name: 'mojeek', search: paced } }];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'q1', include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    expect(paced).toHaveBeenCalledTimes(1);
  });

  it('marks failing engine outcome=error', async () => {
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
      makeFailingEntry('ddg'),
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'q', include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const ddg = out.data.engine_telemetry!.find((e) => e.name === 'ddg');
    expect(ddg).toBeDefined();
    expect(ddg!.outcome).toBe('error');
    expect(ddg!.result_count).toBe(0);
  });
});

// --- engine_warnings top-level surface ---
//
// WHY: integration test at the search-provider boundary. Module-level unit
// tests live in tests/unit/search/engine-warnings.test.ts; this asserts the
// wiring.

function makeHttpStatusFailingEntry(name: string, status: number): EngineEntry {
  const engine: SearchEngine = {
    name,
    search: vi.fn(async () => {
      throw new Error(`${name} returned ${status}`);
    }),
  };
  return { engine };
}

describe('engine_warnings (M2) — top-level search response surface', () => {
  it('emits empty engine_warnings when no engine errored', async () => {
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'q', include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(Array.isArray(out.data.engine_warnings)).toBe(true);
    expect(out.data.engine_warnings).toEqual([]);
  });

  it('promotes a 400 engine failure into engine_warnings with http_400 code', async () => {
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
      makeHttpStatusFailingEntry('lobsters', 400),
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'q', include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const warn = out.data.engine_warnings!.find((w) => w.engine === 'lobsters');
    expect(warn).toBeDefined();
    expect(warn!.code).toBe('http_400');
    expect(warn!.hint).toBeUndefined();
  });

  it('promotes a github-code 401 with the WIGOLO_GITHUB_TOKEN env hint', async () => {
    verticalState.general = [
      makeEntry('bing', [makeResult('bing', 'https://a.com/x')]),
      makeHttpStatusFailingEntry('github-code', 401),
    ];
    const provider = new CoreSearchProvider();
    const out = await provider.search(
      { query: 'q', include_content: false },
      { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const warn = out.data.engine_warnings!.find((w) => w.engine === 'github-code');
    expect(warn).toBeDefined();
    expect(warn!.code).toBe('http_401');
    // env-var hint must mention the token name so users can act on it.
    expect(warn!.hint).toMatch(/WIGOLO_GITHUB_TOKEN/);
  });
});

describe('engine_telemetry transport', () => {
  it('keeps a plain Bing answer marked degraded when a session-backed search finishes during its body read', async () => {
    // Overlapping searches share Bing's session. Each caller needs to know how its own answer arrived.
    const { BingEngine, _resetBingSessionForTests } = await import('../../../src/search/engines/bing.js');
    const { _setTlsBackendForTests } = await import('../../../src/fetch/tls-tier.js');
    const { _resetEngineTransports } = await import('../../../src/fetch/tls-session.js');
    const html = '<li class="b_algo"><h2><a href="https://react.dev/">React tutorial</a></h2></li>';
    const body = new TransformStream<Uint8Array, Uint8Array>();
    const writer = body.writable.getWriter();
    const response = new Response(body.readable);
    await _resetBingSessionForTests();
    _setTlsBackendForTests({ fetch: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => response));
    verticalState.general = [{ engine: new BingEngine() }];
    const provider = new CoreSearchProvider();
    const search = (query: string) => provider.search({ query, include_content: false }, { router: undefined } as never);
    try {
      const plain = search('react tutorial introduction');
      await writer.write(new TextEncoder().encode(html));
      _setTlsBackendForTests(makeFakeBackend(() => ({ status: 200, body: html })).backend);
      const session = await search('react tutorial basics');
      await writer.close();
      const fallback = await plain;

      expect(session.ok && session.data.engine_telemetry).toEqual([
        expect.objectContaining({ name: 'bing', outcome: 'ok' }),
      ]);
      expect(session.ok && session.data.engine_telemetry?.[0].transport).toBeUndefined();
      expect(fallback.ok && fallback.data.engine_telemetry).toEqual([
        expect.objectContaining({ name: 'bing', outcome: 'ok', transport: 'degraded' }),
      ]);
    } finally {
      await writer.abort();
      await _resetBingSessionForTests();
      _setTlsBackendForTests(null);
      _resetEngineTransports();
      vi.unstubAllGlobals();
    }
  });

  it('reports an engine whose session fell back to a plain request as degraded', async () => {
    // WHY: with the impersonation tier missing, an engine still answers over a
    // plain request, but the spike measured that lane far worse (0/20 on-topic
    // for Bing). Telemetry must say so, or a degraded run looks healthy.
    const { _setTlsBackendForTests } = await import('../../../src/fetch/tls-tier.js');
    const { EngineSession, _resetEngineTransports } = await import('../../../src/fetch/tls-session.js');
    _resetEngineTransports();
    _setTlsBackendForTests({ fetch: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok', { status: 200 })));
    const session = new EngineSession({ engine: 'sessioned', browser: 'chrome_142' });
    const sessioned: SearchEngine = {
      name: 'sessioned',
      search: vi.fn(async () => {
        await session.fetch('https://engine.test/search?q=q');
        return [makeResult('sessioned', 'https://c.com/x')];
      }),
    };
    verticalState.general = [makeEntry('bing', [makeResult('bing', 'https://a.com/x')]), { engine: sessioned }];
    try {
      const provider = new CoreSearchProvider();
      const out = await provider.search(
        { query: 'q', include_content: false },
        { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never },
      );
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      const degraded = out.data.engine_telemetry!.find((e) => e.name === 'sessioned');
      expect(degraded!.outcome).toBe('ok');
      expect(degraded!.transport).toBe('degraded');
      const plain = out.data.engine_telemetry!.find((e) => e.name === 'bing');
      expect(plain!.transport).toBeUndefined();
    } finally {
      _setTlsBackendForTests(null);
      _resetEngineTransports();
      vi.unstubAllGlobals();
    }
  });

  it('marks an engine that errored after its request went out plain as degraded', async () => {
    // WHY: an engine whose plain request was refused (a 403, an unparsable
    // page) is the case the degraded mark exists for. Dropping the mark on the
    // error branch would hide the likeliest cause of that error.
    const { runEnginesParallel } = await import('../../../src/search/core/engine-base.js');
    const { EngineSession, _resetEngineTransports } = await import('../../../src/fetch/tls-session.js');
    const { _setTlsBackendForTests } = await import('../../../src/fetch/tls-tier.js');
    _resetEngineTransports();
    _setTlsBackendForTests({ fetch: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('blocked', { status: 403 })));
    try {
      const session = new EngineSession({ engine: 'refused', browser: 'chrome_142' });
      const refused: SearchEngine = {
        name: 'refused',
        search: async () => {
          const r = await session.fetch('https://engine.test/search?q=q');
          throw new Error(`engine returned HTTP ${r.status}`);
        },
      };
      const healthy: SearchEngine = { name: 'healthy', search: async () => { throw new Error('parse failed'); } };
      const out = await runEnginesParallel([{ engine: refused }, { engine: healthy }], 'q');
      expect(out.find((o) => o.engine === 'refused')).toMatchObject({ ok: false, error: 'engine returned HTTP 403', transport: 'degraded' });
      expect(out.find((o) => o.engine === 'healthy')!.transport).toBeUndefined();
    } finally {
      _setTlsBackendForTests(null);
      _resetEngineTransports();
      vi.unstubAllGlobals();
    }
  });

  it('does not mark a breaker skip or a soft-deadline timeout as a request that went out plain, except the timeout that did', async () => {
    // Only a request that actually went out plain can explain this timeout.
    // A prior fallback for the same engine tells us nothing about this call.
    const { runEnginesParallel, BreakerOpenError } = await import('../../../src/search/core/engine-base.js');
    const { EngineSession, _resetEngineTransports } = await import('../../../src/fetch/tls-session.js');
    const { _setTlsBackendForTests } = await import('../../../src/fetch/tls-tier.js');
    _resetEngineTransports();
    _setTlsBackendForTests({ fetch: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok', { status: 200 })));
    try {
      for (const engine of ['skipped', 'unsent']) {
        await new EngineSession({ engine, browser: 'chrome_142' }).fetch('https://engine.test/');
      }
      const skipped: SearchEngine = { name: 'skipped', search: async () => { throw new BreakerOpenError('skipped', 5000); } };
      const unsent: SearchEngine = { name: 'unsent', search: () => new Promise(() => {}) };
      const slow: SearchEngine = {
        name: 'slow',
        search: async () => {
          await new EngineSession({ engine: 'slow', browser: 'chrome_142' }).fetch('https://engine.test/');
          return new Promise(() => {});
        },
      };
      const out = await runEnginesParallel([{ engine: skipped }, { engine: slow }, { engine: unsent }], 'q', undefined, { softDeadlineMs: 20 });
      expect(out.find((o) => o.engine === 'skipped')).toMatchObject({ skipped: true });
      expect(out.find((o) => o.engine === 'skipped')!.transport).toBeUndefined();
      expect(out.find((o) => o.engine === 'slow')).toMatchObject({ timedOut: true, transport: 'degraded' });
      expect(out.find((o) => o.engine === 'unsent')!.transport).toBeUndefined();
    } finally {
      _setTlsBackendForTests(null);
      _resetEngineTransports();
      vi.unstubAllGlobals();
    }
  });
});
