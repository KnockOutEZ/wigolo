import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Every CLI command must close what it opened and exit on its own: a command
 * that leaves a browser, a helper process or an open handle behind holds the
 * caller's terminal or script, and an orphaned browser keeps eating memory
 * after wigolo is gone. Each command runs as a real process; a sampler records
 * every process it starts, and after it exits none of them may still be alive.
 */

const REPO = resolve(__dirname, '..', '..', '..');
const run = promisify(execFile);
const IS_WIN = process.platform === 'win32';

// Long enough for a cold `--import tsx` start on a slow CI runner; a command
// that still runs at this point is holding the loop open, not working.
const TIMEOUT_MS = 60_000;
// The time from a command's last output to its exit. A handle left open (a
// keep-alive socket, a timer, a model session) shows up here as seconds.
const EXIT_LAG_MS = 3_000;
// A stopped command gets the drain's grace (10 s) to end what it started.
const STOP_MS = 12_000;

interface Proc {
  pid: number;
  ppid: number;
  command: string;
  /** Start time in ms. Windows only, where a parent id can be stale. */
  started?: number;
}

async function listProcesses(): Promise<Proc[]> {
  if (IS_WIN) {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() })|$($_.CommandLine)" }'],
    { maxBuffer: 64 << 20, windowsHide: true });
    return stdout.split(/\r?\n/).flatMap((line) => {
      const m = /^(\d+)\|(\d+)\|(\d*)\|(.*)$/.exec(line.trim());
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), started: m[3] ? Number(m[3]) : undefined, command: m[4] }] : [];
    });
  }
  const { stdout } = await run('ps', ['-A', '-ww', '-o', 'pid=,ppid=,command='], { maxBuffer: 64 << 20 });
  return stdout.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }] : [];
  });
}

/**
 * Processes started under `root`, which itself started at `since`. Windows keeps
 * the parent id of a parent that is gone and reuses the number, so a system
 * process can name `root` as its parent. Only the start time tells them apart.
 */
function descendants(all: Proc[], root: number, since: number): Proc[] {
  const rows = all.filter((r) => r.started === undefined || r.started >= since);
  const out: Proc[] = [];
  const seen = new Set([root]);
  const stack = rows.filter((r) => r.ppid === root);
  for (let r = stack.pop(); r; r = stack.pop()) {
    if (seen.has(r.pid)) continue;
    seen.add(r.pid);
    out.push(r);
    stack.push(...rows.filter((c) => c.ppid === r.pid));
  }
  return out;
}

