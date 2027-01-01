import { createServer, type Server } from 'node:http';
import { isIP } from 'node:net';
import { Agent, request } from 'undici';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPinnedLookup } from '../../src/fetch/pinned-dispatcher.js';

/**
 * The discriminating test: does pinning actually change which host the socket dials?
 *
 * Two servers on the same port use two loopback addresses: 127.0.0.1, and ::1 or, on a machine
 * without IPv6, 127.0.0.2. Validation selects the first; the second resolver selects the other.
 *
 *   - through a plain Agent using that lookup, the request lands on the ATTACKER server
 *   - through a pinned Agent, it lands on the VALIDATED one
 *
 * That is DNS rebinding reproduced over a real socket, and it is the assertion that fails if the
 * pin is ever removed or wired wrong. The `expect(attacker.hits)` line is the control: without it
 * a broken pin that simply never connected would look the same as a working one.
 */
describe('pinning changes which address the socket dials (issue #207)', () => {
  const VALIDATED_IP = '127.0.0.1';
  let attackerIp = '';
  let validated: Server;
  let attacker: Server;
  let port = 0;
  const hits = { validated: 0, attacker: 0 };

  beforeAll(async () => {
    validated = createServer((_q, r) => {
      hits.validated++;
      r.writeHead(200, { 'content-type': 'text/plain' });
      r.end('validated');
    });
    attacker = createServer((_q, r) => {
      hits.attacker++;
      r.writeHead(200, { 'content-type': 'text/plain' });
      r.end('attacker');
    });
    await new Promise<void>((res) => validated.listen(0, VALIDATED_IP, res));
    port = (validated.address() as { port: number }).port;
    for (const ip of ['::1', '127.0.0.2']) {
      const failed = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
        attacker.once('error', resolve);
        attacker.listen(port, ip, () => { attacker.off('error', resolve); resolve(null); });
      });
      if (!failed) {
        attackerIp = ip;
        break;
      }
      if (failed.code !== 'EAFNOSUPPORT' && failed.code !== 'EADDRNOTAVAIL') throw failed;
    }
  });

  beforeEach((ctx) => {
    if (!attackerIp) ctx.skip('This machine has only one loopback address');
  });

  afterAll(async () => {
    await new Promise<void>((res) => validated.close(() => res()));
    await new Promise<void>((res) => attacker.close(() => res()));
  });

  /** A resolver that always answers with the attacker's address — the second, hostile resolution. */
  const rebindingLookup = ((
    _host: string,
    options: { all?: boolean },
    cb: (...a: unknown[]) => void,
  ) => {
    if (options?.all) cb(null, [{ address: attackerIp, family: isIP(attackerIp) }]);
    else cb(null, attackerIp, isIP(attackerIp));
  }) as never;

  it('an unpinned connection follows the second resolver', async () => {
    const agent = new Agent({ connect: { lookup: rebindingLookup } as never });
    const res = await request(`http://pinned.test:${port}/`, { dispatcher: agent });
    const body = await res.body.text();
    expect(body).toBe('attacker');
    expect(hits.attacker).toBeGreaterThan(0);
    await agent.close();
  });

  it('a pinned connection uses the validated address', async () => {
    const before = { ...hits };
    const agent = new Agent({
      connect: {
        lookup: createPinnedLookup('pinned.test', [{ address: VALIDATED_IP, family: 4 }]),
      } as never,
    });
    const res = await request(`http://pinned.test:${port}/`, { dispatcher: agent });
    const body = await res.body.text();
    expect(body).toBe('validated');
    expect(hits.validated).toBe(before.validated + 1);
    expect(hits.attacker).toBe(before.attacker); // the attacker got nothing
    await agent.close();
  });
});
