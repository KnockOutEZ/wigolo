import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSet, findUnfinishedRun } from '../../../../benchmarks/referee/runner.js';
import type { RefereeSet } from '../../../../benchmarks/referee/types.js';

// A stand-in build: records every invocation and echoes the environment it was given.
const FAKE_BUILD = `
const fs = require('fs'); const os = require('os');
fs.appendFileSync(process.env.CALLS_FILE, process.argv[2 + 1] + '\\n');
if (process.argv.includes('boom')) { process.stderr.write('bad'); process.exit(3); }
process.stdout.write(JSON.stringify({ home: os.homedir(), dataDir: process.env.WIGOLO_DATA_DIR, config: process.env.WIGOLO_CONFIG_PATH }));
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
});
