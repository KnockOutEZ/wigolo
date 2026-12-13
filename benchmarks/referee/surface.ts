import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { join, resolve } from 'node:path';
import { median, percentile } from './fetch-score.js';
import { buildVersion, killGroup, renderMarkdown } from './runner.js';
import { childEnv } from './runtime.js';
import { DATA_FILE, type QuestionFile } from './sets/search-qa/sample.js';
import type { Report } from './types.js';

/**
 * What an MCP client pays for: the `tools/list` result and the default `search` result, measured over the build's own
 * stdio server. A size is the UTF-8 byte length of the JSON-RPC `result` serialised as compact JSON.
 */
export const TOKEN_RULE = 'estimated tokens = ceil(UTF-8 bytes / 4); no tokenizer is used';
export const SEARCH_ARGS = 'each search sends only { query } (the question text); every other argument is left at its default';
export const WARNINGS_RULE = 'surface.search.engineWarnings counts searches that returned results while at least one search engine failed or refused (non-empty engine_warnings); they stay in the median and p95, and their replies tend to be smaller';
export const STATS_RULE = 'median (mean of the middle two for an even count) and nearest-rank p95 over the searches that returned results; refused, failed and empty searches are counted apart';

export const STDERR_CAP = 1_000_000;
export const SERVER_STDERR = 'server-stderr.log';

/** Keep the last `STDERR_CAP` bytes, starting on a character boundary. */
export function tailBytes(s: string): string {
  if (Buffer.byteLength(s, 'utf8') <= STDERR_CAP) return s;
  const b = Buffer.from(s, 'utf8');
  let i = b.length - STDERR_CAP;
  while (i < b.length && (b[i] & 0xc0) === 0x80) i++;
  return b.subarray(i).toString('utf8');
}

export const resultBytes = (result: unknown): number => Buffer.byteLength(JSON.stringify(result), 'utf8');
export const estimateTokens = (bytes: number): number => Math.ceil(bytes / 4);

export type Outcome = 'ok' | 'no-results' | 'error' | 'no-response';
export interface Call { id: string; outcome: Outcome; bytes: number; durationMs: number; error?: string; engineWarnings?: boolean }

/** A refusal comes back as a small `isError` result; it must not count as a measured search. */
export function searchOutcome(result: unknown): Outcome {
  const r = result as { isError?: boolean; content?: Array<{ type?: string; text?: string }> };
  if (r?.isError) return 'error';
  const hasResults = (r?.content ?? []).some((b) => {
    try { const j = JSON.parse(b.text ?? '') as { results?: unknown }; return Array.isArray(j.results) && j.results.length > 0; } catch { return false; }
  });
  return hasResults ? 'ok' : 'no-results';
}

/** Results that came back while some engines refused (captcha, 403, 429) are real but usually smaller. */
export function hasEngineWarnings(result: unknown): boolean {
  return ((result as { content?: Array<{ text?: string }> })?.content ?? []).some((b) => {
    try { const w = (JSON.parse(b.text ?? '') as { engine_warnings?: unknown }).engine_warnings; return Array.isArray(w) && w.length > 0; } catch { return false; }
  });
}

export const loadQueries = (): Array<{ id: string; query: string }> =>
  (JSON.parse(readFileSync(DATA_FILE, 'utf8')) as QuestionFile).questions.map((q) => ({ id: q.id, query: q.question }));

const EXITED = 'server exited';
const EXITED_BEFORE = 'server already exited';

/** `noReply`: the server timed out or exited, as opposed to answering with a JSON-RPC error. */
type Reply = { result?: unknown; error?: { message?: string }; noReply?: true };

/** Newline-delimited JSON-RPC over the server's stdio, in its own process group so one kill ends it and its children. */
export class McpClient {
  readonly child: ChildProcess;
  private pending = new Map<number, (r: Reply) => void>();
  private nextId = 1;
  private gone = false;
  private buf = '';
  private closing = false;
  readonly closed: Promise<void>;
  /** Set when the server ended without being asked to. */
  exit?: { code: number | null; signal: NodeJS.Signals | null };

  /** The tail of the server's stderr, capped at `STDERR_CAP` bytes so a noisy run cannot grow without bound. */
  stderr = '';

