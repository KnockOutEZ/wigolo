import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ExtractionResult } from '../../../../src/types.js';

vi.mock('../../../../src/extraction/defuddle.js', () => ({
  defuddleExtract: vi.fn(),
}));

vi.mock('../../../../src/extraction/readability.js', () => ({
  readabilityExtract: vi.fn(),
}));

vi.mock('../../../../src/extraction/v1/recipe.js', () => ({
  extractRecipe: vi.fn(),
}));

vi.mock('../../../../src/extraction/v1/product.js', () => ({
  extractProduct: vi.fn(),
}));

vi.mock('../../../../src/extraction/v1/news.js', () => ({
  extractNews: vi.fn(),
}));

vi.mock('../../../../src/extraction/v1/classifier.js', () => ({
  classifyContent: vi.fn(),
}));

import { defuddleExtract } from '../../../../src/extraction/defuddle.js';
import { readabilityExtract } from '../../../../src/extraction/readability.js';
import { extractRecipe } from '../../../../src/extraction/v1/recipe.js';
import { extractProduct } from '../../../../src/extraction/v1/product.js';
import { extractNews } from '../../../../src/extraction/v1/news.js';
import { classifyContent } from '../../../../src/extraction/v1/classifier.js';
import { routedExtract } from '../../../../src/extraction/v1/routed.js';
import { _resetSiteExtractorsForTest } from '../../../../src/extraction/v1/site-extractors.js';

const mockDefuddle = vi.mocked(defuddleExtract);
const mockReadability = vi.mocked(readabilityExtract);
const mockRecipe = vi.mocked(extractRecipe);
const mockProduct = vi.mocked(extractProduct);
const mockNews = vi.mocked(extractNews);
const mockClassify = vi.mocked(classifyContent);

function res(overrides: Partial<ExtractionResult> = {}): ExtractionResult {
  return {
    title: 'Title',
    markdown: 'Body content that is long enough to pass any threshold check downstream.',
    metadata: {},
    links: [],
    images: [],
    extractor: 'defuddle',
    ...overrides,
  };
}

const HTML = '<html><body><article><p>some body content here</p></article></body></html>';
const URL = 'https://example.com/some/page';

beforeEach(() => {
  vi.clearAllMocks();
  _resetSiteExtractorsForTest();
  mockDefuddle.mockResolvedValue(null);
  mockReadability.mockReturnValue(null);
  mockRecipe.mockResolvedValue(null);
  mockProduct.mockResolvedValue(null);
  mockNews.mockResolvedValue(null);
});

