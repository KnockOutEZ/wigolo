import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../types.js';
import { createLogger } from '../../logger.js';
import { getEngineTransport } from '../../fetch/tls-session.js';
import {
  readEngineRecord,
  recordEngineFailure,
  recordEngineSuccess,
  resetEngineLedger,
  restRemainingMs,
  REST_FAILURE_THRESHOLD,
  type EngineFailure,
  type EngineFailureReason,
} from './engine-ledger.js';

const log = createLogger('search');

/**
 * Quality tier for an engine adapter. Reflects observed snippet quality +
 * stability of the upstream source. The tier is consumed to weight RRF
 * fusion — higher-tier engines contribute more to the fused ranking.
 *
 * Tier semantics (see also docs in src/search/core/engine-quality.ts):
 *   - 'high'   : authoritative source with structured payload (JSON/API),
 *                stable schema, rich snippets. Example: StackOverflow API,
 *                Wikipedia OpenSearch, MDN docs API.
 *   - 'medium' : scraped HTML or a structured feed where snippets are
 *                useful but can be thin or noisy. Example: Bing, DDG Lite,
 *                Brave web (description short), HN Algolia (points/comments
 *                fallback snippet), arXiv, Semantic Scholar (abstract may
 *                be missing).
 *   - 'low'    : sparse / boilerplate snippets, or a curated lookup that
 *                returns mostly metadata rather than evidence text. Example:
 *                devdocs (static slug table, no body content), lobsters
 *                (often returns "N score / N comments" rather than evidence).
 */
export type EngineQualityTier = 'high' | 'medium' | 'low';

export interface EngineEntry {
  engine: SearchEngine;
  /** Optional weight for downstream RRF/scoring. Default 1. */
  weight?: number;
  /** Whether this engine accepts date filters in options.fromDate/toDate. */
  supportsDateFilter?: boolean;
  /** Marks an engine as a low-priority secondary signal. Results that
   * were contributed only by secondary engines are demoted when their
   * lexical alignment with the query is low. Used by the code vertical
   * to admit MDN without letting it dominate database/library queries. */
  secondary?: boolean;
  /** Snippet / source-quality tier, consumed to weight RRF fusion. Every
   * registered entry MUST set a tier; a registered-engines test enforces
   * that the field is present. */
  quality?: EngineQualityTier;
  /** When true, the engine is registered but the orchestrator must skip
   * dispatch. Used when an upstream endpoint is gone or the adapter is
   * intentionally parked pending a rewrite — the slice spec calls this
   * out as a soft-disable so the adapter file isn't deleted (CEO call). */
  disabled?: boolean;
  /** When true, the engine is dispatched only when the caller names it in
   * search_engines — never by a default search, in the first wave or in any
   * retry wave. Used for an engine that refuses most keyless calls, where a
   * default dispatch only adds latency. Generic — the dispatch logic never
   * inspects an engine name; the roster decides via this flag. */
  optIn?: boolean;
}

export interface EngineOutcome {
  engine: string;
  ok: boolean;
  results: RawSearchResult[];
  error?: string;
  latencyMs: number;
  /** True when the engine was resting (or throttled) and no request was sent. */
  skipped?: boolean;
  /** Rest (or throttle) time left in ms, set only when skipped. */
  cooldownRemainingMs?: number;
  /** Why the engine is resting, set only when skipped for a rest. */
  restReason?: EngineFailureReason;
  /** True when the engine was still in flight at the pool's soft deadline
   * (or its tighter chronic budget) and was abandoned so a straggler could
   * not drag the overall response. Its underlying request keeps running and
   * its own abort timeout still fires; a late result may populate cache but
   * is not awaited. */
  timedOut?: boolean;
  /** True when the engine's results were dropped by the off-query set check. */
  offQuery?: boolean;
  /** Set when the engine's session fell back to a plain request. */
  transport?: 'degraded';
}

/** Options for {@link runEnginesParallel} that bound how long the pool waits. */
export interface RunEnginesOptions {
  /** Overall soft deadline in ms. Once elapsed, engines still in flight are
   * recorded as `timedOut` outcomes and no longer awaited. Undefined =
   * legacy Promise.all behaviour (wait for the slowest engine). */
  softDeadlineMs?: number;
  /** Tighter per-engine soft deadline applied ONLY to engines whose session
   * ledger failure streak is at/above the chronic threshold. Lets the pool stop
   * paying a chronically-failing engine's straggler cost every call while a
   * healthy or transiently-slow-once engine keeps the full pool deadline.
   * Generic and data-driven — keyed on the ledger, never an engine name. */
  chronicSoftDeadlineMs?: number;
}

