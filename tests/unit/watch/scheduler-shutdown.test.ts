// WHY: overdue watch runs and webhook deliveries run in the background, not
// as tool calls. A server stop must still wait for them, end them at once,
// and never let them reach the database after it closes (#904).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WatchJob } from '../../../src/types.js';
import type { SmartRouter } from '../../../src/fetch/router.js';

const store = vi.hoisted(() => ({
  getOverdueJobs: vi.fn(),
  getJob: vi.fn(),
  recordCheck: vi.fn(),
}));
const fetchTool = vi.hoisted(() => ({ handleFetch: vi.fn() }));

vi.mock('../../../src/watch/store.js', () => store);
vi.mock('../../../src/tools/fetch.js', () => fetchTool);
vi.mock('../../../src/watch/ssrf.js', () => ({ guardUrl: () => ({ ok: true }) }));

import {
  deliverWebhook,
  scheduleOverdueCheck,
  triggerOverdueJobs,
  _resetSchedulerGuard,
} from '../../../src/watch/scheduler.js';
import {
  beginShutdown,
  settleInFlight,
  _resetShutdownForTest,
} from '../../../src/util/shutdown.js';

const router = {} as SmartRouter;

function job(id: string): WatchJob {
  return {
    id,
    url: `https://example.com/${id}`,
    status: 'active',
    last_content_hash: 'old',
  } as WatchJob;
}

let silent: http.Server;
let hookUrl = '';

beforeEach(async () => {
  _resetShutdownForTest();
  _resetSchedulerGuard();
  vi.clearAllMocks();
  // A webhook target that accepts the request and never answers.
  silent = http.createServer(() => {});
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
  hookUrl = `http://127.0.0.1:${(silent.address() as AddressInfo).port}/hook`;
});

afterEach(async () => {
  _resetShutdownForTest();
  silent.closeAllConnections();
  await new Promise((r) => silent.close(r));
});

describe('webhook delivery', () => {
  it('ends at once when the server stops', async () => {
    const started = Date.now();
    const delivery = deliverWebhook(hookUrl, { job_id: 'a' }, 30_000);
    delivery.catch(() => {});
    await new Promise((r) => setTimeout(r, 50));

    beginShutdown();

    await expect(delivery).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('releases the connection when the target sends headers but never ends the body', async () => {
    let closed!: () => void;
    const connectionClosed = new Promise<void>((r) => { closed = r; });
    const halfOpen = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('ok');
      req.socket.on('close', () => closed());
    });
    await new Promise<void>((r) => halfOpen.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(halfOpen.address() as AddressInfo).port}/hook`;
    try {
      await deliverWebhook(url, { job_id: 'a' }, 30_000);
      await expect(
        Promise.race([
          connectionClosed.then(() => 'closed'),
          new Promise((r) => setTimeout(() => r('still open'), 2_000)),
        ]),
      ).resolves.toBe('closed');
    } finally {
      halfOpen.closeAllConnections();
      await new Promise((r) => halfOpen.close(r));
    }
  });

  it('ends at its timeout when the target never answers', async () => {
    const started = Date.now();
    await expect(deliverWebhook(hookUrl, { job_id: 'a' }, 200)).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('overdue watch run', () => {
  it('checks no further job after the stop', async () => {
    store.getOverdueJobs.mockReturnValue([job('a'), job('b'), job('c')]);
    store.getJob.mockImplementation((id: string) => job(id));
    fetchTool.handleFetch.mockImplementation(async () => {
      beginShutdown();
      return { ok: true, data: { markdown: 'same', content_hash: 'old' } };
    });

    await triggerOverdueJobs(router);

    expect(fetchTool.handleFetch).toHaveBeenCalledTimes(1);
    expect(store.getJob).toHaveBeenCalledTimes(1);
  });

  it('is counted as work in flight, so a stop waits for it', async () => {
    let finish!: () => void;
    store.getOverdueJobs.mockReturnValue([job('a')]);
    store.getJob.mockImplementation((id: string) => job(id));
    fetchTool.handleFetch.mockImplementation(
      () => new Promise((r) => {
        finish = () => r({ ok: true, data: { markdown: 'same', content_hash: 'old' } });
      }),
    );

    scheduleOverdueCheck(router);
    await new Promise((r) => setImmediate(r));
    expect(fetchTool.handleFetch).toHaveBeenCalledTimes(1);

    expect(await settleInFlight(50)).toBe(1);
    finish();
    expect(await settleInFlight(1_000)).toBe(0);
    expect(store.recordCheck).toHaveBeenCalledTimes(1);
  });

  it('does not start after the stop began', async () => {
    store.getOverdueJobs.mockReturnValue([job('a')]);
    beginShutdown();

    scheduleOverdueCheck(router);
    await new Promise((r) => setImmediate(r));

    expect(store.getOverdueJobs).not.toHaveBeenCalled();
  });
});
