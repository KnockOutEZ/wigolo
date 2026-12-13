import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

describe('build output (tsup)', () => {
  const sentinel = join('dist', 'worker-' + randomUUID());

  beforeAll(() => {
    mkdirSync('dist', { recursive: true });
    writeFileSync(sentinel, 'in use');
  });

  afterAll(() => rmSync(sentinel, { force: true }));

  it('preserves shared output needed by parallel server tests during a clean build', () => {
    expect(readFileSync(sentinel, 'utf8')).toBe('in use');
  });

  let root: string;
  const output = (file: string) => join(root, 'dist', file);

  beforeAll(() => {
    // A clean build must not delete the server files used by parallel end-to-end tests.
    root = mkdtempSync('.build-test-');
    for (const input of ['src', 'package.json', 'tsconfig.json', 'tsconfig.build.json', 'tsup.config.ts']) {
      cpSync(input, join(root, input), { recursive: true });
    }
    execSync('npm run build', { cwd: root, stdio: 'pipe' });
  }, 120_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it('emits dist/index.js', () => {
    expect(existsSync(output('index.js'))).toBe(true);
  });

  it('emits type declarations', () => {
    expect(existsSync(output('index.d.ts'))).toBe(true);
    expect(existsSync(output('types.d.ts'))).toBe(true);
  });

  it('ships zero Python (no dist/scripts or dist/python)', () => {
    // Phase 4 removed the Python reranker subprocess. The build no longer
    // copies any Python assets — its absence is the contract we assert.
    expect(existsSync(output('scripts'))).toBe(false);
    expect(existsSync(output('python'))).toBe(false);
  });

  it('produces sourcemaps', () => {
    expect(existsSync(output('index.js.map'))).toBe(true);
  });

  it('respects bin shebang', () => {
    const content = readFileSync(output('index.js'), 'utf-8');
    expect(content.startsWith('#!')).toBe(true);
  });
});