export interface BreakerConfig {
  /** In-call retry attempts before the ledger records a failure. Default 2
   * (one retry). The inter-attempt backoff grows exponentially from the base
   * so a rate-limited engine is not hammered. */
  retryAttempts?: number;
  /** Minimum inter-request interval (ms) for a rate-limit-prone engine. A call
   * arriving within this window of the previous dispatch is SKIPPED (throws
   * {@link ThrottledError}) rather than waiting — waiting would poison the
   * pool's soft deadlines and serialize multi-query fan-out. When omitted (and
   * no name-registered default exists) the engine is never throttled.
   * A per-engine default can be pre-registered via
   * {@link registerEngineMinInterval}; the explicit option wins over it. */
  minIntervalMs?: number;
}

/**
 * An engine that opts into the retry loop's rotation hook. The base
 * `SearchEngine` contract is unchanged — this optional method lets an
 * HTML-scraping adapter react to a retryable error (e.g. rotate its browser
 * fingerprint on a 403) before the next attempt. The retry loop calls it
 * only between attempts, never after the final one.
 */
export interface RetryableEngine extends SearchEngine {
  onRetry?(attempt: number, lastError: unknown): void;
}

/** Failures in a row at/above which an engine counts as chronically unhealthy:
 * the count at which the ledger starts resting it. Once its rest ends, the pool
 * gives it the tighter `chronicSoftDeadlineMs` budget until it succeeds again. */
export const CHRONIC_FAILURE_THRESHOLD = REST_FAILURE_THRESHOLD;
/** Base in-call retry backoff; grows exponentially per attempt (100ms, 300ms,
 * 900ms, …) so a rate-limited engine is not hammered on retry. */
const RETRY_BACKOFF_BASE_MS = 100;
const DEFAULT_RETRY_ATTEMPTS = 2;
const MAX_RETRY_BACKOFF_MS = 5_000;

/** Marginalia's minimum inter-request interval. It rate-limits (429) aggressively
 * under a burst; spacing calls at least this far apart keeps it in the pool
 * instead of earning it a rest. Generic mechanism — the value is registered
 * against the engine name, not special-cased in the dispatch logic. */
export const MARGINALIA_MIN_INTERVAL_MS = 2_000;

/** Name-keyed default minimum inter-request intervals. A vertical registers a
 * rate-limit-prone engine here so every wrapped instance picks it up without
 * each call site threading `minIntervalMs`. NOT cleared by resetBreakers —
 * it is static config, not per-run state. */
const engineMinIntervals = new Map<string, number>();

/** Register a default minimum inter-request interval for an engine by name.
 * Idempotent. An explicit `minIntervalMs` on wrapWithRetryAndBreaker wins. */
export function registerEngineMinInterval(name: string, ms: number): void {
  engineMinIntervals.set(name, ms);
}

/** Epoch ms of each engine's last dispatch admitted past the throttle gate.
 * Pacing only: engine health lives in the on-disk ledger. */
const lastDispatchAt = new Map<string, number>();

/** Parse a `Retry-After` header (delay in seconds, or an HTTP date) to ms. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** Response headers as a fetch `Headers`, or as the engine session's record of lower-cased names. */
type ResponseHeaders = Pick<Headers, 'get'> | Record<string, string>;

function retryAfterHeader(headers: ResponseHeaders | undefined): string | null {
  if (!headers) return null;
  if (typeof headers.get === 'function') return (headers as Pick<Headers, 'get'>).get('retry-after');
  return (headers as Record<string, string>)['retry-after'] ?? null;
}

/** The error an engine throws for a non-OK response. It carries the response's
 * `Retry-After`, so the ledger rests the engine exactly as long as it asked. */
export function engineHttpError(
  label: string,
  response: { status: number; headers?: ResponseHeaders },
): Error & { retryAfterMs?: number } {
  // Test doubles and some transports hand back a response with no headers object.
  const retryAfterMs = parseRetryAfter(retryAfterHeader(response.headers));
  return Object.assign(new Error(`${label} returned ${response.status}`), retryAfterMs !== undefined ? { retryAfterMs } : {});
}

/** An engine was shown a challenge (a captcha or bot check). The retry loop
 * never retries it: asking again at once deepens the block. The ledger records
 * it as a challenge and rests the engine. */
export class EngineChallengeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineChallengeError';
  }
}

/** Read the ledger reason from an engine error. Pure + engine-agnostic: keyed on
 * the error text and type, never on an engine name. */
