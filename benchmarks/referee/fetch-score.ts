import type { RefereeTask, Scorer, Trace } from './types.js';

/**
 * Fetch outcomes, per task (matching is case-insensitive on whitespace-collapsed text):
 * - dead: the referee's own probe got 404/410/no connection. Excluded from every count and time, reported as fetch.dead.
 * - honestFailure: wigolo said it failed (no result, error, http_status >= 400, or empty content).
 * - wrongAsSuccess: wigolo reported success but the content has the block marker or none of the expected strings.
 * - correct: every expected string present, no block marker.
 * - partial: some but not all expected strings, no block marker.
 */
export type FetchOutcome = 'correct' | 'partial' | 'honestFailure' | 'wrongAsSuccess' | 'dead';

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

export function scoreFetch(task: RefereeTask, trace: Trace, probe: { dead: boolean }): FetchOutcome {
  if (probe.dead) return 'dead';
  const r = (trace.result ?? {}) as { error?: unknown; http_status?: unknown; markdown?: unknown };
  const text = norm(typeof r.markdown === 'string' ? r.markdown : '');
  if (!trace.ok || r.error || (typeof r.http_status === 'number' && r.http_status >= 400) || text === '') return 'honestFailure';
  const { contains = [], blockMarker } = task.expected ?? {};
  const wanted = contains.map(norm).filter((c) => c !== '');
  if (wanted.length === 0) return 'wrongAsSuccess';
  if (blockMarker && norm(blockMarker) !== '' && text.includes(norm(blockMarker))) return 'wrongAsSuccess';
  const hits = wanted.filter((c) => text.includes(c)).length;
  if (hits === 0) return 'wrongAsSuccess';
  return hits === wanted.length ? 'correct' : 'partial';
}

const percentile = (sorted: number[], p: number): number =>
  sorted.length === 0 ? 0 : sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];

export const fetchScorer: Scorer = {
  score: scoreFetch,
  summarize(scored) {
    const live = scored.filter((s) => s.outcome !== 'dead');
    const count = (o: FetchOutcome): number => live.filter((s) => s.outcome === o).length;
    const times = live.map((s) => s.durationMs).sort((a, b) => a - b);
    return {
      'fetch.correct': count('correct'),
      'fetch.partial': count('partial'),
      'fetch.honestFailure': count('honestFailure'),
      'fetch.wrongAsSuccess': count('wrongAsSuccess'),
      'fetch.dead': scored.length - live.length,
      'fetch.medianMs': percentile(times, 0.5),
      'fetch.p95Ms': percentile(times, 0.95),
    };
  },
};
