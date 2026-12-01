import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConfig } from '../../../src/config.js';
import { _setTlsBackendForTests } from '../../../src/fetch/tls-tier.js';
import {
  EngineSession,
  _resetEngineTransports,
  getEngineTransport,
} from '../../../src/fetch/tls-session.js';

// A fake wreq-js session: an in-memory cookie jar fed by `set-cookie`, the
// same contract the real native session keeps. Each call records which
// session instance served it so tests can tell reuse from replacement.
interface Call {
  sessionNo: number;
  url: string;
  headers: Record<string, string>;
  cookieSent: string | undefined;
}

function makeFakeBackend(respond: (url: string) => { status: number; body: string; setCookie?: string } = () => ({ status: 200, body: 'ok' })) {
  const calls: Call[] = [];
  const created: Array<{ browser?: string; os?: string }> = [];
  const closed: number[] = [];
  let sessionCount = 0;
  const createSession = vi.fn(async (opts: { browser?: string; os?: string }) => {
    const sessionNo = ++sessionCount;
    created.push({ browser: opts.browser, os: opts.os });
    const jar = new Map<string, string>();
    return {
      fetch: async (url: string, init?: { headers?: Record<string, string> }) => {
        const cookieSent = jar.size > 0 ? [...jar].map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
        calls.push({ sessionNo, url, headers: { ...(init?.headers ?? {}) }, cookieSent });
        const r = respond(url);
        if (r.setCookie) {
          const [k, v] = r.setCookie.split('=');
          jar.set(k, v);
        }
        return {
          status: r.status,
          url,
          headers: { entries: () => [['content-type', 'text/html']] as Iterable<[string, string]> },
          text: async () => r.body,
        };
      },
      close: async () => {
        closed.push(sessionNo);
      },
    };
  });
  const fetchFn = vi.fn(async () => {
    throw new Error('the sessionless tier fetch must not be used for engine sessions');
  });
  return { backend: { fetch: fetchFn, createSession }, createSession, calls, created, closed };
}

const SEARCH = 'https://engine.test/search?q=x';
const HOME = 'https://engine.test/';

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'wigolo-tls-session-'));
  vi.stubEnv('WIGOLO_DATA_DIR', dataDir);
  resetConfig();
  _resetEngineTransports();
});

