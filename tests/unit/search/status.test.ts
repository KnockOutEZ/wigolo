/**
 * A script or agent reads `status` instead of guessing from an empty list.
 * Only `failed` is a failure: `partial` keeps usable results, `empty` means the
 * engines answered and simply found nothing.
 */
import { describe, it, expect } from 'vitest';
import { computeSearchStatus, withSearchStatus } from '../../../src/search/status.js';
import type { EngineTelemetry, SearchOutput, SearchResultItem } from '../../../src/types.js';

const result: SearchResultItem = { title: 't', url: 'https://a.test', snippet: 's', relevance_score: 1 };

function row(name: string, outcome: EngineTelemetry['outcome'], result_count = 0): EngineTelemetry {
  return { name, latency_ms: 1, result_count, outcome, dedup_kept: result_count };
}

function out(extra: Partial<SearchOutput>): SearchOutput {
  return { results: [], query: 'q', engines_used: [], total_time_ms: 1, ...extra };
}

describe('computeSearchStatus', () => {
  it('ok: results and every engine answered', () => {
    expect(computeSearchStatus(out({
      results: [result],
      engine_telemetry: [row('bing', 'ok', 1), row('duckduckgo', 'ok', 0)],
    }))).toEqual({ status: 'ok' });
  });

  it('partial: an engine failed but usable results remain', () => {
    expect(computeSearchStatus(out({
      results: [result],
      engine_telemetry: [row('bing', 'ok', 1), row('duckduckgo', 'error')],
    }))).toEqual({ status: 'partial', reason: 'some_engines_failed' });
  });

  it('partial: an engine skipped by its breaker counts as not answering', () => {
    expect(computeSearchStatus(out({
      results: [result],
      engine_telemetry: [row('bing', 'ok', 1), row('brave', 'skipped')],
    }))).toEqual({ status: 'partial', reason: 'some_engines_failed' });
  });

  it('empty: every engine that ran answered ok and none had results', () => {
    expect(computeSearchStatus(out({
      engine_telemetry: [row('bing', 'ok'), row('wikipedia', 'ok')],
    }))).toEqual({ status: 'empty', reason: 'no_results' });
  });

  it('WHY: no results while most engines errored is a failure, not an honest empty answer', () => {
    // Live case: four engines errored, one answered with nothing. Calling that
    // "empty" let a script exit 0 on a collapsed pool.
    expect(computeSearchStatus(out({
      engine_telemetry: [row('bing', 'error'), row('duckduckgo', 'error'), row('wikipedia', 'ok')],
      engine_pool: { healthy: 0, total: 3, degraded: true, reasons: ['pool_collapsed'] },
    }))).toEqual({ status: 'failed', reason: 'some_engines_failed' });
  });

  it('off_query wins over the failure count when no results remain', () => {
    expect(computeSearchStatus(out({
      engine_telemetry: [row('bing', 'error'), row('wikipedia', 'ok')],
      engine_pool: { healthy: 0, total: 2, degraded: true, reasons: ['off_query'] },
    }))).toEqual({ status: 'failed', reason: 'off_query' });
  });

  it('a backend without telemetry passes its own engine counts', () => {
    expect(computeSearchStatus(out({ results: [result] }), { total: 3, failed: 1 }))
      .toEqual({ status: 'partial', reason: 'some_engines_failed' });
    expect(computeSearchStatus(out({}), { total: 3, failed: 2 }))
      .toEqual({ status: 'failed', reason: 'some_engines_failed' });
    expect(computeSearchStatus(out({}), { total: 3, failed: 3 }))
      .toEqual({ status: 'failed', reason: 'all_engines_failed' });
    expect(computeSearchStatus(out({}), { total: 3, failed: 0 }))
      .toEqual({ status: 'empty', reason: 'no_results' });
  });

  it('failed: every engine errored', () => {
    expect(computeSearchStatus(out({
      engine_telemetry: [row('bing', 'error'), row('duckduckgo', 'skipped')],
    }))).toEqual({ status: 'failed', reason: 'all_engines_failed' });
  });

  it('failed with off_query when the pool dropped off-topic answers', () => {
    expect(computeSearchStatus(out({
      engine_telemetry: [row('bing', 'error'), row('duckduckgo', 'error')],
      engine_pool: { healthy: 0, total: 2, degraded: true, reasons: ['off_query'] },
    }))).toEqual({ status: 'failed', reason: 'off_query' });
  });

  it('a cache hit carries no engine telemetry and stays ok', () => {
    expect(computeSearchStatus(out({ results: [result] }))).toEqual({ status: 'ok' });
  });

  it('a cache-only miss is empty, not failed: no engine was asked', () => {
    expect(computeSearchStatus(out({ notice: 'cache miss' }))).toEqual({ status: 'empty', reason: 'no_results' });
  });
});

describe('withSearchStatus', () => {
  it('stamps a successful response and leaves an error result alone', () => {
    const ok = withSearchStatus({ ok: true, data: out({ engine_telemetry: [row('bing', 'error')] }) });
    expect(ok.ok && ok.data.status).toBe('failed');
    expect(ok.ok && ok.data.reason).toBe('all_engines_failed');
    const err = { ok: false as const, error: 'invalid_input', error_reason: 'Query is empty', stage: 'search' as const };
    expect(withSearchStatus(err)).toBe(err);
  });

  it('recomputes a stale status after results change', () => {
    const r = withSearchStatus({
      ok: true,
      data: out({ results: [result], status: 'failed', reason: 'all_engines_failed', engine_telemetry: [row('bing', 'error')] }),
    });
    expect(r.ok && r.data.status).toBe('partial');
    expect(r.ok && r.data.reason).toBe('some_engines_failed');
  });
});
