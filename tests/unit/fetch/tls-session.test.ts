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
  profileUserAgent,
} from '../../../src/fetch/tls-session.js';
import { makeFakeBackend } from '../../helpers/fake-tls-session.js';
import { installProxyDispatcher, resetProxyDispatcher } from '../../../src/fetch/proxy-dispatcher.js';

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

  it('replaces a session left idle long enough for the native library to drop its cookies', async () => {
    // WHY: wreq-js 2.3.1 evicts a session's cookie jar after 300 s without a
    // request and silently hands the next request an empty one. Measured from
    // dist: the warm-up cookie was sent after 5 s idle, gone after 320 s. A
    // session kept past that would still report transport "session" while the
    // warm-up it depends on is lost, so an idle session is re-minted first.
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    try {
      const fake = makeFakeBackend((url) =>
        url === HOME ? { status: 200, body: 'home', setCookie: 'SID=warm' } : { status: 200, body: 'results' },
      );
      _setTlsBackendForTests(fake.backend);
      const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

      await s.fetch(SEARCH);
      // Steady use well inside the lifetime keeps one session even past 4 min total.
      for (let i = 1; i <= 3; i++) {
        vi.setSystemTime(1_000_000 + i * 200_000);
        await s.fetch(SEARCH);
      }
      expect(fake.createSession).toHaveBeenCalledTimes(1);

      vi.setSystemTime(1_000_000 + 3 * 200_000 + 240_000);
      await s.fetch(SEARCH);

      expect(fake.createSession).toHaveBeenCalledTimes(2);
      expect(fake.closed).toEqual([1]);
      const last = fake.calls.slice(-2);
      expect(last.map((c) => `${c.sessionNo}:${c.url}`)).toEqual([`2:${HOME}`, `2:${SEARCH}`]);
      expect(last[1].cookieSent).toBe('SID=warm');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a warm-up refused with a non-2xx/3xx status is a failed warm-up, retried on the next request', async () => {
    // WHY: a 403 warm-up sets no usable cookies. Counting it as warm would send
    // every query of the next 30 minutes on a session the engine already refused.
    let warmups = 0;
    const fake = makeFakeBackend((url) => {
      if (url !== HOME) return { status: 200, body: 'results' };
      warmups += 1;
      return warmups === 1 ? { status: 403, body: 'denied' } : { status: 200, body: 'home', setCookie: 'SID=ok' };
    });
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

    await expect(s.fetch(SEARCH)).rejects.toThrow(/warm-up.*403/);
    expect(fake.closed).toEqual([1]);
    expect(fake.calls.map((c) => c.url)).toEqual([HOME]);

    const r = await s.fetch(SEARCH);
    expect(r.text).toBe('results');
    expect(fake.calls.map((c) => `${c.sessionNo}:${c.url}`)).toEqual([`1:${HOME}`, `2:${HOME}`, `2:${SEARCH}`]);
    expect(fake.calls[2].cookieSent).toBe('SID=ok');
  });

  it('a redirecting warm-up still counts as warm', async () => {
    // WHY: home pages often answer 3xx to a locale path; that visit sets cookies too.
    const fake = makeFakeBackend((url) => (url === HOME ? { status: 302, body: '', setCookie: 'SID=r' } : { status: 200, body: 'results' }));
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

    await s.fetch(SEARCH);
    await s.fetch(SEARCH);

    expect(fake.createSession).toHaveBeenCalledTimes(1);
    expect(fake.calls.map((c) => c.url)).toEqual([HOME, SEARCH, SEARCH]);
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

  it('keeps the profile it was built with when the caller later changes its options', async () => {
    // WHY: the session and its plain fallback must name one browser. If a
    // later change to the caller's object reached the next mint, the session
    // would switch browser while the fallback still named the first one.
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
    const opts: { engine: string; browser: string; os?: 'windows' | 'macos' | 'linux' } = { engine: 'eng', browser: 'chrome_142', os: 'windows' };
    const s = new EngineSession(opts);
    opts.browser = 'firefox_143';
    opts.os = 'macos';

    await s.fetch(SEARCH);
    await s.discard();
    await s.fetch(SEARCH);

    expect(fake.created).toEqual([
      { browser: 'chrome_142', os: 'windows' },
      { browser: 'chrome_142', os: 'windows' },
    ]);
  });

  it('builds the fallback User-Agent from the same copy the session uses', async () => {
    // WHY: options read twice could disagree (a getter, a proxy). The session
    // copy reads `browser` once; the fallback must name that same browser.
    _setTlsBackendForTests({ fetch: vi.fn() });
    const plainFetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('plain', { status: 200 }));
    vi.stubGlobal('fetch', plainFetch);
    let reads = 0;
    const opts = {
      engine: 'eng',
      os: 'windows' as const,
      get browser() {
        return reads++ === 0 ? 'chrome_142' : 'firefox_143';
      },
    };
    const s = new EngineSession(opts);

    await s.fetch(SEARCH);

    const headers = plainFetch.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers['User-Agent']).toContain('Chrome/142.0.0.0');
  });

  it('sends a form POST on the session, after a GET warm-up', async () => {
    // WHY: some engines answer a search only as a submitted form. Measured on
    // a developer machine, DuckDuckGo's no-script endpoint challenged a GET of
    // the query 2 of 2 times and answered the same query as a POST 20 of 20.
    const fake = makeFakeBackend((_url, init) =>
      init.method === 'GET' ? { status: 200, body: 'home', setCookie: 'SID=abc' } : { status: 200, body: 'results' },
    );
    _setTlsBackendForTests(fake.backend);
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', os: 'macos', warmupUrl: HOME });

    const r = await s.fetch(HOME, { method: 'POST', body: 'q=x', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

    expect(r.text).toBe('results');
    expect(fake.calls.map((c) => [c.method, c.body])).toEqual([
      ['GET', undefined],
      ['POST', 'q=x'],
    ]);
    expect(fake.calls[1].cookieSent).toBe('SID=abc');
    expect(fake.calls[1].headers['Content-Type']).toBe('application/x-www-form-urlencoded');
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

  it('keeps cookies in the session and writes nothing to the data directory', async () => {
    // WHY: engine cookies are a tracking identity. They live for one session in
    // memory and must never land in the data directory (cache DB, config, files).
    // The test backend is in-memory by construction, so this shows wigolo's own
    // code writes nothing; tls-session-native-cookies.test.ts covers the native module.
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

/** Block the thread, as a loaded CI machine does between two turns of the event loop. */
function stallEventLoop(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) { /* busy */ }
}

describe('EngineSession warm-up visit time bound', () => {
  it('gives the warm-up visit a native timeout, the only bound on its body read', async () => {
    // WHY: once headers arrive, the native body read ignores the abort signal,
    // a cancel and a session close (measured on wreq-js 2.3.1). Only the
    // request's own native timeout ends it; without one, a body that stalls
    // holds the process for the native default of 300 s.
    vi.stubEnv('FETCH_TIMEOUT_MS', '7000');
    resetConfig();
    const inits: Array<{ timeout?: number }> = [];
    _setTlsBackendForTests({
      fetch: vi.fn(),
      createSession: async () => ({
        fetch: async (_url: string, init?: { timeout?: number }) => {
          inits.push(init ?? {});
          return { status: 200, url: HOME, headers: { entries: () => [] as Iterable<[string, string]> }, body: new Response('home').body };
        },
        close: async () => {},
      }),
    });
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

    expect(await s.warm()).toBe(true);

    expect(inits).toHaveLength(1);
    expect(inits[0].timeout).toBe(7000);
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
            body: opts.hangBody && url !== HOME
              ? new ReadableStream<Uint8Array>({ pull: () => new Promise<void>(() => {}) })
              : new Response(`s${no}`).body,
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

  it('a warm-up keeps going for the callers still waiting when the caller that started it gives up', async () => {
    // WHY: the general and docs verticals can start Bing together with different
    // budgets. If the warm-up died with the first caller's deadline, the others
    // would start a second warm-up late and could run out of time inside it.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let n = 0;
    const warmups: number[] = [];
    const createSession = vi.fn(async () => {
      const no = ++n;
      return {
        fetch: async (url: string, init?: { signal?: AbortSignal }) => {
          if (url === HOME) {
            warmups.push(no);
            await new Promise<void>((resolve, reject) => {
              if (init?.signal?.aborted) return reject(init.signal.reason);
              init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
              void gate.then(resolve);
            });
          }
          return { status: 200, url, headers: { entries: () => [] as Iterable<[string, string]> }, body: new Response(`s${no}`).body };
        },
        close: async () => {},
      };
    });
    _setTlsBackendForTests({ fetch: vi.fn(), createSession });
    const s = new EngineSession({ engine: 'eng', browser: 'chrome_142', warmupUrl: HOME });

    const starter = s.fetch(SEARCH, { timeoutMs: 20 });
    // Handled from the start: on a loaded machine the event loop can stall past
    // the starter's 20 ms before this test runs again, and a rejection with no
    // handler yet is reported as unhandled even if one is attached later.
    const starterGaveUp = expect(starter).rejects.toBeDefined();
    stallEventLoop(30);
    const waiter = s.fetch(SEARCH, { timeoutMs: 5_000 });
    await starterGaveUp;
    await new Promise((r) => setTimeout(r, 20));
    release();

    expect((await waiter).text).toBe('s1');
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(warmups).toEqual([1]);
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
      os: 'windows',
      warmupUrl: HOME,
      headers: { 'Accept-Language': 'en-US', 'User-Agent': 'hand-set' },
    });

    const r = await s.fetch(SEARCH);

    expect(r.transport).toBe('plain');
    expect(r.status).toBe(200);
    expect(r.text).toBe('plain results');
    expect(plainFetch).toHaveBeenCalledTimes(1);
    expect(plainFetch.mock.calls[0][0]).toBe(SEARCH);
    // The fallback still names the engine's own profile (never Node's default
    // "node" User-Agent, never the engine's hand-set one), and adds no
    // sec-ch-ua headers a plain Node TLS connection could not back up.
    const headers = plainFetch.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers).toEqual({
      'Accept-Language': 'en-US',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    });
    expect(getEngineTransport('eng')).toBe('degraded');
  });

  it('the plain fallback sends the same form POST', async () => {
    // WHY: without the native module the request must keep its shape; a
    // fallback that turned the form into a GET would be the shape that is
    // challenged at once.
    _setTlsBackendForTests({ fetch: vi.fn() });
    const plainFetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('plain results', { status: 200 }));
    vi.stubGlobal('fetch', plainFetch);

    await new EngineSession({ engine: 'eng', browser: 'chrome_142', os: 'macos', warmupUrl: HOME }).fetch(HOME, {
      method: 'POST',
      body: 'q=x',
    });

    expect(plainFetch).toHaveBeenCalledTimes(1);
    expect(plainFetch.mock.calls[0][1]).toMatchObject({ method: 'POST', body: 'q=x' });
  });

  it('the fallback User-Agent is the one the native profile sends', () => {
    // WHY: one identity per engine. If the tier comes back mid-run, or is
    // missing on one machine only, the engine must not switch browser names.
    // Each expected string was captured from wreq-js 2.3.1 against a localhost
    // header echo; os defaults to macOS there, as it does here.
    const cases: Array<[string, 'windows' | 'macos' | 'linux' | undefined, string]> = [
      ['chrome_142', undefined, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'],
      ['chrome_142', 'linux', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'],
      ['chrome_147', 'windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'],
      ['edge_142', 'windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0'],
      ['firefox_143', 'windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0'],
      ['firefox_143', 'macos', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:143.0) Gecko/20100101 Firefox/143.0'],
      ['safari_18', undefined, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'],
      ['safari_17.4.1', 'macos', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Safari/605.1.15'],
    ];
    for (const [browser, os, ua] of cases) {
      expect(profileUserAgent(browser, os), `${browser}/${os}`).toBe(ua);
    }
  });

  it('refuses a profile whose User-Agent it cannot reproduce', () => {
    // WHY: an engine on such a profile would fall back as "node" or as a
    // guessed browser name. Failing at construction surfaces it in the
    // engine's own tests instead of in a degraded run.
    for (const [browser, os] of [['firefox_143', 'linux'], ['chrome_100', 'windows'], ['safari_ios_18.1.1', undefined], ['okhttp_4.12', undefined]] as const) {
      expect(() => new EngineSession({ engine: 'eng', browser, os }), `${browser}/${os}`).toThrow(/User-Agent/);
    }
  });

  it('refuses a profile name the native module does not ship, even when the pattern could build one', () => {
    // WHY: wreq-js rejects an unknown profile, so with the native module every
    // request would fail, while without it the fallback would invent a browser
    // ("Chrome/999") no real session ever sends. Both machines must agree.
    for (const browser of ['chrome_999', 'chrome_148', 'chrome_111', 'firefox_150', 'safari_19', 'safari_17.1']) {
      expect(profileUserAgent(browser, 'windows'), browser).toBeUndefined();
    }
    for (const [browser, os] of [['chrome_999', undefined], ['safari_19', undefined]] as const) {
      expect(() => new EngineSession({ engine: 'eng', browser, os }), `${browser}/${os}`).toThrow(/User-Agent/);
    }
  });

  it('refuses the profiles whose native User-Agent breaks the pattern, and keeps the edges that follow it', () => {
    // WHY: the fallback must name the same browser the native session would.
    // In wreq-js 2.3.1 these profiles send a string the pattern cannot build
    // (Edge 134-141 drop the Edg/ token, Edge 146-147 carry a full Edg/ build,
    // Firefox before 142 on Windows drops "Win64; x64", Firefox 109/117 on
    // macOS use other OS and Gecko tokens, Safari 17.2.1 sends Version/16.0).
    // A machine without the native binary would otherwise present a different
    // browser than one with it. The accepted edges pin each range so a range
    // cannot quietly shrink.
    const refused: Array<[string, 'windows' | 'macos' | 'linux' | undefined]> = [
      ['chrome_108', 'windows'],
      ['edge_134', 'windows'], ['edge_141', 'macos'], ['edge_141', 'linux'],
      ['edge_146', 'windows'], ['edge_147', undefined],
      ['firefox_139', 'windows'], ['firefox_128', 'windows'],
      ['firefox_109', 'macos'], ['firefox_117', undefined],
      ['safari_17.2.1', undefined], ['safari_17.2.1', 'windows'],
    ];
    for (const [browser, os] of refused) {
      expect(profileUserAgent(browser, os), `${browser}/${os}`).toBeUndefined();
    }
    const accepted: Array<[string, 'windows' | 'macos' | 'linux' | undefined]> = [
      ['chrome_109', 'windows'], ['chrome_147', 'linux'],
      ['edge_142', 'windows'], ['edge_145', 'macos'], ['edge_145', 'linux'],
      ['firefox_142', 'windows'], ['firefox_142', 'macos'], ['firefox_149', undefined],
      ['safari_15.3', undefined], ['safari_17.0', 'windows'], ['safari_17.4.1', 'linux'], ['safari_26.2', undefined],
    ];
    for (const [browser, os] of accepted) {
      expect(profileUserAgent(browser, os), `${browser}/${os}`).toMatch(/^Mozilla\/5\.0 /);
    }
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

describe('EngineSession behind a configured proxy', () => {
  afterEach(() => {
    resetProxyDispatcher();
  });

  it('sends the request through the proxy as a plain request, not directly through the tier', async () => {
    // WHY: the impersonation tier connects directly. Behind a proxy that is
    // the only way out (or that the user set for privacy), a session request
    // would fail or leak around it. Search engines honour the proxy settings,
    // so a proxied engine request takes the plain path and says it is degraded.
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:9');
    resetConfig();
    expect(installProxyDispatcher()).not.toBeNull();
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);
    const plain = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', plain);

    const r = await new EngineSession({ engine: 'proxied', browser: 'chrome_142', os: 'windows', warmupUrl: HOME }).fetch(SEARCH);

    expect(r.transport).toBe('plain');
    expect(fake.createSession).not.toHaveBeenCalled();
    expect(plain).toHaveBeenCalledTimes(1);
    expect(getEngineTransport('proxied')).toBe('degraded');
  });

  it('keeps using the session for a host the proxy settings exclude', async () => {
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:9');
    vi.stubEnv('NO_PROXY', 'engine.test');
    resetConfig();
    installProxyDispatcher();
    const fake = makeFakeBackend();
    _setTlsBackendForTests(fake.backend);

    const r = await new EngineSession({ engine: 'direct', browser: 'chrome_142' }).fetch(SEARCH);

    expect(r.transport).toBe('session');
    expect(fake.createSession).toHaveBeenCalledTimes(1);
  });
});
