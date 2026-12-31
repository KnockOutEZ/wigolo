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
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { createServer as createHttpServer, type Server as HttpServer, type ServerResponse } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicNamesFor } from '../helpers/outbound-origin.js';

const projectRoot = join(import.meta.dirname, '..', '..');
const distDir = join(projectRoot, 'dist');
const fixture = join(import.meta.dirname, 'fixtures', 'signal-exit-server.mjs');
const cachedModels = join(homedir(), '.wigolo', 'transformers');
const cachedEmbedModels = join(homedir(), '.wigolo', 'fastembed');

interface StopResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  ranked: string[];
  stderr: string;
  /** With a stall: the warm-up's connection was still open when the signal was sent. */
  stallOpenAtStop?: boolean;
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

function spawnServer(args: string[], options: { env: NodeJS.ProcessEnv }) {
  const child = spawn(process.execPath, args, {
    ...options,
    stdio: process.platform === 'win32' ? ['pipe', 'pipe', 'pipe', 'ipc'] : 'pipe',
  });
  live.add(child);
  if (!child.stdin || !child.stdout || !child.stderr) throw new Error('Missing server pipes');
  return child as ChildProcessWithoutNullStreams;
}

function requestStop(child: ChildProcess): void {
  if (process.platform === 'win32') child.send('SIGTERM');
  else child.kill('SIGTERM');
}

async function runAndStop(
  dataDir: string,
  mode: 'mcp' | 'serve',
  load: 'rerank' | 'busy',
  stall?: StallServer,
): Promise<StopResult> {
  const port = String(await freePort());
  return new Promise((resolve, reject) => {
    const args = [fixture, distDir, mode, port, load, ...(stall ? [String(stall.port)] : [])];
    const child = spawnServer(args, {
      env: {
        ...process.env,
        WIGOLO_TUI_MODE: 'false',
        WIGOLO_DATA_DIR: dataDir,
        LOG_LEVEL: 'warn',
        WIGOLO_API_TOKEN: 'signal-exit-test',
        // The stall case waits for the warm-up to connect, so it must not be switched off.
        ...(stall ? { WIGOLO_WARM_ENGINES: '1' } : {}),
      },
    });
    let stderr = '';
    let ranked: string[] = [];
    let signalled = false;
    let stallConnected = !stall;
    let stallOpenAtStop = false;
    // Stop once the server is up and, with a stall, once the warm-up is connecting to it.
    const maybeStop = () => {
      const ready = /READY (\[.*\])/.exec(stderr);
      const listening = mode === 'mcp' || stderr.includes('Daemon running at');
      if (ready && listening && stallConnected && !signalled) {
        ranked = JSON.parse(ready[1]) as string[];
        stallOpenAtStop = (stall?.sockets.size ?? 0) > 0;
        signalled = true;
        requestStop(child);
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
        ranked,
        stderr,
        stallOpenAtStop,
      });
    });
  });
}

interface CrawlStopResult extends StopResult {
  pagesRequested: number;
  pendingPageCancelled: boolean;
  crawlAnswered: boolean;
}

// Server shutdown can finish before the pending response emits close.
function cancelledOnClose(res: ServerResponse): Promise<boolean> {
  return new Promise(resolve => {
    res.once('close', () => resolve(!res.writableEnded));
  });
}