afterEach(() => {
  _setTlsBackendForTests(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock('wreq-js');
  resetConfig();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('EngineSession through the impersonation tier', () => {
  it('warms up once per session, then reuses the session and its cookies', async () => {
    // WHY: the spike in #738 found on-topic results only when the query rode
    // inside the same session that made the warm-up visit. A warm-up per
    // request, or a fresh session per request, loses the cookies that visit set.
    const fake = makeFakeBackend((url) =>
      url === HOME ? { status: 200, body: 'home', setCookie: 'SID=abc' } : { status: 200, body: 'results' },
    );
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', os: 'windows', warmupUrl: HOME });

    const r1 = await s.fetch(SEARCH);
    const r2 = await s.fetch(SEARCH);

    expect(r1.text).toBe('results');
    expect(r1.transport).toBe('session');
    expect(r2.text).toBe('results');
    expect(fake.createSession).toHaveBeenCalledTimes(1);
    expect(fake.calls.map((c) => c.url)).toEqual([HOME, SEARCH, SEARCH]);
    expect(fake.calls.every((c) => c.sessionNo === 1)).toBe(true);
    expect(fake.calls[1].cookieSent).toBe('SID=abc');
    expect(fake.calls[2].cookieSent).toBe('SID=abc');
  });

  it('concurrent first requests share one session and one warm-up', async () => {
    // WHY: engines fan out several queries at once. Two sessions would mean
    // two identities and two warm-up visits for one search.
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

    await Promise.all([s.fetch(SEARCH), s.fetch(SEARCH), s.fetch(SEARCH)]);

    expect(fake.createSession).toHaveBeenCalledTimes(1);
    expect(fake.calls.filter((c) => c.url === HOME)).toHaveLength(1);
  });

  it('replaces a session that has passed its lifetime', async () => {
    // WHY: a long-lived session drifts away from what a real visitor looks like
    // and its cookies expire server-side. Past the lifetime it is re-minted
    // and warmed again, and the old one is closed so native handles do not leak.
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    try {
      const fake = makeFakeBackend();
      _setTlsBackendForTests(fake.backend);
      const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME, lifetimeMs: 60_000 });

      await s.fetch(SEARCH);
      vi.setSystemTime(1_000_000 + 59_999);
      await s.fetch(SEARCH);
      expect(fake.createSession).toHaveBeenCalledTimes(1);

      vi.setSystemTime(1_000_000 + 60_000);
      await s.fetch(SEARCH);

      expect(fake.createSession).toHaveBeenCalledTimes(2);
      expect(fake.closed).toEqual([1]);
      expect(fake.calls.map((c) => `${c.sessionNo}:${c.url}`)).toEqual([
        `1:${HOME}`, `1:${SEARCH}`, `1:${SEARCH}`, `2:${HOME}`, `2:${SEARCH}`,
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a discarded session is replaced on the next request', async () => {
    // WHY: an engine that sees a bad set (decoys, a block page) must be able to
    // drop the session so the next search starts clean with a fresh warm-up.
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

    await s.fetch(SEARCH);
    await s.discard();
    await s.fetch(SEARCH);

    expect(fake.createSession).toHaveBeenCalledTimes(2);
    expect(fake.closed).toEqual([1]);
    expect(fake.calls.map((c) => `${c.sessionNo}:${c.url}`)).toEqual([
      `1:${HOME}`, `1:${SEARCH}`, `2:${HOME}`, `2:${SEARCH}`,
    ]);
  });

  it('keeps the same profile after a challenge response', async () => {
    // WHY: the page-fetch path switches browser profile on a challenge. For an
    // engine that breaks the one-identity rule the spike found necessary, so
    // the challenge goes back to the engine untouched, on the same session.
    let n = 0;
    const fake = makeFakeBackend(() => {
      n += 1;
      return n === 1
        ? { status: 403, body: '<title>Just a moment...</title><div class="cf-browser-verification"></div>' }
        : { status: 200, body: 'results' };
    });
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', os: 'windows' });

    const challenged = await s.fetch(SEARCH);
    const next = await s.fetch(SEARCH);

    expect(challenged.status).toBe(403);
    expect(next.status).toBe(200);
    expect(fake.createSession).toHaveBeenCalledTimes(1);
    expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'windows' }]);
    expect(fake.calls).toHaveLength(2);
    expect(fake.backend.fetch).not.toHaveBeenCalled();
  });

  it('ignores the page-fetch profile setting', async () => {
    // WHY: WIGOLO_TLS_BROWSER tunes page fetches. The engine's profile is part
    // of a measured request shape; letting the page setting change it would
    // silently break that engine.
    vi.stubEnv('WIGOLO_TLS_BROWSER', 'firefox_143');
    resetConfig();
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', os: 'windows' });

    await s.fetch(SEARCH);

    expect(fake.created).toEqual([{ browser: 'chrome_142', os: 'windows' }]);
  });

  it('drops browser-naming headers the engine tries to set', async () => {
    // WHY: a hand-set User-Agent that disagrees with the connection's profile
    // is exactly the mismatch that drew off-topic pages. The profile supplies
    // these headers; the engine may only set neutral ones like Accept-Language.
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({
      engine: 'eng',
      browser: 'chrome_142',
      headers: { 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': 'Mozilla/5.0 Firefox' },
    });

    await s.fetch(SEARCH, { headers: { 'sec-ch-ua': '"Fake"', 'Sec-CH-UA-Platform': '"Linux"', Referer: HOME } });

    const sent = fake.calls[0].headers;
    expect(sent).toEqual({ 'Accept-Language': 'en-US,en;q=0.9', Referer: HOME });
  });

  it('writes no cookie to disk', async () => {
    // WHY: engine cookies are a tracking identity. They live for one session in
    // memory and must never land in the data directory (cache DB, config, files).
    const fake = makeFakeBackend(() => ({ status: 200, body: 'ok', setCookie: 'SID=secret' }));
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

    await s.fetch(SEARCH);
    await s.fetch(SEARCH);
    await s.discard();

    expect(fake.calls[1].cookieSent).toBe('SID=secret');
    expect(readdirSync(dataDir, { recursive: true })).toEqual([]);
  });
});

describe('EngineSession waiting and teardown', () => {
  function gatedBackend(opts: { hangBody?: boolean } = {}) {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const closed: number[] = [];
    let n = 0;
    const createSession = vi.fn(async () => {
      const no = ++n;
      return {
        fetch: async (url: string) => {
          if (url === HOME) await gate;
          return {
            status: 200,
            url,
            headers: { entries: () => [] as Iterable<[string, string]> },
            text: () => (opts.hangBody && url !== HOME ? new Promise<string>(() => {}) : Promise.resolve(`s${no}`)),
          };
        },
        close: async () => { closed.push(no); },
      };
    });
    return { backend: { fetch: vi.fn(), createSession }, createSession, release, closed };
  }

  it('stops waiting on a stalled response body at the request timeout', async () => {
    // WHY: a body that never finishes must not hold an engine call open past its budget.
    const g = gatedBackend({ hangBody: true });
    _setTlsBackendForTests(g.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    await expect(s.fetch(SEARCH, { timeoutMs: 30 })).rejects.toBeDefined();
  });

  it('a caller joining a slow warm-up stops waiting at its own timeout, and the warm-up still serves the first caller', async () => {
    // WHY: one slow warm-up must not pin every concurrent caller past their budgets.
    const g = gatedBackend();
    _setTlsBackendForTests(g.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });
    const first = s.fetch(SEARCH, { timeoutMs: 5_000 });
    await new Promise((r) => setTimeout(r, 5));
    const t0 = Date.now();
    await expect(s.fetch(SEARCH, { timeoutMs: 20 })).rejects.toBeDefined();
    expect(Date.now() - t0).toBeLessThan(1_000);
    g.release();
    expect((await first).text).toBe('s1');
    expect(g.createSession).toHaveBeenCalledTimes(1);
  });

  it('an already-aborted request leaves no unhandled rejection behind', async () => {
    // WHY: an unhandled rejection can terminate the process on current Node.
    const g = gatedBackend();
    _setTlsBackendForTests(g.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });
    await s.fetch(SEARCH);
    const unhandled: unknown[] = [];
    const on = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', on);
    try {
      const ctl = new AbortController();
      ctl.abort();
      await expect(s.fetch(SEARCH, { signal: ctl.signal })).rejects.toBeDefined();
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', on);
    }
  });

  it('a request waiting on a mint that discard() closed gets a fresh session, not the closed one', async () => {
    // WHY: using the closed session would throw instead of falling back or re-minting.
    const g = gatedBackend();
    _setTlsBackendForTests(g.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });
    const waiter = s.fetch(SEARCH, { timeoutMs: 5_000 });
    const joiner = s.fetch(SEARCH, { timeoutMs: 5_000 });
    await new Promise((r) => setTimeout(r, 5));
    const discarding = s.discard();
    g.release();
    await discarding;
    expect((await waiter).text).toBe('s2');
    expect((await joiner).text).toBe('s2');
    expect(g.closed).toContain(1);
  });
});

