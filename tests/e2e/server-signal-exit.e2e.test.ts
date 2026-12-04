// Stopping a server with SIGTERM must end with exit code 0, promptly.
//
// On macOS, forcing the process out with process.exit() once a native inference
// session exists aborts with
//   libc++abi: ... mutex lock failed: Invalid argument
// and the process dies on SIGABRT (exit 134), so a supervisor sees a crash on
// every normal stop. With a session, the servers now release their handles and
// let the event loop drain; the fixture prints DRAINED only on that path, so the
// path is checked on every OS, not only where the abort shows.
//
// Without a session the servers still exit at once: draining would let work in
// flight (a first-run model download) hold the stop open for the grace period.
//
// A drain waits for every live connection, and an outbound connect that has not
// finished cannot be aborted: it holds the loop until its 10 s connect timeout,
// the length of the grace. The start-up engine warm-up opens such connects, so
// from a loaded machine a slow engine host made the stop take ~10 s. The stall
// case keeps a warm-up connecting at stop time to check the stop ends it.
//
// Needs the built dist (`npm run build`). The reranker model is copied from
// ~/.wigolo/transformers when present, otherwise downloaded on first load.

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const projectRoot = join(import.meta.dirname, '..', '..');
const distDir = join(projectRoot, 'dist');
const fixture = join(import.meta.dirname, 'fixtures', 'signal-exit-server.mjs');
const cachedModels = join(homedir(), '.wigolo', 'transformers');
const cachedEmbedModels = join(homedir(), '.wigolo', 'fastembed');

// A clean stop measures ~20 ms. The limit sits below the 2 s search-engine
// bootstrap wait in shutdown, whose timer once held the loop open after the
// wait was over, and far below the 10 s grace period.
const EXIT_LIMIT_MS = 1500;

interface StopResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stopMs: number;
  ranked: string[];
  drained: boolean;
  stderr: string;
  /** With a stall: the warm-up's connection was still open when the signal was sent. */
  stallOpenAtStop?: boolean;
  /** With a stall: ms from the child starting the warm-up to the signal. */
  warmAgeAtStop?: number;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

// Accepts connections and never answers, so a TLS handshake against it never ends.
interface StallServer {
  port: number;
  sockets: Set<Socket>;
  connected: Promise<void>;
  server: Server;
}

function stallServer(): Promise<StallServer> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<Socket>();
    let onConnected!: () => void;
    const connected = new Promise<void>((r) => { onConnected = r; });
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.resume(); // read, so the client's close is seen
      socket.on('error', () => {});
      socket.on('close', () => sockets.delete(socket));
      onConnected();
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ port: typeof addr === 'object' && addr ? addr.port : 0, sockets, connected, server });
    });
  });
}

// A test that times out must not leave its server running.
const live = new Set<ChildProcess>();

