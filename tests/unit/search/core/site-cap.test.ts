import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RawSearchResult } from '../../../../src/types.js';
import type { Config } from '../../../../src/config.js';
import { siteCoverage } from '../../../../src/search/core/lexical-alignment.js';
import { capPerSite, MAX_RESULTS_PER_SITE } from '../../../../src/search/core/site-cap.js';

// Why: one site filling the top of the list hides every other source. The cap
// moves extra pages behind better matched sites. It never drops
// them, so a search that only one site answers still returns everything.

const runV1Search = vi.fn();
vi.mock('../../../../src/search/core/orchestrator.js', () => ({ runV1Search }));
vi.mock('../../../../src/search/content-fetch.js', () => ({ fetchContentForResults: vi.fn(async () => {}) }));
const getConfig = vi.fn(() => ({ reranker: 'none', relevanceThreshold: 0, logLevel: 'error' }) as Config);
vi.mock('../../../../src/config.js', () => ({ getConfig }));

const { CoreSearchProvider } = await import('../../../../src/search/core/core-provider.js');

const u = (url: string) => ({ url, title: '', snippet: '' });
const urls = (xs: { url: string }[]) => xs.map((x) => x.url);

describe('capPerSite', () => {
  it('keeps malformed URLs in place because they have no shared site', () => {
    const input = ['bad one', 'bad two', 'bad three', 'https://valid.example/page'].map(u);
    expect(capPerSite(input, 2, ['page'])).toEqual(input);
  });

  it.each([
    ['ERR_MODULE_NOT_FOUND', 'ERR_PACKAGE_NOT_FOUND module'],
    ['ERR-MODULE-NOT-FOUND', 'ERR-PACKAGE-NOT-FOUND module'],
    ['E0502', 'E05020'],
    ['Python 3', 'Python 2'],
    ['Vue 3', 'Vue 30'],
    ['Python 3.12', 'Python 3.11'],
  ])('counts %s exactly so an extra word cannot give a near miss the lead', (term, miss) => {
    const pages = ['a', 'a', 'a', 'b'].map((host, i) => ({
      ...u(`https://${host}.com/doc${i}`), title: i === 3 ? `${miss} guide` : term,
    }));
    const query = [`${term} guide`];
    expect(capPerSite(pages, 2, query)).toEqual(pages);
    pages[3].title = query[0];
    expect(capPerSite(pages, 2, query)[2]).toBe(pages[3]);
  });

  it.each([
    ['3.12', '3 12'],
    ['3.12', '3.12.1'],
    ['v2-beta', 'v2 beta'],
    ['ERR-NOT-FOUND', 'err not found'],
    ['err_not_found', 'err not found'],
  ])('requires the whole identifier %s even when its pieces occur in %s', (query, pieces) => {
    expect(siteCoverage(query, pieces, '', '')).toBe(0);
    expect(siteCoverage(query, query, '', '')).toBe(1);
  });

  it('matches ordinary query and path words across separators so a full match scores one', () => {
    expect(siteCoverage('node-import/package guide', 'node import', '', 'https://docs.example/package-guide/')).toBe(1);
  });

  it('diversifies when a version in the new site’s path fills a missing query term', () => {
    const pages = ['a', 'a', 'a', 'b'].map((host, i) =>
      u(`https://${host}.example/python-${i === 3 ? 3 : 2}-migration-guide/`),
    );
    const query = ['python 3 migration guide'];
    expect(capPerSite(pages, 2, query)).toEqual(pages);
    pages[3].url = 'https://b.example/python/3/migration-guide/';
    expect(capPerSite(pages, 2, query)[2]).toBe(pages[3]);
  });

  it('moves a site past its cap below the other sites, keeping every result', () => {
    const input = [
      u('https://a.com/1'), u('https://a.com/2'), u('https://a.com/3'), u('https://a.com/4'),
      { ...u('https://b.com/1'), title: 'page' }, { ...u('https://c.com/1'), title: 'page' },
    ];
    const out = capPerSite(input, 2, ['page']);
    expect(urls(out)).toEqual([
      'https://a.com/1', 'https://a.com/2', 'https://b.com/1', 'https://c.com/1',
      'https://a.com/3', 'https://a.com/4',
    ]);
  });

  it('only a full match on a caller query can pass partial pages, never another full match', () => {
    const pages = ['one', 'two', 'gamma epsilon zeta', 'delta', 'alpha beta'].map((title, i) => ({
      ...u(`https://${i === 4 ? 'b' : 'a'}.com/${i}`), title,
    }));
    const queries = ['gamma epsilon zeta', 'alpha beta delta'];
    expect(capPerSite(pages, 2, queries)).toEqual(pages);
    pages[4].title = 'alpha beta delta';
    expect(capPerSite(pages, 2, queries)).toEqual([
      pages[0], pages[1], pages[2], pages[4], pages[3],
    ]);
  });

  it('treats www and the bare host as one site', () => {
    const out = capPerSite([u('https://www.a.com/1'), u('https://a.com/2'), u('https://A.com/3'), { ...u('https://b.com/1'), title: 'page' }], 2, ['page']);
    expect(urls(out)).toEqual(['https://www.a.com/1', 'https://a.com/2', 'https://b.com/1', 'https://A.com/3']);
  });

  it('MUST-NOT-FIRE: a list with no site over the cap keeps its order', () => {
    const input = [u('https://a.com/1'), u('https://b.com/1'), u('https://a.com/2'), u('https://c.com/1'), u('https://b.com/2')];
    expect(capPerSite(input, 2, ['page'])).toEqual(input);
  });

  it('MUST-NOT-FIRE: a single-site list keeps every result in order', () => {
    const input = [u('https://docs.x.dev/1'), u('https://docs.x.dev/2'), u('https://docs.x.dev/3'), u('https://docs.x.dev/4')];
    expect(capPerSite(input, 2, ['page'])).toEqual(input);
  });

  it('MUST-NOT-FIRE: an unparseable URL is its own site and is never moved', () => {
    const input = [u('not a url'), u('also not'), u('https://a.com/1')];
    expect(capPerSite(input, 2, ['page'])).toEqual(input);
  });

  it('caps at two results per site by default', () => {
    expect(MAX_RESULTS_PER_SITE).toBe(2);
  });
});

