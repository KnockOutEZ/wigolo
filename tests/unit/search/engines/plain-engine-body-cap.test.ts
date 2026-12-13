import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGzip, gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConfig } from '../../../../src/config.js';
import { installBodyFlowGlobally } from '../../../../src/fetch/body-flow.js';
import { isResponseTooLarge } from '../../../../src/fetch/read-capped.js';
import { ENGINE_MAX_RESPONSE_BYTES } from '../../../../src/fetch/tls-session.js';
import type { SearchEngine } from '../../../../src/types.js';
import { ArxivEngine } from '../../../../src/search/engines/arxiv.js';
import { BraveEngine } from '../../../../src/search/engines/brave.js';
import { BraveImageEngine } from '../../../../src/search/engines/brave-image.js';
import { CratesIoEngine } from '../../../../src/search/engines/crates-io.js';
import { DblpEngine } from '../../../../src/search/engines/dblp.js';
import { DdgImageEngine } from '../../../../src/search/engines/ddg-image.js';
import { GithubCodeEngine } from '../../../../src/search/engines/github-code.js';
import { HnAlgoliaEngine } from '../../../../src/search/engines/hn-algolia.js';
import { LobstersEngine } from '../../../../src/search/engines/lobsters.js';
import { MarginaliaEngine } from '../../../../src/search/engines/marginalia.js';
import { MdnEngine } from '../../../../src/search/engines/mdn.js';
import { OpenAlexEngine } from '../../../../src/search/engines/openalex.js';
import { OpenReviewEngine } from '../../../../src/search/engines/openreview.js';
import { SemanticScholarEngine } from '../../../../src/search/engines/semantic-scholar.js';
import { StackOverflowEngine } from '../../../../src/search/engines/stackoverflow.js';
import { WikipediaEngine } from '../../../../src/search/engines/wikipedia.js';

// Engines that read their responses with a plain fetch, not the engine session.
// Each one must read through the same decoded-size cap the session uses: a gzip
// body stays tiny on the wire while it inflates without limit, so the 20 MB wire
// bound alone lets it grow memory by hundreds of MB.

const TITLE = 'Résultat — 検索 ✓';
const LINK = 'https://example.org/paper';
// Padding that puts the result after ~1 MB of body, so a truncated read loses it.
const PAD = 'x'.repeat(1024 * 1024);

interface Case {
  name: string;
  make: () => SearchEngine;
  /** A normal response body for this engine, with one result whose title holds TITLE, after the padding. */
  page: string;
  contentType: string;
}

const json = (v: unknown) => JSON.stringify(v);

