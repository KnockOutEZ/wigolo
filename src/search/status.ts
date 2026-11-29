import type { SearchOutput, SearchStatus, SearchStatusReason, StageResult } from '../types.js';
import { OFF_QUERY_REASON } from './core/off-query.js';

// An engine "answered" only when its telemetry outcome is ok; errors, off-query
// drops and breaker skips all count as not answering. Responses without engine
// telemetry (cache hits, cache-only misses, the legacy backend) have no engine
// failures to report, so they resolve to ok or empty.
export function computeSearchStatus(
  data: Pick<SearchOutput, 'results' | 'engine_telemetry' | 'engine_pool'>,
): { status: SearchStatus; reason?: SearchStatusReason } {
  const telemetry = data.engine_telemetry ?? [];
  const failed = telemetry.filter((t) => t.outcome !== 'ok').length;
  if (data.results.length > 0) {
    return failed > 0 ? { status: 'partial', reason: 'some_engines_failed' } : { status: 'ok' };
  }
  if (telemetry.length > 0 && failed === telemetry.length) {
    const offQuery = data.engine_pool?.reasons?.includes(OFF_QUERY_REASON) ?? false;
    return { status: 'failed', reason: offQuery ? 'off_query' : 'all_engines_failed' };
  }
  return { status: 'empty', reason: 'no_results' };
}

export function withSearchStatus(r: StageResult<SearchOutput>): StageResult<SearchOutput> {
  if (!r.ok) return r;
  const { status: _s, reason: _r, ...rest } = r.data;
  return { ok: true, data: { ...computeSearchStatus(rest), ...rest } };
}
