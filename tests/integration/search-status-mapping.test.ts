/**
 * WHY: a failed search must not look like a normal answer to a REST or MCP
 * client. A REST client branches on the HTTP status and an MCP agent on the
 * tool-error flag; both must see `failed` as an error while `partial` and
 * `empty` stay successes, and both must keep the full search body so the
 * caller can still read `reason` and `engine_telemetry`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { resetConfig } from '../../src/config.js';
import { _resetMigrationGuard } from '../../src/cache/migrations/runner.js';
import type { RawSearchResult } from '../../src/types.js';

const state: { general: unknown[] } = { general: [] };
const none = () => [];
vi.mock('../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => state.general,
  _resetGeneralEnginesForTest: () => {},
}));
for (const [mod, getter, reset] of [
  ['news', 'getNewsEngines', '_resetNewsEnginesForTest'],
  ['code', 'getCodeEngines', '_resetCodeEnginesForTest'],
  ['docs', 'getDocsEngines', '_resetDocsEnginesForTest'],
  ['papers', 'getPapersEngines', '_resetPapersEnginesForTest'],
  ['images', 'getImagesEngines', '_resetImagesEnginesForTest'],
] as const) {
  vi.doMock(`../../src/search/core/verticals/${mod}.js`, () => ({ [getter]: none, [reset]: () => {} }));
}
vi.mock('../../src/cache/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../src/cache/db.js')>('../../src/cache/db.js');
  return { ...actual, initDatabase: (_p?: string) => actual.initDatabase(':memory:') };
});
vi.mock('../../src/embedding/embed.js', () => ({
  getEmbeddingService: () => ({ init: vi.fn().mockResolvedValue(undefined), isAvailable: () => false, shutdown: vi.fn() }),
  resetEmbeddingService: vi.fn(),
}));

vi.mock('../../src/search/validator.js', () => ({ validateLinks: async (rows: unknown[]) => rows }));
vi.mock('../../src/search/content-fetch.js', () => ({ fetchContentForResults: async () => {} }));

const QUERY = 'typescript generics tutorial';
const hits = (e: string): RawSearchResult[] =>
  [1, 2, 3].map((i) => ({
    title: `TypeScript generics tutorial ${i}`,
    url: `https://${e}.test/generics/${i}`,
    snippet: `TypeScript generics tutorial ${i} - details`,
    relevance_score: 1,
    engine: e,
  }));
const answers = (name: string, results: RawSearchResult[]) => ({ engine: { name, search: vi.fn().mockResolvedValue(results) } });
const breaks = (name: string) => ({ engine: { name, search: vi.fn().mockRejectedValue(new Error('upstream down')) } });

const SCENARIOS = {
  ok: () => [answers('bing', hits('bing')), answers('duckduckgo', hits('duckduckgo'))],
  partial: () => [answers('bing', hits('bing')), breaks('duckduckgo')],
  empty: () => [answers('bing', []), answers('duckduckgo', [])],
  failed: () => [breaks('bing'), breaks('duckduckgo')],
};
const ARGS = { query: QUERY, force_refresh: true, include_content: false, include_engine_outcomes: true };

let dir: string;
const ISOLATED = ['WIGOLO_DATA_DIR', 'WIGOLO_SEARCH', 'WIGOLO_PLUGINS_DIR'] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ISOLATED.map((k) => [k, process.env[k]]));
  dir = mkdtempSync(join(tmpdir(), 'wigolo-status-map-'));
  process.env.WIGOLO_DATA_DIR = dir;
  process.env.WIGOLO_SEARCH = 'core';
  // An inherited plugin dir would load real plugins into these mocked runs.
  process.env.WIGOLO_PLUGINS_DIR = join(dir, 'plugins');
  delete process.env.WIGOLO_API_TOKEN;
  delete process.env.WIGOLO_API_TOKEN_FILE;
  resetConfig();
  _resetMigrationGuard();
});
afterEach(() => {
  for (const k of ISOLATED) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetConfig();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
});

function postSearch(port: number): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method: 'POST', path: '/v1/search', headers: { 'Content-Type': 'application/json', Connection: 'close' } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf-8')) }));
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(ARGS));
  });
}

async function viaRest() {
  const { DaemonHttpServer } = await import('../../src/daemon/http-server.js');
  const daemon = new DaemonHttpServer({ port: 0, host: '127.0.0.1', apiToken: null });
  const port = parseInt(new URL(await daemon.start()).port, 10);
  try {
    return await postSearch(port);
  } finally {
    await daemon.stop();
  }
}

async function viaMcp(args: Record<string, unknown> = ARGS) {
  const { initSubsystems, createMcpServer } = await import('../../src/server.js');
  const subs = await initSubsystems();
  const server = createMcpServer(subs);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  try {
    const res = await client.callTool({ name: 'search', arguments: args });
    const block = (res.content as Array<{ type: string; text: string }>)[0];
    return { isError: res.isError === true, body: JSON.parse(block.text) as Record<string, unknown> };
  } finally {
    await client.close();
    await server.close();
    await subs.shutdown();
  }
}

describe('search status → REST HTTP status', () => {
  it.each([
    ['ok', undefined],
    ['partial', 'some_engines_failed'],
    ['empty', 'no_results'],
  ] as const)('%s stays a 200 carrying the search body', async (status, reason) => {
    state.general = SCENARIOS[status]();
    const r = await viaRest();
    expect(r.status).toBe(200);
    expect(r.body.status).toBe(status);
    expect(r.body.reason).toBe(reason);
    expect(r.body.ok).toBeUndefined();
  }, 30000);

  it('failed is a 502 whose error code is the reason and whose body keeps the search response', async () => {
    state.general = SCENARIOS.failed();
    const r = await viaRest();
    expect(r.status).toBe(502);
    expect(r.body).toMatchObject({ ok: false, error_reason: 'all_engines_failed', stage: 'search' });
    expect(typeof r.body.error).toBe('string');
    expect(r.body.status).toBe('failed');
    expect(r.body.reason).toBe('all_engines_failed');
    expect(r.body.results).toEqual([]);
    expect(Array.isArray(r.body.engine_telemetry)).toBe(true);
    expect((r.body.engine_telemetry as unknown[]).length).toBeGreaterThan(0);
  }, 30000);
});

describe('search status → MCP tools/call isError', () => {
  it.each([
    ['ok', undefined],
    ['partial', 'some_engines_failed'],
    ['empty', 'no_results'],
  ] as const)('%s is not a tool error', async (status, reason) => {
    state.general = SCENARIOS[status]();
    const r = await viaMcp();
    expect(r.isError).toBe(false);
    expect(r.body.status).toBe(status);
    expect(r.body.reason).toBe(reason);
  }, 30000);

  it('failed sets isError and keeps the structured search body unchanged', async () => {
    state.general = SCENARIOS.failed();
    const r = await viaMcp();
    expect(r.isError).toBe(true);
    expect(r.body.status).toBe('failed');
    expect(r.body.reason).toBe('all_engines_failed');
    expect(r.body.results).toEqual([]);
    expect(r.body.ok).toBeUndefined();
    expect((r.body.engine_telemetry as unknown[]).length).toBeGreaterThan(0);
  }, 30000);
});


describe('legacy result lists', () => {
  it.each(['default', 'cache'])('hiding every row must signal no results to scripts and MCP clients in %s mode', async mode => {
    process.env.WIGOLO_SEARCH = 'searxng';
    resetConfig();
    const { _resetSearchProviderForTest } = await import('../../src/providers/search-provider.js');
    _resetSearchProviderForTest();
    const { BingEngine } = await import('../../src/search/engines/bing.js');
    const { runTool } = await import('../../src/cli/tool-run.js');
    const search = vi.spyOn(BingEngine.prototype, 'search');
    async function outcome(rows: RawSearchResult[]) {
      search.mockClear().mockResolvedValue(rows);
      const mcp = await viaMcp({
        query: QUERY, mode, force_refresh: true, search_engines: ['bing'], read: 2, citation_format: 'anthropic_tags',
      });
      expect(search).toHaveBeenCalled();
      search.mockClear();
      const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
      try {
        const exit = await runTool('search', [
          QUERY, '--json', '--mode', mode, '--force-refresh', '--search-engines', 'bing',
          '--read', '2', '--citation-format', 'anthropic_tags',
        ]);
        expect(search).toHaveBeenCalled();
        const cli = JSON.parse(stdout.mock.calls.map(([chunk]) => chunk).join(''));
        return { ...mcp, exit, cli };
      } finally {
        stdout.mockRestore();
      }
    }
    try {
      const empty = await outcome([]);
      expect(empty).toMatchObject({
        body: { error: 'no_results', error_reason: 'No results found', stage: 'search' },
        isError: true, exit: 1, cli: { error: 'No results found' },
      });
      expect(empty.body.status).toBeUndefined();
      const hidden = await outcome([{ ...hits('bing')[0], title: '泛型教程', snippet: '深入理解泛型类型和常见用法' }]);
      expect(hidden).toEqual(empty);
    } finally {
      search.mockRestore();
      _resetSearchProviderForTest();
    }
  }, 30000);
});
