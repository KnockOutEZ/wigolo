import { vi } from 'vitest';

// A fake wreq-js session: an in-memory cookie jar fed by `set-cookie`, the
// same contract the real native session keeps. Each call records which
// session instance served it so tests can tell reuse from replacement.
export interface FakeCall {
  sessionNo: number;
  url: string;
  headers: Record<string, string>;
  cookieSent: string | undefined;
}

export function makeFakeBackend(respond: (url: string) => { status: number; body: string; setCookie?: string } = () => ({ status: 200, body: 'ok' })) {
  const calls: FakeCall[] = [];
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
