import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildSurfaceReport, cleanup, STDERR_CAP, estimateTokens, loadQueries, measureSurface, resultBytes, setRoot, searchOutcome, writeSurfaceReport, type Call,
} from '../../../../benchmarks/referee/surface.js';
import { median, percentile } from '../../../../benchmarks/referee/fetch-score.js';
import { METRICS } from '../../../../benchmarks/referee/gates.js';
import { loadReport } from '../../../../benchmarks/referee/compare.js';

let root: string;
let buildDir: string;
let log: string;

/** A stdio MCP server stand-in: logs every message it gets and answers by query ("hang", "crash", "refuse", "empty"). */
const fakeServer = (logPath: string): string => `
const fs = require('fs');
fs.writeFileSync(${JSON.stringify(logPath)} + '.pid', JSON.stringify({ pid: process.pid, data: process.env.WIGOLO_DATA_DIR, keys: Object.keys(process.env) }));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ method: m.method, params: m.params }) + '\\n');
  if (m.id === undefined) return;
  let result;
  if (m.method === 'initialize') result = { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'f', version: '0' } };
  else if (m.method === 'tools/list') result = { tools: [{ name: 'search', description: 'é', inputSchema: { type: 'object' } }] };
  else {
    const q = m.params.arguments.query;
    if (q === 'hang') return;
    if (q === 'split') {
      const big = { content: [{ type: 'text', text: JSON.stringify({ results: [{ title: 'é😀'.repeat(4000) }] }) }] };
      const line = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: big }) + '\\n');
      const send = (i) => { if (i < line.length) { process.stdout.write(line.subarray(i, i + 1001)); setTimeout(() => send(i + 1001), 2); } };
      return send(0);
    }
    if (q === 'crash') process.exit(1);
    // detached: on Windows a non-detached child is killed when its parent exits, so it could never write after the exit.
    if (q === 'orphan') { require('child_process').spawn(process.execPath, ['-e', "setTimeout(() => process.stderr.write('LATE'), 400)"], { stdio: ['ignore', 'ignore', 'inherit'], detached: true }).unref(); process.stderr.write('EARLY '); process.exit(4); }
    if (q === 'noisy') { process.stderr.write('START' + 'é'.repeat(700000) + 'END', () => process.exit(4)); return; }
    if (q === 'bye') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: '{"results":[{}]}' }] } }) + '\\n', () => process.exit(6)); return; }
    if (q === 'die') { process.stderr.write('TypeError: boom at search\\n'); process.exit(3); }
    result = q === 'refuse' ? { content: [{ type: 'text', text: '{"error":"blocked"}' }], isError: true }
      : { content: [{ type: 'text', text: JSON.stringify({ results: q === 'empty' ? [] : [{ title: q.repeat(10) }], engine_warnings: q === 'degraded' ? [{ engine: 'e', code: 'http_4xx' }] : [] }) }] };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
});`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'surface-test-'));
  buildDir = join(root, 'build');
  mkdirSync(buildDir);
  log = join(root, 'calls.log');
  writeFileSync(join(buildDir, 'index.js'), fakeServer(log));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const call = (id: string, outcome: Call['outcome'], bytes: number): Call => ({ id, outcome, bytes, durationMs: 10 });
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('size and token maths', () => {
  it('counts UTF-8 bytes of compact JSON, not characters', () => {
    expect(resultBytes({ a: 'é' })).toBe(10);
  });
  it('estimates tokens as bytes / 4 rounded up', () => {
    expect([0, 1, 4, 5, 35_000].map(estimateTokens)).toEqual([0, 1, 1, 2, 8750]);
  });
  it('takes the median (mean of the middle pair) and nearest-rank p95', () => {
    const xs = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(median(xs)).toBe(10.5);
    expect(median([1, 2, 9])).toBe(2);
    expect(percentile(xs, 0.95)).toBe(19);
    expect(percentile([7], 0.95)).toBe(7);
  });
});

describe('searchOutcome', () => {
  it('separates results, empty results and refusals', () => {
    expect(searchOutcome({ content: [{ type: 'text', text: '{"results":[{}]}' }] })).toBe('ok');
    expect(searchOutcome({ content: [{ type: 'text', text: '{"results":[]}' }] })).toBe('no-results');
    expect(searchOutcome({ content: [{ type: 'text', text: 'not json' }] })).toBe('no-results');
    expect(searchOutcome({ content: [{ type: 'text', text: '{"results":[{}]}' }], isError: true })).toBe('error');
  });
});

