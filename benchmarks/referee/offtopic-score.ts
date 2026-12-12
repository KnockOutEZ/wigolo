import { isOffQuerySet, MIN_SET_SIZE } from '../../src/search/core/off-query.js';
import type { RawSearchResult } from '../../src/types.js';
import type { RefereeTask, Scorer, Trace } from './types.js';

/**
 * Search outcomes, per task. The query is the task's second argument (`search "<query>" ...`).
 * - failed: no parseable JSON (crash, timeout, non-JSON output) or a tool error with no results.
 * - no_results: the search answered with an empty set (every engine empty, or every engine failed and said so).
 * - off_topic: results came back and search's own set-level check (`isOffQuerySet`, the function the search uses to
 *   drop an engine's set) calls the returned set off-topic: fewer than two of the top three titles or URLs carry half
 *   of the query's terms (at most two), so a set matched on one word of a longer query is off-topic.
 * - unjudged: results came back but fewer than the check can judge (it needs at least three); not counted as on-topic.
 * - on_topic: at least three results came back and the check does not call them off-topic. The check is lexical, so a
 *   set whose titles name the query's words but miss its point still counts as on-topic.
 * Results are judged whenever they were returned, even on a non-zero exit, because the caller still received them.
 */
export type OffTopicOutcome = 'no_results' | 'on_topic' | 'off_topic' | 'unjudged' | 'failed';

interface SearchResult {
  error?: unknown;
  results?: unknown;
  engines_used?: unknown;
  engine_telemetry?: unknown;
}

const asResult = (trace: Trace): SearchResult | undefined =>
  trace.result !== null && typeof trace.result === 'object' ? (trace.result as SearchResult) : undefined;

const queryOf = (task: RefereeTask): string => task.args({ baseUrl: '' })[1] ?? '';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function scoreOffTopic(task: RefereeTask, trace: Trace): OffTopicOutcome {
  const r = asResult(trace);
  if (!r) return 'failed';
  const results = Array.isArray(r.results) ? (r.results as Array<Record<string, unknown>>) : [];
  if (results.length === 0) return r.error ? 'failed' : 'no_results';
  if (results.length < MIN_SET_SIZE) return 'unjudged';
  const shaped = results.map((x): RawSearchResult => ({
    title: str(x.title), snippet: str(x.snippet), url: str(x.url), relevance_score: 0, engine: '',
  }));
  return isOffQuerySet(queryOf(task), shaped) ? 'off_topic' : 'on_topic';
}

/** Engines whose results reached the returned set: `engines_used`, plus telemetry rows that kept at least one result. */
export function answeringEngines(trace: Trace): string[] {
  const r = asResult(trace);
  const used = Array.isArray(r?.engines_used) ? r.engines_used.filter((e): e is string => typeof e === 'string') : [];
  const rows = Array.isArray(r?.engine_telemetry) ? (r.engine_telemetry as Array<{ name?: unknown; dedup_kept?: unknown }>) : [];
  const kept = rows.filter((t) => typeof t.dedup_kept === 'number' && t.dedup_kept > 0).map((t) => str(t.name)).filter(Boolean);
  return [...new Set([...used, ...kept])];
}

export const offTopicScorer: Scorer = {
  score: (task, trace) => scoreOffTopic(task, trace),
  detail(task, trace, outcome) {
    if (outcome !== 'off_topic') return undefined;
    const engines = answeringEngines(trace);
    return `"${queryOf(task)}" (engines: ${engines.length ? engines.join(', ') : 'unknown'})`;
  },
  summarize(scored) {
    const count = (o: OffTopicOutcome): number => scored.filter((s) => s.outcome === o).length;
    return {
      'offtopic.offTopic': count('off_topic'),
      'offtopic.onTopic': count('on_topic'),
      'offtopic.unjudged': count('unjudged'),
      'offtopic.noResults': count('no_results'),
      'offtopic.failed': count('failed'),
    };
  },
};
