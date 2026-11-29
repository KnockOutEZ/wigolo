// Prints the CHANGELOG.md section for a version (body only, no heading).
// Usage: node scripts/changelog-section.mjs <version|vVersion> [changelog-path]
// Exits 1 with a message on stderr when the version has no non-empty section,
// so a release without a changelog entry fails before anything is published.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [arg, file] = process.argv.slice(2);
if (!arg) {
  console.error('usage: changelog-section.mjs <version> [changelog-path]');
  process.exit(2);
}
const version = arg.replace(/^v/, '');
const path = file ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'CHANGELOG.md');
const lines = readFileSync(path, 'utf8').split(/\r?\n/);

// Headings look like "## v0.3.4 — 2026-11-25" or "## [1.2.0] - unreleased".
const headingVersion = (line) => {
  const m = /^##\s+\[?v?([^\]\s]+)\]?(?:\s|$)/.exec(line);
  return m ? m[1] : null;
};

const start = lines.findIndex((l) => headingVersion(l) === version);
if (start === -1) {
  console.error(`error: no CHANGELOG.md section for ${version}`);
  process.exit(1);
}
let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
if (end === -1) end = lines.length;

const body = lines.slice(start + 1, end).join('\n').trim();
if (!body) {
  console.error(`error: CHANGELOG.md section for ${version} is empty`);
  process.exit(1);
}
process.stdout.write(`${body}\n`);