async function runAndStop(
  dataDir: string,
  mode: 'mcp' | 'serve',
  load: 'rerank' | 'busy',
  stall?: StallServer,
): Promise<StopResult> {
  const port = String(await freePort());
  return new Promise((resolve, reject) => {
    const args = [fixture, distDir, mode, port, load, ...(stall ? [String(stall.port)] : [])];
    const child = spawn(process.execPath, args, {
      env: {
        ...process.env,
        WIGOLO_DATA_DIR: dataDir,
        LOG_LEVEL: 'warn',
        WIGOLO_API_TOKEN: 'signal-exit-test',
        // The stall case waits for the warm-up to connect, so it must not be switched off.
        ...(stall ? { WIGOLO_WARM_ENGINES: '1' } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    live.add(child);
    let stderr = '';
    let ranked: string[] = [];
    let signalledAt = 0;
    let stallConnected = !stall;
    let stallOpenAtStop = false;
    let warmAgeAtStop = -1;
    // Stop once the server is up and, with a stall, once the warm-up is connecting to it.
    const maybeStop = () => {
      const ready = /READY (\[.*\])/.exec(stderr);
      const listening = mode === 'mcp' || stderr.includes('Daemon running at');
      if (ready && listening && stallConnected && !signalledAt) {
        ranked = JSON.parse(ready[1]) as string[];
        stallOpenAtStop = (stall?.sockets.size ?? 0) > 0;
        signalledAt = Date.now();
        const warmStarted = /WARM_STARTED (\d+)/.exec(stderr);
        if (warmStarted) warmAgeAtStop = signalledAt - Number(warmStarted[1]);
        child.kill('SIGTERM');
      }
    };
    void stall?.connected.then(() => { stallConnected = true; maybeStop(); });
    child.stdout.resume();
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      maybeStop();
    });
    child.on('error', reject);
    // 'close', not 'exit': stderr must be fully read before DRAINED is checked.
    child.on('close', (code, signal) => {
      live.delete(child);
      resolve({
        code,
        signal,
        stopMs: signalledAt ? Date.now() - signalledAt : -1,
        ranked,
        drained: stderr.includes('DRAINED'),
        stderr,
        stallOpenAtStop,
        warmAgeAtStop,
      });
    });
  });
}

interface CrawlStopResult extends StopResult {
  pagesServed: number;
  /** Page requests that arrived after the server began its stop. */
  requestsAfterStop: number;
  /** Page answers written after the server began its stop, to a request it had not cancelled. */
  answeredAfterStop: number;
  crawlAnswered: boolean;
  /** Timings, for the failure message. */
  timeline: string;
}

interface EndlessSite {
  server: HttpServer;
  port: number;
  hits: number[];
  answers: number[];
}

// An endless local site: every page answers after PAGE_DELAY_MS and links to
// ten new pages, so a crawl of it is still running when the signal arrives.
// Local, so the test never sends a crawl's worth of requests to a real site.
const PAGE_DELAY_MS = 600;
// A request or answer this soon after the server began its stop is still a
// race with the cancel reaching the site, not one the server let through.
const CANCEL_MARGIN_MS = 250;

function startEndlessSite(onHit: (hits: number) => void): Promise<EndlessSite> {
  const site: EndlessSite = { server: undefined as unknown as HttpServer, port: 0, hits: [], answers: [] };
  site.server = createHttpServer((req, res) => {
    const m = /^\/p\/(\d+)$/.exec(req.url ?? '');
    if (!m) {
      res.writeHead(404).end();
      return;
    }
    site.hits.push(Date.now());
    const n = Number(m[1]);
    const links = Array.from({ length: 10 }, (_, i) => `<li><a href="/p/${n * 10 + i + 1}">page ${n * 10 + i + 1}</a></li>`).join('');
    setTimeout(() => {
      // A cancelled fetch has closed its connection by now.
      if (req.destroyed || res.destroyed) return;
      site.answers.push(Date.now());
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<html><head><title>Page ${n}</title></head><body><main><h1>Page ${n}</h1>`
        + `<p>${'This page is part of a long local crawl used by the shutdown test. '.repeat(20)}</p>`
        + `<ul>${links}</ul></main></body></html>`);
    }, PAGE_DELAY_MS);
    onHit(site.hits.length);
  });
  return new Promise((resolve) => {
    site.server.listen(0, '127.0.0.1', () => {
      const addr = site.server.address();
      site.port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(site);
    });
  });
}

/**
 * MCP over stdio: start a long crawl, and send SIGTERM the moment its third
 * page request arrives, so a request is in flight when the stop begins.
 */
async function crawlAndStop(dataDir: string): Promise<CrawlStopResult> {
  let child: ChildProcess | undefined;
  let signalledAt = 0;
  const site = await startEndlessSite((hits) => {
    if (hits === 3 && child && !signalledAt) {
      signalledAt = Date.now();
      child.kill('SIGTERM');
    }
  });
  try {
    return await new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [fixture, distDir, 'mcp', '0', 'crawl'], {
        env: {
          ...process.env,
          WIGOLO_DATA_DIR: dataDir,
          LOG_LEVEL: 'warn',
          WIGOLO_FETCH_ALLOW_PRIVATE: 'true',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child = proc;
      live.add(proc);
      const send = (msg: object) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
      let stderr = '';
      let stdout = '';
      let ranked: string[] = [];
      let crawlSent = false;
      proc.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
        const ready = /READY (\[.*\])/.exec(stderr);
        if (ready && !crawlSent) {
          crawlSent = true;
          ranked = JSON.parse(ready[1]) as string[];
          send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'signal-exit-test', version: '0' } } });
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'crawl', arguments: { url: `http://127.0.0.1:${site.port}/p/0`, strategy: 'bfs', max_pages: 500, max_depth: 6 } } });
        }
      });
      proc.on('error', reject);
      proc.on('close', async (code, signal) => {
        live.delete(proc);
        const closedAt = Date.now();
        // Let a pending page timer fire so an uncancelled request is counted.
        await new Promise((r) => setTimeout(r, PAGE_DELAY_MS + 100));
        // The server's own stamp: the moment it started handling the signal.
        const stamp = /STOPPING (\d+)/.exec(stderr);
        const stoppingAt = stamp ? Number(stamp[1]) : 0;
        const after = (times: number[]) => (stoppingAt ? times.filter((t) => t > stoppingAt + CANCEL_MARGIN_MS).length : -1);
        // Answered means a result: an error reply (isError, or a JSON-RPC error) is not an answer.
        let crawlAnswered = false;
        for (const line of stdout.split('\n')) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as { id?: number; result?: { isError?: boolean } };
          if (msg.id === 2) crawlAnswered = !!msg.result && msg.result.isError !== true;
        }
        resolve({
          code,
          signal,
          stopMs: signalledAt ? closedAt - signalledAt : -1,
          ranked,
          drained: stderr.includes('DRAINED'),
          stderr,
          pagesServed: site.hits.length,
          requestsAfterStop: after(site.hits),
          answeredAfterStop: after(site.answers),
          crawlAnswered,
          timeline: JSON.stringify({
            signalledAt,
            stoppingAt,
            closedAt,
            hits: site.hits.map((t) => t - signalledAt),
            answers: site.answers.map((t) => t - signalledAt),
          }),
        });
      });
    });
  } finally {
    site.server.closeAllConnections();
    await new Promise((r) => site.server.close(r));
  }
}