// One link per page keeps the third request unambiguous even with concurrent workers.
async function startEndlessSite(onPending: () => void) {
  const site = { port: 0, hits: 0, cancelled: Promise.resolve(false), server: createHttpServer() };
  site.server.on('request', (req, res) => {
    const m = /^\/p\/(\d+)$/.exec(req.url ?? '');
    if (!m) {
      res.writeHead(404).end();
      return;
    }
    site.hits++;
    if (site.hits === 3) {
      site.cancelled = cancelledOnClose(res);
      onPending();
      return;
    }
    const n = Number(m[1]);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<html><head><title>Page ${n}</title></head><body><main><h1>Page ${n}</h1>`
      + `<p>${'This page is part of a long local crawl used by the shutdown test. '.repeat(20)}</p>`
      + `<a href="/p/${n + 1}">page ${n + 1}</a></main></body></html>`);
  });
  await new Promise<void>((resolve) => {
    site.server.listen(0, '127.0.0.1', () => {
      const addr = site.server.address();
      site.port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve();
    });
  });
  return site;
}

/**
 * MCP over stdio: start a long crawl, and send SIGTERM the moment its third
 * page request arrives, so a request is in flight when the stop begins.
 */
async function crawlAndStop(dataDir: string): Promise<CrawlStopResult> {
  let child: ChildProcess | undefined;
  const site = await startEndlessSite(() => {
    if (child) requestStop(child);
  });
  try {
    return await new Promise((resolve, reject) => {
      const proc = spawnServer([fixture, distDir, 'mcp', '0', 'crawl'], {
        env: {
          ...process.env,
          WIGOLO_TUI_MODE: 'false',
          WIGOLO_DATA_DIR: dataDir,
          LOG_LEVEL: 'warn',
          WIGOLO_FETCH_ALLOW_PRIVATE: 'true',
        },
      });
      child = proc;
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
        await new Promise((done) => site.server.close(done));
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
          ranked,
          stderr,
          pagesRequested: site.hits,
          pendingPageCancelled: await site.cancelled,
          crawlAnswered,
        });
      });
    });
  } finally {
    site.server.closeAllConnections();
    if (site.server.listening) site.server.close();
  }
}

interface ModelStopResult extends StopResult {
  modelRequests: number;
  modelCancelled: boolean;
  /** The extract call's reply, or null when the client never got one. */
  reply: { isError?: boolean; content?: Array<{ text?: string }> } | null;
}

/**
 * MCP over stdio: an extract with mode "schema" routed to a local model whose
 * completion never answers. Stop once the request body arrives, so
 * the call is waiting on the model when the stop begins.
 */
async function modelExtractAndStop(dataDir: string): Promise<ModelStopResult> {
  let child: ChildProcess | undefined;
  let signalled = false;
  let modelRequests = 0;
  let modelCancelled = Promise.resolve(false);
  const model = createHttpServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'silent' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      modelRequests += 1;
      modelCancelled = cancelledOnClose(res);
      req.once('end', () => {
        if (child && !signalled) {
          signalled = true;
          requestStop(child);
        }
      });
      req.resume();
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
      const proc = spawnServer([fixture, distDir, 'mcp', '0', 'rerank'], {
        env: {
          ...process.env,
          WIGOLO_TUI_MODE: 'false',
          WIGOLO_DATA_DIR: dataDir,
          LOG_LEVEL: 'warn',
          WIGOLO_FETCH_ALLOW_PRIVATE: 'true',
          WIGOLO_LOCAL_LLM: `http://127.0.0.1:${modelPort}`,
          WIGOLO_LOCAL_LLM_MODEL: 'silent',
        },
      });
      child = proc;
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
      proc.on('close', async (code, signal) => {
        live.delete(proc);
        await new Promise((done) => model.close(done));
        let reply: ModelStopResult['reply'] = null;
        for (const line of stdout.split('\n')) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as { id?: number; result?: ModelStopResult['reply'] };
          if (msg.id === 2) reply = msg.result ?? null;
        }
        resolve({
          code,
          signal,
          ranked,
          stderr,
          modelRequests,
          modelCancelled: await modelCancelled,
          reply,
        });
      });
    });
  } finally {
    for (const srv of [model, page]) {
      srv.closeAllConnections();
      if (srv.listening) await new Promise((r) => srv.close(r));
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
 * Stop on the unanswered page request or on the complete tool reply.
 */
async function pageCallAndStop(
  dataDir: string,
  tool: 'agent' | 'research',
  when: 'during' | 'after',
): Promise<PageCallStopResult> {
  let child: ChildProcess | undefined;
  let signalled = false;
  let pageRequests = 0;
  const stop = () => {
    if (child && !signalled) {
      signalled = true;
      requestStop(child);
    }
  };
  const page = createHttpServer((_req, res) => {
    pageRequests += 1;
    if (when === 'during') {
      stop();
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
  // Research reads a search result, and a result may not point at this machine,
  // so its page is served under a public name.
  const names = tool === 'research' ? await publicNamesFor(pagePort) : undefined;
  const pageUrl = names ? 'http://anvils.example.com/anvils' : `http://127.0.0.1:${pagePort}/anvils`;
  const args = tool === 'agent'
    ? { prompt: 'what does acme make', urls: [pageUrl], max_pages: 1 }
    : { question: 'what does acme make', depth: 'quick', max_sources: 1 };
  try {
    return await new Promise((resolve, reject) => {
      const proc = spawnServer([fixture, distDir, 'mcp', '0', 'crawl'], {
        env: {
          ...process.env,
          WIGOLO_TUI_MODE: 'false',
          WIGOLO_DATA_DIR: dataDir,
          LOG_LEVEL: 'warn',
          WIGOLO_FETCH_ALLOW_PRIVATE: 'true',
          WIGOLO_WARM_ENGINES: '0',
          SIGNAL_EXIT_SEARCH_URL: pageUrl,
          // agent and research are off on the default MCP surface.
          WIGOLO_TOOLS: 'all',
        },
      });
      child = proc;
      const send = (msg: object) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
      let stderr = '';
      let stdout = '';
      let ranked: string[] = [];
      let sent = false;
      proc.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
        if (when === 'after' && stdout.split('\n').slice(0, -1).some((line) => line && JSON.parse(line).id === 2)) stop();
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
        let reply: PageCallStopResult['reply'] = null;
        for (const line of stdout.split('\n')) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as { id?: number; result?: PageCallStopResult['reply'] };
          if (msg.id === 2) reply = msg.result ?? null;
        }
        resolve({
          code,
          signal,
          ranked,
          stderr,
          pageRequests,
          reply,
        });
      });
    });
  } finally {
    await names?.close();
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

  function expectCleanStop(r: StopResult, ...afterStop: string[]): void {
    expect(r.signal, r.stderr).toBeNull();
    expect(r.code, r.stderr).toBe(0);
    const events = r.stderr.match(/^(?:READY|STOPPING|WARM_ENDED|DRAINED)\b/gm);
    expect(events, r.stderr).toEqual(['READY', 'STOPPING', ...afterStop]);
    expect(r.stderr).not.toContain('shutdown did not drain in time');
    expect(r.stderr).not.toContain('mutex lock failed');
  }

  // A crawl still running at stop time used to keep fetching for the whole 10 s
  // grace against a closed database, then the forced exit aborted. Now the stop
  // cancels it: the crawl answers with what it has, and the process drains.
  it('mcp: a long crawl in flight is cancelled; drains and exits 0, no requests after the stop', async () => {
    const r = await crawlAndStop(dataDir);
    expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
    expectCleanStop(r, 'DRAINED');
    expect(r.pagesRequested, r.stderr).toBe(3);
    expect(r.pendingPageCancelled, r.stderr).toBe(true);
    expect(r.crawlAnswered, r.stderr).toBe(true);
    expect(r.stderr).not.toContain('Database not initialized');
  }, 180_000);

  // A call waiting on a language model used to ignore the stop: the server
  // waited out the 10 s grace with the model request open, then the forced exit
  // aborted with the database closed under the call. Now the stop cancels the
  // model request and the call reports the stop.
  it('mcp: an extract waiting on a local model is cancelled; drains and exits 0, the client gets an error reply', async () => {
    const r = await modelExtractAndStop(dataDir);
    expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
    expect(r.modelRequests, r.stderr).toBe(1);
    expectCleanStop(r, 'DRAINED');
    expect(r.modelCancelled, r.stderr).toBe(true);
    expect(r.reply, r.stderr).not.toBeNull();
    expect(r.reply?.isError).toBe(true);
    expect(JSON.stringify(r.reply?.content)).toContain('server is shutting down');
    expect(r.stderr).not.toContain('tool calls still running at shutdown');
    expect(r.stderr).not.toContain('Database not initialized');
  }, 180_000);

  // Research and agent race each page fetch against a 15 s timer. A timer left
  // running after the fetch ended held the drained loop open until the 10 s
  // forced exit, which aborted: after any such call, and after one stopped
  // mid-fetch.
  for (const tool of ['agent', 'research'] as const) {
    for (const when of ['during', 'after'] as const) {
      const moment = when === 'during' ? 'with its page fetch in flight' : 'right after it answers';
      it(`mcp: stopped ${moment}, ${tool} drains and exits 0`, async () => {
        const r = await pageCallAndStop(dataDir, tool, when);
        expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
        // Otherwise the call never reached its page fetch and the case proves nothing.
        expect(r.pageRequests, r.stderr).toBeGreaterThanOrEqual(1);
        expectCleanStop(r, 'DRAINED');
        expect(r.reply, r.stderr).not.toBeNull();
        expect(r.stderr).not.toContain('tool calls still running at shutdown');
        expect(r.stderr).not.toContain('Database not initialized');
      }, 180_000);
    }
  }

  for (const mode of ['mcp', 'serve'] as const) {
    it(`${mode}: after a reranker inference, exits 0 by draining`, async () => {
      const r = await runAndStop(dataDir, mode, 'rerank');
      // The reranker really ran: the on-topic passage outranks the off-topic one.
      expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
      expectCleanStop(r, 'DRAINED');
    }, 180_000);

    it(`${mode}: with no model loaded, exits 0 at once even with work in flight`, async () => {
      const r = await runAndStop(dataDir, mode, 'busy');
      expectCleanStop(r);
    }, 60_000);
  }

  // Only the MCP server runs the engine warm-up.
  it('mcp: after a reranker inference, exits 0 by draining with an engine warm-up still connecting', async () => {
    const stall = await stallServer();
    try {
      const r = await runAndStop(dataDir, 'mcp', 'rerank', stall);
      expect(r.stallOpenAtStop, r.stderr).toBe(true);
      expect(r.ranked, r.stderr).toEqual(['on-topic', 'off-topic']);
      expectCleanStop(r, 'WARM_ENDED', 'DRAINED');
    } finally {
      for (const socket of stall.sockets) socket.destroy();
      stall.server.close();
    }
  }, 180_000);
});