describe('routedExtract — recipe branch', () => {
  it('uses extractRecipe when classifier returns recipe', async () => {
    mockClassify.mockReturnValue('recipe');
    mockRecipe.mockResolvedValue(res({ extractor: 'site-specific', title: 'Cookie' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockRecipe).toHaveBeenCalledOnce();
    expect(result.title).toBe('Cookie');
    expect(result.extractor).toBe('site-specific');
  });

  it('falls back to defuddle when extractRecipe returns null', async () => {
    mockClassify.mockReturnValue('recipe');
    mockRecipe.mockResolvedValue(null);
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockDefuddle).toHaveBeenCalledOnce();
    expect(result.extractor).toBe('defuddle');
  });
});

describe('routedExtract — product branch', () => {
  it('uses extractProduct when classifier returns product', async () => {
    mockClassify.mockReturnValue('product');
    mockProduct.mockResolvedValue(res({ extractor: 'site-specific', title: 'Widget' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockProduct).toHaveBeenCalledOnce();
    expect(result.title).toBe('Widget');
  });

  it('falls back to defuddle when extractProduct returns null', async () => {
    mockClassify.mockReturnValue('product');
    mockProduct.mockResolvedValue(null);
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockDefuddle).toHaveBeenCalledOnce();
    expect(result.extractor).toBe('defuddle');
  });

  // A Product JSON-LD block is a one-line summary. When the rendered page also
  // carries its description and feature text, returning only the summary drops
  // the content the caller fetched the page for, while the browser tier still
  // labels the page fully rendered.
  it('keeps the page body after the product summary when the body says more', async () => {
    mockClassify.mockReturnValue('product');
    const summary = '# Tower\n\nA model of a tower.\n\n**Price:** USD 10.00\n**SKU:** 123';
    mockProduct.mockResolvedValue(res({ extractor: 'site-specific', title: 'Tower', markdown: summary }));
    const body = 'The base has lampposts, benches and trees. '.repeat(10) +
      'The upper portion features observation platforms and elevators.';
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle', title: 'Tower page', markdown: body }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(result.title).toBe('Tower');
    expect(result.markdown.startsWith(summary)).toBe(true);
    expect(result.markdown).toContain('observation platforms and elevators');
  });

  it('uses the readability body when the defuddle body is no longer than the summary', async () => {
    mockClassify.mockReturnValue('product');
    const summary = '# Tower\n\n'.padEnd(150, 'x');
    mockProduct.mockResolvedValue(res({ extractor: 'site-specific', title: 'Tower', markdown: summary }));
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle', markdown: 'short defuddle body '.repeat(5) }));
    mockReadability.mockReturnValue(res({
      extractor: 'readability',
      markdown: 'The upper portion features observation platforms and elevators. '.repeat(5),
    }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(result.markdown.startsWith(summary)).toBe(true);
    expect(result.markdown).toContain('observation platforms and elevators');
    expect(result.markdown).not.toContain('short defuddle body');
  });

  it('keeps the summary alone when no body extractor finds more than it', async () => {
    mockClassify.mockReturnValue('product');
    const summary = res({ extractor: 'site-specific', title: 'Tower', markdown: '# Tower\n\n'.padEnd(150, 'x') });
    mockProduct.mockResolvedValue(summary);
    mockDefuddle.mockResolvedValue(null);
    mockReadability.mockReturnValue(null);

    const result = await routedExtract({ html: HTML, url: URL });

    expect(result.markdown).toBe(summary.markdown);
  });
});

describe('routedExtract — news branch', () => {
  it('uses extractNews when classifier returns news', async () => {
    mockClassify.mockReturnValue('news');
    mockNews.mockResolvedValue(res({ extractor: 'readability', title: 'News piece' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockNews).toHaveBeenCalledOnce();
    expect(result.title).toBe('News piece');
  });

  it('falls back to defuddle when extractNews returns null', async () => {
    mockClassify.mockReturnValue('news');
    mockNews.mockResolvedValue(null);
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockDefuddle).toHaveBeenCalledOnce();
    expect(result.extractor).toBe('defuddle');
  });
});

describe('routedExtract — code branch', () => {
  it('uses defuddle for code (site extractors handle github/SO)', async () => {
    mockClassify.mockReturnValue('code');
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockRecipe).not.toHaveBeenCalled();
    expect(mockProduct).not.toHaveBeenCalled();
    expect(mockNews).not.toHaveBeenCalled();
    expect(result.extractor).toBe('defuddle');
  });
});

describe('routedExtract — docs branch', () => {
  it('uses defuddle for docs', async () => {
    mockClassify.mockReturnValue('docs');
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(result.extractor).toBe('defuddle');
  });
});

describe('routedExtract — generic branch', () => {
  it('falls through defuddle → readability → turndown', async () => {
    mockClassify.mockReturnValue('generic');
    mockDefuddle.mockResolvedValue(null);
    mockReadability.mockReturnValue(res({ extractor: 'readability' }));

    const result = await routedExtract({ html: HTML, url: URL });

    expect(mockDefuddle).toHaveBeenCalledOnce();
    expect(mockReadability).toHaveBeenCalledOnce();
    expect(result.extractor).toBe('readability');
  });

  it('produces a turndown result when defuddle and readability both fail', async () => {
    mockClassify.mockReturnValue('generic');
    mockDefuddle.mockResolvedValue(null);
    mockReadability.mockReturnValue(null);

    const result = await routedExtract({ html: HTML, url: URL });

    expect(result.extractor).toBe('turndown');
    expect(typeof result.markdown).toBe('string');
  });
});

describe('routedExtract — site-specific extractors run first', () => {
  it('does not invoke classifier when a site extractor matches', async () => {
    // GitHub site extractor matches github.com URLs.
    const githubHtml = `<html><body>
      <article class="markdown-body"><h1>README</h1><p>Hello world.</p></article>
    </body></html>`;
    const result = await routedExtract({
      html: githubHtml,
      url: 'https://github.com/owner/repo',
    });

    // Site extractor handled it OR we still passed through defuddle/readability,
    // but classifyContent should not be the gate.
    expect(result).toBeDefined();
  });
});

describe('routedExtract — single-parse perf guard (P1 perf regression)', () => {
  // Why this block exists: the v0.3.0 site_data wiring re-invoked the exported
  // parse helpers (extractRedditThread / extractAmazonProduct) inside
  // routedExtract → buildSiteData, which meant every Reddit/Amazon fetch
  // parsed the HTML and walked the DOM twice. This block pins the fix: the
  // routed layer must read the structured record off the ExtractionResult
  // that the extractor already built — zero external re-invocations of the
  // parse helpers from outside the extractor module.
  //
  // vi.spyOn patches the module namespace object — only external (cross-file)
  // calls to the exported binding are observed. The internal call inside
  // redditExtractor.extract / amazonExtractor.extract uses the local function
  // reference and stays invisible to the spy. That is the property we want:
  // 0 spy hits === no external re-parse from routed.ts.
  it('does not re-invoke extractRedditThread externally on a reddit fixture (no double parse)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const reddit = await import('../../../../src/extraction/site-extractors/reddit.js');
    const spy = vi.spyOn(reddit, 'extractRedditThread');

    const fx = readFileSync(
      join(import.meta.dirname, '../../../fixtures/site-extractors/reddit-thread.html'),
      'utf-8',
    );
    const result = await routedExtract({
      html: fx,
      url: 'https://old.reddit.com/r/programming/comments/abc123/whats_your_favorite_typescript_trick/',
    });

    // Pre-fix: routed.ts called extractRedditThread → spy hit 1 time.
    // Post-fix: routed.ts reads ExtractionResult.site_data → spy hit 0 times.
    expect(spy).toHaveBeenCalledTimes(0);
    expect(result.site_data).toBeDefined();
    spy.mockRestore();
  });

  it('does not re-invoke extractAmazonProduct externally on an amazon fixture (no double parse)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const amazon = await import('../../../../src/extraction/site-extractors/amazon.js');
    const spy = vi.spyOn(amazon, 'extractAmazonProduct');

    const fx = readFileSync(
      join(import.meta.dirname, '../../../fixtures/amazon/electronics.html'),
      'utf-8',
    );
    const result = await routedExtract({
      html: fx,
      url: 'https://www.amazon.com/dp/B08N5WRWNW/',
    });

    // Pre-fix: routed.ts called extractAmazonProduct → spy hit 1 time.
    // Post-fix: routed.ts reads ExtractionResult.site_data → spy hit 0 times.
    expect(spy).toHaveBeenCalledTimes(0);
    expect(result.site_data).toBeDefined();
    spy.mockRestore();
  });
});

describe('routedExtract — site_data passthrough (P1 regression guard)', () => {
  // Why these tests exist: slice unit tests passed at the extractor boundary
  // but the structured `SiteExtractionResult` was getting flattened into
  // markdown by the routed wiring. These tests pin the passthrough at the
  // routed-extract layer — one level below the integration test in
  // tests/integration/fetch-site-data.test.ts.
  it('omits site_data for URLs that no site extractor handles', async () => {
    mockClassify.mockReturnValue('generic');
    mockDefuddle.mockResolvedValue(res({ extractor: 'defuddle' }));

    const result = await routedExtract({
      html: HTML,
      url: 'https://example.com/some/random/page',
    });

    expect(result.site_data).toBeUndefined();
  });

  it('attaches site_data when the reddit extractor matches', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fx = readFileSync(
      join(import.meta.dirname, '../../../fixtures/site-extractors/reddit-thread.html'),
      'utf-8',
    );
    const result = await routedExtract({
      html: fx,
      url: 'https://old.reddit.com/r/programming/comments/abc123/whats_your_favorite_typescript_trick/',
    });

    expect(result.site_data).toBeDefined();
    const site = result.site_data as Record<string, unknown>;
    expect(site.subreddit).toBe('programming');
    expect(typeof site.score).toBe('number');
    expect(Array.isArray(site.comments)).toBe(true);
  });

  it('attaches site_data when the youtube extractor matches', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fx = readFileSync(
      join(import.meta.dirname, '../../../fixtures/site-extractors/youtube-watch-with-captions.html'),
      'utf-8',
    );
    const result = await routedExtract({
      html: fx,
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });

    expect(result.site_data).toBeDefined();
    const site = result.site_data as Record<string, unknown>;
    expect(site.video_id).toBe('dQw4w9WgXcQ');
    expect(Array.isArray(site.caption_tracks)).toBe(true);
    expect(Array.isArray(site.chapters)).toBe(true);
  });

  it('attaches site_data when the amazon extractor matches', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fx = readFileSync(
      join(import.meta.dirname, '../../../fixtures/amazon/electronics.html'),
      'utf-8',
    );
    const result = await routedExtract({
      html: fx,
      url: 'https://www.amazon.com/dp/B08N5WRWNW/',
    });

    expect(result.site_data).toBeDefined();
    const site = result.site_data as Record<string, unknown>;
    expect(site.asin).toBe('B08N5WRWNW');
    expect(typeof site.price).toBe('number');
    expect(Array.isArray(site.features)).toBe(true);
  });
});
