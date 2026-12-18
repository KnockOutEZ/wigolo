import type {
  SearchEngine,
  SearchEngineOptions,
  RawSearchResult,
} from '../../types.js';
import { createLogger } from '../../logger.js';
import { dispatchTransport, readEngineBody, type EngineTransport } from '../../fetch/tls-session.js';
import type { CappableResponse } from '../../fetch/read-capped.js';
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
  /** When true, the engine is dispatched only after every other engine in the
   * search failed, rested or gave no usable set. Never part of a first wave. */
  lastResort?: boolean;
  /** When true, a default search holds the engine back from its first dispatch
   * and starts it only when the first engines are slow or failing (see
   * {@link RunEnginesOptions.reserves}). Naming it in search_engines runs it at once. */
  reserve?: boolean;
  /** True for an engine that covers only part of the web, such as an
   * encyclopedia. Its answer says nothing about the web, so it does not keep
   * the last-resort lane shut when every web engine refused. */
  partialIndex?: boolean;
}

/** A web engine that answered with results, or was paced out. An empty
 * answer from a web engine is how a soft block looks, and the lane can still
 * recover it. So is an answer that missed the soft deadline: the search does
 * not read it, and a throttled engine often answers slowly rather than with
 * an error. An engine that covers only part of the web says nothing about the
 * web either way. */
export function healthyOutcome(o: EngineOutcome): boolean {
  if (o.partialIndex === true) return false;
  if (o.ok) return o.results.length > 0;
  return o.paced === true;
}

/** A stale or plain answer leaves this search's renewal available. */
export function renewOffQuerySession(
  engine: SearchEngine,
  answer: RawSearchResult[],
  renewed?: Set<string>,
): boolean {
  if (renewed?.has(engine.name) || !engine.onOffQuery?.(answer)) return false;
  renewed?.add(engine.name);
  return true;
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
  /** True when skipped because the engine's next paced slot would not start
   * in time. Not a rest and not an engine failure. */
  paced?: boolean;
  /** True when the engine was still in flight at the pool's soft deadline
   * (or its tighter chronic budget) and was abandoned so a straggler could
   * not drag the overall response. Its underlying request keeps running and
   * its own abort timeout still fires; a late result may populate cache but
   * is not awaited. */
  timedOut?: boolean;
  /** True when the engine was still in flight once the pool had enough (see
   * {@link RunEnginesOptions.enough}) and its grace period ended. Not a
   * failure: its request keeps running, but the search did not wait for it. */
  notAwaited?: boolean;
  /** True when the engine's results were dropped by the off-query set check. */
  offQuery?: boolean;
  /** Set when the engine's session fell back to a plain request. */
  transport?: 'degraded';
  /** Copied from the engine's entry: see {@link EngineEntry.partialIndex}. */
  partialIndex?: boolean;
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
  /** Engines that already missed a soft deadline earlier in the same search
   * call. They get the chronic budget too: a vertical's fallback to the
   * general pool would otherwise wait the full pool deadline for them twice. */
  slowEngines?: ReadonlySet<string>;
  /** Checked each time an engine answers, with every answer so far. Once it
   * holds, the pool waits `graceMs` more, then records engines still in flight
   * as `notAwaited` and stops waiting for them. */
  enough?: (settled: readonly EngineOutcome[]) => boolean;
  graceMs?: number;
  /** Engines held back from the first dispatch. They all start, once, when the
   * first engines are slow (`hedgeMs` passed and `enough` has not held) or
   * failing (fewer than half of them can still return results), and never once
   * `enough` holds. They get only what is left of the soft deadline. */
  reserves?: EngineEntry[];
  hedgeMs?: number;
  /** Asked for more engines to start when the first engines are slow or
   * failing, as reserves are, and once more when every first engine is in.
   * Gets the first engines' answers so far and the ms left of the soft
   * deadline. Never asked once `enough` holds or the deadline has passed. An
   * engine it returns again is not started twice. */
  fill?: (settled: readonly EngineOutcome[], poolLeftMs: number | undefined) => EngineEntry[];
  /** Called with each reserve or fill engine as it starts, in the order their
   * outcomes follow the first engines' outcomes. */
  onStart?: (entry: EngineEntry) => void;
}

