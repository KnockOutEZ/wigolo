import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf-8');

const docs: Array<[string, RegExp]> = [
  ['README.md', /node-%E2%89%A522/],
  ['README.md', /Node \u2265 22/],
  ['CONTRIBUTING.md', /Node\.js \u2265 22/],
  ['site/src/content/llms-preamble.md', /Node\.js >= 22/],
  ['site/src/components/Quickstart.tsx', /Node \u2265 22/],
];

describe('documented Node version matches package.json engines.node', () => {
  it('engines.node requires Node 22 or newer', () => {
    const pkg = JSON.parse(read('package.json')) as { engines?: { node?: string } };
    expect(pkg.engines?.node).toMatch(/>=22/);
  });
  for (const [file, pattern] of docs) {
    it(file + ' states Node 22 or newer', () => {
      expect(read(file)).toMatch(pattern);
    });
    it(file + ' no longer states Node 20 as the requirement', () => {
      const text = read(file);
      expect(text).not.toMatch(/node-%E2%89%A520/i);
      expect(text).not.toMatch(/Node(?:\.js)?\s*(?:\u2265|>=|=)\s*20/i);
    });
  }
});
