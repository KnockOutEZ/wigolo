import type { SearchOutput, SearchStatus, SearchStatusReason, StageResult } from '../types.js';
import { OFF_QUERY_REASON } from './core/off-query.js';

/** How many engines ran, and how many of them did not answer. */
export interface EngineCounts {
  total: number;
  failed: number;
}

// An engine answered only when its telemetry outcome is ok; errors, off-query
// drops and breaker skips all count as failed. An engine the search stopped
// waiting for once independent engines agreed did not fail. A response without telemetry
// and without counts (cache hit, cache-only miss) has no failed engine.
export function engineCountsFromTelemetry(data: Pick<SearchOutput, 'engine_telemetry'>): EngineCounts {
  const telemetry = data.engine_telemetry ?? [];
  return { total: telemetry.length, failed: telemetry.filter((t) => t.outcome !== 'ok' && t.reason !== 'not_needed').length };
}

// ok: results, no engine failed. partial: results, some engine failed.
// empty: no results, and every engine that ran answered ok with nothing.
// failed: no results and any engine failed. The reason is off_query when the
// pool dropped off-topic answers, all_engines_failed when every engine failed,
// else some_engines_failed.
export function computeSearchStatus(
  data: Pick<SearchOutput, 'results' | 'engine_telemetry' | 'engine_pool'>,
  counts: EngineCounts = engineCountsFromTelemetry(data),
): { status: SearchStatus; reason?: SearchStatusReason } {
  if (data.results.length > 0) {
    return counts.failed > 0 ? { status: 'partial', reason: 'some_engines_failed' } : { status: 'ok' };
  }
  if (counts.failed === 0) return { status: 'empty', reason: 'no_results' };
  if (data.engine_pool?.reasons?.includes(OFF_QUERY_REASON)) return { status: 'failed', reason: 'off_query' };
  return {
    status: 'failed',
    reason: counts.failed >= counts.total ? 'all_engines_failed' : 'some_engines_failed',
  };
}

export function withSearchStatus(
  r: StageResult<SearchOutput>,
  counts?: EngineCounts,
): StageResult<SearchOutput> {
  if (!r.ok) return r;
  const { status: _s, reason: _r, ...rest } = r.data;
  return { ok: true, data: { ...computeSearchStatus(rest, counts), ...rest } };
}

// A search is a tool error only when it failed; partial and empty are
// successes. A body without a status keeps the older rule (a set `error`).
export function isSearchError(data: Pick<SearchOutput, 'status' | 'error'>): boolean {
  return data.status !== undefined ? data.status === 'failed' : !!data.error;
}
