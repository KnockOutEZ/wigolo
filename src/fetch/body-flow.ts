import { AsyncLocalStorage } from 'node:async_hooks';
import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { createOutboundDispatcher, hasProxyDispatcher } from './proxy-dispatcher.js';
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
// stop it only after hundreds of MB had queued. Every dispatcher this wraps therefore carries
// `maxResponseSize` set to WIGOLO_MAX_RESPONSE_BYTES, which counts bytes on the wire, so one
// response can hold at most the cap. The model downloads are larger than the cap; they run under
// `withDownloadLimit` with their own bound. The embedding model streams to disk, so a disk that
// falls behind the network now holds the backlog in memory, up to the file size.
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

function keepReadingHandler(handler: Dispatcher.DispatchHandler): Dispatcher.DispatchHandler {
  return new Proxy(handler, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key === 'onResponseData') {
        return (controller: Dispatcher.DispatchController, chunk: Buffer) =>
          value.call(target, withoutPause(controller), chunk);
      }
      return value.bind(target);
    },
  });
}

const keepReading: Dispatcher.DispatcherComposeInterceptor = (dispatch) => (opts, handler) =>
  dispatch(opts, keepReadingHandler(handler));

/** `dispatcher` with body backpressure turned off, so a peer close cannot crash the process. */
export function keepBodiesFlowing(dispatcher: Dispatcher): Dispatcher {
  return dispatcher.compose(keepReading);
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
  // An installed proxy dispatcher is already built with the wire cap.
  const capped = hasProxyDispatcher() ? getGlobalDispatcher() : createOutboundDispatcher(maxWireBytes());
  const forDownloads = keepBodiesFlowing(createOutboundDispatcher(DOWNLOAD_MAX_BYTES));
  const routeDownloads: Dispatcher.DispatcherComposeInterceptor = (dispatch) => (opts, handler) =>
    downloads.getStore() ? forDownloads.dispatch(opts, handler) : dispatch(opts, handler);
  setGlobalDispatcher(keepBodiesFlowing(capped).compose(routeDownloads));
  installed = true;
}