const CASES: Case[] = [
  { name: 'arxiv', make: () => new ArxivEngine(), contentType: 'application/atom+xml',
    page: `<?xml version="1.0"?><feed><!-- ${PAD} --><entry><id>${LINK}</id><title>${TITLE}</title><summary>s</summary><published>2024-01-01T00:00:00Z</published></entry></feed>` },
  { name: 'brave', make: () => new BraveEngine(), contentType: 'application/json',
    page: json({ pad: PAD, web: { results: [{ title: TITLE, url: LINK, description: 's' }] } }) },
  { name: 'brave-image', make: () => new BraveImageEngine(), contentType: 'application/json',
    page: json({ pad: PAD, results: [{ title: TITLE, url: LINK, source: 'example.org', properties: { url: `${LINK}.png` } }] }) },
  { name: 'crates-io', make: () => new CratesIoEngine(), contentType: 'application/json',
    page: json({ pad: PAD, crates: [{ name: TITLE, description: 's', downloads: 1, max_version: '1.0.0' }] }) },
  { name: 'dblp', make: () => new DblpEngine(), contentType: 'application/json',
    page: json({ pad: PAD, result: { hits: { hit: [{ info: { title: TITLE, ee: LINK, venue: 'V', year: '2024' } }] } } }) },
  { name: 'github-code', make: () => new GithubCodeEngine(), contentType: 'application/json',
    page: json({ pad: PAD, items: [{ name: 'a.ts', path: 'src/a.ts', html_url: LINK, repository: { full_name: TITLE, description: 'd' } }] }) },
  { name: 'hn-algolia', make: () => new HnAlgoliaEngine(), contentType: 'application/json',
    page: json({ pad: PAD, hits: [{ objectID: '1', title: TITLE, url: LINK, points: 1, num_comments: 1, created_at_i: 1700000000 }] }) },
  { name: 'lobsters', make: () => new LobstersEngine(), contentType: 'application/json',
    page: json({ pad: PAD, results: [{ short_id: 'a', title: TITLE, url: LINK, score: 1, comment_count: 1 }] }) },
  { name: 'marginalia', make: () => new MarginaliaEngine(), contentType: 'application/json',
    page: json({ pad: PAD, results: [{ title: TITLE, url: LINK, description: 's' }] }) },
  { name: 'mdn', make: () => new MdnEngine(), contentType: 'application/json',
    page: json({ pad: PAD, documents: [{ title: TITLE, mdn_url: '/en-US/docs/Web/API/fetch', summary: 's' }] }) },
  { name: 'openalex', make: () => new OpenAlexEngine(), contentType: 'application/json',
    page: json({ pad: PAD, results: [{ id: LINK, title: TITLE, publication_year: 2024 }] }) },
  { name: 'openreview', make: () => new OpenReviewEngine(), contentType: 'application/json',
    page: json({ pad: PAD, notes: [{ forum: 'abc', content: { title: { value: TITLE }, abstract: { value: 's' } } }] }) },
  { name: 'semantic-scholar', make: () => new SemanticScholarEngine(), contentType: 'application/json',
    page: json({ pad: PAD, data: [{ paperId: '1', title: TITLE, url: LINK, abstract: 's', year: 2024 }] }) },
  { name: 'stackoverflow', make: () => new StackOverflowEngine(), contentType: 'application/json',
    page: json({ pad: PAD, items: [{ title: TITLE, link: LINK, body: 's', creation_date: 1700000000 }] }) },
  { name: 'wikipedia', make: () => new WikipediaEngine(), contentType: 'application/json',
    page: json(['q', [TITLE], [PAD], [LINK]]) },
];

const DDG_BOOTSTRAP = `<html><script>${PAD}</script><script>vqd='4-12345abcdef'</script></html>`;
const DDG_IMAGES = json({ pad: PAD, results: [{ title: TITLE, image: `${LINK}.png`, thumbnail: `${LINK}.t.png`, url: LINK, source: 'example.org', width: 1, height: 1 }] });

/** What the local server sends for the request an engine just made. */
type Reply = { kind: 'bomb' } | { kind: 'declared' } | { kind: 'page'; body: string; contentType: string };
let route: (originalUrl: string) => Reply = () => ({ kind: 'bomb' });

// Decoded size of the inflating body. About 128 KB on the wire.
const BOMB_DECODED = 128 * 1024 * 1024;
const ZEROS = Buffer.alloc(1024 * 1024);

function sendBomb(res: ServerResponse): void {
  // Chunked, no content-length: nothing declares the size up front.
  res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
  const gz = createGzip();
  gz.pipe(res);
  let fed = 0;
  const pump = () => {
    while (fed < BOMB_DECODED && !res.destroyed) {
      fed += ZEROS.length;
      if (!gz.write(ZEROS)) return void gz.once('drain', pump);
    }
    gz.end();
  };
  res.on('close', () => gz.destroy());
  pump();
}

let server: Server;
let base: string;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Production installs this at startup; it is what bounds plain requests on the wire.
  installBodyFlowGlobally();
  server = createServer((req, res) => {
    const original = new URL(req.url ?? '/', 'http://x').searchParams.get('u') ?? '';
    const reply = route(original);
    if (reply.kind === 'bomb') return sendBomb(res);
    if (reply.kind === 'declared') {
      // Declares a body over the cap, sends a little of it, then stalls.
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': ENGINE_MAX_RESPONSE_BYTES + 1 });
      return void res.write('[');
    }
    const gz = gzipSync(Buffer.from(reply.body, 'utf8'));
    res.writeHead(200, { 'content-type': reply.contentType, 'content-encoding': 'gzip', 'content-length': gz.length });
    res.end(gz);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'wigolo-plain-engine-cap-'));
  vi.stubEnv('WIGOLO_DATA_DIR', dataDir);
  vi.stubEnv('BRAVE_API_KEY', 'test-key');
  resetConfig();
  // Every engine request goes to the local server, through the real fetch, carrying its original URL.
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const original = input instanceof Request ? input.url : String(input);
    return realFetch(`${base}/?u=${encodeURIComponent(original)}`, init);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetConfig();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Run `fn` while sampling memory; returns its outcome and the peak growth in bytes. */