interface ModelStopResult extends StopResult {
  modelRequests: number;
  /** When the server closed the model request, ms after the stop began; -1 if it never did. */
  modelClosedAfterStopMs: number;
  /** The extract call's reply, or null when the client never got one. */
  reply: { isError?: boolean; content?: Array<{ text?: string }> } | null;
}

/**
 * MCP over stdio: an extract with mode "schema" routed to a local model whose
 * completion never answers. SIGTERM 300 ms after the model request arrives, so
 * the call is waiting on the model when the stop begins.
 */
async function modelExtractAndStop(dataDir: string): Promise<ModelStopResult> {
  let child: ChildProcess | undefined;
  let signalledAt = 0;
  let modelRequests = 0;
  let modelClosedAt = 0;
  const model = createHttpServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'silent' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      modelRequests += 1;
      res.on('close', () => { modelClosedAt = Date.now(); });
      setTimeout(() => {
        if (child && !signalledAt) {
          signalledAt = Date.now();
          child.kill('SIGTERM');
        }
      }, 300);
      return;
    }
    res.writeHead(404).end();
  });
  const page = createHttpServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><title>Acme</title></head><body><main><h1>Acme Anvils</h1>'
      + `<p>${'Acme makes anvils for the shutdown test. '.repeat(20)}</p></main></body></html>`);
  });
  const listen = (srv: HttpServer) => new Promise<number>((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve(typeof addr === 'object' && addr ? addr.port : 0);
    });
  });
  const modelPort = await listen(model);
  const pagePort = await listen(page);
  try {
    return await new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [fixture, distDir, 'mcp', '0', 'rerank'], {
        env: {
          ...process.env,
          WIGOLO_DATA_DIR: dataDir,
          LOG_LEVEL: 'warn',
          WIGOLO_FETCH_ALLOW_PRIVATE: 'true',
          WIGOLO_LOCAL_LLM: `http://127.0.0.1:${modelPort}`,
          WIGOLO_LOCAL_LLM_MODEL: 'silent',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child = proc;
      live.add(proc);
      const send = (msg: object) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
      let stderr = '';
      let stdout = '';
      let ranked: string[] = [];
      let sent = false;
      proc.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
        const ready = /READY (\[.*\])/.exec(stderr);
        if (ready && !sent) {
          sent = true;
          ranked = JSON.parse(ready[1]) as string[];
          send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'signal-exit-test', version: '0' } } });
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'extract', arguments: {
            url: `http://127.0.0.1:${pagePort}/`,
            mode: 'schema',
            schema: { type: 'object', properties: { founder_birthday: { type: 'string' } } },
          } } });
        }
      });
      proc.on('error', reject);
      proc.on('close', (code, signal) => {
        live.delete(proc);
        const closedAt = Date.now();
        const stamp = /STOPPING (\d+)/.exec(stderr);
        const stoppingAt = stamp ? Number(stamp[1]) : 0;
        let reply: ModelStopResult['reply'] = null;
        for (const line of stdout.split('\n')) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as { id?: number; result?: ModelStopResult['reply'] };
          if (msg.id === 2) reply = msg.result ?? null;
        }
        resolve({
          code,
          signal,
          stopMs: signalledAt ? closedAt - signalledAt : -1,
          ranked,
          drained: stderr.includes('DRAINED'),
          stderr,
          modelRequests,
          modelClosedAfterStopMs: modelClosedAt && stoppingAt ? modelClosedAt - stoppingAt : -1,
          reply,
        });
      });
    });
  } finally {
    for (const srv of [model, page]) {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  }
}

