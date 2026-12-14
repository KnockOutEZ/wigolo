#!/usr/bin/env node
/**
 * Checks an installed wigolo tree carries only this machine's native
 * binaries for the inference runtime and the HTTP client, and that both load
 * and work from there.
 *
 *   node scripts/native/smoke.mjs <dir with node_modules>
 */
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] ?? '.');
const req = createRequire(join(root, 'package.json'));
const here = `${process.platform}-${process.arch}`;

function find(dir, match, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) find(p, match, out);
    else if (match(e.name)) out.push(p);
  }
  return out;
}

function fail(msg) {
  process.stderr.write(`native smoke FAILED: ${msg}\n`);
  process.exit(1);
}

const ortName = req('onnxruntime-node/package.json').name;
if (ortName !== 'wigolo-onnxruntime-node') fail(`onnxruntime-node resolves to ${ortName}, not the per-platform loader`);

const ortBinaries = find(root, (n) => n === 'onnxruntime_binding.node');
if (ortBinaries.length !== 1 || !ortBinaries[0].includes(`wigolo-onnxruntime-node-${here}${sep}`)) {
  fail(`expected one ${here} inference binding, found:\n  ${ortBinaries.join('\n  ') || '(none)'}`);
}

const wreqBinaries = find(root, (n) => /^wreq-js\..+\.node$/.test(n));
const foreign = wreqBinaries.filter((p) => !p.split(sep).pop().startsWith(`wreq-js.${here}`));
if (wreqBinaries.length === 0 || foreign.length > 0) {
  fail(`expected only ${here} HTTP client bindings, found:\n  ${wreqBinaries.join('\n  ') || '(none)'}`);
}

const ort = req('onnxruntime-node');
if (typeof ort.InferenceSession?.create !== 'function') fail('inference runtime loaded without InferenceSession');

const wreq = await import(pathToFileURL(req.resolve('wreq-js')).href);
const res = await wreq.fetch('https://example.com', { browser: 'chrome_142' });
const body = await res.text();
if (res.status !== 200 || !body.includes('Example Domain')) fail(`HTTP client fetch returned ${res.status}`);

process.stdout.write(`native smoke OK (${here}): ${ortBinaries[0]}, ${wreqBinaries.join(', ')}, HTTP ${res.status}\n`);
