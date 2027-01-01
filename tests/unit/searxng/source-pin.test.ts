import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';

const ref = 'a1'.repeat(20);
const archive = Buffer.from('local source archive');
const digest = createHash('sha256').update(archive).digest('hex');

describe('search engine source pin', () => {
  it('resolves an explicit commit and digest without changing the environment', async () => {
    const { resolveSourcePin } = await import('../../../src/searxng/source-pin.js');
    const env = Object.freeze({ WIGOLO_SEARXNG_REF: ref, WIGOLO_SEARXNG_SHA256: digest });
    expect(resolveSourcePin(env)).toEqual({ ref, sha256: digest });
  });

  it('accepts uppercase hexadecimal pins', async () => {
    const { resolveSourcePin } = await import('../../../src/searxng/source-pin.js');
    expect(resolveSourcePin({
      WIGOLO_SEARXNG_REF: ref.toUpperCase(), WIGOLO_SEARXNG_SHA256: digest.toUpperCase(),
    })).toEqual({ ref: ref.toUpperCase(), sha256: digest.toUpperCase() });
  });

  it.each(['master', 'v1.0.0', 'a'.repeat(39), 'a'.repeat(41), 'g'.repeat(40), `${ref}\n`, '']) (
    'rejects ref %j', async (value) => {
      const { resolveSourcePin } = await import('../../../src/searxng/source-pin.js');
      expect(() => resolveSourcePin({ WIGOLO_SEARXNG_REF: value, WIGOLO_SEARXNG_SHA256: digest }))
        .toThrow(/40.*hex/i);
    },
  );

  it('requires a digest whenever the ref is overridden', async () => {
    const { resolveSourcePin } = await import('../../../src/searxng/source-pin.js');
    expect(() => resolveSourcePin({ WIGOLO_SEARXNG_REF: ref })).toThrow(/SHA256/);
  });

  it.each(['', 'a'.repeat(63), 'a'.repeat(65), 'z'.repeat(64), `${digest}\n`]) (
    'rejects digest %j', async (value) => {
      const { resolveSourcePin } = await import('../../../src/searxng/source-pin.js');
      expect(() => resolveSourcePin({ WIGOLO_SEARXNG_REF: ref, WIGOLO_SEARXNG_SHA256: value }))
        .toThrow(/64.*hex/i);
    },
  );

  it('verifies the exact archive bytes with either digest case', async () => {
    const { verifySourceArchive } = await import('../../../src/searxng/source-pin.js');
    expect(() => verifySourceArchive(archive, digest)).not.toThrow();
    expect(() => verifySourceArchive(archive, digest.toUpperCase())).not.toThrow();
  });

  it('rejects changed archive bytes', async () => {
    const { verifySourceArchive } = await import('../../../src/searxng/source-pin.js');
    expect(() => verifySourceArchive(Buffer.concat([archive, Buffer.from('\n')]), digest)).toThrow(/SHA-256/i);
  });

  it('rejects a malformed expected digest', async () => {
    const { verifySourceArchive } = await import('../../../src/searxng/source-pin.js');
    expect(() => verifySourceArchive(archive, '')).toThrow(/64.*hex/i);
  });
});
