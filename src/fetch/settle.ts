// The ONE shared post-goto settle for both browser paths. Single deadline;
// hybrid gate: hydration probe = instant success on recognized content,
// stability poller (content growth stopped) = universal fallback. Never throws
// on timeout — only on abort. Callers capture html/text AFTER this returns.
import { createLogger } from '../logger.js';
import { HYDRATION_PROBE_SOURCE, CONTENT_METRICS_SOURCE, DOM_VERDICT_SOURCE, type DomVerdict } from './hydration-probe.js';
import { abortRejection } from '../util/abort.js';
import type { ContentCompleteness } from '../types.js';

const log = createLogger('fetch');

export const POST_GOTO_CAP_MS = 6000;
export const NETWORKIDLE_SLICE_MS = 2000;
export const STABILITY_TICK_MS = 400;
export const STABILITY_TICKS_REQUIRED = 2;
export const STABILITY_EPSILON_RATIO = 0.02;
export const STABILITY_EPSILON_CHARS = 40;

export type SettledBy = 'probe' | 'stability' | 'budget';

export interface ContentMetrics {
  textLen: number;
  nodes: number;
}

export interface SettleResult {
  settledBy: SettledBy;
  lastMetrics: ContentMetrics | null;
  stillGrowing: boolean; // true when the budget exit interrupted active growth
  completeness: ContentCompleteness;
}

// Map the settle outcome + final DOM verdict onto the closed completeness
// taxonomy. Precedence:
//   1. nearEmpty → shell/empty (a page with essentially nothing rendered beats
//      any growth/content signal — even a probe/budget with content flags).
//   2. hasContent → full (content_verified via probe, else stable_content),
//      unless the content was still growing when it was captured →
//      partial/never_settled.
//   3. no content → partial/never_settled when the content was still growing;
//      else a shell ONLY with frame evidence — app_shell when an SPA root
//      exists, nav_shell when site chrome exists; a page with NEITHER frame
//      signal is thin/frameless (rendered but unstructured) → partial/
//      thin_content, NOT a shell (so it is not cache-stale / research-excluded).
// challenge_shell is NOT produced here — it is a browser-pool override keyed on
// the challenge classifiers over the final captured html.
export function toCompleteness(
  settledBy: SettledBy,
  v: DomVerdict,
  stillGrowing: boolean,
): ContentCompleteness {
  if (v.nearEmpty) return { level: 'shell', reason: 'empty', settled_by: settledBy };
  if (v.hasContent) {
    if (settledBy === 'probe') return { level: 'full', reason: 'content_verified', settled_by: settledBy };
    // Content that was still growing when it was captured is NOT stable, even
    // when a gate said it was: the stability verdict can be overtaken by
    // growth that resumes while the page settles down to idle.
    if (stillGrowing) return { level: 'partial', reason: 'never_settled', settled_by: settledBy };
    return { level: 'full', reason: 'stable_content', settled_by: settledBy };
  }
  if (stillGrowing) return { level: 'partial', reason: 'never_settled', settled_by: settledBy };
  // A shell REQUIRES actual shell evidence (an app frame). SPA root wins over
  // nav chrome when both are present.
  if (v.hasSpaRoot) return { level: 'shell', reason: 'app_shell', settled_by: settledBy };
  if (v.hasNavChrome) return { level: 'shell', reason: 'nav_shell', settled_by: settledBy };
  return { level: 'partial', reason: 'thin_content', settled_by: settledBy };
}

interface SettlePageHandle {
  waitForLoadState(state: 'networkidle', opts: { timeout: number }): Promise<unknown>;
  waitForFunction(src: string, arg: undefined, opts: { timeout: number }): Promise<unknown>;
  evaluate(src: string): Promise<unknown>;
}

