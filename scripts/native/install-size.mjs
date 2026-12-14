#!/usr/bin/env node
/**
 * Compares two installs by the bytes of their files (symlinks not followed),
 * so the number is the same on every OS and file system.
 *
 *   node scripts/native/install-size.mjs <label> <before dir> <after dir> <min MB saved>
 *
 * Exits 1 when the after install is not at least <min MB saved> smaller.
 * MB means 1,000,000 bytes.
 */
import { appendFileSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function treeBytes(dir) {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += treeBytes(p);
    else if (e.isFile()) total += lstatSync(p).size;
  }
  return total;
}

const [label, before, after, min] = process.argv.slice(2);
if (!label || !before || !after || !min) {
  process.stderr.write('usage: install-size.mjs <label> <before dir> <after dir> <min MB saved>\n');
  process.exit(2);
}
const mb = (n) => (n / 1e6).toFixed(1);
const b = treeBytes(before);
const a = treeBytes(after);
const saved = b - a;
process.stdout.write(`${label}: before ${mb(b)} MB, after ${mb(a)} MB, saved ${mb(saved)} MB (need ${min})\n`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| ${label} | ${mb(b)} MB | ${mb(a)} MB | ${mb(saved)} MB |\n`);
}
if (saved < Number(min) * 1e6) process.exit(1);