describe('buildSurfaceReport', () => {
  const list = { ...call('tools-list', 'ok', 35_000), toolCount: 10 };
  it('keeps refusals and empty searches out of the median so a refused run cannot look small', () => {
    const searches = [call('q1', 'ok', 1000), { ...call('q2', 'ok', 2000), engineWarnings: true }, call('q3', 'ok', 3001), call('q4', 'error', 90), call('q5', 'no-results', 80), call('q6', 'no-response', 0)];
    const r = buildSurfaceReport('run-a', buildDir, { toolsList: list, searches });
    expect(r.set).toBe('surface');
    expect(r.summary).toMatchObject({
      total: 7, passed: 4, failed: 3,
      'surface.toolsListBytes': 35_000, 'surface.toolsListTokens': 8750, 'surface.toolCount': 10,
      'surface.search.medianBytes': 2000, 'surface.search.p95Bytes': 3001,
      'surface.search.medianTokens': 500, 'surface.search.p95Tokens': 751,
      'surface.search.withResults': 3, 'surface.search.engineWarnings': 1, 'surface.search.noResults': 1, 'surface.search.failed': 2,
    });
    expect(r.tasks.find((t) => t.taskId === 'q6')).toMatchObject({ ok: false, exitCode: null, outcome: 'no-response' });
  });
  it('omits size stats when nothing returned results, rather than reporting zero', () => {
    const r = buildSurfaceReport('run-b', buildDir, { toolsList: { ...call('tools-list', 'error', 0), toolCount: 0, error: 'x' }, searches: [call('q1', 'error', 90)] });
    expect(Object.keys(r.summary).filter((k) => /Bytes|Tokens/.test(k))).toEqual([]);
  });
  it('registers every surface metric for compare, ungated, with smaller sizes and fewer failures as better', () => {
    const r = buildSurfaceReport('run-d', buildDir, { toolsList: list, searches: [call('q1', 'ok', 10)] });
    const keys = Object.keys(r.summary).filter((k) => k.startsWith('surface.'));
    expect(keys).toHaveLength(11);
    for (const k of keys) {
      expect(METRICS[`summary.${k}`], k).toEqual({ direction: k.endsWith('withResults') ? 'higher-better' : 'lower-better', gate: false });
    }
  });
  it('writes a report compare can load, with the token rule stated in report.md', () => {
    const dir = writeSurfaceReport(join(root, 'runs'), buildSurfaceReport('run-c', buildDir, { toolsList: list, searches: [] }));
    expect(loadReport(dir).summary['surface.toolsListBytes']).toBe(35_000);
    const md = readFileSync(join(dir, 'report.md'), 'utf8');
    expect(md).toContain('ceil(UTF-8 bytes / 4)');
    expect(md).toContain('engineWarnings counts searches that returned results while');
    expect(md).toContain('only { query }');
  });
});

it('the measured questions are the 100 of the search set', () => {
  const qs = loadQueries();
  expect(qs).toHaveLength(100);
  expect(qs.every((q) => q.query.length > 10 && /^q\d{3}$/.test(q.id))).toBe(true);
});

