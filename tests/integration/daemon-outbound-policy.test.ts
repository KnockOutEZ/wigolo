import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { DaemonHttpServer } from '../../src/daemon/http-server.js';
import { getConfig, resetConfig } from '../../src/config.js';
import { loopbackTargetsRefused, type LookupAll } from '../../src/watch/ssrf.js';
import { tryConnectDaemon } from '../../src/daemon/proxy.js';
import { SearxngClient } from '../../src/search/searxng.js';
import { getEmbeddingService } from '../../src/embedding/embed.js';
import { _resetVectorStoreForTest } from '../../src/providers/vector-store.js';
import { readAdminToken } from '../../src/daemon/admin-token.js';
import { RemoteEmbedProvider } from '../../src/embedding/remote-embed-provider.js';

const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock('node:dns', () => ({ lookup: dns.lookup }));

let origin: Server;
let daemon: DaemonHttpServer;
let client: Client | undefined;
let target: string;
let hits: string[];

beforeEach(async () => {
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'WIGOLO_SEARXNG_URL']) vi.stubEnv(key, '');
  vi.stubEnv('WIGOLO_SEARCH', 'core');
  vi.stubEnv('WIGOLO_WARM_ENGINES', '0');
  vi.stubEnv('WIGOLO_EAGER_WARMUP', '0');
  vi.stubEnv('WIGOLO_SERVE_ALLOW_LOCAL_TARGETS', '0');
  vi.stubEnv('USE_PROXY', '0');
  vi.stubEnv('WIGOLO_FIRECRAWL_COMPAT', '1');
  dns.lookup.mockImplementation(((host, _opts, cb) => cb(null, host === 'public.test' ? [] : [{ address: '127.0.0.1', family: 4 }])) satisfies LookupAll);
  hits = [];
  origin = createServer(async (req, res) => {
    hits.push(req.url!);
    if (req.url === '/search?format=json&q=test' || req.url?.startsWith('/search?')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ results: [] }));
    } else if (req.url === '/v1/embeddings') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { input } = JSON.parse(body) as { input: string[] };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: Array(384).fill(0.1) })) }));
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(`<html><head><title>Local page</title></head><body><article><h1>Local page</h1><p>${'Readable local development content. '.repeat(40)}</p></article></body></html>`);
    }
  });
  await new Promise<void>(resolve => origin.listen(0, '127.0.0.1', resolve));
  target = `http://127.0.0.1:${(origin.address() as AddressInfo).port}`;
  vi.stubEnv('WIGOLO_EMBEDDING_API_BASE', `${target}/v1`);
  resetConfig();
  _resetVectorStoreForTest();
});

afterEach(async () => {
  await client?.close();
  client = undefined;
  await daemon?.stop();
  origin.closeAllConnections();
  await new Promise<void>(resolve => origin.close(() => resolve()));
  vi.unstubAllEnvs();
  resetConfig();
});

async function start(restBindHost: string): Promise<string> {
  daemon = new DaemonHttpServer({ port: 0, host: '127.0.0.1', restBindHost, apiToken: null, allowUnauthenticated: true });
  const url = await daemon.start();
  getEmbeddingService().setAvailable(false);
  client = new Client({ name: 'local-policy-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
  return url;
}

async function call(name: string, url: string) {
  return client!.callTool({ name, arguments: name === 'fetch'
    ? { url, render_js: 'never', force_refresh: true }
    : { url, strategy: 'bfs', max_pages: 1, max_depth: 0 } });
}

describe('daemon outbound targets', () => {
  it.each(['fetch', 'crawl'])('refuses local /mcp %s targets by text and DNS under a remote bind', async name => {
    await start('0.0.0.0');
    for (const url of [`${target}/page`, `${target.replace('127.0.0.1', 'local.test')}/page`]) {
      const result = await call(name, url);
      if (name === 'fetch' || url.includes('127.0.0.1')) {
        expect(JSON.stringify(result)).toMatch(/ssrf|loopback/);
      } else {
        const block = (result.content as { type: string; text: string }[]).find(item => item.type === 'text')!;
        expect(JSON.parse(block.text)).toMatchObject({ pages: [], crawled: 0 });
      }
    }
    expect(hits).toEqual([]);
  });

  it.each(['fetch', 'crawl'])('allows /mcp %s to reach a local target with the explicit serve allowance', async name => {
    vi.stubEnv('WIGOLO_SERVE_ALLOW_LOCAL_TARGETS', '1');
    await start('0.0.0.0');
    const result = await call(name, `${target}/allowed`);
    expect(result.isError).not.toBe(true);
    expect(hits).toContain('/allowed');
  });

  it.each(['fetch', 'crawl'])('allows a directly requested local /mcp %s target under a loopback bind', async name => {
    await start('127.0.0.1');
    const result = await call(name, `${target}/direct`);
    expect(result.isError).not.toBe(true);
    expect(hits).toContain('/direct');
  });

  it('keeps operator search, model and daemon health endpoints reachable under a remote bind', async () => {
    const url = await start('0.0.0.0');
    expect(loopbackTargetsRefused()).toBe(true);
    await new SearxngClient(target).search('test');
    const provider = new RemoteEmbedProvider(getConfig());
    expect(await provider.embed(['test'])).toHaveLength(1);
    expect(await tryConnectDaemon(Number(new URL(url).port), '127.0.0.1')).not.toBeNull();
    expect(hits.some(path => path.startsWith('/search?'))).toBe(true);
    expect(hits).toContain('/v1/embeddings');
    const admin = await fetch(`${url}/admin/reset-breakers`, {
      method: 'POST', headers: { authorization: `Bearer ${readAdminToken(getConfig().dataDir)}` },
    });
    expect(admin.status).toBe(200);
  });

  it('checks a watch notification under serve rules and accepts inline', async () => {
    const url = await start('0.0.0.0');
    for (const notification of [`${target}/hook`, `${target.replace('127.0.0.1', 'local.test')}/hook`]) {
      const response = await fetch(`${url}/v1/watch`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'list', notification }),
      });
      expect(response.status).toBe(400);
      expect(await response.text()).toMatch(/loopback/);
    }
    const response = await fetch(`${url}/v1/watch`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'list', notification: 'inline' }),
    });
    expect(response.status).toBe(200);
    expect(hits).toEqual([]);
  });

  it.each(['old', 'new'])('checks the nested diff %s URL under serve rules', async side => {
    const url = await start('0.0.0.0');
    const response = await fetch(`${url}/v1/diff`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ old: { markdown: 'old' }, new: { markdown: 'new' }, [side]: { url: `${target}/page` } }),
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/loopback/);
    expect(hits).toEqual([]);
  });

  it.each(['http://127.0.0.1/hook', { url: 'http://local.test/hook' }])('checks a Firecrawl webhook target %j under serve rules', async webhook => {
    const url = await start('0.0.0.0');
    const response = await fetch(`${url}/compat/firecrawl/v1/crawl`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'http://public.test/page', webhook }),
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/loopback/);
    expect(hits).toEqual([]);
  });

  it('releases the target restriction after stopping', async () => {
    await start('0.0.0.0');
    expect(loopbackTargetsRefused()).toBe(true);
    await client!.close();
    client = undefined;
    await daemon.stop();
    expect(loopbackTargetsRefused()).toBe(false);
  });

  it('releases the target restriction when listening fails', async () => {
    daemon = new DaemonHttpServer({ port: Number(new URL(target).port), host: '127.0.0.1', restBindHost: '0.0.0.0' });
    await expect(daemon.start()).rejects.toThrow(/EADDRINUSE/);
    expect(loopbackTargetsRefused()).toBe(false);
  });
});
