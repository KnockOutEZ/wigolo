import { vi } from 'vitest';

// A fake wreq-js session: an in-memory cookie jar fed by `set-cookie`, the
// same contract the real native session keeps. Each call records which
// session instance served it so tests can tell reuse from replacement.
export interface FakeCall {
  sessionNo: number;
  url: string;
  headers: Record<string, string>;
  cookieSent: string | undefined;
  method: string;
  body: string | undefined;
}

type FakeResponse = { status: number; body: string; setCookie?: string };

export function makeFakeBackend(
  respond: (url: string, init: { method: string; body?: string }) => FakeResponse | Promise<FakeResponse> = () => ({ status: 200, body: 'ok' }),
) {
  const calls: FakeCall[] = [];
  const created: Array<{ browser?: string; os?: string }> = [];
  const closed: number[] = [];
  let sessionCount = 0;
  const createSession = vi.fn(async (opts: { browser?: string; os?: string }) => {
    const sessionNo = ++sessionCount;
    created.push({ browser: opts.browser, os: opts.os });
    const jar = new Map<string, string>();
    return {
      fetch: async (url: string, init?: { headers?: Record<string, string>; method?: string; body?: string }) => {
        const cookieSent = jar.size > 0 ? [...jar].map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
        const method = init?.method ?? 'GET';
        calls.push({ sessionNo, url, headers: { ...(init?.headers ?? {}) }, cookieSent, method, body: init?.body });
        const r = await respond(url, { method, body: init?.body });
        if (r.setCookie) {
          const [k, v] = r.setCookie.split('=');
          jar.set(k, v);
        }
        return {
          status: r.status,
          url,
          headers: { entries: () => [['content-type', 'text/html']] as Iterable<[string, string]> },
          // Streamed, like the native response: engine sessions read bodies through a size cap.
          body: new Response(r.body).body,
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