// A tick delta counts as "no growth" only when it is small in BOTH absolute
// chars and relative ratio — either alone is too permissive (a 40-char delta
// on a 200-char page is 20% growth; a 2% delta on a 100k page is 2k chars).
function isStable(prev: ContentMetrics, cur: ContentMetrics): boolean {
  const delta = Math.abs(cur.textLen - prev.textLen);
  const ratio = prev.textLen > 0 ? delta / prev.textLen : 1;
  return delta < STABILITY_EPSILON_CHARS && ratio < STABILITY_EPSILON_RATIO;
}

export async function settlePage(
  page: SettlePageHandle,
  opts: { budgetMs?: number; loadTimeoutMs?: number; signal?: AbortSignal; url?: string },
): Promise<SettleResult> {
  const deadline = Date.now() + Math.min(opts.budgetMs ?? POST_GOTO_CAP_MS, POST_GOTO_CAP_MS);
  const remaining = () => Math.max(0, deadline - Date.now());
  const url = opts.url ?? '';

  // The networkidle wait is bounded by the configured load timeout when the
  // caller supplies one (`playwrightLoadTimeoutMs`), and by the shared slice
  // otherwise. The settle deadline still caps it: a load timeout can lengthen
  // the wait, never push it past the settle budget.
  const loadTimeoutMs =
    opts.loadTimeoutMs !== undefined && opts.loadTimeoutMs > 0 ? opts.loadTimeoutMs : NETWORKIDLE_SLICE_MS;

  // Best-effort network settle; bounded slice, never fatal. Abort still wins.
  //
  // The wait runs ALONGSIDE the hydration gate below, not before it. When it
  // ran first, a page that never reached network idle spent the whole settle
  // budget on that one wait: the gate then found no time left, took no growth
  // sample at all, and a page that was still mounting was labelled as stable
  // content. The gate now samples while the wait runs.
  //
  // The CAPTURE still waits for the wait to settle, exactly as before: the
  // page must be idle before it is captured, and the gate never short-circuits
  // that wait. Only the sampling moved.
  const idleWait =
    remaining() > 0
      ? Promise.race([
          page
            .waitForLoadState('networkidle', { timeout: Math.min(remaining(), loadTimeoutMs) })
            .catch(() => undefined),
          abortRejection(opts.signal),
        ])
      : Promise.resolve(undefined);
  // The idle wait is never a gate winner: it settles when the page idles OR
  // when its own timeout expires, and neither outcome ends the settle. Only
  // the probe, the stability poller, the shared budget or an abort do. Its
  // rejection (abort) is handled here so it never surfaces as unhandled.
  idleWait.catch(() => undefined);

  let settledBy: SettledBy = 'budget';
  const metricsRef: { last: ContentMetrics | null } = { last: null };
  let stillGrowing = false;

  if (remaining() > 0) {
    let stopStability = false;
    // The in-flight tick timer + its resolver, so teardown can clear the timer
    // AND unblock a poller currently awaiting a tick (leaves no pending timer).
    // Held in a ref object so the closure write is visible to the finally block
    // without TS control-flow narrowing the outer `let` to `never`.
    const tick: { timer: ReturnType<typeof setTimeout> | null; wake: (() => void) | null } = {
      timer: null,
      wake: null,
    };

    // Exit 1: hydration probe (fires instantly on recognized article content).
    // Attach .catch upfront so its post-race rejection never surfaces unhandled.
    const probeWait = page
      .waitForFunction(HYDRATION_PROBE_SOURCE, undefined, { timeout: Math.max(remaining(), 1) })
      .then(() => 'probe' as const)
      .catch(() => null);

    // Exit 2: stability — content stopped growing for N consecutive ticks.
    //
    // The poller does NOT stop at the first stability verdict: it keeps
    // sampling until the teardown below. The verdict is reached BEFORE the
    // networkidle wait ends, so a page that was flat when the gate decided
    // and starts growing again while we wait for it to go idle would
    // otherwise be captured as stable content.
    // Held in a ref object so the closure write is visible at the call site
    // without TS control-flow narrowing the outer `let` to `never`.
    const stabilitySignal: { signal: (() => void) | null } = { signal: null };
    const stabilityReached = new Promise<'stability'>((res) => {
      stabilitySignal.signal = () => res('stability');
    });
    const stabilityWait = (async (): Promise<void> => {
      let stableTicks = 0;
      let prev: ContentMetrics | null = null;
      while (!stopStability && remaining() > 0) {
        const tickMs = Math.min(STABILITY_TICK_MS, remaining());
        await new Promise<void>((r) => {
          tick.wake = r;
          const t = setTimeout(r, tickMs);
          tick.timer = t;
          if (typeof (t as { unref?: () => void }).unref === 'function') (t as { unref: () => void }).unref();
        });
        if (stopStability) return;
        const cur = (await page.evaluate(CONTENT_METRICS_SOURCE).catch(() => null)) as ContentMetrics | null;
        if (!cur) continue;
        metricsRef.last = cur;
        if (prev && isStable(prev, cur)) {
          stableTicks += 1;
          if (stableTicks >= STABILITY_TICKS_REQUIRED) {
            // The content has been flat for the required number of ticks, so it
            // is no longer growing. A growth sample that arrived AFTER the first
            // stability verdict used to keep the page labelled as still growing
            // forever, so a page that grew and then settled again was captured as
            // partial/never_settled even though the capture held the whole,
            // final content. Clear the flag when the stable transitions recur.
            stillGrowing = false;
            stabilitySignal.signal?.();
          }
        } else {
          stableTicks = 0;
          stillGrowing = prev !== null && cur.textLen > prev.textLen;
        }
        prev = cur;
      }
    })();
    stabilityWait.catch(() => undefined);

    // Budget guard: resolves null once the shared deadline is reached.
    let budgetTimer: ReturnType<typeof setTimeout> | null = null;
    const budgetWait = new Promise<null>((r) => {
      budgetTimer = setTimeout(() => r(null), remaining());
      if (typeof (budgetTimer as { unref?: () => void }).unref === 'function') {
        (budgetTimer as { unref: () => void }).unref();
      }
    });

    // finally (not post-await) so an abort rejection still tears down the
    // losing racers — otherwise the stability poller keeps ticking
    // page.evaluate against a page the aborting caller is closing.
    const stopSampling = () => {
      stopStability = true;
      if (budgetTimer) clearTimeout(budgetTimer);
      if (tick.timer) clearTimeout(tick.timer);
      // Unblock a poller mid-tick so it re-checks stopStability and exits now,
      // rather than resolving on a stale timer we just cleared.
      if (tick.wake) tick.wake();
    };

    let winner: 'probe' | 'stability' | null;
    try {
      winner = await Promise.race([probeWait, stabilityReached, budgetWait, abortRejection(opts.signal)]);
      if (winner === 'probe' || winner === 'stability') {
        settledBy = winner;
        stillGrowing = false;
      }

      // The capture waits for the page to settle. The gate ran alongside the
      // networkidle wait, so a page that never idles still had its growth
      // sampled; but the page must be idle before it is captured, so the wait
      // is joined here rather than before the gate.
      //
      // The stability verdict was reached BEFORE this wait, so the poller
      // keeps sampling across it: a page that was flat when the gate decided
      // and grows again while we wait for it to go idle must not be captured
      // as stable content. The probe has already verified the content and a
      // budget exit has no time left to sample, so neither needs the extra
      // samples.
      if (winner !== 'stability') stopSampling();

      await idleWait;
    } finally {
      stopSampling();
    }
  }

  // Final DOM verdict, read ONCE after the gate exits — the basis for the
  // completeness label. A read failure (page closing, execution context gone)
  // falls back to the most conservative verdict: nothing rendered.
  const verdict = (await page.evaluate(DOM_VERDICT_SOURCE).catch(
    () => ({ hasContent: false, hasSpaRoot: false, nearEmpty: true }),
  )) as DomVerdict;
  const completeness = toCompleteness(settledBy, verdict, stillGrowing);

  log.debug('settle complete', { url, settledBy, textLen: metricsRef.last?.textLen ?? -1, completeness: completeness.reason });
  return { settledBy, lastMetrics: metricsRef.last, stillGrowing, completeness };
}
