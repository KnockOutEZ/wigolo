import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Dispatcher } from 'undici';
import { keepBodiesFlowing } from '../../../src/fetch/body-flow.js';

const SRC = join(__dirname, '../../../src');

// A server that sends a gzip, `Connection: close` response and closes its side at once. While
// the body is being decompressed the response stream pushes back, the HTTP/1 parser pauses,
// and the peer's FIN then reaches undici 7's `assert(!this.paused)` in a socket 'end' handler:
// an uncaught throw that ends the whole process (#820). The child process stands in for the
// MCP server, so the assertion is "the process survives and every body arrives in full".
function runClient(
  clientCode: string,
  primeFirst = false,
  env: Record<string, string> = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const script = `
    import { createServer } from 'node:net';
    import { gzipSync } from 'node:zlib';
    import { randomBytes } from 'node:crypto';
    import { pathToFileURL } from 'node:url';
    const src = ${JSON.stringify(pathToFileURL(SRC).href)};
    const raw = Buffer.from(randomBytes(512 * 1024).toString('hex'));
    const gz = gzipSync(raw);
    const server = createServer((sock) => {
      sock.on('error', () => {}); // a client that hits the size cap cuts the socket mid-write
      sock.once('data', () => {
        sock.write('HTTP/1.1 200 OK\\r\\nContent-Type: text/html\\r\\nContent-Encoding: gzip\\r\\n'
          + 'Content-Length: ' + gz.length + '\\r\\nConnection: close\\r\\n\\r\\n');
        sock.end(gz);
      });
    });
    server.listen(0, '127.0.0.1', async () => {
      const port = server.address().port;
      const one = async () => {
        ${clientCode}
      };
      if (${primeFirst}) await one();
      const lengths = await Promise.all(Array.from({ length: 20 }, one));
      process.stdout.write(JSON.stringify({ expected: raw.length, lengths }));
      server.close();
    });
  `;
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += String(d)));
    p.stderr.on('data', (d) => (stderr += String(d)));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function expectSurvivedWithFullBodies(r: { code: number | null; stdout: string; stderr: string }): void {
  expect(r.stderr).not.toContain('assert(!this.paused)');
  expect(r.code, r.stderr.slice(-2000)).toBe(0);
  const { expected, lengths } = JSON.parse(r.stdout) as { expected: number; lengths: number[] };
  expect(lengths).toEqual(lengths.map(() => expected));
}

describe('response bodies keep flowing when the peer closes the connection', () => {
  it('survives through the HTTP client (pinned per-host connection)', async () => {
    // `localhost` is a hostname, so httpFetch dials it through its own pinned dispatcher,
    // which is the path the Windows crash came from.
    const r = await runClient(`
      const { httpFetch } = await import(src + '/fetch/http-client.ts');
      const res = await httpFetch('http://localhost:' + port + '/', { allowPrivate: true });
      return res.html.length;
    `);
    expectSurvivedWithFullBodies(r);
  }, 60_000);

  it('survives through the global fetch once the startup dispatcher is installed', async () => {
    // Search engines and every other plain `fetch` use the process-wide dispatcher.
    const r = await runClient(`
      const { installBodyFlowGlobally } = await import(src + '/fetch/body-flow.ts');
      installBodyFlowGlobally();
      const res = await fetch('http://127.0.0.1:' + port + '/');
      return (await res.text()).length;
    `);
    expectSurvivedWithFullBodies(r);
  }, 60_000);

  it('works when the process-wide dispatcher is the one built into Node', async () => {
    // On a fresh install a plain `fetch` can run before this package loads; Node then owns the
    // process-wide dispatcher. The install replaces it rather than wrapping Node's copy, whose
    // `compose` would hand over a handler shape the wrapper does not take.
    const r = await runClient(`
      if (!globalThis.__primed) {
        globalThis.__primed = true;
        await fetch('http://127.0.0.1:1/').catch(() => {});
        const { installBodyFlowGlobally } = await import(src + '/fetch/body-flow.ts');
        installBodyFlowGlobally();
      }
      const res = await fetch('http://127.0.0.1:' + port + '/');
      return (await res.text()).length;
    `, true);
    expectSurvivedWithFullBodies(r);
  }, 60_000);
});

const CAP = 2 * 1024 * 1024;
// Kernel socket buffers plus one gzip member the server had in flight. Bodies that stop at the
// cap stay well under this; the unbounded case reads the whole 128 MB.
const SENT_BOUND = CAP + 16 * 1024 * 1024;

