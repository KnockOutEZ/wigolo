import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';

const ensureProviderReady = vi.fn().mockResolvedValue(true);
const rerankWarmup = vi.fn().mockResolvedValue(undefined);
const getRerankProvider = vi.fn().mockResolvedValue({
  modelId: 'mock-rerank',
  rerank: vi.fn().mockResolvedValue([]),
  warmup: rerankWarmup,
});

// Eager warmup now primes the embedding provider through the service's lazy
// ensureProviderReady() (D2) rather than reaching into the embed provider
// factory directly.
vi.mock('../../../src/embedding/embed.js', () => ({
  getEmbeddingService: () => ({
    ensureProviderReady,
  }),
}));
vi.mock('../../../src/providers/rerank-provider.js', () => ({
  getRerankProvider,
}));

import {
  maybeEagerWarmup,
  isEagerWarmupEnabled,
  _getWarmupPendingForTest,
  warmEngines,
  isEngineWarmEnabled,
  _getEngineWarmPendingForTest,
} from '../../../src/server/warmup-on-start.js';
import { getEventListeners } from 'node:events';
import { beginShutdown, shutdownSignal, _resetShutdownForTest } from '../../../src/util/shutdown.js';

describe('maybeEagerWarmup', () => {
  const originalEnv = process.env.WIGOLO_EAGER_WARMUP;
  const originalReranker = process.env.WIGOLO_RERANKER;

  beforeEach(() => {
    process.env.WIGOLO_RERANKER = 'onnx';
    resetConfig();
    ensureProviderReady.mockClear().mockResolvedValue(true);
    rerankWarmup.mockClear().mockResolvedValue(undefined);
    getRerankProvider.mockClear();
  });

  afterEach(async () => {
    // Drain any in-flight warmup so it doesn't leak between tests.
    const p = _getWarmupPendingForTest();
    if (p) await p;
    if (originalEnv === undefined) {
      delete process.env.WIGOLO_EAGER_WARMUP;
    } else {
      process.env.WIGOLO_EAGER_WARMUP = originalEnv;
    }
    if (originalReranker === undefined) delete process.env.WIGOLO_RERANKER;
    else process.env.WIGOLO_RERANKER = originalReranker;
    resetConfig();
  });

  it('is a no-op when WIGOLO_EAGER_WARMUP is unset', async () => {
    delete process.env.WIGOLO_EAGER_WARMUP;
    expect(isEagerWarmupEnabled()).toBe(false);

    maybeEagerWarmup();
    // Allow a microtask flush — nothing should have been scheduled.
    await Promise.resolve();
    await Promise.resolve();

    expect(ensureProviderReady).not.toHaveBeenCalled();
    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(_getWarmupPendingForTest()).toBeNull();
  });

  it('warms both providers when WIGOLO_EAGER_WARMUP=1', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    expect(isEagerWarmupEnabled()).toBe(true);

    maybeEagerWarmup();
    const pending = _getWarmupPendingForTest();
    expect(pending).not.toBeNull();
    await pending;

    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(getRerankProvider).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });

  it('returns synchronously before warmup completes', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    let resolveEmbed: (() => void) | null = null;
    ensureProviderReady.mockImplementationOnce(
      () => new Promise<boolean>((res) => { resolveEmbed = () => res(true); }),
    );

    const before = Date.now();
    maybeEagerWarmup();
    const elapsed = Date.now() - before;

    expect(elapsed).toBeLessThan(50);
    expect(_getWarmupPendingForTest()).not.toBeNull();

    // Drain microtasks so the warmEmbed body runs and calls ensureProviderReady.
    while (resolveEmbed === null) {
      await Promise.resolve();
    }
    (resolveEmbed as () => void)();
  });

  it('still attempts rerank when embed warmup throws', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    ensureProviderReady.mockRejectedValueOnce(new Error('embed boom'));

    maybeEagerWarmup();
    await _getWarmupPendingForTest();

    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });

  it('does not throw when rerank warmup throws', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';
    rerankWarmup.mockRejectedValueOnce(new Error('rerank boom'));

    expect(() => maybeEagerWarmup()).not.toThrow();
    await expect(_getWarmupPendingForTest()).resolves.toBeUndefined();
    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });

  it('clears the pending promise after warmup settles', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';

    maybeEagerWarmup();
    const pending = _getWarmupPendingForTest();
    expect(pending).not.toBeNull();
    await pending;

    expect(_getWarmupPendingForTest()).toBeNull();
  });

  it('primes the embedding provider via the service ensureProviderReady path', async () => {
    process.env.WIGOLO_EAGER_WARMUP = '1';

    maybeEagerWarmup();
    await _getWarmupPendingForTest();

    // Eager warmup drives the lazy provider load through the service, not a
    // direct provider-factory warmup — this is the single seam that primes it.
    expect(ensureProviderReady).toHaveBeenCalledTimes(1);
    expect(rerankWarmup).toHaveBeenCalledTimes(1);
  });
});

