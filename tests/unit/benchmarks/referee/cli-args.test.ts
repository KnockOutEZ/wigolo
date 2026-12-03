import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// A typo in a referee flag used to be ignored and a real run started: the size run downloads about 1 GB.
// Each command must refuse an unknown flag or stray argument with exit 2 and the usage line, before any work.
// Every command is pointed at an empty build and a fake npm, so a regression fails fast instead of downloading.

const tmp = mkdtempSync(join(tmpdir(), 'referee-cli-args-'));
const emptyBuild = join(tmp, 'build');
const fakeNpm = join(tmp, 'npm-cli.js');
writeFileSync(fakeNpm, 'process.exit(1);');
const runsDir = resolve('benchmarks/referee/runs');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function run(cli: string, args: string[]): Promise<{ code: number | null; stderr: string; stdout: string }> {
  const c = spawn(process.execPath, ['--import', 'tsx', resolve('benchmarks/referee', cli), ...args], {
    env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, npm_execpath: fakeNpm },
  });
  let stderr = '';
  let stdout = '';
  c.stderr.on('data', (d) => { stderr += d; });
  c.stdout.on('data', (d) => { stdout += d; });
  const timer = setTimeout(() => c.kill('SIGKILL'), 20_000);
  return new Promise((ok) => c.once('close', (code) => { clearTimeout(timer); ok({ code, stderr, stdout }); }));
}

const COMMANDS = [
  { name: 'referee', cli: 'cli.ts', known: ['--set', 'toy', '--build', emptyBuild], foreign: ['--published', '0.3.4'] },
  { name: 'referee:runtime', cli: 'runtime-cli.ts', known: ['--build', emptyBuild], foreign: ['--set', 'toy'] },
  { name: 'referee:surface', cli: 'surface-cli.ts', known: ['--build', emptyBuild], foreign: ['--set', 'toy'] },
  { name: 'referee:size', cli: 'measure-size-cli.ts', known: [] as string[], foreign: ['--build', emptyBuild] },
];

describe.each(COMMANDS)('$name refuses what it does not know', ({ name, cli, known, foreign }) => {
  it.each([
    ['an unknown flag', ['--bulid', 'dist'], /unknown flag "--bulid"/],
    ['a flag only another referee command takes', foreign, new RegExp(`unknown flag "${foreign[0]}"`)],
    ['a stray argument', ['dist'], /unexpected argument "dist"/],
    ['a repeated flag', ['--run', 'a', '--run', 'b'], /--run given twice/],
  ])('%s exits 2 with the usage line and starts no run', async (_what, extra, reason) => {
    const runId = `cli-args-${cli.replace(/\W/g, '-')}-${process.pid}`;
    const runDir = join(runsDir, runId);
    try {
      const r = await run(cli, [...known, '--run', runId, ...extra]);
      expect(r.code).toBe(2);
      expect(r.stderr).toMatch(reason);
      expect(r.stderr).toContain(`usage: npm run ${name} --`);
      expect(r.stderr).not.toMatch(/measuring|downloads/);
      expect(r.stdout).toBe('');
      expect(existsSync(runDir)).toBe(false);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 30_000);
});