async function kill(pids: number[]): Promise<void> {
  for (const pid of pids) {
    try {
      if (IS_WIN) await run('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
      else process.kill(pid, 'SIGKILL');
    } catch { /* already gone */ }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface CliRun {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  /** Last output to exit. */
  lagMs: number;
  /** Signal sent to exit; unset when no signal was sent. */
  stopMs?: number;
  /** Descendants alive when the signal was sent. */
  atSignal: Proc[];
  /** Processes the command started that are still alive after it exited. */
  leftovers: Proc[];
  stdout: string;
  stderr: string;
}

interface Watch { stdout: string; stderr: string; descendants: Proc[] }

interface RunOptions {
  stdin?: string;
  env?: NodeJS.ProcessEnv;
  /** Sends `name` once `when` holds: the command is mid-work, past start-up. */
  signal?: { name: NodeJS.Signals; when: (w: Watch) => boolean };
}

let root = '';
let env: NodeJS.ProcessEnv = {};
let server: Server;
let base = '';
/** Requests and proxy tunnels the server holds open without answering. */
const held = new Set<Socket>();
let tunnels = 0;

// A held socket is reset when the command holding its other end is killed.
function hold(socket: Socket): void {
  socket.on('error', () => {});
  held.add(socket);
}

async function runCli(args: string[], opts: RunOptions = {}): Promise<CliRun> {
  // A second early, in case the two clocks do not tick together.
  const since = Date.now() - 1000;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', ...args], {
    cwd: REPO, env: { ...env, ...opts.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  const seen = new Map<number, string>();
  const w: Watch = { stdout: '', stderr: '', descendants: [] };
  let lastOutputAt = Date.now();
  child.stdout.on('data', (c) => { w.stdout += c; lastOutputAt = Date.now(); });
  child.stderr.on('data', (c) => { w.stderr += c; lastOutputAt = Date.now(); });
  // Killing a command resets its pipes (ECONNRESET/EPIPE on Windows); that is expected.
  for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on('error', () => {});
  if (opts.stdin !== undefined) child.stdin.end(opts.stdin);
  else if (!opts.signal) child.stdin.end();

  let exited = false;
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null; at: number }>((ok) =>
    child.once('exit', (code, signal) => { exited = true; ok({ code, signal, at: Date.now() }); }));

  const sampler = (async () => {
    while (!exited && child.pid) {
      try {
        const rows = await listProcesses();
        if (exited) break;
        w.descendants = descendants(rows, child.pid, since);
        for (const d of w.descendants) seen.set(d.pid, d.command);
      } catch { /* a failed sample proves nothing */ }
      await sleep(100);
    }
  })();

  let signalledAt: number | undefined;
  let atSignal: Proc[] = [];
  const signaller = (async () => {
    if (!opts.signal) return;
    while (!exited && !opts.signal.when(w)) await sleep(50);
    if (exited) return;
    atSignal = w.descendants;
    signalledAt = Date.now();
    child.kill(opts.signal.name);
  })();

  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; void kill([...seen.keys(), child.pid ?? 0].filter(Boolean)); }, TIMEOUT_MS);
  const { code, signal, at } = await exit;
  clearTimeout(timer);
  await Promise.all([sampler, signaller]);

  // A process the command started may exit a moment after it; give it the
  // same allowance the exit lag gets before calling it left behind.
  let leftovers: Proc[] = [];
  for (const end = Date.now() + EXIT_LAG_MS; ;) {
    const rows = await listProcesses();
    leftovers = rows.filter((r) => seen.get(r.pid) === r.command || r.command.includes(root));
    if (leftovers.length === 0 || Date.now() > end) break;
    await sleep(250);
  }
  await kill(leftovers.map((r) => r.pid));
  return {
    code, signal, timedOut, lagMs: at - lastOutputAt, atSignal, leftovers,
    ...(signalledAt !== undefined ? { stopMs: at - signalledAt } : {}),
    stdout: w.stdout, stderr: w.stderr,
  };
}

const detail = (r: CliRun) => `exit ${r.code ?? r.signal}; stderr tail: ${r.stderr.slice(-600)}`;

function expectNoLeftovers(r: CliRun): void {
  expect(r.timedOut, `did not exit on its own within ${TIMEOUT_MS} ms; ${detail(r)}`).toBe(false);
  expect(r.leftovers.map((p) => p.command.slice(0, 160)), `left processes running; ${detail(r)}`).toEqual([]);
}

function expectClean(r: CliRun): void {
  expectNoLeftovers(r);
  expect(r.lagMs, `took ${r.lagMs} ms to exit after its last output; ${detail(r)}`).toBeLessThan(EXIT_LAG_MS);
}

function expectStopped(r: CliRun, code?: number): void {
  expect(r.stopMs, `finished before it could be signalled; ${detail(r)}`).toBeDefined();
  expectNoLeftovers(r);
  expect(r.stopMs!, `took ${r.stopMs} ms to stop; ${detail(r)}`).toBeLessThan(STOP_MS);
  // 128 + signal number, not a plain failure and not a signal death: the
  // command's own handler ran, so the cleanup above it was not skipped.
  if (code !== undefined) expect(r.code, detail(r)).toBe(code);
}

function deadProxy(url: string): NodeJS.ProcessEnv {
  return { USE_PROXY: '1', PROXY_URL: url, HTTP_PROXY: url, HTTPS_PROXY: url, NO_PROXY: '127.0.0.1,localhost' };
}

async function freePort(): Promise<number> {
  const s = createTcpServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address() as AddressInfo;
  await new Promise((ok) => s.close(ok));
  return port;
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'wigolo-clean-exit-'));
  const home = join(root, 'home');
  const allow = /^(PATH|Path|SystemRoot|SYSTEMROOT|ComSpec|PATHEXT|WINDIR|LANG|LC_\w+)$/;
  env = Object.fromEntries(Object.entries(process.env).filter(([k]) => allow.test(k)));
  Object.assign(env, {
    HOME: home, USERPROFILE: home,
    WIGOLO_DATA_DIR: join(home, '.wigolo'), WIGOLO_CONFIG_PATH: join(home, '.wigolo', 'config.json'),
    PLAYWRIGHT_BROWSERS_PATH: join(root, 'browsers'),
    XDG_CACHE_HOME: join(root, 'xdg'), XDG_CONFIG_HOME: join(root, 'xdg'), XDG_DATA_HOME: join(root, 'xdg'),
    APPDATA: join(root, 'appdata'), LOCALAPPDATA: join(root, 'appdata'),
    TMPDIR: join(root, 'tmp'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'),
    // Outbound requests, the browser's included, go to a closed local port,
    // so nothing here reaches the internet; loopback (the page server below)
    // bypasses it.
    ...deadProxy('http://127.0.0.1:9'),
    WIGOLO_FETCH_ALLOW_PRIVATE: '1',
    WIGOLO_TELEMETRY: '0',
  });
  for (const d of [home, join(home, '.wigolo'), join(root, 'tmp')]) mkdirSync(d, { recursive: true });

  server = createServer((req, res) => {
    if (req.url === '/hang') { hold(req.socket); return; }
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html><head><title>Clean exit</title></head><body><main><h1>Clean exit page</h1>
      <p>${'A paragraph of plain text so the content extractor has something to keep. '.repeat(8)}</p>
      <a href="/b">next</a></main></body></html>`);
  });
  // As a proxy it accepts every tunnel and never answers: outbound work hangs.
  server.on('connect', (_req, socket: Socket) => { tunnels++; hold(socket); });
  server.on('clientError', (_err, socket) => socket.destroy());
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 30_000);

afterAll(async () => {
  for (const s of held) s.destroy();
  await new Promise((ok) => server?.close(ok));
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

/**
 * Commands that run to completion. Excluded, with the reason:
 * - `warmup` (beyond --help) downloads a browser and ML models: hundreds of MB.
 * - `verify` is a live end-to-end check against public sites by design.
 * - `config`/`dashboard` without flags open an interactive screen;
 *   `config --storage` covers the command headlessly.
 * - `init`, `setup mcp` and `uninstall --yes` write into coding agents' own
 *   config and may run those agents' CLIs; their help and refusal paths run.
 * - `serve` and `mcp` run until told to stop: `mcp` stops at end of input
 *   below, and both are stopped by signal in the next block.
 */
const COMMANDS: Array<{ name: string; args: () => string[]; stdin?: string }> = [
  { name: 'version', args: () => ['--version'] },
  { name: 'help', args: () => ['help'] },
  { name: 'unknown command', args: () => ['no-such-command'] },
  { name: 'warmup --help', args: () => ['warmup', '--help'] },
  { name: 'search', args: () => ['search', 'clean exit probe', '--json'] },
  { name: 'fetch', args: () => ['fetch', `${base}/`, '--json'] },
  { name: 'crawl', args: () => ['crawl', `${base}/`, '--max-pages', '2', '--json'] },
  { name: 'extract', args: () => ['extract', `${base}/`, '--json'] },
  { name: 'diff', args: () => ['diff', `${base}/`, '--json'] },
  { name: 'cache', args: () => ['cache', 'stats', '--json'] },
  { name: 'cache search', args: () => ['cache', 'search', 'clean', '--json'] },
  { name: 'find-similar', args: () => ['find-similar', `${base}/`, '--json'] },
  { name: 'research', args: () => ['research', 'clean exit probe', '--json'] },
  { name: 'agent', args: () => ['agent', 'clean exit probe', '--json'] },
  { name: 'watch', args: () => ['watch', 'list', '--json'] },
  { name: 'shell', args: () => ['shell'], stdin: 'help\nexit\n' },
  { name: 'doctor', args: () => ['doctor', '--json'] },
  { name: 'health', args: () => ['health', '--json'] },
  { name: 'status', args: () => ['status', '--json'] },
  { name: 'auth', args: () => ['auth', 'status', '--json'] },
  { name: 'plugin', args: () => ['plugin', 'list', '--json'] },
  { name: 'skills', args: () => ['skills', 'list', '--json'] },
  { name: 'tune', args: () => ['tune', 'list', '--json'] },
  { name: 'backfill', args: () => ['backfill', '--json'] },
  { name: 'config', args: () => ['config', '--storage', '--json'] },
  { name: 'init --help', args: () => ['init', '--help'] },
  { name: 'setup mcp --help', args: () => ['setup', 'mcp', '--help'] },
  { name: 'uninstall without consent', args: () => ['uninstall', '--json'] },
  {
    name: 'mcp (end of input)',
    args: () => ['mcp'],
    stdin: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'clean-exit', version: '1' } } })}\n`,
  },
];

it('does not take an older process with a reused parent id for a child', () => {
  const rows: Proc[] = [
    { pid: 20, ppid: 10, command: 'winlogon.exe', started: 1_000 },
    { pid: 21, ppid: 20, command: 'dwm.exe', started: 9_000 },
    { pid: 30, ppid: 10, command: 'browser', started: 5_000 },
    { pid: 31, ppid: 30, command: 'browser helper', started: 6_000 },
  ];
  expect(descendants(rows, 10, 4_000).map((r) => r.pid)).toEqual([30, 31]);
});

describe('every CLI command exits on its own and leaves no process behind', () => {
  for (const c of COMMANDS) {
    it(c.name, async () => {
      expectClean(await runCli(c.args(), { stdin: c.stdin }));
    }, TIMEOUT_MS + 30_000);
  }
});

// A proxy that accepts every tunnel and never answers: each engine request
// hangs past the point the search stops waiting for it. A fresh data dir each
// time, since an engine that failed earlier rests and would send nothing.
let dataDirs = 0;
function hangingProxy(): NodeJS.ProcessEnv {
  const dataDir = join(root, `data-${++dataDirs}`, '.wigolo');
  mkdirSync(dataDir, { recursive: true });
  return { ...deadProxy(base), WIGOLO_DATA_DIR: dataDir, WIGOLO_CONFIG_PATH: join(dataDir, 'config.json') };
}

describe('a command whose stragglers never answer still exits once its result is out', () => {
  it('search with every engine request hanging', async () => {
    const before = tunnels;
    const r = await runCli(['search', 'clean exit probe', '--json'], { env: hangingProxy() });
    expect(tunnels, 'engine requests went through the hanging proxy').toBeGreaterThan(before);
    expectClean(r);
  }, TIMEOUT_MS + 30_000);
});

// Windows has no catchable SIGINT/SIGTERM: process.kill() there ends the
// process outright, which the block after this one covers on every OS.
describe.runIf(!IS_WIN)('a command stopped by SIGINT or SIGTERM ends what it started', () => {
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
    it(`fetch mid-request, ${sig}`, async () => {
      const before = held.size;
      expectStopped(await runCli(['fetch', `${base}/hang`, '--json'], {
        signal: { name: sig, when: () => held.size > before },
      }), code);
    }, TIMEOUT_MS + 30_000);

    it(`search mid-request, ${sig}`, async () => {
      const before = tunnels;
      expectStopped(await runCli(['search', 'clean exit probe', '--json'], {
        env: hangingProxy(),
        signal: { name: sig, when: () => tunnels > before },
      }), code);
    }, TIMEOUT_MS + 30_000);
  }

  it('doctor ends its diagnostic child, SIGTERM', async () => {
    const before = tunnels;
    const r = await runCli(['doctor', '--probe-engines', '--json'], {
      env: hangingProxy(),
      signal: { name: 'SIGTERM', when: (w) => w.descendants.length > 0 && tunnels > before },
    });
    expect(r.atSignal.length, 'the diagnostic child was running when signalled').toBeGreaterThan(0);
    expectStopped(r, 143);
  }, TIMEOUT_MS + 30_000);

  it('mcp server, SIGTERM', async () => {
    expectStopped(await runCli(['mcp'], {
      signal: { name: 'SIGTERM', when: (w) => w.stderr.includes('MCP server started') },
    }));
  }, TIMEOUT_MS + 30_000);

  it('serve, SIGINT', async () => {
    const port = await freePort();
    expectStopped(await runCli(['serve', '--port', String(port)], {
      signal: { name: 'SIGINT', when: (w) => (w.stdout + w.stderr).includes('Press Ctrl+C to stop') },
    }));
  }, TIMEOUT_MS + 30_000);
});

describe('a command killed outright leaves no process behind', () => {
  // A hard kill runs no handler in the killed process, so the doctor's
  // diagnostic child must notice on its own that its parent is gone.
  it('doctor parent killed: the diagnostic child exits', async () => {
    const before = tunnels;
    const r = await runCli(['doctor', '--probe-engines', '--json'], {
      env: hangingProxy(),
      signal: { name: 'SIGKILL', when: (w) => w.descendants.length > 0 && tunnels > before },
    });
    expect(r.atSignal.length, 'the diagnostic child was running when the parent was killed').toBeGreaterThan(0);
    expectNoLeftovers(r);
  }, TIMEOUT_MS + 30_000);
});
