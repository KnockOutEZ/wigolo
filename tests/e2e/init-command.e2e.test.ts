import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const projectRoot = join(import.meta.dirname, '..', '..');

// Use Node directly so Windows needs no shell shim and exit codes belong to the CLI.
function init(...args: string[]) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'init', ...args], {
    cwd: projectRoot,
    encoding: 'utf-8',
    timeout: 30000,
    env: { ...process.env, NO_COLOR: '1' },
  });
  if (result.error) throw result.error;
  return result;
}

describe('wigolo init (E2E)', () => {
  it('prints usage and exits 0 on --help; documents headless-first + --wizard', () => {
    const r = init('--help');

    expect(r.status).toBe(0);
    expect(r.stderr).toContain('Usage: wigolo init');
    // The retired --non-interactive alias still parses but is no longer
    // advertised — unattended IS the default, so the help must not resurrect it.
    expect(r.stderr).not.toContain('--non-interactive');
    expect(r.stderr).toContain('--agents');
    expect(r.stderr).toContain('--skip-verify');
    // Headless-first surface: --wizard opts into Ink, --warmup opts into pre-cache.
    expect(r.stderr).toContain('--wizard');
    expect(r.stderr).toContain('--warmup');
    expect(r.stderr).toMatch(/first use|pre-download|download/i);
  }, 35000);

  it('exits 2 on unknown flag', () => {
    const r = init('--not-a-real-flag');

    expect(r.status).toBe(2);
    expect(r.stderr).toContain('--not-a-real-flag');
  }, 35000);

  it('exits 2 on an unknown agent id (fast parser reject, no warmup)', () => {
    // Reject invalid agent IDs before setup can run.
    const r = init('--non-interactive', '--agents=not-a-real-agent');

    expect(r.status).toBe(2);
    expect(r.stderr).toContain('not-a-real-agent');
  }, 35000);
});
