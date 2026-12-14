/**
 * Schema + registration coverage for `diff` + `watch` + brand mode.
 *
 * Why this matters:
 *  - The MCP `tools/list` surface is part of the wigolo contract — `diff`
 *    and `watch` bring it to 10 tools. A test that asserts on exact tool
 *    count + names protects future PRs from accidentally dropping either
 *    tool when the dispatch chain in `server.ts` is edited.
 *  - The handlers must return structured envelopes so a silent "Unknown
 *    tool" branch can't mask a registration regression.
 *  - `extract({ mode: 'brand' })` must accept the mode without rejecting
 *    via the existing JSON-schema enum guard, and must dispatch to brand
 *    extraction rather than silently falling through to metadata.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { resetConfig } from '../../../src/config.js';
import { _resetMigrationGuard } from '../../../src/cache/migrations/runner.js';

// The `watch` handler hits the real DB (via the cache/db.js
// `getDatabase()` helper), so the schema-registration suite needs a real
// in-memory SQLite. A `getDatabase: () => null` mock won't work —
// the migration runner has nowhere to apply the 004-watch-jobs table.
//
// Strategy: stub `cache/db.js` to bind every initDatabase call onto a
// shared `:memory:` instance for the duration of the test file. The real
// migration runner attaches to it and the watch tool reads/writes
// normally. Other test files keep their own mocks.
vi.mock('../../../src/cache/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/cache/db.js')>(
    '../../../src/cache/db.js',
  );
  return {
    ...actual,
    initDatabase: (_path?: string) => actual.initDatabase(':memory:'),
  };
});

vi.mock('../../../src/fetch/browser-pool.js', () => {
  class MockMultiBrowserPool {
    shutdown = vi.fn().mockResolvedValue(undefined);
    fetchWithBrowser = vi.fn();
    getConfiguredTypes = vi.fn().mockReturnValue(['chromium']);
    getStats = vi.fn().mockReturnValue([]);
  }
  return {
    MultiBrowserPool: MockMultiBrowserPool,
    BrowserPool: class MockBrowserPool extends MockMultiBrowserPool {
      acquire = vi.fn();
      release = vi.fn();
    },
  };
});

vi.mock('../../../src/fetch/http-client.js', () => ({
  httpFetch: vi.fn(),
}));

vi.mock('../../../src/fetch/router.js', () => {
  return {
    SmartRouter: class MockSmartRouter {
      constructor(_httpClient: unknown, _browserPool: unknown) {}
      fetch = vi.fn().mockResolvedValue({
        url: 'https://example.com/',
        finalUrl: 'https://example.com/',
        html: '<html><head><title>x</title></head><body></body></html>',
        contentType: 'text/html',
        statusCode: 200,
        method: 'http',
        headers: {},
      });
      getDomainStats = vi.fn();
    },
  };
});

vi.mock('../../../src/searxng/bootstrap.js', () => ({
  resolveSearchBackend: vi.fn().mockResolvedValue({ type: 'scraping' }),
  bootstrapNativeSearxng: vi.fn(),
  getBootstrapState: vi.fn().mockReturnValue(null),
}));

vi.mock('../../../src/searxng/process.js', () => ({
  SearxngProcess: vi.fn().mockImplementation(() => ({
    start: vi.fn().mockResolvedValue(null),
    stop: vi.fn().mockResolvedValue(undefined),
    getUrl: vi.fn().mockReturnValue(null),
  })),
}));

vi.mock('../../../src/searxng/docker.js', () => ({
  DockerSearxng: vi.fn().mockImplementation(() => ({
    start: vi.fn().mockResolvedValue(null),
    stop: vi.fn().mockResolvedValue(undefined),
  })),
}));

vi.mock('../../../src/cache/store.js', () => ({
  getCachedContent: vi.fn().mockReturnValue(null),
  isExpired: vi.fn().mockReturnValue(false),
  cacheContent: vi.fn(),
}));

// Avoid cold ONNX startup on every `connectClient()` — schema registration
// + stub dispatch never need the real embedding subprocess.
vi.mock('../../../src/embedding/embed.js', () => ({
  getEmbeddingService: () => ({
    init: vi.fn().mockResolvedValue(undefined),
    isAvailable: () => false,
    shutdown: vi.fn(),
  }),
  resetEmbeddingService: vi.fn(),
}));

async function connectClient() {
  const { initSubsystems, createMcpServer } = await import('../../../src/server.js');
  const { resolveMcpTools } = await import('../../../src/server/tool-surface.js');
  const subs = await initSubsystems();
  subs.searchEngines.splice(0, subs.searchEngines.length, {
    name: 'stub',
    search: vi.fn().mockResolvedValue([]),
  });
  // diff, watch and agent are off on the default MCP surface.
  const server = createMcpServer(subs, { tools: resolveMcpTools('all') });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0' });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  const teardown = async () => {
    await client.close();
    await server.close();
    await subs.shutdown();
  };

  return { client, teardown };
}

describe('diff + watch tool registration', () => {
  let tmpDataDir: string;

  beforeEach(() => {
    tmpDataDir = mkdtempSync(join(tmpdir(), 'wigolo-schema-reg-'));
    process.env.WIGOLO_DATA_DIR = tmpDataDir;
    resetConfig();
    _resetMigrationGuard();
    vi.clearAllMocks();
  });
  afterEach(() => {
    delete process.env.WIGOLO_DATA_DIR;
    resetConfig();
    try { rmSync(tmpDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('tools/list exposes 10 tools including diff and watch when every tool is on', async () => {
    const { client, teardown } = await connectClient();
    try {
      const res = await client.listTools();
      const names = res.tools.map((t) => t.name).sort();
      expect(names).toEqual(
        ['agent', 'cache', 'crawl', 'diff', 'extract', 'fetch', 'find_similar', 'research', 'search', 'watch']
      );
      expect(res.tools).toHaveLength(10);
    } finally {
      await teardown();
    }
  });

  it('tools/list entries for diff + watch carry an input schema with type:object', async () => {
    const { client, teardown } = await connectClient();
    try {
      const res = await client.listTools();
      const diff = res.tools.find((t) => t.name === 'diff');
      const watch = res.tools.find((t) => t.name === 'watch');
      expect(diff?.inputSchema?.type).toBe('object');
      expect(watch?.inputSchema?.type).toBe('object');
    } finally {
      await teardown();
    }
  });

  it('tools/call agent delivers progress notifications before the final result', async () => {
    const { client, teardown } = await connectClient();
    try {
      const progress: Array<{ progress: number; total?: number; message?: string }> = [];
      const res = await client.callTool(
        {
          name: 'agent',
          arguments: {
            prompt: 'Read the example page title',
            urls: ['https://example.com/'],
            max_pages: 1,
            stream: true,
          },
        },
        undefined,
        {
          timeout: 10_000,
          onprogress: (update) => progress.push(update),
        },
      );
      const block = (res.content as Array<{ type: string; text: string }>)[0];
      const payload = JSON.parse(block.text);

      expect(res.isError).not.toBe(true);
      expect(progress).toHaveLength(payload.steps.length);
      expect(progress.map((update) => update.progress)).toEqual(
        payload.steps.map((_: unknown, index: number) => index + 1),
      );
      expect(progress.map((update) => update.message)).toEqual(
        payload.steps.map((step: { detail: string }) => step.detail),
      );
    } finally {
      await teardown();
    }
  });

  // The MCP surface accepts the real input shape ({ old, new, output }) and
  // returns a structured DiffOutput.
  it('tools/call diff computes a real diff between two markdown bodies', async () => {
    const { client, teardown } = await connectClient();
    try {
      const res = await client.callTool({
        name: 'diff',
        arguments: {
          old: { markdown: 'one\ntwo\nthree\n' },
          new: { markdown: 'one\nTWO\nthree\n' },
          output: 'unified',
        },
      });
      const block = (res.content as Array<{ type: string; text: string }>)[0];
      const payload = JSON.parse(block.text);
      expect(payload.changed).toBe(true);
      expect(payload.unified_diff).toContain('-two');
      expect(payload.unified_diff).toContain('+TWO');
      expect(payload.notice).toBeUndefined();
    } finally {
      await teardown();
    }
  });

  it('tools/call watch with no action returns a real error envelope', async () => {
    // The real handler yields a typed input-error envelope for an empty
    // payload. The error path still proves the tool is wired into the
    // dispatch chain.
    const { client, teardown } = await connectClient();
    try {
      const res = await client.callTool({ name: 'watch', arguments: {} });
      const block = (res.content as Array<{ type: string; text: string }>)[0];
      const payload = JSON.parse(block.text);
      expect(payload.error).toBe('invalid_input');
      expect(payload.stage).toBe('watch');
      expect(payload.error_reason).toMatch(/action/);
    } finally {
      await teardown();
    }
  });

  it('tools/call watch with action=list returns a jobs array (B3 shipped)', async () => {
    const { client, teardown } = await connectClient();
    try {
      const res = await client.callTool({ name: 'watch', arguments: { action: 'list' } });
      const block = (res.content as Array<{ type: string; text: string }>)[0];
      const payload = JSON.parse(block.text);
      expect(Array.isArray(payload.jobs)).toBe(true);
    } finally {
      await teardown();
    }
  });

  it('extract mode=brand routes through the real B2a extractor and returns a BrandExtractionOutput envelope', async () => {
    // After B2a landed, brand mode no longer returns the
    // `not_implemented_yet` stub envelope; it dispatches to
    // `src/extraction/brand.ts` and returns a structured payload with
    // `provenance` always present. The mocked router serves a minimal page
    // so we just assert the envelope shape, not specific brand fields.
    const { client, teardown } = await connectClient();
    try {
      const res = await client.callTool({
        name: 'extract',
        arguments: { url: 'https://example.com/', mode: 'brand' },
      });
      const block = (res.content as Array<{ type: string; text: string }>)[0];
      const payload = JSON.parse(block.text);
      expect(payload.mode).toBe('brand');
      expect(payload).not.toHaveProperty('notice');
      expect(payload).not.toHaveProperty('slice');
      expect(payload.data).toBeDefined();
      // Provenance is always emitted by the brand extractor — its absence
      // would mean we accidentally fell back to the stub or the metadata
      // path.
      expect((payload.data as Record<string, unknown>).provenance).toBeDefined();
    } finally {
      await teardown();
    }
  });
});
