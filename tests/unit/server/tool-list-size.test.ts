// WHY: every MCP client pays for the default tools/list in its context on every
// session. It was cut from ~35 KB to under 7 KB; this test stops it growing back,
// and names the tools that grew when it fails.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer, type Subsystems } from '../../../src/server.js';
import { resetConfig } from '../../../src/config.js';

/** 7 KB, counted the way the referee's `surface.toolsListBytes` counts: UTF-8 bytes of the compact JSON result. */
const LIMIT_BYTES = 7000;

const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), 'utf8');

beforeEach(() => {
  delete process.env.WIGOLO_TOOLS;
  process.env.WIGOLO_CONFIG_PATH = '/nonexistent/wigolo-tool-list-size/config.json';
  resetConfig();
});

afterEach(() => {
  delete process.env.WIGOLO_CONFIG_PATH;
  resetConfig();
});

describe('default MCP tools/list size', () => {
  it(`is at most ${LIMIT_BYTES} bytes`, async () => {
    const subs = { searchEngines: [], router: {}, backendStatus: {} } as unknown as Subsystems;
    const server = createMcpServer(subs);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'size-test', version: '1.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const result = await client.listTools();
      const total = bytes({ tools: result.tools });
      const perTool = result.tools
        .map((t) => `  ${t.name}: ${bytes(t)} bytes`)
        .join('\n');
      expect(total, `default tools/list is ${total} bytes (limit ${LIMIT_BYTES}):\n${perTool}`).toBeLessThanOrEqual(LIMIT_BYTES);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
