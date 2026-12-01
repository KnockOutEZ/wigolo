import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';

// undici 7's HTTP/1 client throws an uncatchable `assert(!this.paused)` from the socket 'end'
// handler when a peer closes a `Connection: close` response while the body stream is pushing
// back (nodejs/undici#5360). That ends the whole process. A gzip body hits it reliably: the
// response stream pushes back while it decompresses, and the server's FIN arrives meanwhile.
// The upstream fix ships only in undici 8, which needs a newer Node than wigolo supports.
//
// We buffer every body whole (capped by readCapped), so backpressure saves no memory here. The
// handler below never lets a chunk pause the parser; each chunk still lands in the response
// stream, which queues it until the reader gets to it. `abort()` still reaches the connection.
//
// The handler can arrive in either shape: the controller-based one when the dispatcher is this
// package's (its `compose` converts first), or the legacy `onData` one when the process-wide
// dispatcher is Node's built-in copy. Methods are bound to the original handler, which may keep
// state in private fields.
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
      if (key === 'onData') {
        return (chunk: Buffer) => {
          value.call(target, chunk);
          return true;
        };
      }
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

let installed = false;

/** Wrap the process-wide dispatcher (direct or proxy) that every plain `fetch` uses. */
export function installBodyFlowGlobally(): void {
  if (installed) return;
  setGlobalDispatcher(keepBodiesFlowing(getGlobalDispatcher()));
  installed = true;
}
