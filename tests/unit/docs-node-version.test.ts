import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf-8');

// The docs must name the same minimum Node major as package.json, so the test
// reads it from engines.node instead of hard-coding it. Only a plain ">=N"
// (optionally ">=N.0.0") is understood; anything else fails loudly rather than
// letting the docs drift unchecked.
const enginesNode = (JSON.parse(read('package.json')) as { engines?: { node?: string } }).engines?.node;
const parsed = /^>=\s*(\d+)(?:\.0){0,2}$/.exec((enginesNode ?? '').trim());
const major = parsed ? parsed[1] : '';

// Each place a user is told which Node to install, with the exact wording expected there.
const places: Array<[string, (v: string) => RegExp]> = [
  ['README.md', (v) => new RegExp(`node-%E2%89%A5${v}(?!\\d)`)],
  ['README.md', (v) => new RegExp(`Node ≥ ${v}(?!\\d)`)],
  ['CONTRIBUTING.md', (v) => new RegExp(`Node\\.js ≥ ${v}(?!\\d)`)],
  ['site/src/content/llms-preamble.md', (v) => new RegExp(`Node\\.js >= ${v}(?!\\d)`)],
  ['site/src/components/Quickstart.tsx', (v) => new RegExp(`Node ≥ ${v}(?!\\d)`)],
  ['examples/watch-changelog-webhook/README.md', (v) => new RegExp(`Requires node >= ${v}(?!\\d)`)],
  ['examples/watch-changelog-webhook/watch.sh', (v) => new RegExp(`Requires: node >= ${v}(?!\\d)`)],
  ['examples/one-shot-cli/README.md', (v) => new RegExp(`Requires node >= ${v}(?!\\d)`)],
  ['examples/one-shot-cli/run.sh', (v) => new RegExp(`Requires: node >= ${v}(?!\\d)`)],
  ['examples/shell-ndjson-pipeline/README.md', (v) => new RegExp(`Requires node >= ${v}(?!\\d)`)],
  ['examples/shell-ndjson-pipeline/pipeline.sh', (v) => new RegExp(`Requires: node >= ${v}(?!\\d)`)],
  ['examples/rest-curl/README.md', (v) => new RegExp(`Requires node >= ${v}(?!\\d)`)],
  ['examples/rest-curl/demo.sh', (v) => new RegExp(`Requires: node >= ${v}(?!\\d)`)],
  ['examples/vercel-ai-sdk-tools/README.md', (v) => new RegExp(`Requires node >= ${v}(?!\\d)`)],
  ['examples/sdk-typescript-research/README.md', (v) => new RegExp(`Requires node >= ${v}(?!\\d)`)],
];

// Any "Node >= N" / "Node ≥ N" / badge statement, whatever its wording.
const anyStatement = /node(?:\.js)?\s*(?:≥|>=)\s*(\d+)|node-%E2%89%A5(\d+)/gi;

describe('documented Node version matches package.json engines.node', () => {
  it('engines.node is a plain ">=N" range', () => {
    expect(enginesNode, `cannot read a minimum major from engines.node ${JSON.stringify(enginesNode)}`).toMatch(
      /^>=\s*\d+(?:\.0){0,2}$/,
    );
  });

  for (const [file, pattern] of places) {
    it(`${file} states the engines.node minimum (${pattern('N').source})`, () => {
      expect(major).not.toBe('');
      expect(read(file)).toMatch(pattern(major));
    });
  }

  for (const file of new Set(places.map(([file]) => file))) {
    it(`${file} states no other Node version`, () => {
      expect(major).not.toBe('');
      const stated = [...read(file).matchAll(anyStatement)].map((m) => m[1] ?? m[2]);
      expect(stated.length).toBeGreaterThan(0);
      expect(stated.filter((v) => v !== major)).toEqual([]);
    });
  }
});
