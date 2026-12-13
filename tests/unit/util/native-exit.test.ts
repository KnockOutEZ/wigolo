import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createDrainShutdown,
  markNativeSessionCreated,
  _resetNativeSessionForTest,
} from '../../../src/util/native-exit.js';
import {
  isShuttingDown,
  shutdownSignal,
  trackInFlight,
  _resetShutdownForTest,
} from '../../../src/util/shutdown.js';

// The servers stop on SIGINT/SIGTERM through this handler. Once a native
// inference session exists, forcing the process out with process.exit() ends in
// a SIGABRT (exit 134) on macOS; draining the event loop does not. Without a
// session, process.exit() is clean, and draining would let a first-run model
// download hold the stop open for the whole grace period.
describe('createDrainShutdown', () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;
  const savedExitCode = process.exitCode;

  beforeEach(() => {
    vi.useFakeTimers();
    exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    process.exitCode = undefined;
    _resetNativeSessionForTest();
    _resetShutdownForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    exitSpy.mockRestore();
    process.exitCode = savedExitCode;
    _resetNativeSessionForTest();
    _resetShutdownForTest();
  });

  describe('after a native session was created', () => {
    beforeEach(() => markNativeSessionCreated());

    it('releases resources and leaves the exit to the drain, with code 0', async () => {
      const release = vi.fn().mockResolvedValue(undefined);
      await createDrainShutdown(release, 1000)();

      expect(release).toHaveBeenCalledTimes(1);
      expect(process.exitCode).toBe(0);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('forces the exit only after the grace period when the drain cannot finish', async () => {
      await createDrainShutdown(async () => {}, 1000)();

      await vi.advanceTimersByTimeAsync(999);
      expect(exitSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it('reports a failed release as exit code 1 instead of hanging on the signal', async () => {
      await createDrainShutdown(() => Promise.reject(new Error('browser close failed')), 1000)();

      expect(process.exitCode).toBe(1);
      expect(exitSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('when no native session exists', () => {
    it('exits as soon as the release is done, without waiting on the drain', async () => {
      const order: string[] = [];
      exitSpy.mockImplementation(((code?: number) => { order.push(`exit:${code}`); }) as never);
      await createDrainShutdown(async () => { order.push('release'); }, 1000)();

      expect(order).toEqual(['release', 'exit:0']);
    });

    it('still exits 1 when the release failed', async () => {
      await createDrainShutdown(() => Promise.reject(new Error('db close failed')), 1000)();

      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('drains instead when a session is created while the release runs', async () => {
      // A model load already in flight can finish during the shutdown.
      await createDrainShutdown(async () => { markNativeSessionCreated(); }, 1000)();

      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  it('bounds a release that never finishes', async () => {
    void createDrainShutdown(() => new Promise<void>(() => {}), 1000)();

    await vi.advanceTimersByTimeAsync(999);
    expect(exitSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('runs the release once when SIGINT and SIGTERM both arrive', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    const shutdown = createDrainShutdown(release, 1000);
    await Promise.all([shutdown(), shutdown()]);

    expect(release).toHaveBeenCalledTimes(1);
  });
});

// A long call (crawl, research, a slow fetch) still running at stop time must
// not keep sending requests while the release closes the database under it,
// and must not hold the drain open until the forced exit, which aborts.
describe('createDrainShutdown with tool calls in flight', () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;
  const savedExitCode = process.exitCode;

  beforeEach(() => {
    vi.useFakeTimers();
    exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    _resetNativeSessionForTest();
    _resetShutdownForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    exitSpy.mockRestore();
    process.exitCode = savedExitCode;
    _resetNativeSessionForTest();
    _resetShutdownForTest();
  });

  /** A call that runs until the shutdown signal cancels it. */
  function cancellableCall(order: string[]): Promise<void> {
    return trackInFlight(new Promise<void>((resolve) => {
      shutdownSignal().addEventListener('abort', () => {
        order.push('call cancelled');
        resolve();
      }, { once: true });
    }));
  }

  it('cancels the calls in flight and lets them settle before the release closes anything', async () => {
    markNativeSessionCreated();
    const order: string[] = [];
    void cancellableCall(order);

    await createDrainShutdown(async () => { order.push('release'); }, 10_000)();

    expect(order).toEqual(['call cancelled', 'release']);
    expect(isShuttingDown()).toBe(true);
  });

  it('stops waiting for a call that ignores the cancel, well inside the grace period', async () => {
    markNativeSessionCreated();
    void trackInFlight(new Promise<void>(() => {}));
    const release = vi.fn().mockResolvedValue(undefined);

    void createDrainShutdown(release, 10_000)();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(release).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('without a native session, cancels the calls but exits at once rather than wait on them', async () => {
    void trackInFlight(new Promise<void>(() => {}));
    const order: string[] = [];
    exitSpy.mockImplementation(((code?: number) => { order.push(`exit:${code}`); }) as never);

    await createDrainShutdown(async () => { order.push('release'); }, 10_000)();

    expect(isShuttingDown()).toBe(true);
    expect(order).toEqual(['release', 'exit:0']);
  });
});

describe('createDrainShutdown grace timer', () => {
  // A referenced timer would keep a clean process alive for the whole grace
  // period and then force the very exit the drain exists to avoid.
  it('does not itself hold the event loop open', async () => {
    const timers: NodeJS.Timeout[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      const t = realSetTimeout(fn, ms);
      timers.push(t);
      return t;
    }) as typeof setTimeout);
    const savedExitCode = process.exitCode;
    markNativeSessionCreated();
    try {
      await createDrainShutdown(async () => {}, 60_000)();
      expect(timers).toHaveLength(1);
      expect(timers[0].hasRef()).toBe(false);
    } finally {
      timers.forEach((t) => clearTimeout(t));
      timeoutSpy.mockRestore();
      process.exitCode = savedExitCode;
      _resetNativeSessionForTest();
    }
  });
});