  constructor(buildDir: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(process.execPath, [join(buildDir, 'index.js'), 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    this.closed = new Promise((ok) => this.child.once('close', () => ok()));
    this.child.stderr?.setEncoding('utf8');
    this.child.stderr?.on('data', (d: string) => { this.stderr = tailBytes(this.stderr + d); });
    this.child.stdin?.on('error', () => {});
    // Decode as a stream so a character split across two reads is not replaced and the byte count stays exact.
    this.child.stdout?.setEncoding('utf8');
    this.child.stdout?.on('data', (d: string) => this.onData(d));
    // Only requests pending at this moment were cut off by the exit; later ones are never sent (see `request`).
    const fail = () => { this.gone = true; for (const done of this.pending.values()) done({ error: { message: EXITED }, noReply: true }); this.pending.clear(); };
    this.child.once('exit', (code, signal) => { if (!this.closing) this.exit = { code, signal }; fail(); });
    this.child.once('error', fail);
  }

  private onData(d: string): void {
    this.buf += d;
    for (let nl = this.buf.indexOf('\n'); nl >= 0; nl = this.buf.indexOf('\n')) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      let msg: Reply & { id?: number; method?: string };
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.method && msg.id !== undefined) this.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'not supported' } });
      else if (msg.id !== undefined) { this.pending.get(msg.id)?.(msg); this.pending.delete(msg.id); }
    }
  }

  private send(msg: object): void { if (!this.gone) this.child.stdin?.write(`${JSON.stringify(msg)}\n`); }

  notify(method: string): void { this.send({ jsonrpc: '2.0', method }); }

  request(method: string, params: object, timeoutMs: number): Promise<Reply> {
    if (this.gone) return Promise.resolve({ error: { message: EXITED_BEFORE }, noReply: true });
    const id = this.nextId++;
    return new Promise((done) => {
      const timer = setTimeout(() => { this.pending.delete(id); done({ error: { message: `no reply in ${timeoutMs} ms` }, noReply: true }); }, timeoutMs);
      this.pending.set(id, (r) => { clearTimeout(timer); done(r); });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    killGroup(this.child);
    await Promise.race([this.closed, new Promise((ok) => setTimeout(ok, 3000))]);
  }
}

let current: McpClient | undefined;
let tempRoot: string | undefined;
let stopping = false;

export function setRoot(root: string): void { tempRoot = root; stopping = false; }

/** Kill the server's group, wait for it to close, then remove the temp root. Safe to call more than once. */
export async function cleanup(): Promise<void> {
  stopping = true;
  await current?.close();
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}

export interface ServerExit { code: number | null; signal: NodeJS.Signals | null; /** The search in flight when it ended; absent if it ended between searches or at startup. */ queryId?: string; /** No search had been sent yet. */ atStartup?: true }
export interface SurfaceResult { toolsList: Call & { toolCount: number }; searches: Call[]; serverExit?: ServerExit; serverStderr?: string }

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** One server for the whole run, so a first-use model download is paid once, by the first search. */
export async function measureSurface(
  buildDir: string, root: string, queries: Array<{ id: string; query: string }>,
  opts: { timeoutMs?: number; gapMs?: number } = {},
): Promise<SurfaceResult> {
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const env = childEnv(root);
  mkdirSync(env.WIGOLO_DATA_DIR!, { recursive: true });
  mkdirSync(env.TMPDIR!, { recursive: true });
  const client = new McpClient(buildDir, env);
  current = client;
  try {
    const call = async (id: string, method: string, params: object): Promise<{ call: Call; result?: unknown }> => {
      const t0 = Date.now();
      const r = await client.request(method, params, timeoutMs);
      const durationMs = Date.now() - t0;
      if (r.result === undefined) return { call: { id, outcome: r.noReply ? 'no-response' : 'error', bytes: 0, durationMs, error: r.error?.message ?? 'no result' } };
      return { call: { id, outcome: 'ok', bytes: resultBytes(r.result), durationMs }, result: r.result };
    };
    const init = await call('initialize', 'initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'referee-surface', version: '1' },
    });
    if (init.result !== undefined) client.notify('notifications/initialized');
    const list = await call('tools-list', 'tools/list', {});
    const toolCount = (list.result as { tools?: unknown[] } | undefined)?.tools?.length ?? 0;
    const searches: Call[] = [];
    for (const [i, q] of queries.entries()) {
      if (i > 0 && opts.gapMs) await sleep(opts.gapMs);
      if (stopping) break;
      process.stderr.write(`surface: search ${q.id}...\n`);
      const s = await call(q.id, 'tools/call', { name: 'search', arguments: { query: q.query } });
      searches.push(s.result === undefined ? s.call : { ...s.call, outcome: searchOutcome(s.result), ...(hasEngineWarnings(s.result) ? { engineWarnings: true } : {}) });
    }
    // The close event follows the last stderr byte, so waiting for it keeps the tail of a dying server's output.
    if (client.exit) await Promise.race([client.closed, sleep(3000)]);
    // Only a search that was pending when the server ended is blamed; searches attempted afterwards were never sent.
    const queryId = searches.find((s) => s.error === EXITED)?.id;
    const sentAny = searches.some((s) => s.error !== EXITED_BEFORE);
    return {
      toolsList: { ...list.call, ...(init.result === undefined ? { outcome: 'error', error: `initialize failed: ${init.call.error}` } : {}), toolCount }, searches,
      ...(client.stderr ? { serverStderr: client.stderr } : {}),
      ...(client.exit ? { serverExit: { ...client.exit, ...(queryId ? { queryId } : sentAny ? {} : { atStartup: true as const }) } } : {}),
    };
  } finally {
    await client.close();
    current = undefined;
  }
}

