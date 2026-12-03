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
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const projectRoot = join(import.meta.dirname, '..', '..');
const distDir = join(projectRoot, 'dist');
const fixture = join(import.meta.dirname, 'fixtures', 'signal-exit-server.mjs');
const cachedModels = join(homedir(), '.wigolo', 'transformers');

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
  stallOpenAtStop: boolean;
  /** With a stall: ms from the child starting the warm-up to the signal. */
  warmAgeAtStop: number;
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

describe('server stop on SIGTERM (E2E)', () => {
  let dataDir: string;

  beforeAll(() => {
    if (!existsSync(join(distDir, 'server.js'))) {
      throw new Error('dist/ is missing: run `npm run build` before the e2e suite');
    }
    dataDir = mkdtempSync(join(tmpdir(), 'wigolo-signal-exit-'));
    if (existsSync(cachedModels)) cpSync(cachedModels, join(dataDir, 'transformers'), { recursive: true });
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
