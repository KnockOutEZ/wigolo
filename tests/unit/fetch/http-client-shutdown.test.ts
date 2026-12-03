// WHY: every page fetch, search-engine scrape and probe on the server goes
// through httpFetch. When the server stops, a request still waiting on a slow
// site must end at once, not run to its timeout against a closed database, and
// no new request may start.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { resetConfig } from '../../../src/config.js';
import { httpFetch } from '../../../src/fetch/http-client.js';
import { beginShutdown, _resetShutdownForTest } from '../../../src/util/shutdown.js';

let server: http.Server;
let requests = 0;
let base = '';

beforeEach(async () => {
  resetConfig();
  _resetShutdownForTest();
  requests = 0;
  // Never answers: a slow site.
  server = http.createServer(() => { requests++; });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  _resetShutdownForTest();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

describe('httpFetch when the server stops', () => {
  it('ends a request in flight at once instead of waiting for its timeout', async () => {
    const started = Date.now();
    const req = httpFetch(`${base}/slow`, { allowPrivate: true, timeoutMs: 30_000 });
    req.catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    expect(requests).toBe(1);

    beginShutdown();

    await expect(req).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('starts no request once the stop began', async () => {
    beginShutdown();

    await expect(httpFetch(`${base}/late`, { allowPrivate: true })).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests).toBe(0);
  });
});
