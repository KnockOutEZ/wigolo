import { isIP } from 'node:net';

type Found = { address: string; family: number }[];

/**
 * Stands in for `node:dns`: every name has a public address, `localhost` is this
 * machine, and no query leaves it. Use as
 * `vi.mock('node:dns', () => import('../../helpers/public-dns.js'))`.
 */
export function lookup(host: string, _options: unknown, done: (err: null, found: Found) => void): void {
  const address = isIP(host) ? host : /(^|\.)localhost$/.test(host) ? '127.0.0.1' : '93.184.216.34';
  done(null, [{ address, family: isIP(address) }]);
}
