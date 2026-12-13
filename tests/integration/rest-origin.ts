import { createServer } from 'node:http';
import { once } from 'node:events';
import { beforeAll, afterAll, vi } from 'vitest';
import { FastembedEmbedProvider } from '../../src/embedding/fastembed-provider.js';
import { BingEngine } from '../../src/search/engines/bing.js';
import { DuckDuckGoEngine } from '../../src/search/engines/duckduckgo.js';

// Keep the REST pipeline real without a browser launch, model download or live search.
export function restOrigin(...heldPaths: string[]) {
  const pending = new Set(heldPaths);
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const server = createServer(async (req, res) => {
    const path = req.url ?? '/';
    if (pending.delete(path)) {
      if (!pending.size) ready.resolve();
      await release.promise;
    }
    const links = path === '/' ? '<a href="/page1">A</a> <a href="/page2">B</a>' : '';
    // Thin HTML is treated as an empty application shell.
    const article = 'A deterministic article served by the local origin for REST integration tests. '.repeat(8);
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<html><head><title>Origin ${path}</title></head><body><h1>Origin</h1><p>${article}</p>${links}</body></html>`);
  });

  let port: number;
  beforeAll(async () => {
    delete process.env.WIGOLO_API_TOKEN;
    delete process.env.WIGOLO_API_TOKEN_FILE;
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    port = (server.address() as { port: number }).port;

    for (const engine of [BingEngine, DuckDuckGoEngine]) {
      vi.spyOn(engine.prototype, 'search').mockResolvedValue([{
        title: 'Origin content', url: `http://127.0.0.1:${port}/articles/origin`, snippet: 'Deterministic origin content',
        relevance_score: 1, engine: engine.name,
      }]);
    }
    vi.spyOn(FastembedEmbedProvider.prototype, 'warmup').mockResolvedValue(undefined);
    vi.spyOn(FastembedEmbedProvider.prototype, 'embed').mockImplementation(async texts =>
      texts.map(() => new Float32Array(384).fill(0.05)),
    );
  });

  afterAll(async () => {
    release.resolve();
    vi.restoreAllMocks();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  return {
    get port() { return port; },
    async whileHeld<T extends { status: number }>(requests: Promise<T>[], check: () => Promise<void>) {
      // If a request fails before reaching the origin, report it instead of waiting forever.
      const early = Promise.race(requests).then(r => {
        throw new Error(`Request ended early: ${r.status}`);
      });
      try {
        await Promise.race([ready.promise, early]);
        await check();
      } finally {
        release.resolve();
        await Promise.allSettled(requests);
      }
      return Promise.all(requests);
    },
  };
}
