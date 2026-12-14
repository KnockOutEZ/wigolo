// WHY: the MCP server lists four tools by default so a tool list does not cost
// every agent ~35 KB of context. The other six must still be reachable — by the
// WIGOLO_TOOLS setting on MCP, and always on the CLI and REST — and a call to a
// tool that is off must say how to turn it on instead of failing silently.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../../../src/tools/cache.js', () => ({ handleCache: vi.fn() }));
vi.mock('../../../src/tools/find-similar.js', () => ({ handleFindSimilar: vi.fn() }));
vi.mock('../../../src/tools/research.js', () => ({ handleResearch: vi.fn() }));
vi.mock('../../../src/tools/agent.js', () => ({ handleAgent: vi.fn() }));
vi.mock('../../../src/tools/diff.js', () => ({ handleDiff: vi.fn() }));
vi.mock('../../../src/tools/watch.js', () => ({ handleWatch: vi.fn() }));
vi.mock('../../../src/watch/scheduler.js', () => ({ scheduleOverdueCheck: vi.fn() }));

const { handleCache } = await import('../../../src/tools/cache.js');
const { handleFindSimilar } = await import('../../../src/tools/find-similar.js');
const { handleResearch } = await import('../../../src/tools/research.js');
const { handleAgent } = await import('../../../src/tools/agent.js');
const { handleDiff } = await import('../../../src/tools/diff.js');
const { handleWatch } = await import('../../../src/tools/watch.js');
const { createMcpServer } = await import('../../../src/server.js');
const { dispatchTool } = await import('../../../src/daemon/rest/dispatch.js');
const { buildToolsIndex } = await import('../../../src/daemon/rest/openapi.js');
const { resolveMcpTools, DEFAULT_MCP_TOOLS } = await import('../../../src/server/tool-surface.js');
const { resetConfig } = await import('../../../src/config.js');
import type { Subsystems } from '../../../src/server.js';
import type { ToolName } from '../../../src/instructions.js';

const subs = { searchEngines: [], router: {}, backendStatus: {} } as unknown as Subsystems;

const EXTRA_TOOLS = ['cache', 'find_similar', 'research', 'agent', 'diff', 'watch'] as const;
const ALL_TOOLS = ['agent', 'cache', 'crawl', 'diff', 'extract', 'fetch', 'find_similar', 'research', 'search', 'watch'];

const HANDLERS = {
  cache: handleCache,
  find_similar: handleFindSimilar,
  research: handleResearch,
  agent: handleAgent,
  diff: handleDiff,
  watch: handleWatch,
} as const;

const ARGS: Record<(typeof EXTRA_TOOLS)[number], Record<string, unknown>> = {
  cache: { stats: true },
  find_similar: { concept: 'x' },
  research: { question: 'x' },
  agent: { prompt: 'x' },
  diff: { old: { markdown: 'a' }, new: { markdown: 'b' } },
  watch: { action: 'list' },
};

