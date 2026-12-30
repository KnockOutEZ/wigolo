import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { clearTarget, followUpPolicy, guardedRequest } from '../../../src/fetch/guarded-request.js';
import { handleCache } from '../../../src/tools/cache.js';
import * as store from '../../../src/cache/store.js';
import type { LookupAll } from '../../../src/watch/ssrf.js';

const answers = (...ips: string[]): LookupAll => (_h, _o, cb) =>
  cb(null, ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

// A fetch that starts on this machine may go on to other local addresses, so a
// remote site must never be able to look like one that did.
describe('what counts as starting on this machine', () => {
  it.each([['93.184.216.34', '127.0.0.1'], ['127.0.0.1', '93.184.216.34'], ['::1', '93.184.216.34']])(
    'refuses a name with both kinds of address: %s, %s', async (...ips) => {
      await expect(clearTarget('http://mixed.test/', 'url', {}, { lookup: answers(...ips) }))
        .rejects.toThrow(/both this machine and another address/);
    });

  it('accepts a local name, and does not mistake a public one for it', async () => {
    expect((await clearTarget('http://app.test/', 'url', {}, { lookup: answers('127.0.0.1', '::1') })).loopback).toBe(true);
    expect((await clearTarget('http://site.test/', 'url', {}, { lookup: answers('93.184.216.34') })).loopback).toBe(false);
  });

  it('refuses the Azure platform address like every other metadata service', async () => {
    await expect(clearTarget('http://168.63.129.16/', 'url', { allowPrivate: true })).rejects.toThrow(/metadata/);
  });

  it('lets a cached page be re-read locally only when its own URL names this machine', async () => {
    const entry = (url: string) => ({ url, contentHash: 'h' });
    vi.spyOn(store, 'searchCacheFiltered').mockReturnValue(
      [entry('http://found.test/'), entry('http://localhost:3000/')] as unknown as ReturnType<typeof store.searchCacheFiltered>);
    const fetch = vi.fn().mockRejectedValue(new Error('stop here'));
    await handleCache({ check_changes: true, query: 'x' }, { fetch } as unknown as Parameters<typeof handleCache>[1]);
    expect(fetch.mock.calls.map(([url, o]) => [url, o.allowLoopback]))
      .toEqual([['http://found.test/', false], ['http://localhost:3000/', true]]);
    vi.restoreAllMocks();
  });

  it('does not let a redirect chain return to this machine once it has left', async () => {
    let policy = followUpPolicy({}, true);
    policy = followUpPolicy(policy, false);
    expect(followUpPolicy(policy, true)).toEqual({ allowLoopback: false });

    const server = createServer((req, res) => {
      if (req.url === '/start') res.writeHead(302, { location: '/end' });
      res.end('local');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/start`;
      const { response, release } = await guardedRequest(url, {}, { label: 'url', policy: {} });
      expect(await response.text()).toBe('local');
      await release();
    } finally {
      server.close();
    }
  });
});
