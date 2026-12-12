import { expect, it, vi } from 'vitest';
import type { SearchResultItem } from '../../../../src/types.js';
import { CoreSearchProvider } from '../../../../src/search/core/core-provider.js';

const url = 'https://docs.example/guide';
const title = 'Python TaskGroup waits for all tasks to finish.';
const passage = 'Python TaskGroup waits for all tasks to finish.';

vi.mock('../../../../src/search/core/orchestrator.js', () => ({
  runV1Search: async () => ({
    results: [{ url, title, snippet: title, engine: 'bing', relevance_score: 1 }],
    enginesUsed: ['bing'], outcomes: [], degraded: false,
  }),
}));
vi.mock('../../../../src/search/content-fetch.js', () => ({
  fetchContentForResults: async ([row]: SearchResultItem[]) => { row.markdown_content = passage; },
}));
vi.mock('../../../../src/search/highlights.js', () => ({
  extractHighlights: async () => ({
    highlights: [{ source_url: url, source_title: title, text: passage, relevance_score: 1 }],
    citations: [],
  }),
}));

async function search(deferResultFilter: boolean) {
  const out = await new CoreSearchProvider().search(
    { query: 'python taskgroup', read: 1, max_tokens_out: 245, force_refresh: true },
    { engines: [], router: {} as never, deferResultFilter },
  );
  if (!out.ok) throw new Error(out.error_reason);
  const { results, evidence, citations } = out.data;
  return { results, evidence, citations };
}

it('preserves the passage because private script metadata must cost zero tokens', async () => {
  const result = await search(false);
  expect(result.evidence?.[0].citation_id).toBe('afb313e7a677');
  expect(result.citations?.[0].citation_id).toBe('afb313e7a677');
});

it('matches main before filtering because deferring the filter must preserve the entire read', async () => {
  expect(await search(true)).toMatchInlineSnapshot(`
    {
      "citations": [
        {
          "citation_id": "afb313e7a677",
          "index": 1,
          "snippet": "Python TaskGroup waits for all tasks to finish.",
          "title": "Python TaskGroup waits for all tasks to finish.",
          "url": "https://docs.example/guide",
        },
      ],
      "evidence": [
        {
          "citation_id": "afb313e7a677",
          "excerpt": "Python TaskGroup waits for all tasks to finish.",
          "score": 1,
          "section_heading": null,
          "source_span": {
            "end": 47,
            "start": 0,
          },
          "title": "Python TaskGroup waits for all tasks to finish.",
          "url": "https://docs.example/guide",
        },
      ],
      "results": [
        {
          "markdown_content": undefined,
          "relevance_score": 1,
          "snippet": "Python TaskGroup waits for all tasks to finish.",
          "title": "Python TaskGroup waits for all tasks to finish.",
          "url": "https://docs.example/guide",
        },
      ],
    }
  `);
});
