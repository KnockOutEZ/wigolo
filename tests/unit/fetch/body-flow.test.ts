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
      sock.once('data', (request) => {
        sock.write('HTTP/1.1 200 OK\\r\\nContent-Type: text/html\\r\\nContent-Encoding: gzip\\r\\n'
          + 'Content-Length: ' + gz.length + '\\r\\nConnection: close\\r\\n\\r\\n');
        // Leave the capped probe open so the client's abort always precedes the peer's FIN.
        if (request.toString().startsWith('GET /capped ')) sock.write(gz.subarray(0, 128 * 1024));
        else sock.end(gz);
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

// Each case sets its own proxy (or none) in the child. A proxy from the parent's environment
// would win over `ALL_PROXY`, and USE_PROXY=false keeps a persisted PROXY_URL out of it too.
function envWithoutProxy(): NodeJS.ProcessEnv {
  const env = { ...process.env, USE_PROXY: 'false' };
  for (const key of Object.keys(env)) {
    if (/^(https?|all|no)_proxy$|^proxy_url$/i.test(key)) delete env[key];
  }
  return env;
}

const CAP = 2 * 1024 * 1024;
// Kernel socket buffers plus one gzip member the server had in flight. Bodies that stop at the
// cap stay well under this; the unbounded case reads the whole 128 MB.
const SENT_BOUND = CAP + 16 * 1024 * 1024;

// A chunked gzip body far over the cap, fetched 8 at a time. With backpressure off, nothing
// slows the socket while decompression lags, so a cap that counts decoded bytes fires only after
// the compressed bytes have queued in memory. The server counts what each connection took off
// the wire, which is what the client had to hold.
function runOverCap(
  clientCode: string,
  proxy: 'none' | 'http' | 'socks5' = 'none',
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const script = `
    import { createServer } from 'node:http';
    import { createServer as createTcpServer, connect } from 'node:net';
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
    // A minimal SOCKS5 proxy (no auth, CONNECT only) that sends every tunnel to the server above,
    // whatever host the client asked for.
    const socks = createTcpServer((client) => {
      client.on('error', () => {});
      let buf = Buffer.alloc(0);
      let stage = 'greeting';
      const onData = (d) => {
        buf = Buffer.concat([buf, d]);
        if (stage === 'greeting' && buf.length >= 2 && buf.length >= 2 + buf[1]) {
          buf = buf.subarray(2 + buf[1]);
          client.write(Buffer.from([5, 0]));
          stage = 'request';
        }
        if (stage !== 'request' || buf.length < 5) return;
        const atyp = buf[3];
        const len = atyp === 1 ? 10 : atyp === 4 ? 22 : 7 + buf[4];
        if (buf.length < len) return;
        stage = 'tunnel';
        client.off('data', onData);
        const upstream = connect(server.address().port, '127.0.0.1', () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          upstream.pipe(client);
          client.pipe(upstream);
        });
        upstream.on('error', () => client.destroy());
        client.on('close', () => upstream.destroy());
      };
      client.on('data', onData);
    });
    await new Promise((r) => socks.listen(0, '127.0.0.1', r));
    // A CONNECT proxy, likewise sending every tunnel to the server above.
    const httpProxy = createServer();
    httpProxy.on('connect', (_req, client) => {
      client.on('error', () => {});
      const upstream = connect(server.address().port, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n');
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    });
    await new Promise((r) => httpProxy.listen(0, '127.0.0.1', r));
    const proxy = ${JSON.stringify(proxy)};
    if (proxy === 'socks5') process.env.ALL_PROXY = 'socks5://127.0.0.1:' + socks.address().port;
    if (proxy === 'http') process.env.ALL_PROXY = 'http://127.0.0.1:' + httpProxy.address().port;
    server.listen(0, '127.0.0.1', async () => {
      const port = server.address().port;
      // Through the proxy the target name is never resolved locally; loopback would go direct.
      const host = proxy !== 'none' ? 'over-cap.wigolo-test.invalid:' + port : 'localhost:' + port;
      const ipHost = proxy !== 'none' ? host : '127.0.0.1:' + port;
      const one = async () => {
        try {
          ${clientCode}
          return 'ok';
        } catch (err) {
          return err.code ?? err.message;
        }
      };
      // What main() does at startup, before any command runs.
      const { installProxyDispatcher } = await import(src + '/fetch/proxy-dispatcher.ts');
      const { installBodyFlowGlobally } = await import(src + '/fetch/body-flow.ts');
      installProxyDispatcher();
      installBodyFlowGlobally();
      const errors = await Promise.all(Array.from({ length: 8 }, one));
      await new Promise((r) => setTimeout(r, 200));
      process.stdout.write(JSON.stringify({ errors, sent }));
      process.exit(0);
    });
  `;
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...envWithoutProxy(), WIGOLO_MAX_RESPONSE_BYTES: String(CAP) },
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

const HTTP_FETCH = `
  const { httpFetch } = await import(src + '/fetch/http-client.ts');
  await httpFetch('http://' + host + '/', { allowPrivate: true });
`;

const GLOBAL_FETCH = `
  const { readCapped } = await import(src + '/fetch/read-capped.ts');
  const res = await fetch('http://' + ipHost + '/');
  await readCapped(res, ${CAP});
`;

describe('the response cap bounds what a compressed body can queue', () => {
  it('through the HTTP client (pinned per-host connection)', async () => {
    const r = await runOverCap(HTTP_FETCH);
    expectStoppedAtCap(r);
  }, 120_000);

  it('through the global fetch (IP-literal and proxy hops, search engines)', async () => {
    const r = await runOverCap(GLOBAL_FETCH);
    expectStoppedAtCap(r);
  }, 120_000);

  it('through an HTTP proxy, with httpFetch', async () => {
    const r = await runOverCap(HTTP_FETCH, 'http');
    expectStoppedAtCap(r);
  }, 120_000);

  it('through an HTTP proxy, with the global fetch', async () => {
    const r = await runOverCap(GLOBAL_FETCH, 'http');
    expectStoppedAtCap(r);
  }, 120_000);

  it('through a SOCKS5 proxy, with httpFetch', async () => {
    // The SOCKS proxy agent builds its own per-origin pools, which take none of the options the
    // agent was built with. The cap has to hold there too.
    const r = await runOverCap(HTTP_FETCH, 'socks5');
    expectStoppedAtCap(r);
  }, 120_000);

  it('through a SOCKS5 proxy, with the global fetch', async () => {
    const r = await runOverCap(GLOBAL_FETCH, 'socks5');
    expectStoppedAtCap(r);
  }, 120_000);

  it('ends an over-cap body nobody is reading without taking the process down', async () => {
    // The cap fires from the socket, whatever the consumer is doing: a response never read, a
    // reader that took one chunk and went idle with the lock held, and a full read. The abort
    // must reach each of them as a stream error, never as an uncaught throw, and the unread
    // bodies must stop at the cap on the wire too.
    const r = await runOverCap(`
      const n = (globalThis.__n = (globalThis.__n ?? 0) + 1) % 3;
      const res = await fetch('http://' + ipHost + '/');
      if (n === 0) return 'unread';
      if (n === 1) {
        const reader = res.body.getReader();
        await reader.read().catch(() => {});
        await new Promise((r) => setTimeout(r, 1000));
        return 'held';
      }
      await res.text().catch((err) => { throw err.cause; });
    `, 'socks5');
    expect(r.stderr).not.toContain('terminated');
    expect(r.code, r.stderr.slice(-2000)).toBe(0);
    const { errors, sent } = JSON.parse(r.stdout) as { errors: string[]; sent: number[] };
    const fullRead = 'UND_ERR_RES_EXCEEDED_MAX_SIZE';
    expect(errors).toEqual(['held', fullRead, 'unread', 'held', fullRead, 'unread', 'held', fullRead]);
    expect(sent).toHaveLength(8);
    for (const n of sent) expect(n).toBeLessThan(SENT_BOUND);
  }, 120_000);

  it('ends a response whose headers and over-cap body arrive in one read', async () => {
    // The whole response, `Connection: close` included, sits in one socket read, so the cap
    // fires in the same parser pass that delivered the headers, before fetch has its body
    // stream. Raised there, the error left every request hanging (Node 22.14) or crashed the
    // process with #820's assertion (Node 22.23).
    const script = `
      import { createServer } from 'node:net';
      import { pathToFileURL } from 'node:url';
      const src = ${JSON.stringify(pathToFileURL(SRC).href)};
      setTimeout(() => { process.stdout.write('HUNG'); process.exit(3); }, 20_000).unref();
      const body = Buffer.alloc(4096, 'x');
      const server = createServer((sock) => {
        sock.on('error', () => {});
        sock.once('data', () => sock.end(Buffer.concat([
          Buffer.from('HTTP/1.1 200 OK\\r\\nContent-Length: 4096\\r\\nConnection: close\\r\\n\\r\\n'), body])));
      });
      server.listen(0, '127.0.0.1', async () => {
        const port = server.address().port;
        const { installBodyFlowGlobally } = await import(src + '/fetch/body-flow.ts');
        installBodyFlowGlobally();
        const { readCapped } = await import(src + '/fetch/read-capped.ts');
        const { httpFetch } = await import(src + '/fetch/http-client.ts');
        const code = (err) => err.code ?? err.message;
        const viaFetch = Array.from({ length: 10 }, () =>
          fetch('http://127.0.0.1:' + port + '/').then((r) => readCapped(r, 1024)).then(() => 'ok', code));
        const viaHttpFetch = Array.from({ length: 10 }, () =>
          httpFetch('http://localhost:' + port + '/', { allowPrivate: true }).then(() => 'ok', code));
        process.stdout.write(JSON.stringify(await Promise.all([...viaFetch, ...viaHttpFetch])));
        process.exit(0);
      });
    `;
    const r = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const p = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, WIGOLO_MAX_RESPONSE_BYTES: '1024' },
      });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', (d) => (stdout += String(d)));
      p.stderr.on('data', (d) => (stderr += String(d)));
      p.on('error', reject);
      p.on('close', (code) => resolve({ code, stdout, stderr }));
    });
    expect(r.stderr).not.toContain('ERR_ASSERTION');
    expect(r.stdout).not.toBe('HUNG');
    expect(r.code, r.stderr.slice(-2000)).toBe(0);
    const results = JSON.parse(r.stdout) as string[];
    expect(results).toEqual(results.map(() => 'response_too_large'));
  }, 60_000);

  it('lets a model download inside withDownloadLimit pass the response cap', async () => {
    // The embedding and reranker models (66-133 MB files) download through the global fetch.
    const r = await runClient(`
      // Every concurrent request must wait for installation before it can start fetching.
      const { installBodyFlowGlobally, withDownloadLimit } = await import(src + '/fetch/body-flow.ts');
      installBodyFlowGlobally();
      const capped = await fetch('http://127.0.0.1:' + port + '/capped').then((r) => r.text()).then(
        () => 'read', (err) => err.cause?.code);
      if (capped !== 'UND_ERR_RES_EXCEEDED_MAX_SIZE') throw new Error('outside the scope: ' + capped);
      return withDownloadLimit(async () => (await (await fetch('http://127.0.0.1:' + port + '/')).text()).length);
    `, false, { WIGOLO_MAX_RESPONSE_BYTES: String(64 * 1024) });
    expectSurvivedWithFullBodies(r);
  }, 60_000);
});

