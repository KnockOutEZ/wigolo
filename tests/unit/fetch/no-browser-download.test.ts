import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, it, expect } from 'vitest';

/**
 * WHY: the browser engine is a ~500 MB download. It may start only from a
 * command the user typed (`wigolo warmup`, `wigolo doctor --fix`) or a yes at
 * the setup prompt; never from a fetch, the MCP server, or the daemon. The
 * installer lives in `src/cli/warmup.ts`. This test fails when any other module
 * starts reaching it, so a new download path has to be added here on purpose.
 */

const SRC = join(__dirname, '..', '..', '..', 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = sourceFiles(SRC).map((path) => ({ path: relative(SRC, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

describe('no browser download without the user asking', () => {
  it('runs the browser installer only from the warmup module', () => {
    const spawnsInstaller = files.filter(({ text }) => /\[\s*cli\s*,\s*'install'/.test(text) || /playwright(?:-core)?\/cli/.test(text));
    expect(spawnsInstaller.map((f) => f.path)).toEqual(['cli/warmup.ts']);
  });

  it('reaches the warmup module only from the warmup, doctor and init commands', () => {
    const importers = files
      .filter(({ path, text }) => path !== 'cli/warmup.ts' && /from ['"]\.{1,2}\/(?:cli\/)?warmup\.js['"]|import\(['"]\.{1,2}\/(?:cli\/)?warmup\.js['"]\)/.test(text))
      .map((f) => f.path)
      .sort();
    expect(importers).toEqual(['cli/doctor.ts', 'cli/init.ts', 'index.ts']);
  });

  it('keeps the fetch, server and daemon code free of any installer', () => {
    const runtime = files.filter(({ path }) => /^(fetch|server|daemon|tools|search)\//.test(path) || path === 'server.ts');
    for (const { path, text } of runtime) {
      expect({ path, reaches: /warmup\.js|installBrowser|runWarmup/.test(text) }).toEqual({ path, reaches: false });
    }
  });
});
