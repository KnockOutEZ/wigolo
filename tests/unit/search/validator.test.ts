import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { outboundOrigin } from '../../helpers/outbound-origin.js';

vi.mock('node:dns', () => ({
  lookup: (_host: string, _options: unknown, cb: (err: null, addresses: { address: string; family: number }[]) => void) =>
    cb(null, [{ address: '93.184.216.34', family: 4 }]),
}));
import { validateLinks } from '../../../src/search/validator.js';
import { resetConfig } from '../../../src/config.js';

describe('validateLinks', () => {
  let origin: Awaited<ReturnType<typeof outboundOrigin>>;
  const originalEnv = process.env;

  beforeEach(async () => {
    process.env = { ...originalEnv, VALIDATE_LINKS: 'true', VALIDATE_TIMEOUT_MS: '1000' };
    origin = await outboundOrigin((req, res) => {
      if (req.url === '/ok') { res.writeHead(200); res.end(); }
      else if (req.url === '/not-found') { res.writeHead(404); res.end(); }
      else if (req.url === '/error') { res.writeHead(500); res.end(); }
      else if (req.url === '/slow') { /* wait for the request timeout */ }
      else { res.writeHead(200); res.end(); }
    });
  });

  afterEach(async () => {
    await origin.close();
    process.env = originalEnv;
    resetConfig();
  });

  it('keeps valid URLs', async () => {
    const results = [{ url: `http://links.test/ok`, title: 'OK' }];
    const valid = await validateLinks(results);
    expect(valid).toHaveLength(1);
  });

  it('filters 404 URLs', async () => {
    const results = [
      { url: `http://links.test/ok`, title: 'OK' },
      { url: `http://links.test/not-found`, title: 'Missing' },
    ];
    const valid = await validateLinks(results);
    expect(valid).toHaveLength(1);
    expect(valid[0].title).toBe('OK');
  });

  it('filters 5xx URLs', async () => {
    const results = [{ url: `http://links.test/error`, title: 'Err' }];
    const valid = await validateLinks(results);
    expect(valid).toHaveLength(0);
  });

  it('filters URLs that time out', async () => {
    const results = [{ url: `http://links.test/slow`, title: 'Slow' }];
    const valid = await validateLinks(results);
    expect(valid).toHaveLength(0);
  });

  it('skips validation when VALIDATE_LINKS=false', async () => {
    process.env.VALIDATE_LINKS = 'false';
    resetConfig();
    const results = [{ url: `http://links.test/not-found`, title: 'Missing' }];
    const valid = await validateLinks(results);
    expect(valid).toHaveLength(1);
  });

  it('handles concurrent validation within batch limit', async () => {
    const results = Array.from({ length: 10 }, (_, i) => ({
      url: `http://links.test/ok?i=${i}`,
      title: `Result ${i}`,
    }));
    const valid = await validateLinks(results, { maxConcurrent: 3 });
    expect(valid).toHaveLength(10);
  });
});