interface PageCallStopResult extends StopResult {
  pageRequests: number;
  /** The call's reply, or null when the client never got one. */
  reply: { isError?: boolean } | null;
}

/**
 * MCP over stdio: a research or agent call whose search returns one local page.
 * "during": the page never answers, and SIGTERM goes 300 ms after its request
 * arrives, so the page fetch is in flight at the stop. "after": the page
 * answers, and SIGTERM goes 300 ms after the call's reply.
 */
async function pageCallAndStop(
  dataDir: string,
  tool: 'agent' | 'research',
  when: 'during' | 'after',
): Promise<PageCallStopResult> {
  let child: ChildProcess | undefined;
  let signalledAt = 0;
  let pageRequests = 0;
  const stop = () => {
    if (child && !signalledAt) {
      signalledAt = Date.now();
      child.kill('SIGTERM');
    }
  };
  const page = createHttpServer((_req, res) => {
    pageRequests += 1;
    if (when === 'during') {
      setTimeout(stop, 300);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><title>Acme Anvils</title></head><body><main><h1>Acme Anvils</h1>'
      + `<p>${'Acme makes anvils for the shutdown test. '.repeat(20)}</p></main></body></html>`);
  });
  const pagePort = await new Promise<number>((resolve) => {
    page.listen(0, '127.0.0.1', () => {
      const addr = page.address();
      resolve(typeof addr === 'object' && addr ? addr.port : 0);
    });
  });
  const pageUrl = `http://127.0.0.1:${pagePort}/anvils`;
  const args = tool === 'agent'
    ? { prompt: 'what does acme make', urls: [pageUrl], max_pages: 1 }
    : { question: 'what does acme make', depth: 'quick', max_sources: 1 };
  try {
    return await new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [fixture, distDir, 'mcp', '0', 'crawl'], {
        env: {
          ...process.env,
          WIGOLO_DATA_DIR: dataDir,
          LOG_LEVEL: 'warn',
          WIGOLO_FETCH_ALLOW_PRIVATE: 'true',
          WIGOLO_WARM_ENGINES: '0',
          SIGNAL_EXIT_SEARCH_URL: pageUrl,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child = proc;
      live.add(proc);
      const send = (msg: object) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
      let stderr = '';
      let stdout = '';
      let ranked: string[] = [];
      let sent = false;
      proc.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
        if (when === 'after' && /"id":2\b/.test(stdout)) setTimeout(stop, 300);
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
        const ready = /READY (\[.*\])/.exec(stderr);
        if (ready && !sent) {
          sent = true;
          ranked = JSON.parse(ready[1]) as string[];
          send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'signal-exit-test', version: '0' } } });
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } });
        }
      });
      proc.on('error', reject);
      proc.on('close', (code, signal) => {
        live.delete(proc);
        const closedAt = Date.now();
        let reply: PageCallStopResult['reply'] = null;
        for (const line of stdout.split('\n')) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as { id?: number; result?: PageCallStopResult['reply'] };
          if (msg.id === 2) reply = msg.result ?? null;
        }
        resolve({
          code,
          signal,
          stopMs: signalledAt ? closedAt - signalledAt : -1,
          ranked,
          drained: stderr.includes('DRAINED'),
          stderr,
          pageRequests,
          reply,
        });
      });
    });
  } finally {
    page.closeAllConnections();
    await new Promise((r) => page.close(r));
  }
}

