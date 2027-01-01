import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CachedContent, CacheStats } from '../../../src/types.js';
import type {
  VectorStore,
  VectorSearchResult,
} from '../../../src/providers/vector-store.js';

vi.mock('../../../src/cache/store.js', () => ({
  searchCacheFiltered: vi.fn().mockReturnValue([]),
  getCacheStats: vi.fn(),
  clearCacheEntries: vi.fn(),
  ftsSearchRanked: vi.fn(),
  filterCachedUrls: vi.fn(),
  getCachedContentByNormalizedUrl: vi.fn(),
}));

vi.mock('../../../src/logger.js', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock('../../../src/cache/change-detector.js', () => ({
  detectChange: vi.fn(),
}));

const extractMock = vi.fn();
vi.mock('../../../src/providers/extract-provider.js', () => ({
  getExtractProvider: vi.fn(async () => ({
    name: 'v1' as const,
    extract: extractMock,
  })),
  _resetExtractProviderForTest: vi.fn(),
}));


vi.mock('../../../src/providers/embed-provider.js', () => ({
  getEmbedProvider: vi.fn(),
}));

vi.mock('../../../src/providers/vector-store.js', () => ({
  getVectorStore: vi.fn(),
}));

import { handleCache } from '../../../src/tools/cache.js';
import {
  ftsSearchRanked,
  filterCachedUrls,
  getCachedContentByNormalizedUrl,
} from '../../../src/cache/store.js';
import { getEmbedProvider } from '../../../src/providers/embed-provider.js';
import { getVectorStore } from '../../../src/providers/vector-store.js';

function makeCachedContent(overrides: Partial<CachedContent> = {}): CachedContent {
  return {
    id: 1,
    url: overrides.url ?? 'https://example.com',
    normalizedUrl: overrides.normalizedUrl ?? overrides.url ?? 'https://example.com',
    title: 'Example',
    markdown: '# Example',
    rawHtml: null,
    metadata: '{}',
    links: '[]',
    images: '[]',
    fetchMethod: 'http',
    extractorUsed: 'defuddle',
    contentHash: 'abc',
    fetchedAt: '2026-05-01 10:00:00',
    expiresAt: null,
    ...overrides,
  } as CachedContent;
}

function makeVectorStore(opts: {
  size: number;
  results: VectorSearchResult[];
}): VectorStore {
  return {
    upsert: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    size: vi.fn().mockResolvedValue(opts.size),
    search: vi.fn().mockResolvedValue(opts.results),
  };
}

describe('handleCache --- hybrid mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fuses FTS5 + vector rankings and hydrates results in fused order', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([
      { url: 'https://a', score: 10 },
      { url: 'https://b', score: 8 },
      { url: 'https://c', score: 5 },
    ]);

    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });

    vi.mocked(getVectorStore).mockResolvedValue(
      makeVectorStore({
        size: 3,
        results: [
          { id: 'c', score: 0.9, metadata: { url: 'https://c', contentHash: 'hc', modelId: 'test' } },
          { id: 'd', score: 0.6, metadata: { url: 'https://d', contentHash: 'hd', modelId: 'test' } },
          { id: 'a', score: 0.5, metadata: { url: 'https://a', contentHash: 'ha', modelId: 'test' } },
        ],
      }),
    );

    vi.mocked(getCachedContentByNormalizedUrl).mockImplementation((url: string) =>
      makeCachedContent({ url, normalizedUrl: url }),
    );

    const out = await handleCache({ query: 'foo', mode: 'hybrid', limit: 4 });

    expect(out.results).toBeDefined();
    const urls = out.results!.map(r => r.url);
    // a + c appear in both rankings -> they fuse to the top two
    expect(urls.slice(0, 2).sort()).toEqual(['https://a', 'https://c']);
    // b (fts-only) + d (vec-only) both appear, fts/vec singletons tie
    expect(urls.slice(2).sort()).toEqual(['https://b', 'https://d']);
  });

  it('scopes the vector search to the active model id', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test-embed @ http://127.0.0.1:8080/v1',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    const store = makeVectorStore({ size: 1, results: [] });
    vi.mocked(getVectorStore).mockResolvedValue(store);

    await handleCache({ query: 'foo', mode: 'hybrid' });

    // Rows from another model or endpoint share no space with this query
    // vector, so the search must filter on the provider id.
    expect(store.search).toHaveBeenCalledWith(expect.any(Float32Array), expect.any(Number), {
      modelId: 'test-embed @ http://127.0.0.1:8080/v1',
    });
  });

  it('falls back to FTS5 when vector index is empty', async () => {
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    vi.mocked(getVectorStore).mockResolvedValue(makeVectorStore({ size: 0, results: [] }));

    const out = await handleCache({ query: 'foo', mode: 'hybrid' });

    // Falling through to FTS-only means searchCacheFiltered was used,
    // which is mocked to return []. The hybrid runner returns null and
    // the existing FTS branch handles the response.
    expect(out.results).toEqual([]);
    expect(ftsSearchRanked).not.toHaveBeenCalled();
  });

  it('falls back to FTS5 when embedding provider fails', async () => {
    vi.mocked(getEmbedProvider).mockRejectedValue(new Error('provider unavailable'));
    vi.mocked(getVectorStore).mockResolvedValue(makeVectorStore({ size: 3, results: [] }));

    const out = await handleCache({ query: 'foo', mode: 'hybrid' });
    expect(out.results).toEqual([]);
    expect(out.error).toBeUndefined();
  });

  it('does not run hybrid when no query is provided', async () => {
    const out = await handleCache({ mode: 'hybrid' });
    expect(getVectorStore).not.toHaveBeenCalled();
    expect(getEmbedProvider).not.toHaveBeenCalled();
    expect(out.results).toEqual([]);
  });

  it('respects limit when hydrating fused results', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([
      { url: 'https://a', score: 5 },
      { url: 'https://b', score: 4 },
      { url: 'https://c', score: 3 },
    ]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    vi.mocked(getVectorStore).mockResolvedValue(
      makeVectorStore({
        size: 3,
        results: [
          { id: 'a', score: 0.9, metadata: { url: 'https://a', contentHash: 'ha', modelId: 'test' } },
          { id: 'b', score: 0.7, metadata: { url: 'https://b', contentHash: 'hb', modelId: 'test' } },
          { id: 'c', score: 0.5, metadata: { url: 'https://c', contentHash: 'hc', modelId: 'test' } },
        ],
      }),
    );
    vi.mocked(getCachedContentByNormalizedUrl).mockImplementation((url: string) =>
      makeCachedContent({ url, normalizedUrl: url }),
    );

    const out = await handleCache({ query: 'foo', mode: 'hybrid', limit: 2 });
    expect(out.results).toHaveLength(2);
  });

  it('skips URLs missing from the cache during hydration', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([{ url: 'https://a', score: 5 }]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    vi.mocked(getVectorStore).mockResolvedValue(
      makeVectorStore({
        size: 2,
        results: [
          { id: 'b', score: 0.9, metadata: { url: 'https://b', contentHash: 'hb', modelId: 'test' } },
          { id: 'a', score: 0.5, metadata: { url: 'https://a', contentHash: 'ha', modelId: 'test' } },
        ],
      }),
    );
    vi.mocked(getCachedContentByNormalizedUrl).mockImplementation((url: string) =>
      url === 'https://b' ? null : makeCachedContent({ url, normalizedUrl: url }),
    );

    const out = await handleCache({ query: 'foo', mode: 'hybrid', limit: 3 });
    expect(out.results!.map(r => r.url)).toEqual(['https://a']);
  });

  it('applies url_pattern and since to both rankings before fusion', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([{ url: 'https://docs.example/a', score: 5 }]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    vi.mocked(getVectorStore).mockResolvedValue(
      makeVectorStore({
        size: 2,
        results: [
          { id: 'o', score: 0.9, metadata: { url: 'https://other.example/x', contentHash: 'ho', modelId: 'test' } },
          { id: 'a', score: 0.5, metadata: { url: 'https://docs.example/a', contentHash: 'ha', modelId: 'test' } },
        ],
      }),
    );
    vi.mocked(filterCachedUrls).mockImplementation(
      (urls: string[]) => new Set(urls.filter(u => u.startsWith('https://docs.example/'))),
    );
    vi.mocked(getCachedContentByNormalizedUrl).mockImplementation((url: string) =>
      makeCachedContent({ url, normalizedUrl: url }),
    );

    const out = await handleCache({
      query: 'foo',
      mode: 'hybrid',
      url_pattern: 'https://docs.example/*',
      since: '2026-01-01',
    });

    expect(out.results!.map(r => r.url)).toEqual(['https://docs.example/a']);
    expect(ftsSearchRanked).toHaveBeenCalledWith('foo', expect.any(Number), {
      urlPattern: 'https://docs.example/*',
      since: '2026-01-01',
    });
  });

  it('does not filter vector hits when no url_pattern or since is given', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    vi.mocked(getVectorStore).mockResolvedValue(
      makeVectorStore({
        size: 1,
        results: [{ id: 'o', score: 0.9, metadata: { url: 'https://o', contentHash: 'ho', modelId: 'test' } }],
      }),
    );
    vi.mocked(getCachedContentByNormalizedUrl).mockImplementation((url: string) =>
      makeCachedContent({ url, normalizedUrl: url }),
    );

    const out = await handleCache({ query: 'foo', mode: 'hybrid' });
    expect(out.results!.map(r => r.url)).toEqual(['https://o']);
    expect(filterCachedUrls).not.toHaveBeenCalled();
  });

  it('searches the whole index when the filter empties a full first window', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    const other = (i: number): VectorSearchResult => ({
      id: `o${i}`,
      score: 0.9,
      metadata: { url: `https://other.example/${i}`, contentHash: `h${i}`, modelId: 'test' },
    });
    const far: VectorSearchResult = {
      id: 'far',
      score: 0.1,
      metadata: { url: 'https://docs.example/far', contentHash: 'hf', modelId: 'test' },
    };
    const all = [...Array.from({ length: 229 }, (_, i) => other(i)), far];
    const store = makeVectorStore({ size: 230, results: all.slice(0, 50) });
    vi.mocked(store.search).mockImplementation(async (_v, limit) => all.slice(0, limit));
    vi.mocked(getVectorStore).mockResolvedValue(store);
    vi.mocked(filterCachedUrls).mockImplementation(
      (urls: string[]) => new Set(urls.filter(u => u.startsWith('https://docs.example/'))),
    );
    vi.mocked(getCachedContentByNormalizedUrl).mockImplementation((url: string) =>
      makeCachedContent({ url, normalizedUrl: url }),
    );

    const out = await handleCache({
      query: 'foo',
      mode: 'hybrid',
      url_pattern: 'https://docs.example/*',
    });

    expect(out.results!.map(r => r.url)).toEqual(['https://docs.example/far']);
    expect(store.search).toHaveBeenLastCalledWith(expect.anything(), 230, { modelId: 'test' });
  });

  it('does not search again when a full window already leaves limit hits', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    const hit = (i: number): VectorSearchResult => ({
      id: `d${i}`,
      score: 0.9,
      metadata: { url: `https://docs.example/${i}`, contentHash: `h${i}`, modelId: 'test' },
    });
    const other = (i: number): VectorSearchResult => ({
      id: `o${i}`,
      score: 0.8,
      metadata: { url: `https://other.example/${i}`, contentHash: `ho${i}`, modelId: 'test' },
    });
    const rawHits = [
      ...Array.from({ length: 5 }, (_, i) => hit(i)),
      ...Array.from({ length: 45 }, (_, i) => other(i)),
    ];
    const store = makeVectorStore({ size: 230, results: rawHits });
    vi.mocked(getVectorStore).mockResolvedValue(store);
    vi.mocked(filterCachedUrls).mockImplementation(
      (urls: string[]) => new Set(urls.filter(u => u.startsWith('https://docs.example/'))),
    );
    vi.mocked(getCachedContentByNormalizedUrl).mockImplementation((url: string) =>
      makeCachedContent({ url, normalizedUrl: url }),
    );

    await handleCache({
      query: 'foo',
      mode: 'hybrid',
      url_pattern: 'https://docs.example/*',
    });

    expect(store.search).toHaveBeenCalledTimes(1);
  });

  it('does not search again when the first window is not full', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    const other = (i: number): VectorSearchResult => ({
      id: `o${i}`,
      score: 0.8,
      metadata: { url: `https://other.example/${i}`, contentHash: `ho${i}`, modelId: 'test' },
    });
    const store = makeVectorStore({
      size: 230,
      results: Array.from({ length: 10 }, (_, i) => other(i)),
    });
    vi.mocked(getVectorStore).mockResolvedValue(store);
    vi.mocked(filterCachedUrls).mockImplementation(() => new Set());

    await handleCache({
      query: 'foo',
      mode: 'hybrid',
      url_pattern: 'https://docs.example/*',
    });

    expect(store.search).toHaveBeenCalledTimes(1);
  });

  it('does not search again when the index is no larger than the window', async () => {
    vi.mocked(ftsSearchRanked).mockReturnValue([]);
    vi.mocked(getEmbedProvider).mockResolvedValue({
      modelId: 'test',
      dim: 4,
      embed: vi.fn().mockResolvedValue([new Float32Array([1, 0, 0, 0])]),
    });
    const other = (i: number): VectorSearchResult => ({
      id: `o${i}`,
      score: 0.8,
      metadata: { url: `https://other.example/${i}`, contentHash: `ho${i}`, modelId: 'test' },
    });
    const store = makeVectorStore({
      size: 50,
      results: Array.from({ length: 50 }, (_, i) => other(i)),
    });
    vi.mocked(getVectorStore).mockResolvedValue(store);
    vi.mocked(filterCachedUrls).mockImplementation(() => new Set());

    await handleCache({
      query: 'foo',
      mode: 'hybrid',
      url_pattern: 'https://docs.example/*',
    });

    expect(store.search).toHaveBeenCalledTimes(1);
  });
});
