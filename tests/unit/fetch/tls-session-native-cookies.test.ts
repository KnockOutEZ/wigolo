import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { resetConfig } from '../../../src/config.js';
import { _setTlsBackendForTests } from '../../../src/fetch/tls-tier.js';
import { EngineSession, _resetEngineTransports } from '../../../src/fetch/tls-session.js';

// The real native module, not the test backend. Absent means the package is
// not installed (it is an optional dependency) or has no binary for this
// platform; any other load error is a real failure and is rethrown.
async function nativeInstalled(): Promise<boolean> {
  try {
    await import('wreq-js');
    return true;
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : String(err);
    if (code === 'ERR_MODULE_NOT_FOUND' || /Failed to load native module|Unsupported platform/.test(message)) {
      return false;
    }
    throw err;
  }
}
const native = await nativeInstalled();

function filesContaining(root: string, needle: string, recursive = true): string[] {
  const hits: string[] = [];
  for (const rel of readdirSync(root, { recursive }) as string[]) {
    const path = join(root, rel);
    try {
      if (statSync(path).isFile() && readFileSync(path).includes(needle)) hits.push(rel);
    } catch (err) {
      // A file another test removed between the listing and the read.
      if ((err as { code?: string }).code !== 'ENOENT') throw err;
    }
  }
  return hits;
}

describe('engine session cookies through the native module', () => {
  let server: Server;
  let base: string;
  let root: string;
  // A fresh value per run, so a hit can only come from this run's cookie.
  const token = randomUUID();

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/') res.setHeader('Set-Cookie', `SID=${token}; Path=/`);
      res.end(req.headers.cookie ?? '');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    _setTlsBackendForTests(null);
    _resetEngineTransports();
    vi.unstubAllEnvs();
    resetConfig();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it.runIf(native)('keeps the cookie in memory only: on no disk location it could use, and gone from the next session', async () => {
    // WHY: engine cookies are a tracking identity. They must live in memory
    // for one session. The test backend cannot show this, because it is
    // in-memory by construction; this runs the real native session, with
    // every per-user location it could write to pointed at one empty
    // directory, and then checks a new session starts with an empty jar.
    root = mkdtempSync(join(tmpdir(), 'wigolo-native-cookies-'));
    for (const [key, dir] of [
      ['WIGOLO_DATA_DIR', 'data'], ['HOME', 'home'], ['TMPDIR', 'tmp'],
      ['XDG_DATA_HOME', 'xdg-data'], ['XDG_CACHE_HOME', 'xdg-cache'], ['XDG_CONFIG_HOME', 'xdg-config'],
      ['APPDATA', 'appdata'], ['LOCALAPPDATA', 'localappdata'], ['USERPROFILE', 'home'],
    ] as const) {
      mkdirSync(join(root, dir), { recursive: true });
      vi.stubEnv(key, join(root, dir));
    }
    resetConfig();
    _setTlsBackendForTests(null);

    const first = new EngineSession({ engine: 'cookie-probe', browser: 'chrome_142', os: 'windows', warmupUrl: `${base}/` });
    const used = await first.fetch(`${base}/search`);
    // The real jar did take the cookie, so there was something to write.
    expect(used.transport).toBe('session');
    expect(used.text).toBe(`SID=${token}`);
    await first.discard();

    const next = new EngineSession({ engine: 'cookie-probe', browser: 'chrome_142', os: 'windows' });
    const fresh = await next.fetch(`${base}/search`);
    await next.discard();
    expect(fresh.transport).toBe('session');
    expect(fresh.text).toBe('');

    expect(filesContaining(root, token)).toEqual([]);
    // Other test files run alongside this one and may add files to the working
    // directory, so check what the files hold, not how many there are.
    expect(filesContaining(process.cwd(), token, false)).toEqual([]);
  }, 30_000);
});
