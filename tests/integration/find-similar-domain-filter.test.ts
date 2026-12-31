import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, initDatabase } from '../../src/cache/db.js';
import { cacheContent, normalizeUrl } from '../../src/cache/store.js';
import { getEmbeddingService, resetEmbeddingService } from '../../src/embedding/embed.js';
import { _resetVectorStoreForTest, getVectorStore } from '../../src/providers/vector-store.js';
import { findSimilar } from '../../src/search/find-similar.js';
import type { SmartRouter } from '../../src/fetch/router.js';
import type { FindSimilarInput } from '../../src/types.js';

const MODEL = 'test-model';
const DIM = 384;

/** Unit vector whose cosine to the query vector is `closeness`. */
function vectorAt(closeness: number): Float32Array {
  const v = new Float32Array(DIM);
  v[0] = closeness;
  v[1] = Math.sqrt(1 - closeness * closeness);
  return v;
}

const embed = vi.fn(async () => [vectorAt(1)]);
vi.mock('../../src/providers/embed-provider.js', () => ({
  getEmbedProvider: vi.fn(async () => ({ modelId: MODEL, dim: DIM, embed })),
}));

async function addPages(pages: Array<{ url: string; closeness: number }>): Promise<void> {
  for (const { url } of pages) {
    cacheContent(
      { url, finalUrl: url, html: '<p>x</p>', contentType: 'text/html', statusCode: 200, method: 'http', headers: {} },
      { title: url, markdown: 'unrelated text', metadata: {}, links: [], images: [], extractor: 'defuddle' },
    );
  }
  await (await getVectorStore()).upsert(
    pages.map(({ url, closeness }) => {
      const id = normalizeUrl(url);
      return { id, vector: vectorAt(closeness), metadata: { url: id, contentHash: '', modelId: MODEL } };
    }),
  );
}

async function similarUrls(input: Partial<FindSimilarInput>): Promise<string[]> {
  await getEmbeddingService().init();
  const out = await findSimilar(
    { concept: 'keeping standby databases current', include_web: false, ...input },
    [],
    {} as SmartRouter,
  );
  expect(out.error).toBeUndefined();
  return out.results.map((r) => r.url);
}

const crowd = (host: string, n: number, closeness: number) =>
  Array.from({ length: n }, (_, i) => ({ url: `https://${host}/p${i}`, closeness }));

describe('find_similar domain filters on semantic matches', () => {
  beforeEach(() => {
    _resetVectorStoreForTest();
    resetEmbeddingService();
    initDatabase(':memory:');
    embed.mockClear();
  });

  afterEach(() => {
    resetEmbeddingService();
    closeDatabase();
    _resetVectorStoreForTest();
  });

  // WHY: a domain filter asks for the closest pages within a site. When other
  // sites hold the nearest neighbours, filtering only those neighbours reports
  // that the site has nothing similar, although it does.
  it('include_domains finds pages that rank behind many closer pages elsewhere', async () => {
    await addPages([
      ...crowd('other.example', 300, 0.95),
      { url: 'https://wanted.example/near', closeness: 0.8 },
      { url: 'https://docs.wanted.example/far', closeness: 0.6 },
    ]);

    expect(await similarUrls({ include_domains: ['wanted.example'] })).toEqual([
      'https://wanted.example/near',
      'https://docs.wanted.example/far',
    ]);
  });

  it('exclude_domains finds pages that rank behind many excluded ones', async () => {
    await addPages([
      ...crowd('noisy.example', 300, 0.95),
      { url: 'https://useful.example/a', closeness: 0.7 },
    ]);

    expect(await similarUrls({ exclude_domains: ['noisy.example'] })).toEqual(['https://useful.example/a']);
  });

  // WHY: the index stores addresses without `www.`, so matching on the stored
  // form would lose pages when the caller names the host as it appears in a link.
  it('matches a www. host as the page was cached', async () => {
    await addPages([
      ...crowd('other.example', 30, 0.95),
      { url: 'https://www.wanted.example/a', closeness: 0.7 },
    ]);

    expect(await similarUrls({ include_domains: ['www.wanted.example'] })).toEqual(['https://www.wanted.example/a']);
  });

  // WHY: a query embedding can be a paid, slow remote call. Widening must
  // reuse the vector it already has.
  it('embeds the query once however far the search widens', async () => {
    await addPages([...crowd('other.example', 300, 0.95), { url: 'https://wanted.example/a', closeness: 0.5 }]);
    await getEmbeddingService().init();
    await getEmbeddingService().ensureProviderReady();
    embed.mockClear();

    expect(await similarUrls({ include_domains: ['wanted.example'] })).toHaveLength(1);
    expect(embed).toHaveBeenCalledTimes(1);
  });
});
