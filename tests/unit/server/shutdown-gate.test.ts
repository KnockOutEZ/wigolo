// WHY: on SIGINT/SIGTERM the server stops accepting work and waits for the
// calls already running before it closes the database. A call that starts
// after the stop began would run against a closed database; a call that is not
// counted as running would not be waited for, and would keep sending requests
// after the close. Both the MCP surface and the REST surface of `serve`
// dispatch tools, so both are held to this.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

vi.mock('../../../src/tools/diff.js', () => ({ handleDiff: vi.fn() }));
vi.mock('../../../src/watch/scheduler.js', () => ({ scheduleOverdueCheck: vi.fn() }));

const { handleDiff } = await import('../../../src/tools/diff.js');
const { createMcpServer } = await import('../../../src/server.js');
const { dispatchTool } = await import('../../../src/daemon/rest/dispatch.js');
const { resolveMcpTools } = await import('../../../src/server/tool-surface.js');
const { beginShutdown, settleInFlight, _resetShutdownForTest } = await import('../../../src/util/shutdown.js');
import type { Subsystems } from '../../../src/server.js';

const subs = { searchEngines: [], router: {}, backendStatus: {} } as unknown as Subsystems;
const diffOk = { ok: true, data: { changed: false } };

/** A diff call that stays running until the test lets it finish. */
function holdDiff(): () => void {
  let finish!: () => void;
  vi.mocked(handleDiff).mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve(diffOk as never);
  }));
  return () => finish();
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetShutdownForTest();
  vi.mocked(handleDiff).mockResolvedValue(diffOk as never);
});

afterEach(() => {
  _resetShutdownForTest();
});

describe('MCP tools/call during shutdown', () => {
  async function connect() {
    // diff is off on the default MCP surface; this suite needs it on.
    const server = createMcpServer(subs, { tools: resolveMcpTools('all') });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    return { client, close: async () => { await client.close(); await server.close(); } };
  }

  it('refuses a call that arrives after the stop began, without running the tool', async () => {
    const { client, close } = await connect();
    try {
      beginShutdown();
      const res = await client.callTool({ name: 'diff', arguments: { a: 'x', b: 'y' } });

      expect(res.isError).toBe(true);
      expect(JSON.stringify(res.content)).toContain('server is shutting down');
      expect(handleDiff).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });

  it('counts a running call, so the shutdown waits for it', async () => {
    const { client, close } = await connect();
    try {
      const finish = holdDiff();
      const call = client.callTool({ name: 'diff', arguments: { a: 'x', b: 'y' } });
      await vi.waitFor(() => expect(handleDiff).toHaveBeenCalledTimes(1));

      expect(await settleInFlight(20)).toBe(1);
      finish();
      await call;
      expect(await settleInFlight(20)).toBe(0);
    } finally {
      await close();
    }
  });
});

describe('REST dispatch during shutdown', () => {
  const ctx = { subsystems: subs, bindIsLoopback: true };

  it('answers 503 shutting_down and does not run the tool', async () => {
    beginShutdown();
    const r = await dispatchTool('diff', { a: 'x', b: 'y' }, ctx);

    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ ok: false, error_reason: 'shutting_down' });
    expect(handleDiff).not.toHaveBeenCalled();
  });

  it('counts a running call, so the shutdown waits for it', async () => {
    const finish = holdDiff();
    const call = dispatchTool('diff', { a: 'x', b: 'y' }, ctx);

    expect(await settleInFlight(20)).toBe(1);
    finish();
    expect((await call).status).toBe(200);
    expect(await settleInFlight(20)).toBe(0);
  });
});