describe('EngineSession with the impersonation tier unavailable', () => {
  it('falls back to a plain request and marks the transport degraded', async () => {
    // WHY: a missing native binary must not break search, but it must not be
    // hidden either. The spike measured the plain lane at 0/20 on-topic for
    // Bing, so callers need to see that this engine ran degraded.
    vi.doMock('wreq-js', () => {
      throw new Error('no prebuilt binary for this platform');
    });
    _setTlsBackendForTests(null);
    const plainFetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('plain results', { status: 200 }));
    vi.stubGlobal('fetch', plainFetch);
    const s = new EngineSession({
      engine: 'eng',
      browser: 'chrome_142',
      warmupUrl: HOME,
      headers: { 'Accept-Language': 'en-US', 'User-Agent': 'hand-set' },
    });

    const r = await s.fetch(SEARCH);

    expect(r.transport).toBe('plain');
    expect(r.status).toBe(200);
    expect(r.text).toBe('plain results');
    expect(plainFetch).toHaveBeenCalledTimes(1);
    expect(plainFetch.mock.calls[0][0]).toBe(SEARCH);
    const headers = plainFetch.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers).toEqual({ 'Accept-Language': 'en-US' });
    expect(getEngineTransport('eng')).toBe('degraded');
  });

  it('a backend without session support counts as unavailable', async () => {
    // WHY: an older native build that only has one-shot fetch cannot hold a
    // session; using it would silently drop the cookies and warm-up.
    _setTlsBackendForTests({ fetch: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('plain', { status: 200 })));
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });

    const r = await s.fetch(SEARCH);

    expect(r.transport).toBe('plain');
    expect(getEngineTransport('eng')).toBe('degraded');
  });

  it('a working session clears the degraded mark', async () => {
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142' });

    await s.fetch(SEARCH);

    expect(getEngineTransport('eng')).toBe('session');
  });
});
