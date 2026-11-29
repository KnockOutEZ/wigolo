import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildRuntimeReport, childEnv, cleanup, findLeftovers, jsonEnd, parsePs, runStep, setRoot, treeRss, writeReport, type StepResult,
} from '../../../../benchmarks/referee/runtime.js';
import { loadReport } from '../../../../benchmarks/referee/compare.js';

const PS = `
  100     1  51200 node /b/index.js fetch x
  101   100  20480 /cache/chrome --type=renderer
  102   101  10240 /cache/chrome --type=gpu
  200     1  99999 /usr/bin/unrelated
`;

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (cond: () => boolean, ms = 5000): Promise<void> => {
  for (const end = Date.now() + ms; !cond(); ) {
    if (Date.now() > end) throw new Error('condition not met');
    await new Promise((r) => setTimeout(r, 25));
  }
};

let root: string;
let buildDir: string;
const fake = (code: string): void => writeFileSync(join(buildDir, 'index.js'), code);
const step = (id: string, timeoutMs = 10_000) =>
  runStep({ id, buildDir, args: ['fetch', 'x'], env: { PATH: process.env.PATH }, timeoutMs, done: 'json', markers: [root], check: () => true });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'runtime-test-'));
  buildDir = join(root, 'build');
  mkdirSync(buildDir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('runtime measurement helpers', () => {
  it('splits the main process from its whole descendant tree, so browser memory is reported on its own line', () => {
    const t = treeRss(parsePs(PS), 100);
    expect(t.mainBytes).toBe(51200 * 1024);
    expect(t.childBytes).toBe((20480 + 10240) * 1024);
    expect(t.descendants.map((r) => r.pid).sort()).toEqual([101, 102]);
  });

  it('finds the end of the JSON result even with braces and escaped quotes inside strings', () => {
    const doc = '{"a":"} \\" {","b":[1,{"c":2}]}';
    expect(jsonEnd(`  ${doc}\nlog after`)).toBe(doc.length + 2);
    expect(jsonEnd(doc.slice(0, -1))).toBe(-1);
    expect(jsonEnd('0.3.4\n')).toBe(-1);
  });

  it('counts seen descendants and processes pointing into the temp root as left behind, but never the referee itself', () => {
    const rows = parsePs(`
  300     1  1000 /cache/chrome --type=renderer
  301     1  1000 node /tmp/root-x/home/.wigolo/worker.js
  302     1  1000 node runtime-cli.ts --build /tmp/root-x
  303     1  1000 /usr/bin/other
  304     1  1000 /cache/chrome --reused-pid`);
    const seen = new Map([[300, '/cache/chrome --type=renderer'], [304, '/cache/chrome --type=renderer']]);
    expect(findLeftovers(rows, seen, ['/tmp/root-x'], new Set([302])).map((r) => r.pid)).toEqual([300, 301]);
  });

  it('builds the child env from an allowlist, so parent proxies, NODE_OPTIONS and browser paths cannot leak in', () => {
    const env = childEnv('/r', {
      PATH: '/bin', LC_ALL: 'C', HTTPS_PROXY: 'http://p', NODE_OPTIONS: '--inspect', PLAYWRIGHT_BROWSERS_PATH: '/real', WIGOLO_X: '1', HOME: '/Users/me',
    });
    expect(env.PATH).toBe('/bin');
    expect(env.LC_ALL).toBe('C');
    for (const k of ['HTTPS_PROXY', 'NODE_OPTIONS', 'WIGOLO_X']) expect(env[k]).toBeUndefined();
    for (const k of ['HOME', 'WIGOLO_DATA_DIR', 'PLAYWRIGHT_BROWSERS_PATH', 'XDG_CACHE_HOME', 'LOCALAPPDATA', 'npm_config_cache']) {
      expect(env[k]?.startsWith('/r')).toBe(true);
    }
  });

  it('omits a metric whose step failed and reports the failure text, so a failure never reads as a small number', () => {
    const base: StepResult = { id: 'version', ok: true, exitCode: 0, totalMs: 900, workMs: 850, exitLagMs: 50, mainPeakBytes: 8e7, childPeakBytes: 0, leftovers: [] };
    const report = buildRuntimeReport('r1', buildDir, [
      base,
      { ...base, id: 'warm-fetch', ok: false, exitCode: 1, workMs: undefined, exitLagMs: undefined, error: 'exit 1: boom' },
    ]);
    expect(report.summary['runtime.versionPeakRssBytes']).toBe(8e7);
    expect(report.summary['runtime.warmFetchMs']).toBeUndefined();
    expect(report.summary['runtime.exitLagMs']).toBeUndefined();
    expect(report.summary['runtime.leftoverProcesses']).toBe(0);
    expect(report.tasks[1].detail).toContain('boom');
    const dir = writeReport(join(root, 'runs'), report);
    expect(loadReport(dir).summary['runtime.versionPeakRssBytes']).toBe(8e7);
    expect(readFileSync(join(dir, 'report.md'), 'utf8')).toContain('runtime.versionPeakRssBytes');
  });
});

describe('runStep', () => {
  it('measures the lag between the end of the JSON result and process exit', async () => {
    fake(`process.stdout.write('{"ok":true}'); setTimeout(() => {}, 400);`);
    const r = await step('lag');
    expect(r.ok).toBe(true);
    expect(r.exitLagMs).toBeGreaterThanOrEqual(300);
    expect(r.mainPeakBytes).toBeGreaterThan(0);
  });

  it('reports and kills a process the build leaves behind', async () => {
    fake(`const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { detached: true, stdio: 'ignore' });
      c.unref(); setTimeout(() => process.stdout.write('{}'), 500);`);
    const r = await step('leak');
    expect(r.leftovers).toHaveLength(1);
    await until(() => !alive(r.leftovers[0].pid));
  });

  it('marks a hung step failed at its timeout instead of hanging', async () => {
    fake('setInterval(() => {}, 1000);');
    const r = await step('hang', 500);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/timed out/);
  });
});