export interface BreakerConfig {
  /** In-call retry attempts before the ledger records a failure. Default 2
   * (one retry). The inter-attempt backoff grows exponentially from the base
   * so a rate-limited engine is not hammered. */
  retryAttempts?: number;
  /** Minimum gap (ms) between requests to this engine, before jitter. Defaults
   * to a name-registered gap ({@link registerEngineMinInterval}), else
   * {@link ENGINE_PACE_MIN_GAP_MS}. */
  minIntervalMs?: number;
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

/** Requests to one engine start at least this far apart, plus random jitter of
 * up to {@link ENGINE_PACE_JITTER_MS}. The queries of one search and searches
 * run back to back would otherwise reach an engine as a burst. */
export const ENGINE_PACE_MIN_GAP_MS = 250;
export const ENGINE_PACE_JITTER_MS = 500;
/** A paced request must leave at least this long before the pool deadline (at
 * most half the budget), so it has time to answer instead of being cut off. */
export const ENGINE_PACE_SEND_MARGIN_MS = 1_000;

/** One deadline for a whole search call: every dispatch wave, the fallback to
 * the general pool and the caller's own retries share it, so waves cannot stack
 * their pool budgets. Room for a first wave at the orchestrator's 3.5s pool
 * budget and one more. */
export const SEARCH_ENGINE_DEADLINE_MS = 7_000;

/** Marginalia's minimum gap. It rate-limits (429) aggressively under a burst.
 * Registered against the engine name, not special-cased in the dispatch logic. */
export const MARGINALIA_MIN_INTERVAL_MS = 2_000;

/** mwmbl's minimum gap: its public API is run by a non-profit, so one search's
 * queries never reach it closer than this. */
export const MWMBL_MIN_INTERVAL_MS = 2_000;

/** Name-keyed minimum gaps for rate-limit-prone engines. NOT cleared by
 * resetBreakers — it is static config, not per-run state. */
const engineMinIntervals = new Map<string, number>();

/** Register a longer minimum gap for an engine by name. Idempotent. An explicit
 * `minIntervalMs` on wrapWithRetryAndBreaker wins. */
export function registerEngineMinInterval(name: string, ms: number): void {
  engineMinIntervals.set(name, ms);
}

/** Epoch ms before which no further request to the engine may start. One
 * schedule per engine name, held in memory: pacing is per process, so two
 * processes (two CLI calls, or a CLI call and the daemon) do not pace each
 * other. Rests are different: they live in the on-disk ledger and every
 * process honours them. */
const nextSlotAt = new Map<string, number>();
/** Epoch ms of each engine's last request actually sent. Timers can fire late
 * and together, so the gap is checked against this right before sending. */
const lastSentAt = new Map<string, number>();
/** No real queue reaches this far ahead: pool requests past their deadline
 * reserve nothing. */
const PACE_MAX_AHEAD_MS = 60_000;

/** A slot taken from an engine's schedule: the wait until it, and the schedule
 * values before and after, so an unused slot can be given back. */
interface PaceSlot {
  waitMs: number;
  before: number | undefined;
  after: number;
}

/** Take the engine's next request slot, no earlier than `notBefore`; undefined
 * when the slot would not start before `deadlineAt` (nothing is reserved then).
 * Synchronous, so concurrent callers each get their own slot. */
function takePaceSlot(
  name: string,
  minGapMs: number,
  deadlineAt: number | undefined,
  now: number,
  notBefore = now,
): PaceSlot | undefined {
  const before = nextSlotAt.get(name);
  const scheduled = before ?? 0;
  // A slot this far ahead was recorded before the clock stepped back.
  const slot = Math.max(notBefore, scheduled - now > PACE_MAX_AHEAD_MS ? 0 : scheduled);
  if (deadlineAt !== undefined && slot >= deadlineAt) return undefined;
  const after = slot + minGapMs + Math.round(Math.random() * ENGINE_PACE_JITTER_MS);
  nextSlotAt.set(name, after);
  return { waitMs: slot - now, before, after };
}

/** Give back a slot whose request was not sent, unless a later request has
 * already taken the slot after it. */
function releasePaceSlot(name: string, taken: PaceSlot): void {
  if (nextSlotAt.get(name) !== taken.after) return;
  if (taken.before === undefined) nextSlotAt.delete(name);
  else nextSlotAt.set(name, taken.before);
}

/** Time left before the engine's minimum gap from its last sent request has
 * passed. A send dated far ahead of now came from a clock step back. */
function gapShortMs(name: string, minGapMs: number, now: number): number {
  const last = lastSentAt.get(name);
  return last === undefined || last - now > PACE_MAX_AHEAD_MS ? 0 : minGapMs - (now - last);
}

function nextSlotWaitMs(name: string, now: number): number {
  return Math.max(0, (nextSlotAt.get(name) ?? 0) - now);
}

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

/** A plain fetch response, or a test double of one, as engines read it. */
type EngineResponse = CappableResponse & { headers?: Pick<Headers, 'get'> };

/** A plain-request engine's response body as text, under the engine body cap. */
export function engineText(response: EngineResponse): Promise<string> {
  return readEngineBody(response, response.headers?.get('content-length'));
}

/** A plain-request engine's response body parsed as JSON, under the engine body cap. */
export async function engineJson(response: EngineResponse): Promise<unknown> {
  return JSON.parse(await engineText(response));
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
  nextSlotAt.clear();
  lastSentAt.clear();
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
 * Thrown when the engine's next paced slot would not start before the caller's
 * deadline: the request is skipped rather than sent late. Subclasses
 * BreakerOpenError so the pool maps it to a `skipped: true` outcome;
 * `cooldownRemainingMs` carries the time until the engine's next slot.
 */
export class ThrottledError extends BreakerOpenError {
  constructor(name: string, cooldownRemainingMs: number) {
    super(name, cooldownRemainingMs);
    this.name = 'ThrottledError';
    this.message = `throttled: engine ${name} has no request slot before the deadline`;
  }
}

/** Waits `ms`, or less when `signal` aborts first. */
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });

