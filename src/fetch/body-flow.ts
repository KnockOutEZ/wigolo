import { AsyncLocalStorage } from 'node:async_hooks';
import { Agent, errors, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { hasProxyDispatcher } from './proxy-dispatcher.js';
import { maxWireBytes } from './read-capped.js';

// undici 7's HTTP/1 client throws an uncatchable `assert(!this.paused)` from the socket 'end'
// handler when a peer closes a `Connection: close` response while the body stream is pushing
// back (nodejs/undici#5360). That ends the whole process. A gzip body hits it reliably: the
// response stream pushes back while it decompresses, and the server's FIN arrives meanwhile.
// The upstream fix ships only in undici 8, which needs a newer Node than wigolo supports.
//
// The handler below never lets a chunk pause the parser; each chunk still lands in the response
// stream, which queues it until the reader gets to it. `abort()` still reaches the connection.
//
// The cost: a chunk the reader has not taken yet waits in memory, not in the socket. A gzip
// body arrives faster than it decompresses, so `readCapped`, which counts decoded bytes, would
// stop it only after hundreds of MB had queued. The handler therefore also counts each
// response's bytes as they come off the wire, before decompression, and ends the response once
// they pass the bound. Counting here, not with the dispatcher's own `maxResponseSize`, keeps the
// bound on every dispatcher this wraps: the SOCKS proxy agent builds its per-origin pools
// without that option.
//
// Every dispatcher here is this package's, whose `compose` hands interceptors the
// controller-based handler. Methods are bound to the original handler, which may keep state in
// private fields.
const ignorePause = new WeakMap<Dispatcher.DispatchController, Dispatcher.DispatchController>();

function withoutPause(controller: Dispatcher.DispatchController): Dispatcher.DispatchController {
  let wrapped = ignorePause.get(controller);
  if (!wrapped) {
    wrapped = {
      get aborted() { return controller.aborted; },
      get paused() { return controller.paused; },
      get reason() { return controller.reason; },
      abort: (reason) => controller.abort(reason),
      pause: () => {},
      resume: () => controller.resume(),
    };
    ignorePause.set(controller, wrapped);
  }
  return wrapped;
}

/** `maxBytes` bounds this one response's wire bytes; -1 means no bound. */
function keepReadingHandler(handler: Dispatcher.DispatchHandler, maxBytes: number): Dispatcher.DispatchHandler {
  let received = 0;
  let over = false;
  let errored = false;
  return new Proxy(handler, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key === 'onResponseData') {
        return (controller: Dispatcher.DispatchController, chunk: Buffer) => {
          // Chunks the parser hands over after the bound are dropped, never queued.
          if (over) return;
          received += chunk.length;
          if (maxBytes >= 0 && received > maxBytes) {
            over = true;
            // The error the HTTP client raises for its own `maxResponseSize`, which `readCapped`
            // reports as ResponseTooLargeError. It is raised on the next turn, not inside the
            // parser's callback: when the headers and this chunk came in one socket read, fetch
            // has not built its body stream yet, and an error delivered now leaves the request
            // hanging, or throws back into the parser and pauses it, which is #820's crash.
            const err = new errors.ResponseExceededMaxSizeError();
            setImmediate(() => {
              try { controller.abort(err); } catch { /* the handler still gets the error below */ }
              // A response that completed in the meantime takes no abort; report it here.
              if (!errored) {
                errored = true;
                try { target.onResponseError?.(controller, err); } catch { /* handler's own failure */ }
              }
            });
            return;
          }
          value.call(target, withoutPause(controller), chunk);
        };
      }
      if (key === 'onResponseEnd') {
        // A body cut at the bound must not be reported complete.
        return (...args: unknown[]) => { if (!over) Reflect.apply(value, target, args); };
      }
      if (key === 'onResponseError') {
        return (...args: unknown[]) => {
          errored = true;
          Reflect.apply(value, target, args);
        };
      }
      return value.bind(target);
    },
  });
}

function flowing(dispatcher: Dispatcher, maxBytes: () => number): Dispatcher {
  return dispatcher.compose((dispatch) => (opts, handler) =>
    dispatch(opts, keepReadingHandler(handler, maxBytes())));
}

/**
 * `dispatcher` with body backpressure turned off, so a peer close cannot crash the process, and
 * each response bounded to `maxBytes` on the wire (-1 for no bound).
 */
export function keepBodiesFlowing(dispatcher: Dispatcher, maxBytes: number): Dispatcher {
  return flowing(dispatcher, () => maxBytes);
}

/** Wire bytes one model download may take. The largest model file is about 133 MB. */
const DOWNLOAD_MAX_BYTES = 512 * 1024 * 1024;

const downloads = new AsyncLocalStorage<true>();

/**
 * Run `fn` with its global `fetch` calls bounded by DOWNLOAD_MAX_BYTES instead of the response
 * cap. For model and source downloads that stream to disk and may be larger than the cap.
 */
export function withDownloadLimit<T>(fn: () => Promise<T>): Promise<T> {
  return downloads.run(true, fn);
}

let installed = false;

/**
 * Install the process-wide dispatcher (direct or proxy) that every plain `fetch` uses: bodies
 * keep flowing, and each response is bounded on the wire by the response cap, or by
 * DOWNLOAD_MAX_BYTES inside `withDownloadLimit`.
 */
export function installBodyFlowGlobally(): void {
  if (installed) return;
  // Without a proxy the current global may be Node's built-in dispatcher, whose `compose` hands
  // over a handler shape the wrapper does not take, so a new one replaces it.
  const base = hasProxyDispatcher() ? getGlobalDispatcher() : new Agent();
  setGlobalDispatcher(flowing(base, () => (downloads.getStore() ? DOWNLOAD_MAX_BYTES : maxWireBytes())));
  installed = true;
}

/**
 * End every connection the process-wide dispatcher holds, requests still in flight included. For
 * a one-shot command whose result is already out: a straggler (an engine the search stopped
 * waiting for) would otherwise hold the process open until its own timeout.
 */
export async function closeGlobalDispatcher(): Promise<void> {
  await getGlobalDispatcher().destroy();
}
