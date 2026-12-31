import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LookupAll } from '../../src/watch/ssrf.js';
import { outboundOrigin } from '../helpers/outbound-origin.js';
import { defaultImageFetcher } from '../../src/extraction/brand.js';
import { MAX_IMAGE_BYTES } from '../../src/extraction/brand-palette.js';
import { validateLinks } from '../../src/search/validator.js';
import { resetConfig } from '../../src/config.js';
import { initDatabase, closeDatabase } from '../../src/cache/db.js';
import { createJob, listJobs, recordCheck } from '../../src/watch/store.js';
import { handleWatch } from '../../src/tools/watch.js';
import { runCheck } from '../../src/watch/scheduler.js';
import { SmartRouter } from '../../src/fetch/router.js';
import { httpFetch } from '../../src/fetch/http-client.js';

const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock('node:dns', () => ({ lookup: dns.lookup }));

let origin: Awaited<ReturnType<typeof outboundOrigin>>;
let seen: { method: string; path: string; body: string }[];
let records: Record<string, string[]>;
let content: string;
const publicUrl = 'http://public.test/page';
const router = new SmartRouter({ fetch: httpFetch }, {
  fetchWithBrowser: async () => { throw new Error('Unexpected browser request'); },
});

beforeEach(async () => {
  vi.stubEnv('VALIDATE_LINKS', 'true');
  vi.stubEnv('VALIDATE_TIMEOUT_MS', '80');
  vi.stubEnv('WIGOLO_FETCH_ALLOW_PRIVATE', '0');
  vi.stubEnv('WIGOLO_WARM_ENGINES', '0');
  vi.stubEnv('WIGOLO_SEARCH', 'core');
  vi.stubEnv('USE_PROXY', '0');
  vi.stubEnv('PROXY_URL', '');
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) vi.stubEnv(key, '');
  vi.restoreAllMocks();
  records = {};
  dns.lookup.mockImplementation(((host, _opts, cb) => {
    cb(null, (records[host] ?? ['93.184.216.34']).map(address => ({ address, family: address.includes(':') ? 6 : 4 })));
  }) satisfies LookupAll);
  seen = [];
  content = 'A public page with enough readable content for the HTTP engine. '.repeat(30);
  origin = await outboundOrigin(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ method: req.method!, path: req.url!, body });
    if (req.url === '/slow') return;
    if (req.url === '/redirect-local') res.writeHead(302, { location: `http://127.0.0.1:${origin.port}/local` });
    else if (req.url === '/redirect-name') res.writeHead(302, { location: 'http://blocked.test/logo' });
    else if (req.url?.startsWith('/chain/')) res.writeHead(302, { location: `/chain/${Number(req.url.split('/').pop()) + 1}` });
    else if (req.url === '/missing') res.writeHead(404);
    else if (req.url === '/oversize') res.writeHead(200, { 'content-length': String(MAX_IMAGE_BYTES + 1) });
    else res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url === '/logo' ? 'image-bytes' : `<html><body><article><h1>Page</h1><p>${content}</p></article></body></html>`);
  });
  initDatabase(':memory:');
});

afterEach(async () => {
  closeDatabase();
  await origin.close();
  vi.unstubAllEnvs();
  resetConfig();
});

describe('image requests', () => {
  it('refuses every address of an image name before connecting', async () => {
    records['blocked.test'] = ['93.184.216.34', '127.0.0.1'];
    expect(await defaultImageFetcher('http://blocked.test/logo')).toBeNull();
    expect(seen).toEqual([]);
  });

  it('checks the resolved name on a redirect', async () => {
    records['blocked.test'] = ['10.0.0.1'];
    expect(await defaultImageFetcher('http://public.test/redirect-name')).toBeNull();
    expect(seen.map(r => r.path)).toEqual(['/redirect-name']);
  });

  it('returns bytes from a public image and caps redirects and size', async () => {
    expect((await defaultImageFetcher('http://public.test/logo'))?.buffer.toString()).toBe('image-bytes');
    expect(await defaultImageFetcher('http://public.test/chain/0')).toBeNull();
    expect(seen.filter(r => r.path.startsWith('/chain/')).map(r => r.path)).toEqual(['/chain/0', '/chain/1', '/chain/2', '/chain/3']);
    expect(await defaultImageFetcher('http://public.test/oversize')).toBeNull();
  });

  it('counts unresolved DNS time against the image deadline', async () => {
    let resolveDns: Parameters<LookupAll>[2] | undefined;
    dns.lookup.mockImplementation(((_host, _opts, cb) => { resolveDns = cb; }) satisfies LookupAll);
    const result = await Promise.race([
      defaultImageFetcher('http://waiting.test/slow', { timeoutMs: 30 }),
      new Promise(resolve => setTimeout(() => resolve('deadline missed'), 150)),
    ]);
    expect(result).toBeNull();
    resolveDns!(null, [{ address: '93.184.216.34', family: 4 }]);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(seen).toEqual([]);
  });
});

