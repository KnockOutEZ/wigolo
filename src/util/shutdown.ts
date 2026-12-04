// Process-wide shutdown state for a long-running server (MCP stdio or `serve`).
//
// Once a stop begins, no new tool call starts, network work in flight is
// aborted through `shutdownSignal()`, and no browser is launched. The signal
// handler (`createDrainShutdown`) then waits, with a limit, for calls still
// running to settle before the database and other subsystems close, so a long
// call cannot keep sending requests against a closed database.

let controller = new AbortController();
const inFlight = new Set<Promise<unknown>>();

export function beginShutdown(): void {
  if (!controller.signal.aborted) {
    controller.abort(new DOMException('server is shutting down', 'AbortError'));
  }
}

export function isShuttingDown(): boolean {
  return controller.signal.aborted;
}

/** Aborts when the server starts to shut down. Never aborts outside a server. */
export function shutdownSignal(): AbortSignal {
  return controller.signal;
}

export function throwIfShuttingDown(): void {
  if (controller.signal.aborted) throw controller.signal.reason;
}

/** Count `work` as a call in flight until it settles. */
export function trackInFlight<T>(work: Promise<T>): Promise<T> {
  inFlight.add(work);
  const done = () => { inFlight.delete(work); };
  work.then(done, done);
  return work;
}

/**
 * Wait until every call in flight has settled, or `timeoutMs` has passed.
 * Returns how many are still running.
 */
export async function settleInFlight(timeoutMs: number): Promise<number> {
  if (inFlight.size === 0) return 0;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.allSettled([...inFlight]),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  clearTimeout(timer);
  return inFlight.size;
}

/** Wait `ms`, but end the wait early when the server starts to shut down. */
export function delayUnlessShutdown(ms: number): Promise<void> {
  const signal = controller.signal;
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

export function _resetShutdownForTest(): void {
  controller = new AbortController();
  inFlight.clear();
}