describe('core-provider applies the per-site cap before the top-N slice', () => {
  beforeEach(() => runV1Search.mockReset());

  function res(url: string, score: number): RawSearchResult {
    return { title: `site cap ${url}`, url, snippet: 's', relevance_score: score, engine: 'e1' };
  }

  it('a site holding the top four slots yields two of them to other sites', async () => {
    runV1Search.mockResolvedValue({
      results: [
        res('https://a.com/1', 1), res('https://a.com/2', 0.9), res('https://a.com/3', 0.8),
        res('https://a.com/4', 0.7), res('https://b.com/query', 0.6), res('https://c.com/query', 0.5),
      ],
      enginesUsed: ['e1'], outcomes: [], degraded: false,
    });
    const out = await new CoreSearchProvider().search({ query: 'site cap query', max_results: 4 }, { router: undefined } as never);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results.map((r) => r.url)).toEqual([
      'https://a.com/1', 'https://a.com/2', 'https://b.com/query', 'https://c.com/query',
    ]);
  });

  it('MUST-NOT-FIRE: a search scoped to one site still returns max_results from it', async () => {
    runV1Search.mockResolvedValue({
      results: [res('https://a.com/1', 1), res('https://a.com/2', 0.9), res('https://a.com/3', 0.8), res('https://a.com/4', 0.7)],
      enginesUsed: ['e1'], outcomes: [], degraded: false,
    });
    const out = await new CoreSearchProvider().search(
      { query: 'site cap scoped', max_results: 4, include_domains: ['a.com'] },
      { router: undefined } as never,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.results.map((r) => r.url)).toEqual(['https://a.com/1', 'https://a.com/2', 'https://a.com/3', 'https://a.com/4']);
  });
});
