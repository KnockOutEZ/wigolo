import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConfig } from '../../../src/config.js';
import { installBodyFlowGlobally } from '../../../src/fetch/body-flow.js';
import { isResponseTooLarge } from '../../../src/fetch/read-capped.js';
import { _setTlsBackendForTests } from '../../../src/fetch/tls-tier.js';
import {
  ENGINE_MAX_RESPONSE_BYTES,
  EngineSession,
  _resetEngineTransports,
} from '../../../src/fetch/tls-session.js';
import { MojeekEngine, _resetMojeekSessionForTests } from '../../../src/search/engines/mojeek.js';

// The real native module, when this platform has it. Same probe as the other native tests.
async function nativeInstalled(): Promise<boolean> {
  try {
    await import('wreq-js');
    return true;
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : String(err);
    if (code === 'ERR_MODULE_NOT_FOUND' || /Failed to load native module|Unsupported platform/.test(message)) {
      return false;
    }
    throw err;
  }
}
const native = await nativeInstalled();

const CHUNK = Buffer.alloc(64 * 1024, 'a');

// A realistic results page well under the cap: markup, multi-byte text and a
// leading byte-order mark, which a plain text read strips.
function resultsPage(): string {
  const items: string[] = [];
  for (let i = 0; items.join('').length < 600_000; i++) {
    items.push(`<li class="result"><h2><a href="https://example.org/${i}">Résultat ${i} — 検索</a></h2><p class="s">Snippet ${i} ✓</p></li>`);
  }
  return `<!doctype html><html><body><ul class="results-standard">${items.join('')}</ul></body></html>`;
}
const PAGE = resultsPage();
// About 32 MB once decoded, a few dozen KB on the wire.
const GZIP_BOMB = gzipSync(Buffer.alloc(32 * 1024 * 1024, 'a'));

let server: Server;
let base: string;
/** Body bytes the server wrote per path, so a test can bound what was pulled. */
const written = new Map<string, number>();

function streamForever(path: string, res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/html' });
  written.set(path, 0);
  const pump = () => {
    while (!res.destroyed) {
      written.set(path, (written.get(path) ?? 0) + CHUNK.length);
      if (!res.write(CHUNK)) {
        res.once('drain', pump);
        return;
      }
    }
  };
  res.on('close', () => res.removeAllListeners('drain'));
  pump();
}

beforeAll(async () => {
  // Production installs this at startup; it turns off backpressure for plain
  // requests, which is the case where an unread body piles up in memory.
  installBodyFlowGlobally();
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/endless' || path === '/warm-endless') return streamForever(path, res);
    if (path === '/bomb') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip', 'content-length': GZIP_BOMB.length });
      return void res.end(GZIP_BOMB);
    }
    if (path === '/declared') {
      // Declares a body over the cap, then sends only a little of it.
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': ENGINE_MAX_RESPONSE_BYTES + 1 });
      written.set(path, CHUNK.length);
      return void res.write(CHUNK);
    }
    if (path === '/page') {
      const body = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(PAGE, 'utf8')]);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length });
      return void res.end(body);
    }
    res.end('home');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'wigolo-session-cap-'));
  vi.stubEnv('WIGOLO_DATA_DIR', dataDir);
  vi.stubEnv('FETCH_TIMEOUT_MS', '10000');
  resetConfig();
  _resetEngineTransports();
  written.clear();
});

afterEach(() => {
  _setTlsBackendForTests(null);
  vi.unstubAllEnvs();
  resetConfig();
  rmSync(dataDir, { recursive: true, force: true });
});

/** A tier with no session support, so every request takes the plain fallback. */
function plainOnly(): void {
  _setTlsBackendForTests({ fetch: vi.fn() });
}

async function expectTooLarge(p: Promise<unknown>): Promise<void> {
  const err = await p.then(() => undefined, (e: unknown) => e);
  expect(isResponseTooLarge(err), `expected a size error, got ${String(err)}`).toBe(true);
}

describe('engine session body cap, plain fallback', () => {
  it('fails an endless body with a size error long before the timeout, having pulled about the cap', async () => {
    // WHY: an engine (or anything posing as one) that streams without end used
    // to be read until the 10 s timeout. On a fast link that is hundreds of MB
    // held in memory, per engine, per query. The cap ends it at a results page's
    // worth of bytes.
    plainOnly();
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    const t0 = Date.now();
    await expectTooLarge(s.fetch(`${base}/endless`));
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(written.get('/endless')).toBeLessThan(4 * ENGINE_MAX_RESPONSE_BYTES);
  });

  it('counts decoded bytes, so a small compressed body that inflates past the cap fails too', async () => {
    // WHY: 32 KB on the wire can decode to 32 MB. Bounding wire bytes alone
    // would let it through and hold the whole decoded text in memory.
    plainOnly();
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    await expectTooLarge(s.fetch(`${base}/bomb`));
  });

  it('refuses a declared length over the cap without reading the body', async () => {
    plainOnly();
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    await expectTooLarge(s.fetch(`${base}/declared`));
  });

  it('reads a normal results page in full, the same text a plain read gives', async () => {
    // WHY: the cap must sit well above any real results page, and the capped
    // read must decode exactly as before: UTF-8, byte-order mark dropped.
    plainOnly();
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    const r = await s.fetch(`${base}/page`);
    expect(r.transport).toBe('plain');
    expect(r.status).toBe(200);
    expect(r.text).toBe(PAGE);
    expect(r.text).toBe(await (await fetch(`${base}/page`)).text());
  });
});

