// DDG Image search adapter.
//
// WHY: `category: 'images'` previously returned `unsupported_category` on
// the `core` backend. DDG image is the critical-path zero-key adapter — it
// MUST work without any API token so users can opt into image search out of
// the box. Brave Image (key-gated) is the higher-quality opt-in path.
//
// This file pins parseResults shape so the network layer can change without
// breaking callers, and pins the two plain requests (token page, then i.js).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DdgImageEngine } from '../../../../src/search/engines/ddg-image.js';
import { EngineChallengeError, resetBreakers, wrapWithRetryAndBreaker } from '../../../../src/search/core/engine-base.js';
import { readEngineRecord } from '../../../../src/search/core/engine-ledger.js';

const TOKEN_PAGE = "<html><body><script>vqd='3-12345abcdef';</script></body></html>";
const IJS_BODY = JSON.stringify({
  results: [{ title: 'A cat', image: 'https://cdn.example.com/cat.jpg', url: 'https://example.com/cats' }],
});

describe('DdgImageEngine', () => {
  const engine = new DdgImageEngine();

  it('has name set to ddg-image', () => {
    expect(engine.name).toBe('ddg-image');
  });

  it('parses i.js results into image-shaped RawSearchResult', () => {
    // Shape mirrors duckduckgo.com/i.js — `image` is the full asset,
    // `thumbnail` is the preview, `url` is the source page.
    const body = {
      results: [
        {
          title: 'A cat',
          image: 'https://cdn.example.com/cat.jpg',
          thumbnail: 'https://cdn.example.com/cat-thumb.jpg',
          url: 'https://example.com/cats',
          width: 1200,
          height: 800,
          source: 'Example',
        },
        {
          title: 'Another cat',
          image: 'https://cdn.example.com/cat2.png',
          thumbnail: 'https://cdn.example.com/cat2-thumb.png',
          url: 'https://other.example/cat',
          width: 600,
          height: 400,
        },
      ],
    };

    const results = engine.parseResults(body, 10);
    expect(results).toHaveLength(2);

    expect(results[0]).toMatchObject({
      title: 'A cat',
      // url is the SOURCE page so callers can navigate; image_url is the asset.
      url: 'https://example.com/cats',
      image_url: 'https://cdn.example.com/cat.jpg',
      thumbnail_url: 'https://cdn.example.com/cat-thumb.jpg',
      width: 1200,
      height: 800,
      engine: 'ddg-image',
    });

    expect(results[0].relevance_score).toBeGreaterThan(results[1].relevance_score);
  });

  it('returns empty array when body has no results', () => {
    expect(engine.parseResults({}, 10)).toEqual([]);
    expect(engine.parseResults({ results: [] }, 10)).toEqual([]);
    expect(engine.parseResults(null, 10)).toEqual([]);
  });

  it('respects maxResults', () => {
    const body = {
      results: [
        { title: 'a', image: 'https://i/a', url: 'https://s/a' },
        { title: 'b', image: 'https://i/b', url: 'https://s/b' },
        { title: 'c', image: 'https://i/c', url: 'https://s/c' },
      ],
    };
    expect(engine.parseResults(body, 2)).toHaveLength(2);
  });

  it('skips entries missing image or source url', () => {
    const body = {
      results: [
        { title: 'A', image: 'https://i/a', url: 'https://s/a' },
        { title: 'B', image: '', url: 'https://s/b' },     // no image
        { title: 'C', url: 'https://s/c' },                  // no image
        { title: 'D', image: 'https://i/d' },                // no source url
      ],
    };
    expect(engine.parseResults(body, 10).map((r) => r.title)).toEqual(['A']);
  });

  it('drops width/height when only one is present (partial dimensions are not trustworthy)', () => {
    const body = {
      results: [
        { title: 'only-w', image: 'https://i/x', url: 'https://s/x', width: 100 },
        { title: 'only-h', image: 'https://i/y', url: 'https://s/y', height: 200 },
        { title: 'both',   image: 'https://i/z', url: 'https://s/z', width: 50, height: 60 },
      ],
    };
    const results = engine.parseResults(body, 10);
    expect(results[0].width).toBeUndefined();
    expect(results[0].height).toBeUndefined();
    expect(results[1].width).toBeUndefined();
    expect(results[1].height).toBeUndefined();
    expect(results[2].width).toBe(50);
    expect(results[2].height).toBe(60);
  });

  it('extracts a vqd token from a DDG HTML token-bootstrap page', () => {
    // DDG embeds the token in vqd='3-1234...' AND in <input value="..."/>
    // shape. The adapter handles both. We just pin the most common pattern.
    const html = `<html><body>...vqd='3-12345abcdef';...</body></html>`;
    const token = engine.extractVqd(html);
    expect(token).toBe('3-12345abcdef');
  });

  it('returns null vqd when the bootstrap HTML carries no token', () => {
    expect(engine.extractVqd('<html><body>no token here</body></html>')).toBeNull();
  });

  describe('plain requests that name no browser', () => {
    let plain: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;
    function serve(token = { status: 200, body: TOKEN_PAGE }, ijs = { status: 200, body: IJS_BODY }) {
      plain = vi.fn(async (url: string, _init?: RequestInit) =>
        url.includes('/i.js') ? new Response(ijs.body, { status: ijs.status }) : new Response(token.body, { status: token.status }),
      );
      vi.stubGlobal('fetch', plain);
    }
    const ijsCalls = () => plain.mock.calls.filter(([url]) => url.includes('/i.js'));
    beforeEach(() => {
      resetBreakers();
      serve();
    });
    afterEach(() => {
      resetBreakers();
      vi.unstubAllGlobals();
    });

    it('fetches the token page, then i.js with its token, and sets no browser-name header', async () => {
      // WHY: the image search used to pick a random browser name per search
      // and send it over Node's own connection, so the name disagreed with the
      // connection. Measured from a developer machine, naming no browser got
      // results for 4 of 4 queries; every browser identity on an engine
      // session was challenged by i.js.
      const engine = new DdgImageEngine();
      expect('onRetry' in engine).toBe(false);
      const results = await engine.search('red panda', { country: 'GB', language: 'en-GB' });

      expect(results.map((r) => r.image_url)).toEqual(['https://cdn.example.com/cat.jpg']);
      const [[tokenUrl], [ijsUrl, ijsInit]] = plain.mock.calls;
      expect(new URL(tokenUrl).searchParams.get('q')).toBe('red panda');
      expect(new URL(ijsUrl).searchParams.get('vqd')).toBe('3-12345abcdef');
      expect(new URL(ijsUrl).searchParams.get('l')).toBe('gb-en');
      expect((ijsInit!.headers as Record<string, string>).Referer).toBe('https://duckduckgo.com/');
      for (const [, init] of plain.mock.calls) {
        const names = Object.keys(init!.headers as Record<string, string>).map((h) => h.toLowerCase());
        expect(names.filter((h) => h === 'user-agent' || h.startsWith('sec-ch-ua'))).toEqual([]);
      }
    });

    it('a 202 challenge from i.js is a challenge, not an empty result, and is not retried', async () => {
      // WHY: measured from a developer machine, i.js answers a bot check with
      // HTTP 202 and a JSON challenge body. Read as JSON it has no results, so
      // the engine reported "ok" with nothing and the pool counted it as
      // healthy. A challenge rests the engine instead, and asking again at
      // once only deepens the block.
      serve(undefined, { status: 202, body: '{"challenge":{"cc":"botnet","ct":"x"}}' });

      const err = await wrapWithRetryAndBreaker(new DdgImageEngine()).search('q').catch((e: unknown) => e);

      expect(err).toBeInstanceOf(EngineChallengeError);
      expect(ijsCalls()).toHaveLength(1);
      expect(readEngineRecord('ddg-image')?.reason).toBe('challenge');
    });

    it('fails on a refused token page without asking i.js', async () => {
      serve({ status: 403, body: 'no' });
      await expect(new DdgImageEngine().search('q')).rejects.toThrow(/DDG image bootstrap returned 403/);
      expect(ijsCalls()).toEqual([]);
    });
  });
});