// A chunked gzip body far over the cap, fetched 8 at a time. With backpressure off, nothing
// slows the socket while decompression lags, so a cap that counts decoded bytes fires only after
// the compressed bytes have queued in memory. The server counts what each connection took off
// the wire, which is what the client had to hold.
function runOverCap(clientCode: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const script = `
    import { createServer } from 'node:http';
    import { gzipSync } from 'node:zlib';
    import { randomBytes } from 'node:crypto';
    import { pathToFileURL } from 'node:url';
    const src = ${JSON.stringify(pathToFileURL(SRC).href)};
    // Random bytes barely compress, so the wire size tracks the decoded size.
    const member = gzipSync(randomBytes(1024 * 1024), { level: 1 });
    const LIMIT = 128 * 1024 * 1024;
    const sent = [];
    const server = createServer((req, res) => {
      let n = 0;
      let closed = false;
      res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' });
      res.on('close', () => { closed = true; sent.push(n); });
      const pump = () => {
        while (!closed && n < LIMIT) {
          n += member.length;
          if (!res.write(member)) { res.once('drain', pump); return; }
        }
        if (!closed) res.end();
      };
      pump();
    });
    server.listen(0, '127.0.0.1', async () => {
      const port = server.address().port;
      const one = async () => {
        try {
          ${clientCode}
          return 'ok';
        } catch (err) {
          return err.code ?? err.message;
        }
      };
      const errors = await Promise.all(Array.from({ length: 8 }, one));
      await new Promise((r) => setTimeout(r, 200));
      process.stdout.write(JSON.stringify({ errors, sent }));
      server.close();
      process.exit(0);
    });
  `;
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, WIGOLO_MAX_RESPONSE_BYTES: String(CAP) },
    });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += String(d)));
    p.stderr.on('data', (d) => (stderr += String(d)));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function expectStoppedAtCap(r: { code: number | null; stdout: string; stderr: string }): void {
  expect(r.code, r.stderr.slice(-2000)).toBe(0);
  const { errors, sent } = JSON.parse(r.stdout) as { errors: string[]; sent: number[] };
  // Callers see the same over-cap error as before the body-flow change.
  expect(errors).toEqual(errors.map(() => 'response_too_large'));
  expect(sent).toHaveLength(8);
  for (const n of sent) expect(n).toBeLessThan(SENT_BOUND);
}

describe('the response cap bounds what a compressed body can queue', () => {
  it('through the HTTP client (pinned per-host connection)', async () => {
    const r = await runOverCap(`
      const { httpFetch } = await import(src + '/fetch/http-client.ts');
      await httpFetch('http://localhost:' + port + '/', { allowPrivate: true });
    `);
    expectStoppedAtCap(r);
  }, 120_000);

  it('through the global fetch (IP-literal and proxy hops, search engines)', async () => {
    const r = await runOverCap(`
      if (!globalThis.__installed) {
        globalThis.__installed = true;
        const { installBodyFlowGlobally } = await import(src + '/fetch/body-flow.ts');
        installBodyFlowGlobally();
      }
      const { readCapped } = await import(src + '/fetch/read-capped.ts');
      const res = await fetch('http://127.0.0.1:' + port + '/');
      await readCapped(res, ${CAP});
    `);
    expectStoppedAtCap(r);
  }, 120_000);

  it('lets a model download inside withDownloadLimit pass the response cap', async () => {
    // The embedding and reranker models (66-133 MB files) download through the global fetch.
    const r = await runClient(`
      if (!globalThis.__installed) {
        globalThis.__installed = true;
        const { installBodyFlowGlobally } = await import(src + '/fetch/body-flow.ts');
        installBodyFlowGlobally();
      }
      const { withDownloadLimit } = await import(src + '/fetch/body-flow.ts');
      const capped = await fetch('http://127.0.0.1:' + port + '/').then((r) => r.text()).then(
        () => 'read', (err) => err.cause?.code);
      if (capped !== 'UND_ERR_RES_EXCEEDED_MAX_SIZE') throw new Error('outside the scope: ' + capped);
      return withDownloadLimit(async () => (await (await fetch('http://127.0.0.1:' + port + '/')).text()).length);
    `, false, { WIGOLO_MAX_RESPONSE_BYTES: String(64 * 1024) });
    expectSurvivedWithFullBodies(r);
  }, 60_000);
});

describe('keepBodiesFlowing', () => {
  it('hides pause() from the response stream but passes every chunk and abort through', () => {
    let seen: Dispatcher.DispatchHandler | undefined;
    const fake = {
      compose(interceptor: Dispatcher.DispatcherComposeInterceptor) {
        return { dispatch: interceptor((_opts, handler) => { seen = handler; return true; }) };
      },
    } as unknown as Dispatcher;

    const calls: string[] = [];
    const controller: Dispatcher.DispatchController = {
      aborted: false,
      paused: false,
      reason: null,
      abort: () => calls.push('abort'),
      pause: () => calls.push('pause'),
      resume: () => calls.push('resume'),
    };
    const chunks: string[] = [];
    // The response stream's reaction to a full buffer: ask the parser to pause.
    const inner: Dispatcher.DispatchHandler = {
      onResponseData: (c, chunk) => {
        chunks.push(String(chunk));
        c.pause();
        if (chunks.length === 2) c.abort(new Error('cap'));
      },
    };
    keepBodiesFlowing(fake).dispatch({ origin: 'http://x', path: '/', method: 'GET' }, inner);

    seen!.onResponseData!(controller, Buffer.from('a'));
    seen!.onResponseData!(controller, Buffer.from('b'));
    expect(chunks).toEqual(['a', 'b']);
    // A paused parser is what the peer's close trips over; an abort (size cap, timeout) must
    // still reach the connection.
    expect(calls).toEqual(['abort']);
  });
});
