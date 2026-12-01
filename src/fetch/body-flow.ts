import type { IncomingHttpHeaders } from 'node:http';
import type { Duplex } from 'node:stream';
import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';

// undici 7's HTTP/1 client throws an uncatchable `assert(!this.paused)` from the socket 'end'
// handler when a peer closes a `Connection: close` response while the body stream is pushing
// back (nodejs/undici#5360). That ends the whole process. A gzip body hits it reliably: the
// response stream pushes back while it decompresses, and the server's FIN arrives meanwhile.
// The upstream fix ships only in undici 8, which needs a newer Node than wigolo supports.
//
// We buffer every body whole (capped by readCapped), so backpressure saves no memory here. The
// handler below hides `pause()` from the response stream: the parser never pauses, and each
// chunk still lands in the stream, which queues it until the reader gets to it.
class KeepReadingHandler implements Dispatcher.DispatchHandler {
  #controller: Dispatcher.DispatchController | undefined;

  // `compose` hands interceptors a handler already in the controller-based shape.
  constructor(private readonly inner: Dispatcher.DispatchHandler) {}

  onRequestStart(controller: Dispatcher.DispatchController, context: unknown): void {
    this.inner.onRequestStart?.(controller, context);
  }

  onRequestUpgrade(
    controller: Dispatcher.DispatchController,
    statusCode: number,
    headers: IncomingHttpHeaders,
    socket: Duplex,
  ): void {
    this.inner.onRequestUpgrade?.(controller, statusCode, headers, socket);
  }

  onResponseStart(
    controller: Dispatcher.DispatchController,
    statusCode: number,
    headers: IncomingHttpHeaders,
    statusMessage?: string,
  ): void {
    this.inner.onResponseStart?.(controller, statusCode, headers, statusMessage);
  }

  onResponseData(controller: Dispatcher.DispatchController, chunk: Buffer): void {
    this.#controller ??= {
      get aborted() { return controller.aborted; },
      get paused() { return controller.paused; },
      get reason() { return controller.reason; },
      abort: (reason) => controller.abort(reason),
      pause: () => {},
      resume: () => controller.resume(),
    };
    this.inner.onResponseData?.(this.#controller, chunk);
  }

  onResponseEnd(controller: Dispatcher.DispatchController, trailers: IncomingHttpHeaders): void {
    this.inner.onResponseEnd?.(controller, trailers);
  }

  onResponseError(controller: Dispatcher.DispatchController, error: Error): void {
    this.inner.onResponseError?.(controller, error);
  }
}

const keepReading: Dispatcher.DispatcherComposeInterceptor = (dispatch) => (opts, handler) =>
  dispatch(opts, new KeepReadingHandler(handler));

/** `dispatcher` with body backpressure turned off, so a peer close cannot crash the process. */
export function keepBodiesFlowing(dispatcher: Dispatcher): Dispatcher {
  return dispatcher.compose(keepReading);
}

let installed = false;

/** Wrap the process-wide dispatcher (direct or proxy) that every plain `fetch` uses. */
export function installBodyFlowGlobally(): void {
  if (installed) return;
  setGlobalDispatcher(keepBodiesFlowing(getGlobalDispatcher()));
  installed = true;
}
