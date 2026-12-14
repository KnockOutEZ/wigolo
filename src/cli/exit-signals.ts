import { createDrainShutdown } from '../util/native-exit.js';

type Cleanup = () => unknown;

const cleanups = new Set<Cleanup>();
let exitCode = 0;

/** Registers work that must finish before a stopped command exits; returns its unregister. */
export function onStop(fn: Cleanup): () => void {
  cleanups.add(fn);
  return () => { cleanups.delete(fn); };
}

// The server's drain: aborts network work in flight, runs the cleanups, then
// exits, by the event-loop drain once a native model session exists (a forced
// exit aborts there), and always within its grace period.
const drain = createDrainShutdown(async () => {
  process.exitCode = exitCode;
  await Promise.allSettled([...cleanups].map(async (fn) => fn()));
});

/** Stops a one-shot command: ends what it started (browsers, helper processes) and exits with `code`. */
export function stopCli(code: number): Promise<void> {
  exitCode = code;
  return drain();
}

/**
 * SIGINT/SIGTERM for one-shot commands, exiting 130/143 so a caller can tell a
 * stopped command from a failed one. The MCP server and the daemon install
 * their own handlers.
 */
export function installStopSignals(): void {
  process.on('SIGINT', () => void stopCli(130));
  process.on('SIGTERM', () => void stopCli(143));
}
