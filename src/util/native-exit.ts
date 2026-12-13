import { createLogger } from '../logger.js';
import { beginShutdown, settleInFlight } from './shutdown.js';

const log = createLogger('cli');

/** Long enough for the subsystem shutdown (search engine stop, browser close) to finish. */
export const SHUTDOWN_GRACE_MS = 10_000;

/** Longest wait for cancelled tool calls to settle; leaves the rest of the grace to the release. */
const IN_FLIGHT_SETTLE_MS = 5_000;

let nativeSessionCreated = false;

/**
 * Record that a native inference session (reranker or embedding model) now
 * exists in this process. From then on, process.exit() is no longer a safe way
 * out: on macOS it aborts with `mutex lock failed: Invalid argument` (SIGABRT,
 * exit 134), measured with the models only loaded as well as after a search.
 * See `exitCli` in index.ts for the CLI measurement.
 */
export function markNativeSessionCreated(): void {
  nativeSessionCreated = true;
}

export function _resetNativeSessionForTest(): void {
  nativeSessionCreated = false;
}

/**
 * Signal handler for a long-running server.
 *
 * First it stops new tool calls and cancels the ones in flight (see
 * `shutdown.ts`). With a native session it then waits, at most
 * `IN_FLIGHT_SETTLE_MS` or half the grace, for those calls to settle, so none
 * is still sending requests when `release` closes the database.
 *
 * `release` frees the server's handles. Then:
 * - no native session was ever created: exit at once. That is safe, and work
 *   still in flight (a first-run model download) must not hold the stop open;
 * - otherwise: leave the exit to the event-loop drain, which does not abort.
 *
 * The drain wait is bounded. The timer is armed before `release` starts, so a
 * hung release is covered too, and is unref'd so it never holds the loop open
 * itself. Past `graceMs` the process is forced out with the same code rather
 * than ignoring the signal.
 *
 * A repeated signal while shutting down is ignored; the grace timer already
 * bounds how long that can take.
 */
export function createDrainShutdown(
  release: () => Promise<void>,
  graceMs: number = SHUTDOWN_GRACE_MS,
): () => Promise<void> {
  let started = false;
  return async () => {
    if (started) return;
    started = true;
    process.exitCode = 0;
    setTimeout(() => {
      log.warn('shutdown did not drain in time; forcing exit', { graceMs });
      process.exit(process.exitCode ?? 0);
    }, graceMs).unref();
    try {
      beginShutdown();
      if (nativeSessionCreated) {
        const running = await settleInFlight(Math.min(IN_FLIGHT_SETTLE_MS, graceMs / 2));
        if (running > 0) log.warn('tool calls still running at shutdown', { count: running });
      }
      await release();
    } catch (err) {
      process.exitCode = 1;
      log.error('shutdown failed', { error: err instanceof Error ? err.message : String(err) });
    }
    if (!nativeSessionCreated) process.exit(process.exitCode);
  };
}
