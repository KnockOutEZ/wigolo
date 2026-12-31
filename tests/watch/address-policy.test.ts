import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyAddress,
  guardFetchUrl,
  guardResolvedHost,
  guardResolvedPublicHost,
  guardUrl,
  loopbackTargetsRefused,
  refuseLoopbackTargets,
  type LookupAll,
} from '../../src/watch/ssrf.js';

const answers = (...ips: string[]): LookupAll => (_h, _o, cb) =>
  cb(null, ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

const METADATA = [
  'http://169.254.169.254/',
  'http://0xA9FEA9FE/',
  'http://169.254.43518/',
  'http://[::ffff:169.254.169.254]/',
  'http://[::ffff:0:a9fe:a9fe]/',
  'http://[::a9fe:a9fe]/',
  'http://[64:ff9b::a9fe:a9fe]/',
  'http://[64:ff9b:1::a9fe:a9fe]/',
  'http://[2002:a9fe:a9fe::]/',
  'http://[fd00:ec2::254]/',
  'http://[fd20:ce::254]/',
  'http://100.100.100.200/',
  'http://192.0.0.192/',
  'http://metadata.google.internal/',
  'http://metadata.google.internal./',
  'http://METADATA.google.internal../',
  'http://metadata.goog/',
];

describe('address policy: host text', () => {
  it.each(METADATA)('refuses cloud metadata in every mode: %s', (url) => {
    expect(guardUrl(url, 'url').ok).toBe(false);
    expect(guardFetchUrl(url, 'url').ok).toBe(false);
    expect(guardFetchUrl(url, 'url', { allowPrivate: true, operatorEndpoint: true }).ok).toBe(false);
  });

  it.each([
    'http://localhost/', 'http://localhost./', 'http://LOCALHOST.localdomain./', 'http://app.localhost:3000/',
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://[::1]/',
  ])('treats %s as this machine: open to a fetch, closed to a watch or webhook', (url) => {
    expect(guardFetchUrl(url, 'url').ok).toBe(true);
    expect(guardFetchUrl(url, 'url', { allowLoopback: false }).ok).toBe(false);
    expect(guardUrl(url, 'url').ok).toBe(false);
  });

  it.each(['http://10.0.0.1/', 'http://172.31.0.1/', 'http://192.168.1.1/', 'http://100.64.0.1/'])(
    'opens the LAN address %s only with allowPrivate, and never to a watch or webhook',
    (url) => {
      expect(guardFetchUrl(url, 'url').ok).toBe(false);
      expect(guardFetchUrl(url, 'url', { allowPrivate: true }).ok).toBe(true);
      expect(guardUrl(url, 'url').ok).toBe(false);
    },
  );

  it.each([
    'http://0.0.0.0/', 'http://0.1.2.3/', 'http://224.0.0.1/', 'http://240.0.0.1/', 'http://255.255.255.255/',
    'http://[::]/', 'http://[fe80::1]/', 'http://[fec0::1]/', 'http://[ff02::1]/', 'http://[fc00::1]/',
    'http://[2001:0:1::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:a00:1::]/',
    'file:///etc/hosts', 'ftp://example.com/',
  ])('refuses %s even with allowPrivate', (url) => {
    expect(guardFetchUrl(url, 'url', { allowPrivate: true }).ok).toBe(false);
    expect(guardUrl(url, 'url').ok).toBe(false);
  });

  it.each([
    'https://example.com/', 'https://example.com./', 'http://93.184.216.34/', 'http://198.18.0.5/',
    'http://[2606:4700::1111]/', 'http://[64:ff9b::5db8:d822]/', 'https://localhost.example.com/',
  ])('leaves the public address %s open', (url) => {
    expect(guardFetchUrl(url, 'url').ok).toBe(true);
    expect(guardUrl(url, 'url').ok).toBe(true);
  });

  it('refuses text that is not an address', () => {
    expect(classifyAddress('fe80::1%en0')).toBe('reserved');
    expect(classifyAddress('nonsense')).toBe('reserved');
  });
});

describe('address policy: resolved names', () => {
  it('refuses a name when any one of its addresses is refused', async () => {
    const lookup = answers('93.184.216.34', '169.254.169.254');
    expect((await guardResolvedHost('a.test', 'url', { lookup, allowPrivate: true })).ok).toBe(false);
  });

  it('decodes a NAT64 answer to the IPv4 address behind it', async () => {
    expect((await guardResolvedHost('a.test', 'url', { lookup: answers('64:ff9b::a9fe:a9fe') })).ok).toBe(false);
    expect((await guardResolvedHost('a.test', 'url', { lookup: answers('64:ff9b::5db8:d822') })).ok).toBe(true);
  });

  it('holds a watch or webhook name to public addresses', async () => {
    for (const ip of ['127.0.0.1', '::1', '10.0.0.1']) {
      expect((await guardResolvedPublicHost('a.test', 'url', { lookup: answers(ip) })).ok).toBe(false);
    }
    expect((await guardResolvedPublicHost('a.test', 'url', { lookup: answers('93.184.216.34') })).ok).toBe(true);
  });
});

describe('address policy: a server other machines can reach', () => {
  const held: (() => void)[] = [];
  afterEach(() => {
    held.splice(0).forEach((release) => release());
    delete process.env.WIGOLO_SERVE_ALLOW_LOCAL_TARGETS;
  });

  it('refuses this machine by address and by name until the server stops', async () => {
    const release = refuseLoopbackTargets();
    held.push(release);
    expect(guardFetchUrl('http://127.0.0.1/', 'url').ok).toBe(false);
    expect(guardFetchUrl('http://localhost./', 'url').ok).toBe(false);
    expect((await guardResolvedHost('a.test', 'url', { lookup: answers('127.0.0.1') })).ok).toBe(false);
    release();
    expect(guardFetchUrl('http://127.0.0.1/', 'url').ok).toBe(true);
  });

  it('keeps the rule while any one of several servers still needs it', () => {
    const first = refuseLoopbackTargets();
    const second = refuseLoopbackTargets();
    held.push(first, second);
    first();
    first();
    expect(loopbackTargetsRefused()).toBe(true);
  });

  it('honours the opt-out and leaves operator-configured services reachable', () => {
    held.push(refuseLoopbackTargets());
    expect(guardFetchUrl('http://127.0.0.1:8191/', 'solver', { operatorEndpoint: true }).ok).toBe(true);
    process.env.WIGOLO_SERVE_ALLOW_LOCAL_TARGETS = '1';
    expect(guardFetchUrl('http://127.0.0.1/', 'url').ok).toBe(true);
  });
});