describe('a server that exits mid-run', () => {
  const qs = ['fine', 'die', 'after'].map((query, i) => ({ id: `q${i}`, query }));
  it('keeps its stderr and names the exit code and the search in flight', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), qs, { timeoutMs: 10_000 });
    expect(r.searches.map((s) => s.outcome)).toEqual(['ok', 'no-response', 'no-response']);
    const dir = writeSurfaceReport(join(root, 'runs'), buildSurfaceReport('run-s', buildDir, r), r.serverStderr);
    expect(readFileSync(join(dir, 'server-stderr.log'), 'utf8')).toContain('TypeError: boom at search');
    expect(r.serverExit).toEqual({ code: 3, signal: null, queryId: 'q1' });
  });
  it('states the exit in the report', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), qs, { timeoutMs: 10_000 });
    const report = buildSurfaceReport('run-x', buildDir, r);
    expect(report.serverExit).toMatch(/server exited .*q1.*code 3/i);
    const md = readFileSync(join(writeSurfaceReport(join(root, 'runs'), report), 'report.md'), 'utf8');
    expect(md).toMatch(/server exited .*q1.*code 3/i);
  });
  it('names a server that ends at startup, and blames no search', async () => {
    writeFileSync(join(buildDir, 'index.js'), 'process.exit(5);');
    const r = await measureSurface(buildDir, join(root, 'run'), qs, { timeoutMs: 10_000 });
    expect(r.serverExit).toEqual({ code: 5, signal: null, atStartup: true });
    const report = buildSurfaceReport('run-st', buildDir, r);
    expect(report.serverExit).toMatch(/^Server exited at startup: exit code 5, signal none$/);
    expect(report.tasks.filter((t) => /exited during/.test(t.detail ?? ''))).toEqual([]);
  });
  it('names a server that ends between searches, and blames no search', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), ['bye', 'after', 'again'].map((query, i) => ({ id: `q${i}`, query })), { timeoutMs: 10_000, gapMs: 500 });
    expect(r.searches.map((s) => s.outcome)).toEqual(['ok', 'no-response', 'no-response']);
    expect(r.serverExit).toEqual({ code: 6, signal: null });
    const report = buildSurfaceReport('run-bt', buildDir, r);
    expect(report.serverExit).toMatch(/^Server exited between searches: exit code 6/);
    expect(report.tasks.filter((t) => /exited during/.test(t.detail ?? ''))).toEqual([]);
    expect(report.tasks.find((t) => t.taskId === 'q1')?.detail).toBe('failed: server already exited');
  });
  it('puts the exit in its own section and the blamed row alone carries it', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), qs, { timeoutMs: 10_000 });
    const report = buildSurfaceReport('run-sec', buildDir, r);
    expect(report.tasks.filter((t) => /exited during q1/.test(t.detail ?? '')).map((t) => t.taskId)).toEqual(['q1']);
    expect(report.tasks.find((t) => t.taskId === 'q2')?.detail).toBe('failed: server already exited');
    const md = readFileSync(join(writeSurfaceReport(join(root, 'runs'), report, r.serverStderr), 'report.md'), 'utf8');
    expect(md).toMatch(/## Server exited\n\nServer exited during q1: exit code 3, signal none; the server's stderr is in server-stderr.log\n/);
    expect(md.indexOf('## Server exited')).toBeLessThan(md.indexOf('## Method'));
    expect(md.match(/## Method/g)).toHaveLength(1);
  });
  it('mentions the stderr file only when one was kept', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), [{ id: 'q0', query: 'crash' }], { timeoutMs: 10_000 });
    expect(r.serverStderr).toBeUndefined();
    expect(buildSurfaceReport('run-q', buildDir, r).serverExit).toBe('Server exited during q0: exit code 1, signal none');
  });
  it('prints a Windows crash code in hex', () => {
    const r = buildSurfaceReport('run-h', buildDir, { toolsList: { ...call('tools-list', 'ok', 1), toolCount: 1 }, searches: [], serverExit: { code: 3221225477, signal: null } });
    expect(r.serverExit).toBe('Server exited between searches: exit code 3221225477 (0xC0000005), signal none');
  });
  it('waits for the close event, so output a server child writes just after the exit is kept', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), [{ id: 'q0', query: 'orphan' }], { timeoutMs: 10_000 });
    expect(r.serverStderr).toBe('EARLY LATE');
  });
  it('caps stderr at 1 MB counted in bytes, cut on a character boundary', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), [{ id: 'q0', query: 'noisy' }], { timeoutMs: 10_000 });
    expect(Buffer.byteLength(r.serverStderr ?? '')).toBeLessThanOrEqual(STDERR_CAP);
    expect(Buffer.byteLength(r.serverStderr ?? '')).toBeGreaterThan(STDERR_CAP - 4);
    expect(r.serverStderr).not.toContain('START');
    expect(r.serverStderr).not.toContain('\ufffd');
  });
  it('is silent about exits when the server stays up, and writes no stderr file when it said nothing', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), qs.slice(0, 1), { timeoutMs: 5000 });
    expect(r.serverExit).toBeUndefined();
    expect(buildSurfaceReport('run-y', buildDir, r).serverExit).toBeUndefined();
    expect(existsSync(join(writeSurfaceReport(join(root, 'runs'), buildSurfaceReport('run-y', buildDir, r), r.serverStderr), 'server-stderr.log'))).toBe(false);
  });
});

