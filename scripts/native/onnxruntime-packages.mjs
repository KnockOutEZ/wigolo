#!/usr/bin/env node
/**
 * Splits the native inference runtime (onnxruntime-node) into one loader
 * package plus one package per OS/CPU, so an install downloads only its own
 * platform's binaries.
 *
 *   build <outDir>        pack the loader and platform packages from the
 *                         upstream tarball; writes <outDir>/index.json
 *   apply <package.json>  point `onnxruntime-node` at the loader (npm alias)
 *
 * The loader keeps the upstream name's version, because fastembed and
 * @huggingface/transformers pin onnxruntime-node exactly: npm only dedupes
 * them onto the alias when its version satisfies that pin.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UPSTREAM = 'onnxruntime-node';
export const LOADER = 'wigolo-onnxruntime-node';
const REPOSITORY = { type: 'git', url: 'https://github.com/KnockOutEZ/wigolo' };
const BINDING_DIR = join('bin', 'napi-v3');
const UPSTREAM_REQUIRE = 'require(`../bin/napi-v3/${process.platform}/${process.arch}/onnxruntime_binding.node`)';
const PLATFORM_REQUIRE = `require(\`${LOADER}-\${process.platform}-\${process.arch}/onnxruntime_binding.node\`)`;

const LICENSE = `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

export function platformPackageName(os, cpu) {
  return `${LOADER}-${os}-${cpu}`;
}

/** The single onnxruntime-node version in the lockfile. Two versions could not share one alias. */
export function runtimeVersion(lock) {
  const versions = new Set();
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (path === `node_modules/${UPSTREAM}` || path.endsWith(`/node_modules/${UPSTREAM}`)) versions.add(entry.version);
  }
  if (versions.size !== 1) {
    throw new Error(`expected exactly one ${UPSTREAM} version in the lockfile, found ${[...versions].join(', ') || 'none'}`);
  }
  const [version] = versions;
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    const spec = entry.dependencies?.[UPSTREAM] ?? entry.optionalDependencies?.[UPSTREAM];
    if (spec !== undefined && spec !== version) {
      throw new Error(`${path} asks for ${UPSTREAM}@${spec}; the loader can only stand in for an exact ${version} pin`);
    }
  }
  return version;
}

/** Load the binding from the platform package instead of the bundled bin/ tree. */
export function patchBinding(source) {
  const parts = source.split(UPSTREAM_REQUIRE);
  if (parts.length !== 2) {
    throw new Error(`expected one bundled binding require in dist/binding.js, found ${parts.length - 1}`);
  }
  return parts.join(PLATFORM_REQUIRE);
}

export function loaderManifest(upstream, platforms) {
  return {
    name: LOADER,
    version: upstream.version,
    description: `${UPSTREAM} ${upstream.version} for wigolo, with each platform's binaries in its own package`,
    license: upstream.license,
    repository: REPOSITORY,
    main: upstream.main,
    types: upstream.types,
    os: upstream.os,
    dependencies: { 'onnxruntime-common': upstream.dependencies['onnxruntime-common'] },
    optionalDependencies: Object.fromEntries(
      platforms.map(([os, cpu]) => [platformPackageName(os, cpu), upstream.version]),
    ),
  };
}

export function platformManifest(upstream, os, cpu) {
  return {
    name: platformPackageName(os, cpu),
    version: upstream.version,
    description: `${UPSTREAM} ${upstream.version} native binaries for ${os}-${cpu}, loaded by ${LOADER}`,
    license: upstream.license,
    repository: REPOSITORY,
    os: [os],
    cpu: [cpu],
  };
}

export function applyAlias(pkg, version) {
  return {
    ...pkg,
    dependencies: { ...pkg.dependencies, [UPSTREAM]: `npm:${LOADER}@${version}` },
  };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function npm(args, cwd) {
  return execFileSync('npm', args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' }).trim();
}

function pack(dir, outDir) {
  const out = JSON.parse(npm(['pack', dir, '--pack-destination', outDir, '--json'], outDir));
  return join(outDir, out[0].filename);
}

function writePackage(dir, manifest, readme) {
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(dir, 'LICENSE'), LICENSE);
  writeFileSync(join(dir, 'README.md'), readme);
}

function build(outDir, root) {
  const version = runtimeVersion(readJson(join(root, 'package-lock.json')));
  mkdirSync(outDir, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'wigolo-ort-'));
  try {
    const tgz = pack(`${UPSTREAM}@${version}`, work);
    execFileSync('tar', ['-xzf', basename(tgz)], { cwd: work });
    const src = join(work, 'package');
    const upstream = readJson(join(src, 'package.json'));

    const platforms = [];
    for (const os of readdirSync(join(src, BINDING_DIR)).sort()) {
      for (const cpu of readdirSync(join(src, BINDING_DIR, os)).sort()) platforms.push([os, cpu]);
    }
    if (platforms.length === 0) throw new Error(`no binaries under ${BINDING_DIR} in ${UPSTREAM}@${version}`);

    const built = [];
    for (const [os, cpu] of platforms) {
      const dir = join(work, platformPackageName(os, cpu));
      cpSync(join(src, BINDING_DIR, os, cpu), dir, { recursive: true });
      if (!existsSync(join(dir, 'onnxruntime_binding.node'))) throw new Error(`${os}-${cpu} has no onnxruntime_binding.node`);
      const manifest = platformManifest(upstream, os, cpu);
      writePackage(dir, manifest, `# ${manifest.name}\n\n${manifest.description}.\n`);
      built.push({ manifest, tarball: basename(pack(dir, outDir)) });
    }

    const loaderDir = join(work, LOADER);
    cpSync(join(src, 'dist'), join(loaderDir, 'dist'), { recursive: true });
    const binding = join(loaderDir, 'dist', 'binding.js');
    writeFileSync(binding, patchBinding(readFileSync(binding, 'utf8')));
    const manifest = loaderManifest(upstream, platforms);
    writePackage(loaderDir, manifest, `# ${LOADER}\n\n${manifest.description}.\n`);
    built.push({ manifest, tarball: basename(pack(loaderDir, outDir)) });

    writeFileSync(join(outDir, 'index.json'), `${JSON.stringify({ version, packages: built }, null, 2)}\n`);
    for (const p of built) process.stdout.write(`${join(outDir, p.tarball)}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function apply(pkgPath, root) {
  const version = runtimeVersion(readJson(join(root, 'package-lock.json')));
  writeFileSync(pkgPath, `${JSON.stringify(applyAlias(readJson(pkgPath), version), null, 2)}\n`);
  process.stdout.write(`${UPSTREAM} -> npm:${LOADER}@${version}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'build' && arg) build(resolve(arg), root);
  else if (cmd === 'apply' && arg) apply(resolve(arg), root);
  else {
    process.stderr.write('usage: onnxruntime-packages.mjs build <outDir> | apply <package.json>\n');
    process.exit(2);
  }
}
