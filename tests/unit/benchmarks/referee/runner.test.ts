import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSet, findUnfinishedRun, browserCachePath } from '../../../../benchmarks/referee/runner.js';
import { parseArgs } from '../../../../benchmarks/referee/args.js';
import type { RefereeSet } from '../../../../benchmarks/referee/types.js';

// A stand-in build: records every invocation and echoes the environment it was given.
const FAKE_BUILD = `
const fs = require('fs'); const os = require('os');
fs.appendFileSync(process.env.CALLS_FILE, process.argv[2 + 1] + '\\n');
if (process.argv.includes('boom')) { process.stderr.write('bad'); process.exit(3); }
if (process.argv.includes('hang')) {
  require('child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'inherit' });
  setInterval(() => {}, 1000);
} else
process.stdout.write(JSON.stringify({ plugins: process.env.WIGOLO_PLUGINS_DIR, auth: process.env.WIGOLO_AUTH_STATE_PATH, pw: process.env.PLAYWRIGHT_BROWSERS_PATH, home: os.homedir(), dataDir: process.env.WIGOLO_DATA_DIR, config: process.env.WIGOLO_CONFIG_PATH }));
`;

const set: RefereeSet = {
  name: 'unit',
  tasks: ['a', 'b', 'c'].map((id) => ({ id, args: () => ['fetch', id] })),
};

let root: string;
let runsDir: string;
let buildDir: string;
let calls: string;
let saved: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'referee-test-'));
  runsDir = join(root, 'runs');
  buildDir = join(root, 'build');
  calls = join(root, 'calls.log');
  mkdirSync(buildDir);
  writeFileSync(join(buildDir, 'index.js'), FAKE_BUILD);
  saved = process.env.CALLS_FILE;
  process.env.CALLS_FILE = calls;
});

afterEach(() => {
  if (saved === undefined) delete process.env.CALLS_FILE; else process.env.CALLS_FILE = saved;
  rmSync(root, { recursive: true, force: true });
});

const invoked = (): string[] => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean) : []);