export function classifyEngineFailure(err: unknown): EngineFailure {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const raw = (err as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  const retry = typeof raw === 'number' ? { retryAfterMs: raw } : {};
  if (/\b429\b|rate.?limit|too many requests/.test(message)) return { reason: 'rate-limit', ...retry };
  if (/captcha|challenge|\b202\b/.test(message)) return { reason: 'challenge', ...retry };
  // An aborted request timeout reads "The operation was aborted due to timeout".
  if (/timed? ?out/.test(message)) return { reason: 'timeout', ...retry };
  return { reason: 'error', ...retry };
}

// A health record must never break a search: a full disk or a file in the
// ledger folder's place throws, and the search goes on without the record.
function recordSafely(engine: string, record: () => void): void {
  try {
    record();
  } catch (err) {
    log.warn('engine health not recorded', { engine, error: String(err) });
  }
}

/** Forget every engine's health (the on-disk ledger) and the throttle clock.
 * Public: doctor `--fix` and the daemon admin reset route call this to un-stick
 * an engine pool. Also the reset used by tests. */
export function resetBreakers(): void {
  resetEngineLedger();
  lastDispatchAt.clear();
}

/** Delegating alias kept for the many test files that import it. Renaming
 * would be pure churn (and would collide with parallel work), so the public
 * name is `resetBreakers` and this stays a reference to the same function. */
export const _resetBreakersForTest = resetBreakers;

/** True when an engine has failed often enough in a row to have earned a rest
 * (see {@link CHRONIC_FAILURE_THRESHOLD}), in this or any earlier process. */
export function isEngineChronicallyUnhealthy(name: string): boolean {
  return (readEngineRecord(name)?.consecutiveFailures ?? 0) >= CHRONIC_FAILURE_THRESHOLD;
}

export class BreakerOpenError extends Error {
  readonly cooldownRemainingMs: number;
  /** Why the engine is resting, from the ledger. Unset for a throttle skip. */
  readonly reason?: EngineFailureReason;

  constructor(name: string, cooldownRemainingMs: number, reason?: EngineFailureReason) {
    super(`breaker open for engine ${name}`);
    this.name = 'BreakerOpenError';
    this.cooldownRemainingMs = cooldownRemainingMs;
    if (reason) this.reason = reason;
  }
}

/**
 * Thrown when a call arrives inside an engine's minimum inter-request interval.
 * The engine is SKIPPED (not waited on) to avoid poisoning pool deadlines and
 * serializing multi-query fan-out. Subclasses BreakerOpenError so the existing
 * pool catch maps it to a `skipped: true` outcome with no forwarding change;
 * `cooldownRemainingMs` carries the time until the engine is dispatchable again.
 */
export class ThrottledError extends BreakerOpenError {
  constructor(name: string, cooldownRemainingMs: number) {
    super(name, cooldownRemainingMs);
    this.name = 'ThrottledError';
    this.message = `throttled: engine ${name} called within its minimum interval`;
  }
}

export function wrapWithRetryAndBreaker(
  engine: SearchEngine,
  cfg?: BreakerConfig,
): SearchEngine {
  const retryAttempts = Math.max(1, cfg?.retryAttempts ?? DEFAULT_RETRY_ATTEMPTS);
  const minIntervalMs = cfg?.minIntervalMs ?? engineMinIntervals.get(engine.name) ?? 0;
  const onRetry = (engine as RetryableEngine).onRetry?.bind(engine);

  return {
    name: engine.name,
    async search(query: string, options?: SearchEngineOptions): Promise<RawSearchResult[]> {
      // A resting engine is skipped before any request or wait. The rest may
      // have been recorded by another process (an earlier CLI call, the daemon).
      const now = Date.now();
      const restMs = restRemainingMs(engine.name, now);
      if (restMs > 0) throw new BreakerOpenError(engine.name, restMs, readEngineRecord(engine.name)?.reason);

      // Throttle gate: a call arriving within the engine's minimum interval is
      // SKIPPED, not delayed. The last-dispatch clock advances only for
      // admitted calls, so a run of throttled calls can't starve the engine.
      const last = lastDispatchAt.get(engine.name) ?? 0;
      if (minIntervalMs > 0 && last > 0 && now - last < minIntervalMs) {
        throw new ThrottledError(engine.name, minIntervalMs - (now - last));
      }
      lastDispatchAt.set(engine.name, now);

      let lastErr: unknown;
      for (let attempt = 1; attempt <= retryAttempts; attempt++) {
        // Another process may have rested the engine during the last attempt or the wait.
        if (attempt > 1 && restRemainingMs(engine.name) > 0) break;
        try {
          const results = await engine.search(query, options);
          // Only a streak or a rest needs clearing; a clean engine costs no write.
          const prev = readEngineRecord(engine.name);
          if (prev && (prev.consecutiveFailures > 0 || prev.restingUntil > 0)) {
            recordSafely(engine.name, () => recordEngineSuccess(engine.name));
          }
          return results;
        } catch (err) {
          lastErr = err;
          if (attempt >= retryAttempts || err instanceof EngineChallengeError || restRemainingMs(engine.name) > 0) break;
          // Let the engine react to the retryable error before the next
          // attempt (e.g. rotate its browser fingerprint on a 403).
          onRetry?.(attempt, err);
          const backoffMs = Math.min(
            RETRY_BACKOFF_BASE_MS * 3 ** (attempt - 1),
            MAX_RETRY_BACKOFF_MS,
          );
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      }

      const failure = { ...classifyEngineFailure(lastErr), startedAt: now };
      recordSafely(engine.name, () => {
        const rec = recordEngineFailure(engine.name, failure);
        if (rec.restingUntil > Date.now()) {
          log.warn('engine resting', {
            engine: engine.name,
            reason: failure.reason,
            failures: rec.consecutiveFailures,
            restMs: rec.restingUntil - Date.now(),
          });
        }
      });
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    },
  };
}

/** Unique sentinel so a soft-deadline win is distinguishable from a real
 * engine result — a plain value could collide with an engine's payload. */
const SOFT_DEADLINE = Symbol('soft-deadline');

export async function runEnginesParallel(
  entries: EngineEntry[],
  query: string,
  options?: SearchEngineOptions,
  runOptions?: RunEnginesOptions,
): Promise<EngineOutcome[]> {
  const softDeadlineMs = runOptions?.softDeadlineMs;
  const chronicSoftDeadlineMs = runOptions?.chronicSoftDeadlineMs;

  const promises = entries.map((entry): Promise<EngineOutcome> => {
    const name = entry.engine.name;
    const start = Date.now();
    const settled = entry.engine
      .search(query, options)
      .then(
        (results): EngineOutcome => ({
          engine: name,
          ok: true,
          results,
          latencyMs: Date.now() - start,
          ...(getEngineTransport(name) === 'degraded' ? { transport: 'degraded' as const } : {}),
        }),
        (err): EngineOutcome => {
          const message = err instanceof Error ? err.message : String(err);
          return {
            engine: name,
            ok: false,
            results: [],
            error: message,
            latencyMs: Date.now() - start,
            ...(err instanceof BreakerOpenError
              ? {
                  skipped: true,
                  cooldownRemainingMs: err.cooldownRemainingMs,
                  ...(err.reason ? { restReason: err.reason } : {}),
                }
              : getEngineTransport(name) === 'degraded'
                ? { transport: 'degraded' as const }
                : {}),
          };
        },
      );

    // No soft deadline (or a zero/negative one): legacy behaviour — await the
    // engine directly so we wait for the slowest.
    if (!softDeadlineMs || softDeadlineMs <= 0) return settled;

    // A chronically-unhealthy engine gets the tighter budget; everyone else
    // gets the full pool deadline. Data-driven — no engine name is inspected.
    const budget =
      chronicSoftDeadlineMs !== undefined && isEngineChronicallyUnhealthy(name)
        ? Math.min(chronicSoftDeadlineMs, softDeadlineMs)
        : softDeadlineMs;

    // Prevent the abandoned engine promise from becoming an unhandled
    // rejection: its late error is swallowed here (the outcome is already
    // recorded as timedOut). A late SUCCESS still resolves and any cache
    // side-effects in the adapter already ran.
    settled.catch(() => {});

    let deadlineTimer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<typeof SOFT_DEADLINE>((resolve) => {
      deadlineTimer = setTimeout(() => resolve(SOFT_DEADLINE), budget);
    });

    return Promise.race([settled, deadline]).then((r): EngineOutcome => {
      // Clear the deadline timer when the engine wins the race so a fast pool
      // doesn't leave dangling timers keeping the event loop (and a short-
      // lived CLI process) alive to the budget.
      clearTimeout(deadlineTimer);
      return r === SOFT_DEADLINE
        ? {
            engine: name,
            ok: false,
            results: [],
            error: 'soft-deadline timeout: engine did not respond within the pool budget',
            // latencyMs here is the pool's observed WAIT (≈ the budget), not
            // the engine's true response time — the request was abandoned in
            // flight and may still be running.
            latencyMs: Date.now() - start,
            timedOut: true,
            ...(getEngineTransport(name) === 'degraded' ? { transport: 'degraded' as const } : {}),
          }
        : (r as EngineOutcome);
    });
  });

  return Promise.all(promises);
}
