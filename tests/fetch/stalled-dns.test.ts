import type { Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A resolver that never answers has no deadline of its own, so each tier has to
// apply its own: otherwise one dead name server holds a fetch, and its slot, open.
let stalled: string[] = [];
vi.mock('node:dns', () => ({ lookup: (host: string) => { stalled.push(host); } }));

import { resetConfig } from '../../src/config.js';
import { _guardedFollow } from '../../src/fetch/escape-hatch.js';
import { clearTarget, guardedRequest } from '../../src/fetch/guarded-request.js';
import { httpFetch } from '../../src/fetch/http-client.js';
import { watchNavigation } from '../../src/fetch/navigation-guard.js';
import { fetchViaRedditApi, RedditTokenManager } from '../../src/fetch/reddit-api.js';
import { _resetTlsBackend, _setTlsBackendForTests, tlsFetch } from '../../src/fetch/tls-tier.js';

const dispatched = vi.fn(async () => new Response('sent'));

beforeEach(() => {
  stalled = [];
  dispatched.mockClear();
  vi.stubEnv('FETCH_MAX_RETRIES', '0');
  resetConfig();
  vi.stubGlobal('fetch', dispatched);
  _setTlsBackendForTests({ fetch: dispatched as never });
});
afterEach(() => {
  _resetTlsBackend();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetConfig();
});

const creds = { clientId: 'id', clientSecret: 'secret', userAgent: 'ua' };
const readyToken = { getToken: async () => 'token' } as unknown as RedditTokenManager;
const landedPage = { url: () => 'http://elsewhere.test/', on: () => {}, mainFrame: () => null } as unknown as Page;
const hatch = { solverUrl: null, hostedReaderUrl: null, fetchAllowPrivate: false, maxRedirects: 2, fetchTimeoutMs: 1000 };

const callers: [string, (signal: AbortSignal) => Promise<unknown>][] = [
  ['the check itself', (signal) => clearTarget('http://slow.test/', 'url', {}, { signal })],
  ['a guarded request', (signal) => guardedRequest('http://slow.test/', { signal }, { label: 'url', policy: {} })],
  ['the http tier', (signal) => httpFetch('http://slow.test/', { signal })],
  ['the TLS tier', (signal) => tlsFetch('http://slow.test/', { signal })],
  ['a page that landed on another host', (signal) => watchNavigation(landedPage, 'http://start.test/', { loopback: false }, undefined, signal).checkLanding()],
  ['the Reddit API', (signal) => fetchViaRedditApi('https://www.reddit.com/r/rust', readyToken, creds, dispatched, signal)],
];

describe('a name server that never answers', () => {
  it.each(callers)('does not hold %s past its caller', async (_name, run) => {
    const caller = new AbortController();
    const running = run(caller.signal);
    await vi.waitFor(() => expect(stalled).toHaveLength(1));
    caller.abort(new Error('caller gave up'));
    await expect(running).rejects.toThrow('caller gave up');
    expect(dispatched).not.toHaveBeenCalled();
  }, 2000);

  it('does not hold a configured service past its caller', async () => {
    const caller = new AbortController();
    const running = _guardedFollow('http://slow.test/', { signal: caller.signal }, hatch, dispatched);
    await vi.waitFor(() => expect(stalled).toHaveLength(1));
    caller.abort();
    expect(await running).toBeNull();
    expect(dispatched).not.toHaveBeenCalled();
  }, 2000);

  it('counts towards the deadline of the http and TLS tiers', async () => {
    await expect(httpFetch('http://slow.test/', { timeoutMs: 50 })).rejects.toMatchObject({ name: 'TimeoutError' });
    await expect(tlsFetch('http://slow.test/', { timeoutMs: 50 })).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(dispatched).not.toHaveBeenCalled();
  }, 2000);

  it('counts towards the deadline of a Reddit sign-in', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    try {
      const running = new RedditTokenManager(creds, dispatched).getToken();
      await vi.waitFor(() => expect(stalled).toHaveLength(1));
      deadline.abort(new DOMException('late', 'TimeoutError'));
      await expect(running).rejects.toMatchObject({ name: 'TimeoutError' });
      expect(dispatched).not.toHaveBeenCalled();
    } finally {
      timeout.mockRestore();
    }
  }, 2000);
});