async function connect(options?: { tools?: ReadonlySet<ToolName> }) {
  const server = createMcpServer(subs, options);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

async function listedNames(options?: { tools?: ReadonlySet<ToolName> }): Promise<string[]> {
  const { client, close } = await connect(options);
  try {
    return (await client.listTools()).tools.map((t) => t.name).sort();
  } finally {
    await close();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(handleCache).mockResolvedValue({ stats: {} } as never);
  for (const h of [handleFindSimilar, handleResearch, handleAgent, handleDiff, handleWatch]) {
    vi.mocked(h).mockResolvedValue({ ok: true, data: { done: true } } as never);
  }
  delete process.env.WIGOLO_TOOLS;
  process.env.WIGOLO_CONFIG_PATH = '/nonexistent/wigolo-tool-surface/config.json';
  resetConfig();
});

afterEach(() => {
  delete process.env.WIGOLO_TOOLS;
  delete process.env.WIGOLO_CONFIG_PATH;
  resetConfig();
});

describe('resolveMcpTools', () => {
  it('gives the four default tools when unset or "default"', () => {
    for (const raw of [undefined, null, '', 'default', ' DEFAULT ']) {
      expect([...resolveMcpTools(raw)].sort()).toEqual([...DEFAULT_MCP_TOOLS].sort());
    }
  });

  it('gives every tool for "all"', () => {
    expect([...resolveMcpTools('all')].sort()).toEqual(ALL_TOOLS);
  });

  it('adds listed tools to the default four, accepting the CLI spelling find-similar', () => {
    expect([...resolveMcpTools('research, find-similar')].sort()).toEqual(
      ['crawl', 'extract', 'fetch', 'find_similar', 'research', 'search'],
    );
  });

  it('ignores an unknown name instead of dropping the default tools', () => {
    expect([...resolveMcpTools('reserch')].sort()).toEqual([...DEFAULT_MCP_TOOLS].sort());
  });
});

describe('MCP tools/list per setting', () => {
  it('lists search, fetch, crawl and extract by default', async () => {
    expect(await listedNames()).toEqual(['crawl', 'extract', 'fetch', 'search']);
  });

  it('lists every tool with WIGOLO_TOOLS=all', async () => {
    process.env.WIGOLO_TOOLS = 'all';
    resetConfig();
    expect(await listedNames()).toEqual(ALL_TOOLS);
  });

  it('uses mcpTools from config.json when no env var is set', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wigolo-tool-surface-'));
    try {
      const configPath = join(dir, 'config.json');
      writeFileSync(configPath, JSON.stringify({ version: 1, settings: { mcpTools: 'research' } }));
      process.env.WIGOLO_CONFIG_PATH = configPath;
      resetConfig();
      expect(await listedNames()).toEqual(['crawl', 'extract', 'fetch', 'research', 'search']);

      // The env var still wins over the persisted value.
      process.env.WIGOLO_TOOLS = 'default';
      resetConfig();
      expect(await listedNames()).toEqual(['crawl', 'extract', 'fetch', 'search']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds only the named tools with a WIGOLO_TOOLS list', async () => {
    process.env.WIGOLO_TOOLS = 'research,cache';
    resetConfig();
    expect(await listedNames()).toEqual(['cache', 'crawl', 'extract', 'fetch', 'research', 'search']);
  });

  it('lets the explicit option (the --tools flag) win over the setting', async () => {
    process.env.WIGOLO_TOOLS = 'all';
    resetConfig();
    expect(await listedNames({ tools: resolveMcpTools('diff') })).toEqual(['crawl', 'diff', 'extract', 'fetch', 'search']);
  });
});

describe('MCP call to a tool that is off', () => {
  it.each(EXTRA_TOOLS)('%s returns tool_disabled naming WIGOLO_TOOLS and never runs the tool', async (tool) => {
    const { client, close } = await connect();
    try {
      const res = await client.callTool({ name: tool, arguments: ARGS[tool] });
      expect(res.isError).toBe(true);
      const payload = JSON.parse((res.content as Array<{ text: string }>)[0].text);
      expect(payload.error).toBe('tool_disabled');
      expect(payload.error_reason).toContain(`WIGOLO_TOOLS=${tool}`);
      expect(payload.error_reason).toContain('--tools');
      expect(HANDLERS[tool]).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });

  it('an unknown tool still gets the plain unknown-tool reply, not a hint to enable it', async () => {
    const { client, close } = await connect();
    try {
      const res = await client.callTool({ name: 'nope', arguments: {} });
      expect(res.isError).toBe(true);
      expect((res.content as Array<{ text: string }>)[0].text).toBe('Unknown tool: nope');
    } finally {
      await close();
    }
  });
});

describe('each non-default tool works when turned on', () => {
  it.each(EXTRA_TOOLS)('%s runs over MCP when named in WIGOLO_TOOLS', async (tool) => {
    process.env.WIGOLO_TOOLS = tool;
    resetConfig();
    const { client, close } = await connect();
    try {
      const res = await client.callTool({ name: tool, arguments: ARGS[tool] });
      expect(res.isError).toBe(false);
      expect(HANDLERS[tool]).toHaveBeenCalledOnce();
    } finally {
      await close();
    }
  });
});

describe('REST is unaffected by the MCP setting', () => {
  const ctx = { subsystems: subs, bindIsLoopback: true };

  it.each(EXTRA_TOOLS)('%s dispatches over REST on the default MCP setting', async (tool) => {
    const r = await dispatchTool(tool, ARGS[tool], ctx);
    expect(r.status).toBe(200);
    expect(HANDLERS[tool]).toHaveBeenCalledOnce();
  });

  it('the REST tool index lists all ten tools on the default MCP setting', () => {
    expect((buildToolsIndex() as Array<{ name: string }>).map((t) => t.name).sort()).toEqual(ALL_TOOLS);
  });
});
