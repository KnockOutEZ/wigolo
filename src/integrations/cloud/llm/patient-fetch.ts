import { getGlobalDispatcher, type Dispatcher } from 'undici';

/** How long a connection waits for a response to start before it gives up. */
const CONNECTION_WAIT_MS = 300_000;

/**
 * Fetch options that let a request wait the full `timeoutMs`. A model that
 * answers in one piece sends nothing until it is done, so the connection's own
 * 5 minute limit would end a longer request, and the cloud clients then send it
 * again. Returns nothing for shorter limits.
 */
export function patientFetchOptions(timeoutMs: number | undefined): { dispatcher?: Dispatcher } {
  if (timeoutMs === undefined || timeoutMs <= CONNECTION_WAIT_MS) return {};
  return {
    dispatcher: getGlobalDispatcher().compose((dispatch) => (opts, handler) =>
      dispatch({ ...opts, headersTimeout: timeoutMs, bodyTimeout: timeoutMs }, handler)),
  };
}
