import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { httpFetch } from '../../src/fetch/http-client.js';

vi.mock('node:dns', () => ({
  lookup: (host: string, _options: unknown, callback: (err: null, addresses: { address: string; family: number }[]) => void) => {
    callback(null, host === 'localhost' ? [{ address: '127.0.0.1', family: 4 }] : []);
  },
}));
describe('fail closed when there is nothing to pin to', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer((_q, r) => r.end('should not be reached'));
    await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((res) => server.close(() => res()));
  });

  it('refuses a hostname that produced no validated addresses', async () => {
    await expect(httpFetch('http://nothing-resolves-here.invalid/')).rejects.toThrow(
      /refusing to connect without pinning/i,
    );
  }, 30000);

  it('fails fast on an unresolvable hostname rather than burning the retry budget', async () => {
    const err = await httpFetch('http://nothing-resolves-here.invalid/').catch((e: unknown) => e);
    expect((err as { retryable?: boolean }).retryable).toBe(false);
  }, 30000);

  it('MUST-PASS control: a hostname that does resolve is still fetched normally', async () => {
    // Without this, a change that refused *everything* would pass the test above and look correct.
    const res = await httpFetch(`http://localhost:${port}/`);
    expect(res.statusCode).toBe(200);
  }, 30000);
});