describe('engine session body cap, session path (test backend)', () => {
  /** A session whose responses stream `size` bytes, or without end, counting what was pulled. */
  function streamingBackend(bodyFor: (url: string) => { size: number } | { text: string }) {
    const pulled = new Map<string, number>();
    const closed: number[] = [];
    let n = 0;
    const createSession = vi.fn(async () => {
      const no = ++n;
      return {
        fetch: async (url: string) => {
          const spec = bodyFor(url);
          let sent = 0;
          const body =
            'text' in spec
              ? new Response(spec.text).body
              : new ReadableStream<Uint8Array>({
                  pull(controller) {
                    if (sent >= spec.size) return controller.close();
                    sent += CHUNK.length;
                    pulled.set(url, sent);
                    controller.enqueue(new Uint8Array(CHUNK));
                  },
                });
          return { status: 200, url, headers: { entries: () => [] as Iterable<[string, string]> }, body };
        },
        close: async () => { closed.push(no); },
      };
    });
    return { backend: { fetch: vi.fn(), createSession }, pulled, closed };
  }

  it('fails an endless session body with a size error and stops pulling at the cap', async () => {
    const b = streamingBackend(() => ({ size: Infinity }));
    _setTlsBackendForTests(b.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    await expectTooLarge(s.fetch('https://engine.test/search?q=x'));
    expect(b.pulled.get('https://engine.test/search?q=x')).toBeLessThanOrEqual(ENGINE_MAX_RESPONSE_BYTES + 2 * CHUNK.length);
  });

  it('reads a session body just under the cap in full', async () => {
    const size = ENGINE_MAX_RESPONSE_BYTES - CHUNK.length;
    const b = streamingBackend(() => ({ size }));
    _setTlsBackendForTests(b.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    const r = await s.fetch('https://engine.test/search?q=x');
    expect(r.transport).toBe('session');
    expect(r.text.length).toBe(size);
  });

  it('caps the warm-up visit too, failing that mint and closing its session', async () => {
    // WHY: the warm-up is a session request like any other. Its body is only
    // drained, so an endless one must not be read to the end either.
    const b = streamingBackend((url) => (url.endsWith('/warm') ? { size: Infinity } : { text: 'results' }));
    _setTlsBackendForTests(b.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: 'https://engine.test/warm' });
    await expectTooLarge(s.fetch('https://engine.test/search?q=x'));
    expect(b.pulled.get('https://engine.test/warm')).toBeLessThanOrEqual(ENGINE_MAX_RESPONSE_BYTES + 2 * CHUNK.length);
    expect(b.closed).toEqual([1]);
  });

  it('an engine reports an over-cap results page as an engine error', async () => {
    // WHY: the engine pool records a thrown error as that engine failing, so an
    // over-cap page shows up in engine telemetry instead of as empty results.
    const b = streamingBackend(() => ({ size: Infinity }));
    _setTlsBackendForTests(b.backend);
    await _resetMojeekSessionForTests();
    try {
      await expectTooLarge(new MojeekEngine().search('react hooks'));
    } finally {
      await _resetMojeekSessionForTests();
    }
  });
});

describe('engine session body cap, native session', () => {
  it.runIf(native)('fails an endless body through the native session with a size error', async () => {
    _setTlsBackendForTests(null);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    try {
      const t0 = Date.now();
      await expectTooLarge(s.fetch(`${base}/endless`));
      expect(Date.now() - t0).toBeLessThan(5_000);
      expect(written.get('/endless')).toBeLessThan(4 * ENGINE_MAX_RESPONSE_BYTES);
    } finally {
      await s.discard();
    }
  }, 20_000);

  it.runIf(native)('reads a normal results page through the native session in full', async () => {
    _setTlsBackendForTests(null);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    try {
      const r = await s.fetch(`${base}/page`);
      expect(r.transport).toBe('session');
      expect(r.text).toBe(PAGE);
    } finally {
      await s.discard();
    }
  }, 20_000);
});