describe('warmEngines', () => {
  const originalEnv = process.env.WIGOLO_WARM_ENGINES;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('', { status: 200 }),
    );
  });

  afterEach(async () => {
    const p = _getEngineWarmPendingForTest();
    if (p) await p;
    fetchSpy.mockRestore();
    if (originalEnv === undefined) delete process.env.WIGOLO_WARM_ENGINES;
    else process.env.WIGOLO_WARM_ENGINES = originalEnv;
  });

  it('is enabled by default (fixes cold first-query engine coverage)', () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    expect(isEngineWarmEnabled()).toBe(true);
  });

  it('warms every default engine origin, non-blocking', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    const before = Date.now();
    warmEngines();
    expect(Date.now() - before).toBeLessThan(50); // returns synchronously
    const pending = _getEngineWarmPendingForTest();
    expect(pending).not.toBeNull();
    await pending;

    const origins = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(origins).toEqual(
      expect.arrayContaining([
        'https://www.bing.com',
        'https://lite.duckduckgo.com',
        'https://en.wikipedia.org',
      ]),
    );
    // Opt-in engines run only when named, so a server start never contacts them.
    expect(origins.some((o) => /mojeek|marginalia|mwmbl/.test(o))).toBe(false);
  });

  it('is a no-op when WIGOLO_WARM_ENGINES=0', async () => {
    process.env.WIGOLO_WARM_ENGINES = '0';
    expect(isEngineWarmEnabled()).toBe(false);
    warmEngines();
    await Promise.resolve();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(_getEngineWarmPendingForTest()).toBeNull();
  });

  it('never throws even when an origin fetch rejects', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    fetchSpy.mockRejectedValue(new Error('network down'));
    expect(() => warmEngines()).not.toThrow();
    await expect(_getEngineWarmPendingForTest()).resolves.toBeUndefined();
  });

  // WHY: the warm-up is not a tool call, so nothing waits for it at shutdown,
  // but a request still open holds the event loop. Over a slow network a stop
  // right after start sat until the request's own timeout and longer.
  it('a server stop ends warm-up requests still in flight', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    const signals: AbortSignal[] = [];
    fetchSpy.mockImplementation((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init!.signal!;
      signals.push(signal);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    try {
      warmEngines();
      expect(signals).toHaveLength(3);
      expect(signals.some((s) => s.aborted)).toBe(false);
      beginShutdown();
      expect(signals.every((s) => s.aborted)).toBe(true);
      await expect(_getEngineWarmPendingForTest()).resolves.toBeUndefined();
    } finally {
      _resetShutdownForTest();
    }
  });

  // WHY: the shutdown signal lives as long as the process; a warm-up that
  // settled must not leave its listeners on it.
  it('a finished warm-up leaves no listener on the shutdown signal', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    const before = getEventListeners(shutdownSignal(), 'abort').length;
    warmEngines();
    expect(getEventListeners(shutdownSignal(), 'abort').length).toBe(before + 3);
    await _getEngineWarmPendingForTest();
    expect(getEventListeners(shutdownSignal(), 'abort').length).toBe(before);
  });

  it('a server already stopping starts no warm-up request', async () => {
    delete process.env.WIGOLO_WARM_ENGINES;
    beginShutdown();
    try {
      warmEngines();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      _resetShutdownForTest();
    }
  });
});