describe('link validation', () => {
  it('refuses a result on this machine without a request', async () => {
    expect(await validateLinks([{ url: `http://127.0.0.1:${origin.port}/local` }])).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('refuses a result name if any answer is local', async () => {
    records['blocked.test'] = ['93.184.216.34', '::1'];
    expect(await validateLinks([{ url: 'http://blocked.test/page' }])).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('uses HEAD and refuses a redirect to this machine', async () => {
    const result = { url: publicUrl };
    expect(await validateLinks([result, { url: 'http://public.test/missing' }, { url: 'http://public.test/redirect-local' }])).toEqual([result]);
    expect(seen.every(r => r.method === 'HEAD')).toBe(true);
    expect(seen.some(r => r.path === '/local')).toBe(false);
  });

  it('honours the private LAN allowance while still refusing this machine', async () => {
    records['lan.test'] = ['192.168.1.3'];
    const result = { url: 'http://lan.test/page' };
    expect(await validateLinks([result])).toEqual([]);
    vi.stubEnv('WIGOLO_FETCH_ALLOW_PRIVATE', '1');
    resetConfig();
    expect(await validateLinks([result])).toEqual([result]);
    expect(await validateLinks([{ url: `http://127.0.0.1:${origin.port}/local` }])).toEqual([]);
  });
});

describe('watch registration and delivery', () => {
  it.each(['url', 'urls', 'notification'])('resolves %s before persisting a watch', async field => {
    records['blocked.test'] = ['93.184.216.34', '127.0.0.1'];
    const input = { action: 'create' as const, interval_seconds: 60, url: publicUrl,
      ...(field === 'url' ? { url: 'http://blocked.test/page' } : {}),
      ...(field === 'urls' ? { url: undefined, urls: [publicUrl, 'http://blocked.test/page'] } : {}),
      ...(field === 'notification' ? { notification: 'http://blocked.test/hook' } : {}),
    };
    expect((await handleWatch(input, router)).ok).toBe(false);
    expect(listJobs()).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('allows registration when a name has no answer', async () => {
    records['waiting.test'] = [];
    expect((await handleWatch({ action: 'create', interval_seconds: 60, url: 'http://waiting.test/page' }, router)).ok).toBe(true);
    expect(listJobs()).toHaveLength(1);
    expect(seen).toEqual([]);
  });

  it('checks persisted page names before calling the router', async () => {
    records['blocked.test'] = ['192.168.1.2'];
    const job = createJob({ url: 'http://blocked.test/page', intervalSeconds: 60, notification: 'inline' });
    const fetch = vi.spyOn(router, 'fetch');
    const report = await runCheck(job, router);
    expect(fetch).not.toHaveBeenCalled();
    expect(report.error).toMatch(/blocked|private/);
    expect(seen).toEqual([]);
  });

  it('refuses page redirects to this machine', async () => {
    const job = createJob({ url: 'http://public.test/redirect-local', intervalSeconds: 60, notification: 'inline' });
    const report = await runCheck(job, router);
    expect(seen.some(r => r.path === '/local')).toBe(false);
    expect(report.error).toBeTruthy();
  });

  it('checks persisted webhook names at delivery time', async () => {
    const job = createJob({ url: publicUrl, intervalSeconds: 60, notification: 'http://blocked.test/hook' });
    recordCheck(job.id, Date.now(), 'previous');
    records['blocked.test'] = ['127.0.0.1'];
    expect((await runCheck({ ...job, last_content_hash: 'previous' }, router)).changed).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(seen.some(r => r.method === 'POST')).toBe(false);
  });

  it('posts a change report to a public webhook without following redirects', async () => {
    const job = createJob({ url: publicUrl, intervalSeconds: 60, notification: 'http://public.test/redirect-local' });
    expect((await runCheck({ ...job, last_content_hash: 'previous' }, router)).changed).toBe(true);
    await vi.waitFor(() => expect(seen.some(r => r.method === 'POST')).toBe(true));
    expect(JSON.parse(seen.find(r => r.method === 'POST')!.body)).toMatchObject({ job_id: job.id, changed: true });
    expect(seen.some(r => r.path === '/local')).toBe(false);
  });
});