describe('cleanup', () => {
  it('kills a child that keeps writing into the temp root before removing it, so nothing recreates the root', async () => {
    const out = join(root, 'home', 'out.log');
    fake(`const c = require('child_process').spawn(process.execPath, ['-e',
      "const fs=require('fs');const p=process.argv[1];setInterval(()=>{fs.mkdirSync(require('path').dirname(p),{recursive:true});fs.appendFileSync(p,'x')},10)", ${JSON.stringify(out)}],
      { detached: true, stdio: 'ignore' }); c.unref(); setInterval(() => {}, 1000);`);
    setRoot(root);
    void step('writer', 60_000);
    await until(() => existsSync(out));
    await cleanup();
    expect(existsSync(root)).toBe(false);
    await new Promise((r) => setTimeout(r, 200));
    expect(existsSync(root)).toBe(false);
  });
});

describe('referee:runtime signal handling', () => {
  it('on SIGTERM kills the writing child, removes its temp root and exits 143', async () => {
    const tmp = join(root, 'tmp');
    mkdirSync(tmp);
    fake(`const fs = require('fs'); setInterval(() => fs.appendFileSync(require('path').join(process.env.HOME, 'out.log'), 'x'), 10);`);
    const cli = spawn(process.execPath, ['--import', 'tsx', join(__dirname, '../../../../benchmarks/referee/runtime-cli.ts'), '--build', buildDir], {
      env: { PATH: process.env.PATH, TMPDIR: tmp }, stdio: 'ignore',
    });
    const exited = new Promise<number | null>((ok) => cli.once('exit', ok));
    await until(() => readdirSync(tmp).some((d) => existsSync(join(tmp, d, 'home', 'out.log'))), 15_000);
    cli.kill('SIGTERM');
    expect(await exited).toBe(143);
    expect(readdirSync(tmp).filter((d) => d.startsWith('wigolo-runtime-'))).toEqual([]);
  }, 30_000);
});
