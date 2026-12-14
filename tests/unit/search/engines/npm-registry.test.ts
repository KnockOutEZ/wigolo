import { afterEach, describe, expect, it, vi } from 'vitest';
import { NpmRegistryEngine } from '../../../../src/search/engines/npm-registry.js';

function mockFetch(body: unknown, status = 200) {
  return vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

describe('NpmRegistryEngine', () => {
  afterEach(() => vi.restoreAllMocks());

  it('maps npm packages, preserves order, and skips entries without names', async () => {
    mockFetch({ objects: [
      { package: { name: '@scope/example', description: 'A package' } },
      { package: { description: 'unnamed' } },
      { package: { name: 'another', description: null } },
    ] });
    expect(await new NpmRegistryEngine().search('example')).toEqual([
      { title: '@scope/example', url: 'https://www.npmjs.com/package/@scope/example', snippet: 'A package', relevance_score: 1, engine: 'npm-registry' },
      { title: 'another', url: 'https://www.npmjs.com/package/another', snippet: '', relevance_score: 1 - 2 / 3, engine: 'npm-registry' },
    ]);
  });

  it.each([{}, { objects: [] }, { objects: 'invalid' }, null, { objects: [null, {}, { package: null }] }])(
    'returns no results for empty or malformed response %j', async (body) => {
      mockFetch(body);
      expect(await new NpmRegistryEngine().search('q')).toEqual([]);
    },
  );

  it('encodes the query and passes size and timeout options', async () => {
    const fetchSpy = mockFetch({ objects: [] });
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    await new NpmRegistryEngine().search('@scope/a & b', { maxResults: 25, timeoutMs: 1234 });
    const url = new URL(fetchSpy.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe('https://registry.npmjs.org/-/v1/search');
    expect(url.searchParams.get('text')).toBe('@scope/a & b');
    expect(url.searchParams.get('size')).toBe('25');
    expect(timeoutSpy).toHaveBeenCalledWith(1234);
  });

  it('reports HTTP failures and propagates network errors', async () => {
    const spy = mockFetch({}, 503);
    await expect(new NpmRegistryEngine().search('q')).rejects.toThrow(/npm registry returned 503/);
    spy.mockRejectedValueOnce(new Error('aborted'));
    await expect(new NpmRegistryEngine().search('q')).rejects.toThrow('aborted');
  });
});