export function buildSurfaceReport(runId: string, buildDir: string, r: SurfaceResult): Report {
  const ok = r.searches.filter((s) => s.outcome === 'ok');
  const bytes = ok.map((s) => s.bytes).sort((a, b) => a - b);
  const tokens = ok.map((s) => estimateTokens(s.bytes)).sort((a, b) => a - b);
  const listOk = r.toolsList.outcome === 'ok';
  const m: Record<string, number> = {
    ...(listOk ? { 'surface.toolsListBytes': r.toolsList.bytes, 'surface.toolsListTokens': estimateTokens(r.toolsList.bytes), 'surface.toolCount': r.toolsList.toolCount } : {}),
    ...(ok.length ? {
      'surface.search.medianBytes': median(bytes), 'surface.search.p95Bytes': percentile(bytes, 0.95),
      'surface.search.medianTokens': median(tokens), 'surface.search.p95Tokens': percentile(tokens, 0.95),
    } : {}),
    'surface.search.withResults': ok.length,
    'surface.search.engineWarnings': ok.filter((s) => s.engineWarnings).length,
    'surface.search.noResults': r.searches.filter((s) => s.outcome === 'no-results').length,
    'surface.search.failed': r.searches.filter((s) => s.outcome === 'error' || s.outcome === 'no-response').length,
  };
  const calls = [r.toolsList, ...r.searches];
  const x = r.serverExit;
  const code = x?.code == null ? 'none' : x.code > 0xFFFF ? `${x.code} (0x${x.code.toString(16).toUpperCase()})` : String(x.code);
  const exitText = x && `Server exited ${x.queryId ? `during ${x.queryId}` : x.atStartup ? 'at startup' : 'between searches'}: exit code ${code}, signal ${x.signal ?? 'none'}${r.serverStderr ? `; the server's stderr is in ${SERVER_STDERR}` : ''}`;
  const passed = calls.filter((c) => c.outcome === 'ok').length;
  return {
    runId, set: 'surface', date: new Date().toISOString(), version: buildVersion(buildDir), build: resolve(buildDir),
    machine: { os: `${platform()} ${release()}`, arch: arch(), node: process.version, cpus: cpus().length },
    ...(exitText ? { serverExit: exitText } : {}),
    summary: { total: calls.length, passed, failed: calls.length - passed, durationMs: calls.reduce((n, c) => n + c.durationMs, 0), ...m },
    tasks: calls.map((c) => ({
      taskId: c.id, ok: c.outcome === 'ok', exitCode: c.outcome === 'no-response' ? null : c.outcome === 'error' ? 1 : 0, durationMs: c.durationMs, outcome: c.outcome,
      detail: c.id === r.serverExit?.queryId ? `failed: ${exitText}` : c.error ? `failed: ${c.error.slice(0, 200)}` : `${c.bytes} bytes, ~${estimateTokens(c.bytes)} tokens${c.engineWarnings ? '; engine warnings' : ''}`,
    })),
  };
}

/** Same layout as a referee run so `npm run referee:compare` diffs two surface runs; report.md also states the method. */
export function writeSurfaceReport(runsDir: string, report: Report, serverStderr?: string): string {
  const dir = join(runsDir, report.runId);
  mkdirSync(dir, { recursive: true });
  if (serverStderr) writeFileSync(join(dir, SERVER_STDERR), serverStderr);
  const method = ['## Method', '', `- Size: UTF-8 bytes of the JSON-RPC result as compact JSON, from the stdio MCP server`, `- Tokens: ${TOKEN_RULE}`, `- Search: ${SEARCH_ARGS}`, `- Stats: ${STATS_RULE}`, `- Engine warnings: ${WARNINGS_RULE}`, ''];
  for (const [name, data] of [['report.md', `${renderMarkdown(report)}\n${method.join('\n')}`], ['report.json', JSON.stringify(report, null, 2)]]) {
    writeFileSync(join(dir, `${name}.tmp`), data);
    renameSync(join(dir, `${name}.tmp`), join(dir, name));
  }
  return dir;
}
