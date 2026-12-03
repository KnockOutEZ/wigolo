import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchOutput, SearchEngine, RawSearchResult } from '../../../../src/types.js';
import type { SmartRouter } from '../../../../src/fetch/router.js';
import type { BackendStatus } from '../../../../src/server/backend-status.js';

vi.mock('../../../../src/tools/search.js', () => ({
  handleSearch: vi.fn(),
}));

import { handleSearch } from '../../../../src/tools/search.js';
import { executeSearch } from '../../../../src/repl/commands/search.js';
import type { ReplDeps } from '../../../../src/repl/commands/types.js';

const mockRouter = {} as SmartRouter;
const mockEngines: SearchEngine[] = [];
const mockStatus = {} as BackendStatus;
const deps: ReplDeps = { router: mockRouter, engines: mockEngines, backendStatus: mockStatus };

describe('executeSearch', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  const baseOutput: SearchOutput = {
    results: [{ title: 'T', url: 'https://a.com', snippet: 'S', relevance_score: 0.9 }],
    query: 'test',
    engines_used: ['stub'],
    total_time_ms: 100,
  };

  it('passes query from positional args to handleSearch', async () => {
    vi.mocked(handleSearch).mockResolvedValue({ ok: true, data: baseOutput });
    const result = await executeSearch({ command: 'search', positional: ['react hooks'], flags: {} }, deps);
    expect(handleSearch).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'react hooks' }),
      mockEngines,
      mockRouter,
      mockStatus,
    );
    expect(result).toEqual(baseOutput);
  });

  // WHY: --no-content must not hide an explicit --read; an out-of-range value
  // has to reach the search so it is refused, and a valid one must be kept.
  it('--no-content does not override an explicit --read', async () => {
    vi.mocked(handleSearch).mockResolvedValue({ ok: true, data: baseOutput });
    await executeSearch({ command: 'search', positional: ['q'], flags: { 'no-content': 'true', read: '4' } }, deps);
    expect(handleSearch).toHaveBeenLastCalledWith(expect.objectContaining({ read: 4 }), mockEngines, mockRouter, mockStatus);

    await executeSearch({ command: 'search', positional: ['q'], flags: { read: '2', 'no-content': 'true' } }, deps);
    expect(handleSearch).toHaveBeenLastCalledWith(expect.objectContaining({ read: 2 }), mockEngines, mockRouter, mockStatus);

    await executeSearch({ command: 'search', positional: ['q'], flags: { 'no-content': 'true' } }, deps);
    expect(handleSearch).toHaveBeenLastCalledWith(expect.objectContaining({ read: 0 }), mockEngines, mockRouter, mockStatus);
  });

  // WHY: include_content is deprecated and draws a notice; --no-content, with or
  // without --read, must never send it.
  it('--no-content never sends the deprecated include_content', async () => {
    vi.mocked(handleSearch).mockResolvedValue({ ok: true, data: baseOutput });
    for (const flags of [{ 'no-content': 'true' }, { 'no-content': 'true', read: '1' }]) {
      await executeSearch({ command: 'search', positional: ['q'], flags }, deps);
      expect(vi.mocked(handleSearch).mock.lastCall?.[0]).not.toHaveProperty('include_content');
    }
  });

  it('maps --limit flag to max_results', async () => {
    vi.mocked(handleSearch).mockResolvedValue({ ok: true, data: baseOutput });
    await executeSearch({ command: 'search', positional: ['q'], flags: { limit: '10' } }, deps);
    expect(handleSearch).toHaveBeenCalledWith(
      expect.objectContaining({ max_results: 10 }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('maps --domains flag to include_domains', async () => {
    vi.mocked(handleSearch).mockResolvedValue({ ok: true, data: baseOutput });
    await executeSearch({ command: 'search', positional: ['q'], flags: { domains: 'a.com,b.com' } }, deps);
    expect(handleSearch).toHaveBeenCalledWith(
      expect.objectContaining({ include_domains: ['a.com', 'b.com'] }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('maps --from flag to from_date', async () => {
    vi.mocked(handleSearch).mockResolvedValue({ ok: true, data: baseOutput });
    await executeSearch({ command: 'search', positional: ['q'], flags: { from: '2024-01-01' } }, deps);
    expect(handleSearch).toHaveBeenCalledWith(
      expect.objectContaining({ from_date: '2024-01-01' }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('rejects an invalid --category via the flag-bridge (allowed-values error)', async () => {
    // WHY: category/time-range must flow through the bridge so a bogus enum is
    // caught with an allowed-values message, not silently cast and passed on.
    const result = await executeSearch(
      { command: 'search', positional: ['foo'], flags: { category: 'bogus' } },
      deps,
    );
    expect(result.error).toBeTruthy();
    expect(String(result.error)).toContain('allowed');
    expect(String(result.error)).toContain('news');
    // The invalid input never reached the handler.
    expect(handleSearch).not.toHaveBeenCalled();
  });

  it('accepts a valid --category=news via the flag-bridge', async () => {
    vi.mocked(handleSearch).mockResolvedValue({ ok: true, data: baseOutput });
    await executeSearch(
      { command: 'search', positional: ['foo'], flags: { category: 'news' } },
      deps,
    );
    expect(handleSearch).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'news' }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('rejects an invalid --time-range via the flag-bridge', async () => {
    const result = await executeSearch(
      { command: 'search', positional: ['foo'], flags: { 'time-range': 'decade' } },
      deps,
    );
    expect(result.error).toBeTruthy();
    expect(String(result.error)).toContain('allowed');
    expect(handleSearch).not.toHaveBeenCalled();
  });

  it('returns error output when no query provided', async () => {
    const result = await executeSearch({ command: 'search', positional: [], flags: {} }, deps);
    expect(result.error).toContain('query');
  });

  it('handles handler exceptions gracefully', async () => {
    vi.mocked(handleSearch).mockRejectedValue(new Error('network down'));
    const result = await executeSearch({ command: 'search', positional: ['q'], flags: {} }, deps);
    expect(result.error).toContain('network down');
  });
});
