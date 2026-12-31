import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { resetConfig } from '../../../src/config.js';
import { createMcpServer, type Subsystems } from '../../../src/server.js';

vi.mock('../../../src/tools/diff.js', () => ({
  handleDiff: async () => ({ ok: true, data: { changed: false } }),
}));
vi.mock('../../../src/watch/scheduler.js', () => ({ scheduleOverdueCheck: () => {} }));

describe('MCP tool input limits', () => {
  // `diff` is off by default.
  beforeEach(() => { vi.stubEnv('WIGOLO_TOOLS', 'all'); resetConfig(); });
  afterEach(() => { vi.unstubAllEnvs(); resetConfig(); });

  for (const shape of ['array', 'object'] as const) {
    it(`refuses excessive nested ${shape} elements before dispatch`, async () => {
      const server = createMcpServer({ searchEngines: [], router: {}, backendStatus: {} } as unknown as Subsystems);
      const [ct, st] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'test-client', version: '1.0' });
      try {
        await Promise.all([server.connect(st), client.connect(ct)]);
        const nested = shape === 'array'
          ? Array.from({ length: 10_000 }, () => 0)
          : Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`k${i}`, 0]));
        await expect(client.callTool({ name: 'diff', arguments: { a: 'x', b: 'y', nested } }))
          .rejects.toMatchObject({ code: -32602, message: expect.stringContaining('10000 elements') });
        const withinLimit = shape === 'array'
          ? Array.from({ length: 9_997 }, () => 0)
          : Object.fromEntries(Array.from({ length: 9_997 }, (_, i) => [`k${i}`, 0]));
        const result = await client.callTool({ name: 'diff', arguments: { a: 'x', b: 'y', nested: withinLimit } });
        expect(result.isError).not.toBe(true);
        expect(result.content).toEqual([{ type: 'text', text: expect.any(String) }]);
        const [content] = result.content as { type: 'text'; text: string }[];
        expect(JSON.parse(content.text)).toEqual({ changed: false });
      } finally {
        await client.close();
        await server.close();
      }
    });
  }
});
