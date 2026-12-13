import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NATIVE_PROFILES, profileUserAgent } from '../../../src/fetch/tls-session.js';

// The real native module, not the test backend. Absent means the package is
// not installed (it is an optional dependency) or has no binary for this
// platform; any other load error is a real failure and is rethrown.
type WreqModule = typeof import('wreq-js');
async function loadNative(): Promise<WreqModule | null> {
  try {
    return await import('wreq-js');
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : String(err);
    if (code === 'ERR_MODULE_NOT_FOUND' || /Failed to load native module|Unsupported platform/.test(message)) {
      return null;
    }
    throw err;
  }
}
const native = await loadNative();

const OSES = [undefined, 'windows', 'macos', 'linux'] as const;

describe('plain-fallback User-Agent against the native module', () => {
  let server: Server;
  let echoUrl: string;

  beforeAll(async () => {
    server = createServer((req, res) => res.end(req.headers['user-agent'] ?? ''));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    echoUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it.runIf(native !== null)('knows exactly the profile names the native module ships', () => {
    // WHY: the fallback accepts only names the native module would accept.
    // A wreq-js upgrade that adds or drops a profile must update that list.
    expect([...NATIVE_PROFILES].sort()).toEqual([...(native as WreqModule).getProfiles()].sort());
  });

  it.runIf(native !== null)('names the same browser as the native session for every profile it accepts', async () => {
    // WHY: one identity per engine. An engine on a machine without the native
    // binary must present the same browser name as on a machine with it.
    // This runs every native profile on every OS an engine can pick, so a
    // native upgrade that changes a string fails here instead of in a
    // degraded run.
    const wreq = native as WreqModule;
    const mismatches: string[] = [];
    let accepted = 0;
    for (const browser of wreq.getProfiles()) {
      for (const os of OSES) {
        const fallback = profileUserAgent(browser, os);
        if (fallback === undefined) continue;
        accepted++;
        const session = await wreq.createSession({ browser, ...(os ? { os } : {}) });
        try {
          const sent = await (await session.fetch(echoUrl)).text();
          if (sent !== fallback) mismatches.push(`${browser}/${os ?? 'default'}: fallback "${fallback}" vs native "${sent}"`);
        } finally {
          await session.close();
        }
      }
    }
    expect(mismatches).toEqual([]);
    // The comparison must not pass by accepting nothing.
    expect(accepted).toBeGreaterThan(100);
  }, 60_000);
});