describe('server stop on SIGTERM (E2E)', () => {
  let dataDir: string;

  beforeAll(() => {
    if (!existsSync(join(distDir, 'server.js'))) {
      throw new Error('dist/ is missing: run `npm run build` before the e2e suite');
    }
    dataDir = mkdtempSync(join(tmpdir(), 'wigolo-signal-exit-'));
    if (existsSync(cachedModels)) cpSync(cachedModels, join(dataDir, 'transformers'), { recursive: true });
    if (existsSync(cachedEmbedModels)) cpSync(cachedEmbedModels, join(dataDir, 'fastembed'), { recursive: true });
  });

  afterEach(() => {
    for (const child of live) child.kill('SIGKILL');
    live.clear();
  });

  afterAll(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  function expectExit0Promptly(r: StopResult): void {
    expect(r.signal, r.stderr).toBeNull();
    expect(r.code, r.stderr).toBe(0);
    expect(r.stopMs).toBeGreaterThanOrEqual(0);
    expect(r.stopMs, r.stderr).toBeLessThan(EXIT_LIMIT_MS);
    expect(r.stderr).not.toContain('mutex lock failed');
  }

  // A crawl still running at stop time used to keep fetching for the whole 10 s
  // grace against a closed database, then the forced exit aborted. Now the stop
  // cancels it: the crawl answers with what it has, and the process drains.
  it('mcp: a long crawl in flight is cancelled; exits 0 well inside the grace, no requests after the stop', async () => {
    const r = await crawlAndStop(dataDir);
    expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
    expect(r.pagesServed).toBeGreaterThanOrEqual(3);
    expect(r.signal, r.stderr).toBeNull();
    expect(r.code, r.stderr).toBe(0);
    expect(r.stopMs).toBeGreaterThanOrEqual(0);
    expect(r.stopMs, r.stderr.slice(-6000)).toBeLessThan(3000);
    expect(r.requestsAfterStop, r.timeline).toBe(0);
    expect(r.answeredAfterStop, r.timeline).toBe(0);
    expect(r.crawlAnswered, r.stderr).toBe(true);
    expect(r.stderr).not.toContain('Database not initialized');
    expect(r.stderr).not.toContain('mutex lock failed');
    expect(r.drained, r.stderr).toBe(true);
  }, 180_000);

  // A call waiting on a language model used to ignore the stop: the server
  // waited out the 10 s grace with the model request open, then the forced exit
  // aborted with the database closed under the call. Now the stop cancels the
  // model request and the call reports the stop.
  it('mcp: an extract waiting on a local model is cancelled; exits 0 well inside the grace, the client gets an error reply', async () => {
    const r = await modelExtractAndStop(dataDir);
    expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
    expect(r.modelRequests, r.stderr).toBe(1);
    expect(r.signal, r.stderr).toBeNull();
    expect(r.code, r.stderr).toBe(0);
    expect(r.stopMs).toBeGreaterThanOrEqual(0);
    expect(r.stopMs, r.stderr.slice(-6000)).toBeLessThan(3000);
    expect(r.modelClosedAfterStopMs, r.stderr).toBeGreaterThanOrEqual(0);
    expect(r.modelClosedAfterStopMs, r.stderr).toBeLessThan(1000);
    expect(r.reply, r.stderr).not.toBeNull();
    expect(r.reply?.isError).toBe(true);
    expect(JSON.stringify(r.reply?.content)).toContain('server is shutting down');
    expect(r.stderr).not.toContain('tool calls still running at shutdown');
    expect(r.stderr).not.toContain('Database not initialized');
    expect(r.stderr).not.toContain('mutex lock failed');
    expect(r.drained, r.stderr).toBe(true);
  }, 180_000);

  // Research and agent race each page fetch against a 15 s timer. A timer left
  // running after the fetch ended held the drained loop open until the 10 s
  // forced exit, which aborted: after any such call, and after one stopped
  // mid-fetch.
  for (const tool of ['agent', 'research'] as const) {
    for (const when of ['during', 'after'] as const) {
      const moment = when === 'during' ? 'with its page fetch in flight' : 'right after it answers';
      it(`mcp: stopped ${moment}, ${tool} exits 0 well inside the grace`, async () => {
        const r = await pageCallAndStop(dataDir, tool, when);
        expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
        // Otherwise the call never reached its page fetch and the case proves nothing.
        expect(r.pageRequests, r.stderr).toBeGreaterThanOrEqual(1);
        expect(r.signal, r.stderr).toBeNull();
        expect(r.code, r.stderr).toBe(0);
        expect(r.stopMs).toBeGreaterThanOrEqual(0);
        expect(r.stopMs, r.stderr.slice(-6000)).toBeLessThan(3000);
        expect(r.reply, r.stderr).not.toBeNull();
        expect(r.stderr).not.toContain('tool calls still running at shutdown');
        expect(r.stderr).not.toContain('Database not initialized');
        expect(r.stderr).not.toContain('mutex lock failed');
        expect(r.drained, r.stderr).toBe(true);
      }, 180_000);
    }
  }

  for (const mode of ['mcp', 'serve'] as const) {
    it(`${mode}: after a reranker inference, exits 0 by draining`, async () => {
      const r = await runAndStop(dataDir, mode, 'rerank');
      // The reranker really ran: the on-topic passage outranks the off-topic one.
      expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
      expectExit0Promptly(r);
      expect(r.drained, r.stderr).toBe(true);
    }, 180_000);

    it(`${mode}: with no model loaded, exits 0 at once even with work in flight`, async () => {
      const r = await runAndStop(dataDir, mode, 'busy');
      expectExit0Promptly(r);
      expect(r.drained, r.stderr).toBe(false);
    }, 60_000);
  }

  // Only the MCP server runs the engine warm-up.
  it('mcp: after a reranker inference, exits 0 by draining with an engine warm-up still connecting', async () => {
    const stall = await stallServer();
    try {
      const r = await runAndStop(dataDir, 'mcp', 'rerank', stall);
      // Otherwise the warm-up had already ended and the case proves nothing.
      // Against a host that never answers it ends only at the stop or at its own
      // 4 s timeout, so a signal well inside 4 s reached it still connecting; the
      // open socket alone could be a close the parent had not read yet.
      expect(r.stallOpenAtStop, r.stderr).toBe(true);
      expect(r.warmAgeAtStop, r.stderr).toBeGreaterThanOrEqual(0);
      expect(r.warmAgeAtStop, r.stderr).toBeLessThan(3_000);
      expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
      expectExit0Promptly(r);
      expect(r.drained, r.stderr).toBe(true);
    } finally {
      for (const socket of stall.sockets) socket.destroy();
      stall.server.close();
    }
  }, 180_000);
});
