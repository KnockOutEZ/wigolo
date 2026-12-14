import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Every package in dependencies/optionalDependencies is downloaded by every
// user on install. One that no shipped file loads is pure install-size cost,
// so this fails until it is removed (or moved to devDependencies if only the
// build needs it).

const ROOT = join(__dirname, '..', '..');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')) as {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

// Packages that src/ loads without a literal import specifier.
const INDIRECT: Record<string, string> = {
  // Dynamic import of a `string`-typed constant in src/fetch/cdp-direct.ts so
  // tsc skips resolution when the optional package is absent.
  'chrome-remote-interface': 'loaded by name via CRI_MODULE_ID',
  // Same pattern in src/fetch/stealth.ts (PATCHRIGHT_MODULE_ID).
  patchright: 'loaded by name via PATCHRIGHT_MODULE_ID',
  // Native tokenizer binary that fastembed's tokenizer package requires on
  // Linux arm64, where npm does not install it on its own.
  '@anush008/tokenizers-linux-arm64-gnu': 'platform binary loaded by fastembed',
};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx|mts|cts|js|mjs)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

// Static `import … from`, side-effect `import '…'`, `export … from`, dynamic
// `import()`, and `require()` / `.resolve()` through `require` or a
// createRequire-made `req`/`*Require`. Type-only imports do not count: they
// are erased at build time.
function importsPackage(source: string, name: string): boolean {
  const spec = `['"\`]${escape(name)}(?:/[^'"\`]*)?['"\`]`;
  const patterns = [
    new RegExp(`^\\s*import\\s+(?!type\\s)[^;]*?\\bfrom\\s*${spec}`, 'm'),
    new RegExp(`^\\s*import\\s*${spec}`, 'm'),
    new RegExp(`^\\s*export\\s+(?!type\\s)[^;]*?\\bfrom\\s*${spec}`, 'm'),
    new RegExp(`\\bimport\\s*\\(\\s*${spec}`),
    new RegExp(`\\b(?:req|\\w*[rR]equire)(?:\\.resolve)?\\s*\\(\\s*${spec}`),
  ];
  return patterns.some((re) => re.test(source));
}

describe('importsPackage', () => {
  it('counts the import forms shipped code uses', () => {
    expect(importsPackage("import x from 'ink';", 'ink')).toBe(true);
    expect(importsPackage("import { a } from 'undici/x';", 'undici')).toBe(true);
    expect(importsPackage("const m = await import('wreq-js');", 'wreq-js')).toBe(true);
    expect(importsPackage("const k = require('@napi-rs/keyring');", '@napi-rs/keyring')).toBe(true);
    expect(importsPackage("const req = createRequire(import.meta.url);\nreq.resolve('wreq-js');", 'wreq-js')).toBe(true);
    expect(importsPackage("require.resolve('fastembed')", 'fastembed')).toBe(true);
  });

  it('does not count type-only imports, lookalike names or plain strings', () => {
    expect(importsPackage("import type { Page } from 'playwright';", 'playwright')).toBe(false);
    expect(importsPackage("import x from 'ink-gradient';", 'ink')).toBe(false);
    expect(importsPackage("const provider = 'openai';", 'openai')).toBe(false);
  });
});

describe('package.json: every runtime dependency is used by src/', () => {
  const sources = sourceFiles(join(ROOT, 'src')).map((f) => readFileSync(f, 'utf-8'));
  const runtime = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies });

  for (const name of runtime.filter((n) => !(n in INDIRECT))) {
    it(`${name} is imported by a file in src/`, () => {
      expect(sources.some((s) => importsPackage(s, name))).toBe(true);
    });
  }

  it('every indirect-load allowlist entry is still a declared runtime dependency', () => {
    for (const name of Object.keys(INDIRECT)) expect(runtime).toContain(name);
  });

  it('the by-name loads the allowlist relies on are still in src/', () => {
    const all = sources.join('\n');
    expect(all).toMatch(/CRI_MODULE_ID: string = 'chrome-remote-interface'/);
    expect(all).toMatch(/PATCHRIGHT_MODULE_ID: string = 'patchright'/);
  });
});