describe('keepBodiesFlowing', () => {
  function capture(): { fake: Dispatcher; handler: () => Dispatcher.DispatchHandler } {
    let seen: Dispatcher.DispatchHandler | undefined;
    const fake = {
      compose(interceptor: Dispatcher.DispatcherComposeInterceptor) {
        return { dispatch: interceptor((_opts, handler) => { seen = handler; return true; }) };
      },
    } as unknown as Dispatcher;
    return { fake, handler: () => seen! };
  }

  function fakeController(calls: unknown[]): Dispatcher.DispatchController {
    return {
      aborted: false,
      paused: false,
      reason: null,
      abort: (reason) => calls.push(reason instanceof Error ? (reason as Error & { code?: string }).code ?? reason.message : 'abort'),
      pause: () => calls.push('pause'),
      resume: () => calls.push('resume'),
    };
  }

  const req = { origin: 'http://x', path: '/', method: 'GET' } as const;

  it('hides pause() from the response stream but passes every chunk and abort through', () => {
    const { fake, handler } = capture();
    const calls: unknown[] = [];
    const controller = fakeController(calls);
    const chunks: string[] = [];
    // The response stream's reaction to a full buffer: ask the parser to pause.
    const inner: Dispatcher.DispatchHandler = {
      onResponseData: (c, chunk) => {
        chunks.push(String(chunk));
        c.pause();
        if (chunks.length === 2) c.abort(new Error('cap'));
      },
    };
    keepBodiesFlowing(fake, -1).dispatch(req, inner);

    handler().onResponseData!(controller, Buffer.from('a'));
    handler().onResponseData!(controller, Buffer.from('b'));
    expect(chunks).toEqual(['a', 'b']);
    // A paused parser is what the peer's close trips over; an abort (size cap, timeout) must
    // still reach the connection.
    expect(calls).toEqual(['cap']);
  });

  const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const codeOf = (err: unknown): unknown => (err as { code?: string }).code;

  it('passes a response of exactly the bound and ends the next byte with the wire-cap error', async () => {
    const { fake, handler } = capture();
    const calls: unknown[] = [];
    const controller = fakeController(calls);
    const chunks: string[] = [];
    const errorsSeen: unknown[] = [];
    let ended = false;
    keepBodiesFlowing(fake, 4).dispatch(req, {
      onResponseData: (_c, chunk) => { chunks.push(String(chunk)); },
      onResponseEnd: () => { ended = true; },
      onResponseError: (_c, err) => { errorsSeen.push(codeOf(err)); },
    });

    handler().onResponseData!(controller, Buffer.from('ab'));
    handler().onResponseData!(controller, Buffer.from('cd'));
    expect(chunks).toEqual(['ab', 'cd']);

    handler().onResponseData!(controller, Buffer.from('e'));
    // The over-cap chunk and anything the parser still hands over are dropped, not queued, and
    // a completion the parser reaches in the same read must not report a cut body as whole.
    handler().onResponseData!(controller, Buffer.from('fgh'));
    handler().onResponseEnd!(controller, {});
    expect(chunks).toEqual(['ab', 'cd']);
    expect(ended).toBe(false);
    // Nothing is raised inside the parser's callback: fetch may not have built its body yet.
    expect(calls).toEqual([]);
    expect(errorsSeen).toEqual([]);

    await nextTurn();
    // `readCapped` maps this code to ResponseTooLargeError. The fake controller's abort does
    // not report back, as with a response that already completed, so the wrapper does.
    expect(calls).toEqual(['UND_ERR_RES_EXCEEDED_MAX_SIZE']);
    expect(errorsSeen).toEqual(['UND_ERR_RES_EXCEEDED_MAX_SIZE']);
  });

  it('reports the cut exactly once when the abort itself reaches the handler', async () => {
    const { fake, handler } = capture();
    const errorsSeen: unknown[] = [];
    keepBodiesFlowing(fake, 1).dispatch(req, {
      onResponseData: () => {},
      onResponseError: (_c, err) => { errorsSeen.push(codeOf(err)); },
    });
    // The HTTP client's abort calls the handler's error callback before returning.
    const controller: Dispatcher.DispatchController = {
      aborted: false, paused: false, reason: null,
      abort: (reason) => handler().onResponseError!(controller, reason as Error),
      pause: () => {}, resume: () => {},
    };
    handler().onResponseData!(controller, Buffer.from('ab'));
    await nextTurn();
    expect(errorsSeen).toEqual(['UND_ERR_RES_EXCEEDED_MAX_SIZE']);
  });

  it('counts each request on its own', () => {
    const { fake, handler } = capture();
    const calls: unknown[] = [];
    const flowingDispatcher = keepBodiesFlowing(fake, 3);
    const chunks: string[] = [];
    const inner: Dispatcher.DispatchHandler = { onResponseData: (_c, chunk) => { chunks.push(String(chunk)); } };

    flowingDispatcher.dispatch(req, inner);
    handler().onResponseData!(fakeController(calls), Buffer.from('abc'));
    flowingDispatcher.dispatch(req, inner);
    handler().onResponseData!(fakeController(calls), Buffer.from('def'));
    expect(chunks).toEqual(['abc', 'def']);
    expect(calls).toEqual([]);
  });

  it('treats only -1 as no bound: a bound of 0 ends the first byte', async () => {
    const { fake, handler } = capture();
    const calls: unknown[] = [];
    keepBodiesFlowing(fake, 0).dispatch(req, { onResponseData: () => { calls.push('data'); } });
    handler().onResponseData!(fakeController(calls), Buffer.from('a'));
    await nextTurn();
    expect(calls).toEqual(['UND_ERR_RES_EXCEEDED_MAX_SIZE']);
  });

  it('applies no bound when the cap is off (-1)', () => {
    const { fake, handler } = capture();
    const calls: unknown[] = [];
    let total = 0;
    keepBodiesFlowing(fake, -1).dispatch(req, { onResponseData: (_c, chunk) => { total += chunk.length; } });
    handler().onResponseData!(fakeController(calls), Buffer.alloc(1024 * 1024));
    expect(total).toBe(1024 * 1024);
    expect(calls).toEqual([]);
  });
});
