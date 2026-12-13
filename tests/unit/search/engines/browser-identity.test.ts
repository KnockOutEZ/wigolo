// No search engine names a browser by hand.
//
// WHY: a browser name sent in a header that disagrees with the connection's
// own fingerprint is the mismatch Bing was found acting on. Engines that need
// to look like a browser get one fixed identity from an engine session, which
// supplies every browser-naming header itself. Engines that call an API
// identify as wigolo. A browser name written into an engine, or a pool that
// rotates names, would bring the mismatch back.

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

const searchSources = sourceFiles('src/search').map((path) => ({ path, text: readFileSync(path, 'utf-8') }));

describe('search engine browser identity', () => {
  it('scans the engine sources', () => {
    expect(searchSources.some((f) => f.path.endsWith('mojeek.ts'))).toBe(true);
    expect(searchSources.some((f) => f.path.endsWith('ddg-image.ts'))).toBe(true);
  });

  it('no search source writes a browser name', () => {
    const offenders = searchSources.filter((f) => /Mozilla\/\d|AppleWebKit|Gecko\/\d/.test(f.text)).map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it('no search source sets a client-hint header by hand', () => {
    const offenders = searchSources.filter((f) => /sec-ch-ua/i.test(f.text)).map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it('every User-Agent an engine sets by hand is the wigolo name', () => {
    const values = searchSources.flatMap((f) =>
      [...f.text.matchAll(/['"]User-Agent['"]\s*:\s*([^,\n}]+)/gi)].map((m) => ({ path: f.path, value: m[1].trim() })),
    );
    expect(values.length).toBeGreaterThan(0);
    expect(values.filter((v) => !/^['"`]wigolo\//.test(v.value))).toEqual([]);
  });

  it('nothing in src imports the rotating browser-name pool', () => {
    const offenders = sourceFiles('src')
      .filter((path) => /from ['"][^'"]*\/user-agents\.js['"]|nextUserAgent|USER_AGENT_POOL/.test(readFileSync(path, 'utf-8')));
    expect(offenders).toEqual([]);
  });
});
