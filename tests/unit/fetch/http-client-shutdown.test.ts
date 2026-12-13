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

async function stallingSite() {
  let sent!: () => void;
  const headersSent = new Promise<void>((r) => { sent = r; });
  const site = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.write('<html><body>');
    sent();
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${(site.address() as AddressInfo).port}`,
    headersSent,
    close: async () => {
      site.closeAllConnections();
      await new Promise((r) => site.close(r));
    },
  };
}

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

  // A site that sends its headers and then stalls the body: the stop and the
  // request's own timeout must still reach the body read.
  it('ends a body read in flight at once', async () => {
    const stalled = await stallingSite();
    try {
      const started = Date.now();
      const req = httpFetch(`${stalled.base}/p`, { allowPrivate: true, timeoutMs: 30_000 });
      req.catch(() => {});
      await stalled.headersSent;
      // Give the client time to get the headers and start reading the body.
      await new Promise((r) => setTimeout(r, 100));

      beginShutdown();

      await expect(req).rejects.toMatchObject({ name: 'AbortError' });
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await stalled.close();
    }
  });

  it('times out a stalled body read', async () => {
    const stalled = await stallingSite();
    try {
      const started = Date.now();
      await expect(httpFetch(`${stalled.base}/p`, { allowPrivate: true, timeoutMs: 300 }))
        .rejects.toMatchObject({ name: 'TimeoutError' });
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      await stalled.close();
    }
  });

  it('starts no request once the stop began', async () => {
    beginShutdown();

    await expect(httpFetch(`${base}/late`, { allowPrivate: true })).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests).toBe(0);
  });
});
