import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LOADER,
  applyAlias,
  loaderManifest,
  patchBinding,
  platformManifest,
  runtimeVersion,
} from '../../scripts/native/onnxruntime-packages.mjs';

const ROOT = join(__dirname, '..', '..');
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));
const upstream = JSON.parse(readFileSync(join(ROOT, 'node_modules', 'onnxruntime-node', 'package.json'), 'utf8'));
const upstreamBinding = readFileSync(join(ROOT, 'node_modules', 'onnxruntime-node', 'dist', 'binding.js'), 'utf8');

describe('runtimeVersion', () => {
  it('accepts the lockfile as it is, so a release can build the per-platform packages', () => {
    // WHY: fastembed and the reranker pin the runtime exactly. The loader only
    // replaces both when its version equals that pin; a second version in the
    // tree would reinstall the full multi-platform runtime under one of them.
    expect(runtimeVersion(lock)).toBe(upstream.version);
  });

  it('refuses a tree holding two runtime versions', () => {
    const two = {
      packages: {
        'node_modules/onnxruntime-node': { version: '1.21.0' },
        'node_modules/x/node_modules/onnxruntime-node': { version: '1.22.0' },
      },
    };
    expect(() => runtimeVersion(two)).toThrow(/exactly one/);
  });

  it('refuses a dependent whose range is not the exact version', () => {
    // A caret range would still be satisfied today, but the next upstream
    // release could slip a full multi-platform copy back in beside the loader.
    const loose = {
      packages: {
        'node_modules/onnxruntime-node': { version: '1.21.0' },
        'node_modules/fastembed': { dependencies: { 'onnxruntime-node': '^1.21.0' } },
      },
    };
    expect(() => runtimeVersion(loose)).toThrow(/fastembed/);
  });
});

describe('patchBinding', () => {
  it('rewrites the installed upstream loader to require the platform package', () => {
    // WHY: an upstream upgrade that changes this line must fail here, not
    // after a release has published a loader that still looks in bin/.
    const patched = patchBinding(upstreamBinding);
    expect(patched).not.toContain('../bin/napi-v3/');
    expect(patched).toContain(`require(\`${LOADER}-\${process.platform}-\${process.arch}/onnxruntime_binding.node\`)`);
  });

  it('fails loudly when the upstream require line is missing', () => {
    expect(() => patchBinding('module.exports = {};')).toThrow(/found 0/);
  });
});

describe('manifests', () => {
  it('restricts each platform package to its own OS and CPU so npm skips the rest', () => {
    const m = platformManifest(upstream, 'linux', 'x64');
    expect(m).toMatchObject({ name: `${LOADER}-linux-x64`, version: upstream.version, os: ['linux'], cpu: ['x64'] });
  });

  it('gives the loader every platform as an optional dependency and no install script', () => {
    const m = loaderManifest(upstream, [['darwin', 'arm64'], ['linux', 'x64']]);
    expect(m.version).toBe(upstream.version);
    expect(m.optionalDependencies).toEqual({
      [`${LOADER}-darwin-arm64`]: upstream.version,
      [`${LOADER}-linux-x64`]: upstream.version,
    });
    // The upstream install script downloads GPU files wigolo never uses.
    expect(m).not.toHaveProperty('scripts');
    expect(m.dependencies).toEqual({ 'onnxruntime-common': upstream.version });
  });

  it('aliases onnxruntime-node to the loader in the published manifest', () => {
    const pkg = applyAlias({ name: 'wigolo', dependencies: { chalk: '^5' } }, '1.21.0');
    expect(pkg.dependencies).toEqual({ chalk: '^5', 'onnxruntime-node': `npm:${LOADER}@1.21.0` });
  });
});