describe('measureSurface over stdio', () => {
  it('handshakes, lists tools, sends only the query, and labels every search outcome', async () => {
    const qs = ['find me', 'refuse', 'empty', 'hang'].map((query, i) => ({ id: `q${i}`, query }));
    const r = await measureSurface(buildDir, join(root, 'run'), qs, { timeoutMs: 1500 });
    const sent = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { method: string; params: { arguments?: object } });
    expect(sent.slice(0, 3).map((m) => m.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list']);
    expect(sent.filter((m) => m.method === 'tools/call').map((m) => m.params.arguments)).toEqual(qs.map((q) => ({ query: q.query })));
    const listed = { tools: [{ name: 'search', description: 'é', inputSchema: { type: 'object' } }] };
    expect(r.toolsList).toMatchObject({ outcome: 'ok', toolCount: 1, bytes: resultBytes(listed) });
    expect(r.searches.map((s) => s.outcome)).toEqual(['ok', 'error', 'no-results', 'no-response']);
    expect(r.searches[0].bytes).toBe(resultBytes({ content: [{ type: 'text', text: JSON.stringify({ results: [{ title: 'find me'.repeat(10) }], engine_warnings: [] }) }] }));
    const child = JSON.parse(readFileSync(`${log}.pid`, 'utf8')) as { pid: number; data: string; keys: string[] };
    expect(child.data.startsWith(join(root, 'run'))).toBe(true);
    expect(child.keys.filter((k) => k.startsWith('WIGOLO_') && !['WIGOLO_DATA_DIR', 'WIGOLO_CONFIG_PATH'].includes(k))).toEqual([]);
    expect(alive(child.pid)).toBe(false);
  });
  it('counts exact bytes when the reply is cut inside multi-byte characters', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), [{ id: 'q0', query: 'split' }], { timeoutMs: 10_000 });
    const big = { content: [{ type: 'text', text: JSON.stringify({ results: [{ title: 'é😀'.repeat(4000) }] }) }] };
    expect(r.searches[0]).toMatchObject({ outcome: 'ok', bytes: resultBytes(big) });
  });
  it('flags a search that returned results while engines refused', async () => {
    const r = await measureSurface(buildDir, join(root, 'run'), ['degraded', 'clean'].map((query, i) => ({ id: `q${i}`, query })), { timeoutMs: 5000 });
    expect(r.searches.map((s) => [s.outcome, !!s.engineWarnings])).toEqual([['ok', true], ['ok', false]]);
  });
  it('marks every search after a server crash as no-response instead of hanging', async () => {
    const qs = ['crash', 'after'].map((query, i) => ({ id: `q${i}`, query }));
    const r = await measureSurface(buildDir, join(root, 'run'), qs, { timeoutMs: 10_000 });
    expect(r.searches.map((s) => s.outcome)).toEqual(['no-response', 'no-response']);
  });
});

const waitForSearch = async (): Promise<{ pid: number; data: string }> => {
  for (const end = Date.now() + 20_000; !(existsSync(log) && readFileSync(log, 'utf8').includes('tools/call')); ) {
    if (Date.now() > end) throw new Error('search never started');
    await new Promise((r) => setTimeout(r, 50));
  }
  return JSON.parse(readFileSync(`${log}.pid`, 'utf8')) as { pid: number; data: string };
};

describe('cleanup', () => {
  it('stops the server mid-search, removes the temp root and starts no further search', async () => {
    const runRoot = join(root, 'run');
    setRoot(runRoot);
    const run = measureSurface(buildDir, runRoot, ['hang', 'next'].map((query, i) => ({ id: `q${i}`, query })), { timeoutMs: 20_000 });
    const child = await waitForSearch();
    await cleanup();
    expect(alive(child.pid)).toBe(false);
    expect(existsSync(runRoot)).toBe(false);
    const r = await run;
    expect(r.serverExit).toBeUndefined();
    expect(r.searches.map((s) => s.id)).toEqual(['q0']);
    setRoot(root);
  }, 30_000);
});

describe('surface-cli', () => {
  const cli = resolve('benchmarks/referee/surface-cli.ts');
  it('rejects --build without a value', async () => {
    const c = spawn(process.execPath, ['--import', 'tsx', cli, '--build'], { stdio: 'ignore' });
    expect(await new Promise((ok) => c.once('exit', ok))).toBe(2);
  });
});

// Windows ends a child on kill('SIGINT') without running its handler, so delivery is checked where the OS delivers it.
describe.runIf(process.platform !== 'win32')('surface-cli signal handling', () => {
  const cli = resolve('benchmarks/referee/surface-cli.ts');
  it('on SIGINT exits 130, kills the server and removes the temp root', async () => {
    writeFileSync(join(buildDir, 'index.js'), fakeServer(log).replace("const q = m.params.arguments.query;", "const q = 'hang';"));
    const c = spawn(process.execPath, ['--import', 'tsx', cli, '--build', buildDir, '--run', 'never-written'], { stdio: 'ignore' });
    const child = await waitForSearch();
    c.kill('SIGINT');
    expect(await new Promise((ok) => c.once('exit', ok))).toBe(130);
    expect(alive(child.pid)).toBe(false);
    expect(existsSync(resolve(child.data, '..', '..'))).toBe(false);
    expect(existsSync(resolve('benchmarks/referee/runs/never-written'))).toBe(false);
  }, 30_000);
});