async function withPeakMemory<T>(fn: () => Promise<T>): Promise<{ result: PromiseSettledResult<T>; peakGrowth: number }> {
  const used = () => {
    const m = process.memoryUsage();
    return m.heapUsed + m.arrayBuffers;
  };
  const start = used();
  let peak = start;
  const timer = setInterval(() => { peak = Math.max(peak, used()); }, 2);
  const [result] = await Promise.allSettled([fn()]);
  clearInterval(timer);
  peak = Math.max(peak, used());
  return { result, peakGrowth: peak - start };
}

function expectSizeError(result: PromiseSettledResult<unknown>): void {
  expect(result.status).toBe('rejected');
  const reason = (result as PromiseRejectedResult).reason;
  expect(isResponseTooLarge(reason), String(reason)).toBe(true);
}

// Well above the 5 MiB cap plus decoder buffers, far below the 128 MiB an uncapped read holds.
const MEMORY_BOUND = 48 * 1024 * 1024;

describe('plain-request engines read responses through the engine body cap', () => {
  it('the inflating body is far past the cap once decoded, so an uncapped read would hold all of it', () => {
    expect(BOMB_DECODED).toBeGreaterThan(20 * ENGINE_MAX_RESPONSE_BYTES);
  });

  it.each(CASES.map((c) => [c.name, c] as const))('%s fails an inflating gzip body with a size error, memory bounded', async (_name, c) => {
    route = () => ({ kind: 'bomb' });
    const { result, peakGrowth } = await withPeakMemory(() => c.make().search('q', { timeoutMs: 20_000 }));
    expectSizeError(result);
    expect(peakGrowth).toBeLessThan(MEMORY_BOUND);
  });

  it.each(CASES.map((c) => [c.name, c] as const))('%s reads a normal compressed response in full', async (_name, c) => {
    route = () => ({ kind: 'page', body: c.page, contentType: c.contentType });
    const results = await c.make().search('q', { timeoutMs: 20_000 });
    expect(results.some((r) => r.title.includes(TITLE)), JSON.stringify(results.map((r) => r.title))).toBe(true);
  });

  it('refuses a declared length over the cap at once, without waiting for the body', async () => {
    route = () => ({ kind: 'declared' });
    const started = Date.now();
    const [result] = await Promise.allSettled([new WikipediaEngine().search('q', { timeoutMs: 20_000 })]);
    expectSizeError(result);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('ddg-image fails an inflating bootstrap page with a size error, memory bounded', async () => {
    route = () => ({ kind: 'bomb' });
    const { result, peakGrowth } = await withPeakMemory(() => new DdgImageEngine().search('q', { timeoutMs: 20_000 }));
    expectSizeError(result);
    expect(peakGrowth).toBeLessThan(MEMORY_BOUND);
  });

  it('ddg-image fails an inflating image response with a size error, memory bounded', async () => {
    route = (u) => (u.includes('/i.js') ? { kind: 'bomb' } : { kind: 'page', body: DDG_BOOTSTRAP, contentType: 'text/html' });
    const { result, peakGrowth } = await withPeakMemory(() => new DdgImageEngine().search('q', { timeoutMs: 20_000 }));
    expectSizeError(result);
    expect(peakGrowth).toBeLessThan(MEMORY_BOUND);
  });

  it('ddg-image reads a normal bootstrap page and image response in full', async () => {
    route = (u) => (u.includes('/i.js')
      ? { kind: 'page', body: DDG_IMAGES, contentType: 'application/json' }
      : { kind: 'page', body: DDG_BOOTSTRAP, contentType: 'text/html' });
    const results = await new DdgImageEngine().search('q', { timeoutMs: 20_000 });
    expect(results.map((r) => r.title)).toContain(TITLE);
  });
});