describe('referee runner', () => {
  it('writes one trace per task and a report with date, version, machine and summary', async () => {
    const { runDir, report } = await runSet({ set, buildDir, runsDir });
    expect(readdirSync(join(runDir, 'traces')).sort()).toEqual(['a.json', 'b.json', 'c.json']);
    expect(report.summary).toMatchObject({ total: 3, passed: 3, failed: 0 });
    expect(report.machine.node).toBe(process.version);
    expect(report.version).toMatch(/\+/);
    expect(Date.parse(report.date)).not.toBeNaN();
    expect(readFileSync(join(runDir, 'report.md'), 'utf8')).toContain('| a | pass |');
    expect(JSON.parse(readFileSync(join(runDir, 'report.json'), 'utf8')).runId).toBe(report.runId);
  });

  it('never points a child at the real user data directory', async () => {
    const { runDir } = await runSet({ set, buildDir, runsDir });
    const real = join(homedir(), '.wigolo');
    for (const id of ['a', 'b', 'c']) {
      const { result } = JSON.parse(readFileSync(join(runDir, 'traces', `${id}.json`), 'utf8'));
      for (const p of [result.dataDir, result.config, result.home]) {
        expect(p.startsWith(runDir)).toBe(true);
        expect(p.startsWith(real)).toBe(false);
      }
    }
  });

  it('resumes: finished tasks are not re-run, so a crash loses at most one task', async () => {
    // Simulate a crash after task a: its trace exists, plus a half-written temp file for b.
    const runDir = join(runsDir, 'unit-crashed');
    mkdirSync(join(runDir, 'traces'), { recursive: true });
    const done = { taskId: 'a', args: ['fetch', 'a'], ok: true, exitCode: 0, durationMs: 1, startedAt: 'x', result: { kept: true }, stderrTail: '' };
    writeFileSync(join(runDir, 'traces', 'a.json'), JSON.stringify(done));
    writeFileSync(join(runDir, 'run.json'), JSON.stringify({ set: 'unit', build: buildDir, buildVersion: 'unknown+nogit' }));
    writeFileSync(join(runDir, 'traces', 'b.json.tmp'), '{"half');

    expect(findUnfinishedRun(runsDir, 'unit')).toBe('unit-crashed');
    const { skipped, report } = await runSet({ set, buildDir, runsDir });
    expect(skipped).toEqual(['a']);
    expect(invoked().sort()).toEqual(['b', 'c']);
    expect(JSON.parse(readFileSync(join(runDir, 'traces', 'a.json'), 'utf8')).result).toEqual({ kept: true });
    expect(report.summary.total).toBe(3);
    expect(findUnfinishedRun(runsDir, 'unit')).toBeUndefined();
  });

  it('records a failing task as a failed trace instead of aborting the run', async () => {
    const failing: RefereeSet = { name: 'unit', tasks: [{ id: 'bad', args: () => ['boom'] }, { id: 'ok', args: () => ['fetch', 'ok'] }] };
    const { report } = await runSet({ set: failing, buildDir, runsDir });
    expect(report.summary).toMatchObject({ total: 2, passed: 1, failed: 1 });
    expect(report.tasks[0]).toMatchObject({ taskId: 'bad', ok: false, exitCode: 3 });
  });

  it('drops inherited WIGOLO_* settings so a child cannot write outside the sandbox', async () => {
    process.env.WIGOLO_PLUGINS_DIR = join(root, 'elsewhere');
    process.env.WIGOLO_AUTH_STATE_PATH = join(root, 'auth.json');
    try {
      const { runDir } = await runSet({ set, buildDir, runsDir });
      const { result } = JSON.parse(readFileSync(join(runDir, 'traces', 'a.json'), 'utf8'));
      expect(result.plugins).toBeUndefined();
      expect(result.auth).toBeUndefined();
    } finally {
      delete process.env.WIGOLO_PLUGINS_DIR;
      delete process.env.WIGOLO_AUTH_STATE_PATH;
    }
  });

  it('points the browser cache at the real one, not the sandboxed HOME, so no per-task browser install', async () => {
    const saved = process.env.PLAYWRIGHT_BROWSERS_PATH;
    delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    try {
      const { runDir } = await runSet({ set, buildDir, runsDir });
      const { result } = JSON.parse(readFileSync(join(runDir, 'traces', 'a.json'), 'utf8'));
      expect(result.pw).toContain('ms-playwright');
      expect(result.pw.startsWith(runDir)).toBe(false);
      process.env.PLAYWRIGHT_BROWSERS_PATH = '/custom/browsers';
      const second = await runSet({ set, buildDir, runsDir, runId: 'unit-custom' });
      expect(JSON.parse(readFileSync(join(second.runDir, 'traces', 'a.json'), 'utf8')).result.pw).toBe('/custom/browsers');
    } finally {
      if (saved === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = saved;
    }
  });

  it('resumes only runs of the exact same set, not one whose name merely starts with it', async () => {
    await runSet({ set: { name: 'toy-big', tasks: [] }, buildDir, runsDir, runId: 'toy-big-1' });
    rmSync(join(runsDir, 'toy-big-1', 'report.json'));
    expect(findUnfinishedRun(runsDir, 'toy')).toBeUndefined();
    expect(findUnfinishedRun(runsDir, 'toy-big')).toBe('toy-big-1');
  });

  it('reruns a task whose trace is corrupt or empty instead of crashing', async () => {
    const runDir = join(runsDir, 'unit-corrupt');
    mkdirSync(join(runDir, 'traces'), { recursive: true });
    writeFileSync(join(runDir, 'run.json'), JSON.stringify({ set: 'unit', build: buildDir, buildVersion: 'unknown+nogit' }));
    writeFileSync(join(runDir, 'traces', 'a.json'), '');
    writeFileSync(join(runDir, 'traces', 'b.json'), '{"taskId":');
    const { skipped } = await runSet({ set, buildDir, runsDir, runId: 'unit-corrupt' });
    expect(skipped).toEqual([]);
    expect(invoked().sort()).toEqual(['a', 'b', 'c']);
  });

  it('kills the whole process group on timeout so a lingering descendant cannot hang the run', async () => {
    const hang: RefereeSet = { name: 'unit', tasks: [{ id: 'hang', args: () => ['hang'] }] };
    const t0 = Date.now();
    const { report } = await runSet({ set: hang, buildDir, runsDir, taskTimeoutMs: 800 });
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(report.tasks[0].ok).toBe(false);
  });

  it('rejects task ids that are not safe file names', async () => {
    const bad: RefereeSet = { name: 'unit', tasks: [{ id: '../escape', args: () => [] }] };
    await expect(runSet({ set: bad, buildDir, runsDir })).rejects.toThrow(/invalid task id/);
  });

  it('resumes with the same build but refuses a different one before reading any trace', async () => {
    const { runDir } = await runSet({ set, buildDir, runsDir, runId: 'unit-id' });
    rmSync(join(runDir, 'report.json'));
    const other = join(root, 'other');
    mkdirSync(other);
    writeFileSync(join(other, 'index.js'), FAKE_BUILD);
    writeFileSync(calls, '');
    await expect(runSet({ set, buildDir: other, runsDir, runId: 'unit-id' })).rejects.toThrow(/started with build/);
    expect(invoked()).toEqual([]);
    const again = await runSet({ set, buildDir, runsDir, runId: 'unit-id' });
    expect(again.skipped).toEqual(['a', 'b', 'c']);
  });
});

describe('referee run identity', () => {
  it('refuses to resume a run under a different set, and one with traces but no manifest', async () => {
    const { runDir } = await runSet({ set, buildDir, runsDir, runId: 'shared-id' });
    writeFileSync(calls, '');
    await expect(runSet({ set: { ...set, name: 'other' }, buildDir, runsDir, runId: 'shared-id' })).rejects.toThrow(/belongs to set unit/);
    expect(invoked()).toEqual([]);
    rmSync(join(runDir, 'run.json'));
    await expect(runSet({ set, buildDir, runsDir, runId: 'shared-id' })).rejects.toThrow(/no readable run\.json/);
  });
});

describe('referee args', () => {
  it('rejects a value flag with no operand instead of silently using the default', () => {
    expect(() => parseArgs(['--set', 'toy', '--build'])).toThrow(/--build needs a value/);
    expect(() => parseArgs(['--set', '--run', 'x'])).toThrow(/--set needs a value/);
    expect(parseArgs(['--set', 'toy', '--run', 'r1'])).toEqual({ set: 'toy', run: 'r1' });
  });

  it('refuses an unknown flag, a stray argument or a repeated flag, so a typo cannot start a run on defaults', () => {
    expect(() => parseArgs(['--set', 'toy', '--bulid', 'dist'])).toThrow(/unknown flag "--bulid"/);
    expect(() => parseArgs(['--set=toy'])).toThrow(/unknown flag "--set=toy"/);
    expect(() => parseArgs(['--set', 'toy', 'dist'])).toThrow(/unexpected argument "dist"/);
    // Rich-text editors turn "--" into a dash character; that token is not the flag, even though its tail is a name.
    expect(() => parseArgs(['–-set', 'toy'])).toThrow(/unexpected argument "–-set"/);
    expect(() => parseArgs(['--set', 'toy', '--set', 'off-topic'])).toThrow(/--set given twice/);
    expect(parseArgs(['--run', 'r1', '--build', 'b', '--set', 'toy'])).toEqual({ set: 'toy', build: 'b', run: 'r1' });
  });

  it('refuses a flag the command does not take, even one another referee command takes', () => {
    expect(() => parseArgs(['--set', 'toy'], ['build', 'run'])).toThrow(/unknown flag "--set"/);
    expect(parseArgs(['--build', 'b', '--run', 'r1'], ['build', 'run'])).toEqual({ build: 'b', run: 'r1' });
  });
});

describe('referee run discovery and cache path', () => {
  it('resumes the newest unfinished run by creation time, not by id order', () => {
    const runsDir = mkdtempSync(join(tmpdir(), 'referee-ids-'));
    try {
      for (const [id, createdAt] of [['z-trial', '2026-01-01T00:00:00Z'], ['a-trial', '2026-02-01T00:00:00Z']]) {
        mkdirSync(join(runsDir, id));
        writeFileSync(join(runsDir, id, 'run.json'), JSON.stringify({ set: 'toy', createdAt }));
      }
      expect(findUnfinishedRun(runsDir, 'toy')).toBe('a-trial');
    } finally {
      rmSync(runsDir, { recursive: true, force: true });
    }
  });

  it('resolves the real browser cache per platform, honouring overrides and XDG_CACHE_HOME', () => {
    const h = join('/', 'home', 'u');
    expect(browserCachePath('linux', { PLAYWRIGHT_BROWSERS_PATH: '/pw' }, h)).toBe('/pw');
    expect(browserCachePath('linux', { XDG_CACHE_HOME: '/xdg' }, h)).toBe(join('/xdg', 'ms-playwright'));
    expect(browserCachePath('linux', {}, h)).toBe(join(h, '.cache', 'ms-playwright'));
    expect(browserCachePath('darwin', {}, h)).toBe(join(h, 'Library', 'Caches', 'ms-playwright'));
    expect(browserCachePath('win32', { LOCALAPPDATA: '/la' }, h)).toBe(join('/la', 'ms-playwright'));
  });
});
