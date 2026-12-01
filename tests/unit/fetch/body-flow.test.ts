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
function runClient(clientCode: string, primeFirst = false): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const script = `
    import { createServer } from 'node:net';
    import { gzipSync } from 'node:zlib';
    import { randomBytes } from 'node:crypto';
    import { pathToFileURL } from 'node:url';
    const src = ${JSON.stringify(pathToFileURL(SRC).href)};
    const raw = Buffer.from(randomBytes(512 * 1024).toString('hex'));
    const gz = gzipSync(raw);
    const server = createServer((sock) => {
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
    // process-wide dispatcher, and its `compose` hands over the legacy handler shape.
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

  it('accepts the legacy handler shape and still never pauses', () => {
    let seen: Dispatcher.DispatchHandler | undefined;
    const fake = {
      compose(interceptor: Dispatcher.DispatcherComposeInterceptor) {
        return { dispatch: interceptor((_opts, handler) => { seen = handler; return true; }) };
      },
    } as unknown as Dispatcher;

    // Like fetch's handler: state set in one callback is read in the next.
    const inner = {
      body: [] as string[],
      onHeaders() { this.body = []; return true; },
      onData(chunk: Buffer) { this.body.push(String(chunk)); return false; },
      onError() {},
    };
    keepBodiesFlowing(fake).dispatch(
      { origin: 'http://x', path: '/', method: 'GET' },
      inner as unknown as Dispatcher.DispatchHandler,
    );

    const legacy = seen as unknown as { onHeaders(): boolean; onData(c: Buffer): boolean; onError: unknown };
    expect(typeof legacy.onError).toBe('function');
    legacy.onHeaders();
    expect(legacy.onData(Buffer.from('a'))).toBe(true);
    expect(inner.body).toEqual(['a']);
  });
});
