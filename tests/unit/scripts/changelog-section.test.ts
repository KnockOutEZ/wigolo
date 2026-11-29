import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'changelog-section.mjs');

const run = (...args: string[]) =>
  spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });

const FIXTURE = `# Changelog

## Unreleased

## v2.0.0 — 2026-02-01

Second line summary.

### Fixed
- thing two

## [1.5.0] - unreleased

- bracketed heading

## v1.0.0 — 2026-01-01

- last section entry
`;

describe('changelog-section', () => {
  let dir: string;
  let fixture: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cl-'));
    fixture = join(dir, 'CHANGELOG.md');
    writeFileSync(fixture, FIXTURE);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('returns only the requested section, stopping at the next heading', () => {
    const r = run('2.0.0', fixture);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('Second line summary.\n\n### Fixed\n- thing two\n');
  });

  it('accepts a v prefix, same as a release tag name', () => {
    expect(run('v2.0.0', fixture).stdout).toBe(run('2.0.0', fixture).stdout);
  });

  it('reads the last section to end of file', () => {
    expect(run('1.0.0', fixture).stdout).toBe('- last section entry\n');
  });

  it('matches bracketed headings', () => {
    expect(run('1.5.0', fixture).stdout).toBe('- bracketed heading\n');
  });

  it('fails loudly for a version with no entry, so a release cannot ship notes-less', () => {
    const r = run('9.9.9', fixture);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('no CHANGELOG.md section for 9.9.9');
  });

  it('fails for an empty section such as Unreleased', () => {
    const r = run('Unreleased', fixture);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('empty');
  });

  it('does not match a version by prefix', () => {
    expect(run('2.0', fixture).status).toBe(1);
  });

  it('extracts the real v0.3.4 and v0.3.3 entries', () => {
    const a = run('v0.3.4');
    expect(a.status).toBe(0);
    expect(a.stdout).toContain('WIGOLO_SERVE_ALLOWED_ORIGINS');
    expect(a.stdout).not.toContain('Single-file binaries');
    const b = run('v0.3.3');
    expect(b.status).toBe(0);
    expect(b.stdout).toContain('Single-file binaries');
    expect(b.stdout).not.toContain('## v0.3.2');
  });
});
