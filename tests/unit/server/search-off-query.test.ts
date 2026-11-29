/**
 * An engine pool that answers with pages unrelated to the query must reach the
 * agent as "no results, reason off_query", never as a normal result list.
 * Driven through the MCP tools/call surface with mocked engines.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { resetConfig } from '../../../src/config.js';
import { _resetMigrationGuard } from '../../../src/cache/migrations/runner.js';
import type { RawSearchResult } from '../../../src/types.js';

const state: { general: unknown[] } = { general: [] };
const empty = () => [];
vi.mock('../../../src/search/core/verticals/general.js', () => ({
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
  vi.doMock(`../../../src/search/core/verticals/${mod}.js`, () => ({
    [getter]: empty,
    [reset]: () => {},
  }));
}

vi.mock('../../../src/cache/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/cache/db.js')>(
    '../../../src/cache/db.js',
  );
  return { ...actual, initDatabase: (_p?: string) => actual.initDatabase(':memory:') };
});
vi.mock('../../../src/embedding/embed.js', () => ({
  getEmbeddingService: () => ({
    init: vi.fn().mockResolvedValue(undefined),
    isAvailable: () => false,
    shutdown: vi.fn(),
  }),
  resetEmbeddingService: vi.fn(),
}));

const hit = (title: string, url: string, engine: string): RawSearchResult => ({
  title,
  url,
  snippet: `${title} - details`,
  relevance_score: 1,
  engine,
});

function engine(name: string, results: RawSearchResult[]) {
  return { engine: { name, search: vi.fn().mockResolvedValue(results) } };
}

async function callSearch(query: string) {
  const { initSubsystems, createMcpServer } = await import('../../../src/server.js');
  const subs = await initSubsystems();
  const server = createMcpServer(subs);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  try {
    const res = await client.callTool({
      name: 'search',
      arguments: { query, force_refresh: true, include_content: false, include_engine_outcomes: true },
    });
    const block = (res.content as Array<{ type: string; text: string }>)[0];
    return JSON.parse(block.text);
  } finally {
    await client.close();
    await server.close();
    await subs.shutdown();
  }
}

describe('search tools/call — off-query result sets', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wigolo-offq-'));
    process.env.WIGOLO_DATA_DIR = dir;
    process.env.WIGOLO_SEARCH = 'core';
    resetConfig();
    _resetMigrationGuard();
  });
  afterEach(() => {
    delete process.env.WIGOLO_DATA_DIR;
    delete process.env.WIGOLO_SEARCH;
    resetConfig();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  const junk = (e: string) => [
    hit('Best lasagna recipe', 'https://food.test/lasagna', e),
    hit('Cheap flights to Lisbon', 'https://travel.test/lisbon', e),
    hit('Garden furniture sale', 'https://shop.test/garden', e),
    hit('Celebrity gossip roundup', 'https://gossip.test/week', e),
  ];

  it('returns no results with reason off_query when every engine answers off-topic', async () => {
    state.general = [engine('bing', junk('bing')), engine('duckduckgo', junk('duckduckgo'))];
    const out = await callSearch('typescript generics tutorial');
    expect(out.results).toEqual([]);
    expect(out.status).toBe('failed');
    expect(out.reason).toBe('off_query');
    expect(out.engine_pool.reasons).toContain('off_query');
    expect(out.engine_warnings.map((w: { code: string }) => w.code)).toContain('off_query');
  });

  it('keeps the good engine and records only the off-topic one as failed', async () => {
    const good = [1, 2, 3].map((i) =>
      hit('TypeScript generics tutorial ' + i, `https://ts.test/generics/${i}`, 'bing'),
    );
    state.general = [engine('bing', good), engine('duckduckgo', junk('duckduckgo'))];
    const out = await callSearch('typescript generics tutorial');
    expect(out.results.length).toBeGreaterThan(0);
    expect(out.results.every((x: { url: string }) => x.url.includes('ts.test'))).toBe(true);
    expect(out.status).toBe('partial');
    expect(out.reason).toBe('some_engines_failed');
    expect(out.engine_pool.reasons ?? []).not.toContain('off_query');
    expect(out.engine_warnings).toEqual([
      expect.objectContaining({ engine: 'duckduckgo', code: 'off_query' }),
    ]);
  });
});