export function wrapWithRetryAndBreaker(
  engine: SearchEngine,
  cfg?: BreakerConfig,
): SearchEngine {
  const retryAttempts = Math.max(1, cfg?.retryAttempts ?? DEFAULT_RETRY_ATTEMPTS);
  const minGapMs = cfg?.minIntervalMs ?? engineMinIntervals.get(engine.name) ?? ENGINE_PACE_MIN_GAP_MS;

  return {
    name: engine.name,
    ...(engine.onOffQuery ? { onOffQuery: engine.onOffQuery.bind(engine) } : {}),
    async search(query: string, options?: SearchEngineOptions): Promise<RawSearchResult[]> {
      // A resting engine is skipped before any request or wait. The rest may
      // have been recorded by another process (an earlier CLI call, the daemon).
      const restMs = restRemainingMs(engine.name);
      if (restMs > 0) throw new BreakerOpenError(engine.name, restMs, readEngineRecord(engine.name)?.reason);

      const deadlineAt = options?.deadlineAt;
      const signal = options?.signal;
      let firstSentAt: number | undefined;
      let lastErr: unknown;
      for (let attempt = 1; attempt <= retryAttempts; attempt++) {
        // Every attempt, a retry included, waits for the engine's next slot; a
        // retry's slot also sits past its backoff. A slot past the deadline is
        // not taken: the first attempt is skipped, a retry is dropped and the
        // failure before it stands.
        const now = Date.now();
        const backoffMs = attempt === 1 ? 0 : Math.min(RETRY_BACKOFF_BASE_MS * 3 ** (attempt - 2), MAX_RETRY_BACKOFF_MS);
        const taken = takePaceSlot(engine.name, minGapMs, deadlineAt, now, now + backoffMs);
        if (!taken) {
          if (attempt === 1) throw new ThrottledError(engine.name, nextSlotWaitMs(engine.name, now));
          break;
        }
        if (taken.waitMs > 0) await sleep(taken.waitMs, signal);
        // Timers fire late under load, several in one tick. Send only once the
        // minimum gap from the last request actually sent has passed, checked
        // with no await between the last check and the send.
        let sendAt = Date.now();
        let late = false;
        for (;;) {
          // The pool stopped waiting for this engine: its request is not sent.
          if (signal?.aborted || (deadlineAt !== undefined && sendAt >= deadlineAt)) {
            late = true;
            break;
          }
          const shortMs = gapShortMs(engine.name, minGapMs, sendAt);
          if (shortMs <= 0) break;
          // A wait that cannot end before the deadline would only hold a timer.
          if (deadlineAt !== undefined && sendAt + shortMs >= deadlineAt) {
            late = true;
            break;
          }
          await sleep(shortMs, signal);
          if (signal?.aborted) {
            late = true;
            break;
          }
          const woke = Date.now();
          // A clock that does not move (or steps back) would wait forever.
          if (woke <= sendAt) break;
          sendAt = woke;
        }
        if (late) {
          releasePaceSlot(engine.name, taken);
          if (attempt === 1) throw new ThrottledError(engine.name, nextSlotWaitMs(engine.name, sendAt));
          break;
        }
        // This or another process may have rested the engine during the wait,
        // for example on the answer to the request just before this one.
        const restLeft = restRemainingMs(engine.name, sendAt);
        if (restLeft > 0) {
          releasePaceSlot(engine.name, taken);
          if (attempt === 1) throw new BreakerOpenError(engine.name, restLeft, readEngineRecord(engine.name)?.reason);
          break;
        }
        lastSentAt.set(engine.name, sendAt);
        firstSentAt ??= sendAt;
        try {
          const results = await engine.search(query, options);
          // Only a streak or a rest needs clearing; a clean engine costs no write.
          const prev = readEngineRecord(engine.name);
          if (prev && (prev.consecutiveFailures > 0 || prev.restingUntil > 0)) {
            // The send time, not the answer time: an answer already out when a
            // sibling request rested the engine must not clear that rest.
            recordSafely(engine.name, () => recordEngineSuccess(engine.name, undefined, firstSentAt));
          }
          return results;
        } catch (err) {
          lastErr = err;
          if (attempt >= retryAttempts || err instanceof EngineChallengeError || restRemainingMs(engine.name) > 0) break;
        }
      }

      const failure = { ...classifyEngineFailure(lastErr), startedAt: firstSentAt };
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
const ENOUGH = Symbol('enough');

export async function runEnginesParallel(
  entries: EngineEntry[],
  query: string,
  options?: SearchEngineOptions,
  runOptions?: RunEnginesOptions,
): Promise<EngineOutcome[]> {
  const softDeadlineMs = runOptions?.softDeadlineMs;
  const chronicSoftDeadlineMs = runOptions?.chronicSoftDeadlineMs;

  // Once `enough` holds, a grace timer resolves `cut` and every engine still in
  // flight loses its race. Answers that arrive after their own race was lost
  // (soft deadline or cut) were not used, so they never count toward enough.
  const enough = runOptions?.enough;
  const answered: EngineOutcome[] = [];
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let cutFired = false;
  let fireCut: () => void = () => {};
  const cut = new Promise<typeof ENOUGH>((resolve) => {
    fireCut = () => resolve(ENOUGH);
  });
  const noteAnswer = (outcome: EngineOutcome): void => {
    if (!enough || cutFired || graceTimer !== undefined) return;
    answered.push(outcome);
    let met = false;
    try {
      met = enough(answered);
    } catch (err) {
      log.warn('pool agreement check failed; waiting for every engine', { error: String(err) });
    }
    if (met) {
      graceTimer = setTimeout(() => {
        cutFired = true;
        fireCut();
      }, Math.max(0, runOptions?.graceMs ?? 0));
    }
  };

  // `poolLeftMs` is what is left of the soft deadline when the engine starts:
  // all of it for the first engines, the rest of it for a reserve.
  const launch = (entry: EngineEntry, poolLeftMs: number | undefined): Promise<EngineOutcome> => {
    const name = entry.engine.name;
    const start = Date.now();
    // A chronically-unhealthy engine gets the tighter budget; everyone else
    // gets the full pool deadline. Data-driven — no engine name is inspected.
    const budget =
      poolLeftMs !== undefined
        ? chronicSoftDeadlineMs !== undefined
          && (isEngineChronicallyUnhealthy(name) || runOptions?.slowEngines?.has(name) === true)
          ? Math.min(chronicSoftDeadlineMs, poolLeftMs)
          : poolLeftMs
        : undefined;
    // A paced request that cannot start early enough to answer inside this
    // engine's budget is skipped.
    // Aborted on a cut, so a request still waiting for its paced slot is not
    // sent after the search stopped waiting for it.
    const stop = enough ? new AbortController() : undefined;
    const engineOptions = budget === undefined && !stop ? options : {
      ...options,
      ...(budget === undefined
        ? {}
        : { deadlineAt: start + budget - Math.min(ENGINE_PACE_SEND_MARGIN_MS, budget / 2) }),
      ...(stop ? { signal: stop.signal } : {}),
    };
    // A reserve starts from a timer callback, where an engine that throws
    // before returning its promise would otherwise go uncaught.
    const dispatch: { transport?: EngineTransport } = {};
    const settled = dispatchTransport.run(dispatch, async () => entry.engine.search(query, engineOptions))
      .then(
        (results): EngineOutcome => ({
          engine: name,
          ok: true,
          results,
          latencyMs: Date.now() - start,
          ...(entry.partialIndex ? { partialIndex: true } : {}),
          ...(dispatch.transport === 'degraded' ? { transport: 'degraded' as const } : {}),
        }),
        (err): EngineOutcome => {
          const message = err instanceof Error ? err.message : String(err);
          return {
            engine: name,
            ok: false,
            results: [],
            error: message,
            latencyMs: Date.now() - start,
            ...(entry.partialIndex ? { partialIndex: true } : {}),
            ...(err instanceof BreakerOpenError
              ? {
                  skipped: true,
                  cooldownRemainingMs: err.cooldownRemainingMs,
                  ...(err.reason ? { restReason: err.reason } : {}),
                  ...(err instanceof ThrottledError ? { paced: true } : {}),
                }
              : dispatch.transport === 'degraded'
                ? { transport: 'degraded' as const }
                : {}),
          };
        },
      );

    // An abandoned engine's late answer resolves unseen, after any cache
    // side-effects in the adapter already ran.
    let abandoned = false;
    // A rejection would also reach the race below, so this side chain drops it.
    settled.then((o) => {
      if (!abandoned) noteAnswer(o);
    }, () => {});

    // No soft deadline (or a zero/negative one) and no early stop: legacy
    // behaviour — await the engine directly so we wait for the slowest.
    if (budget === undefined && !enough) return settled;

    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const deadline =
      budget === undefined
        ? undefined
        : new Promise<typeof SOFT_DEADLINE>((resolve) => {
            deadlineTimer = setTimeout(() => {
              abandoned = true;
              resolve(SOFT_DEADLINE);
            }, budget);
          });

    return Promise.race(deadline ? [settled, deadline, cut] : [settled, cut]).then((r): EngineOutcome => {
      // Clear the deadline timer when the engine wins the race so a fast pool
      // doesn't leave dangling timers keeping the event loop (and a short-
      // lived CLI process) alive to the budget.
      clearTimeout(deadlineTimer);
      if (r === ENOUGH) {
        abandoned = true;
        stop?.abort();
        return {
          engine: name,
          ok: false,
          results: [],
          error: 'not awaited: independent engines already agreed',
          latencyMs: Date.now() - start,
          notAwaited: true,
        };
      }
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
            ...(entry.partialIndex ? { partialIndex: true } : {}),
            ...(dispatch.transport === 'degraded' ? { transport: 'degraded' as const } : {}),
          }
        : (r as EngineOutcome);
    });
  };

  const poolStart = Date.now();
  const fullBudget = softDeadlineMs && softDeadlineMs > 0 ? softDeadlineMs : undefined;

  const reserves = runOptions?.reserves ?? [];
  const fill = runOptions?.fill;
  // Reserve and fill engines, in the order they started.
  const extraPromises: Promise<EngineOutcome>[] = [];
  const poolLeft = (): number | undefined =>
    fullBudget === undefined ? undefined : fullBudget - (Date.now() - poolStart);
  const canStart = (left: number | undefined): boolean =>
    !cutFired && graceTimer === undefined && (left === undefined || left > 0);
  const startExtra = (entry: EngineEntry, left: number | undefined): void => {
    runOptions?.onStart?.(entry);
    extraPromises.push(launch(entry, left));
  };

  let reservesClosed = reserves.length === 0;
  let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
  const startReserves = (why: 'slow' | 'failing' | 'no-first'): void => {
    if (reservesClosed) return;
    reservesClosed = true;
    const left = poolLeft();
    if (!canStart(left)) return;
    log.info('starting reserve engines', { why, reserves: reserves.map((r) => r.engine.name), poolLeftMs: left });
    for (const r of reserves) startExtra(r, left);
  };

  const firstAnswers: EngineOutcome[] = [];
  const filled = new Set<EngineEntry>();
  const startFill = (why: 'slow' | 'failing' | 'answer' | 'first-in'): void => {
    const left = poolLeft();
    if (!fill || !canStart(left)) return;
    let wanted: EngineEntry[] = [];
    try {
      wanted = fill(firstAnswers, left).filter((e) => !filled.has(e));
    } catch (err) {
      log.warn('pool fill check failed; starting no fill engines', { error: String(err) });
    }
    if (wanted.length === 0) return;
    log.info('starting fill engines', { why, engines: wanted.map((e) => e.engine.name), poolLeftMs: left });
    for (const e of wanted) {
      filled.add(e);
      startExtra(e, left);
    }
  };

  // Once the first engines are slow or failing, every later answer gets the
  // fill another look: it may be the first sign the pool is short.
  let fillArmed = false;
  const armFill = (why: 'slow' | 'failing'): void => {
    fillArmed = true;
    startFill(why);
  };

  // Failing: fewer than half the first engines can still return results.
  const needed = Math.ceil(entries.length / 2);
  let failed = 0;
  const promises = entries.map((entry) =>
    launch(entry, fullBudget).then((o) => {
      firstAnswers.push(o);
      if ((!o.ok || o.results.length === 0) && entries.length - ++failed < needed) {
        startReserves('failing');
        armFill('failing');
      } else if (fillArmed) {
        startFill('answer');
      }
      return o;
    }),
  );
  if (entries.length === 0) startReserves('no-first');
  else if ((!reservesClosed || fill) && runOptions?.hedgeMs !== undefined) {
    hedgeTimer = setTimeout(() => {
      startReserves('slow');
      armFill('slow');
    }, Math.max(0, runOptions.hedgeMs));
  }

  try {
    const outcomes = await Promise.all(promises);
    // Every first engine is in: nothing starts a reserve from here on, and the
    // fill gets its last look. Started engines follow, in the order they started.
    clearTimeout(hedgeTimer);
    startFill('first-in');
    return extraPromises.length === 0 ? outcomes : [...outcomes, ...(await Promise.all(extraPromises))];
  } finally {
    clearTimeout(graceTimer);
  }
}
