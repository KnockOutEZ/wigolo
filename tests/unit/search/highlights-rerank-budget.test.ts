import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchResultItem } from '../../../src/types.js';
import type { RerankCandidate, RerankProvider, RerankResult } from '../../../src/providers/rerank-provider.js';

// The lexical first pass only chooses which passages reach the cross-encoder, so with reranking
// off it is wasted work. And its cap is per page: a search of many long pages could still send
// over a thousand passages to the model, so the whole search has a budget too.

const rerankMock = vi.fn();
const tokenizeSpy = vi.fn();
const config = { reranker: 'onnx', rerankerModel: 'mock' };

vi.mock('../../../src/providers/rerank-provider.js', () => ({
  getRerankProvider: vi.fn(async (): Promise<RerankProvider> => ({ modelId: 'mock', rerank: rerankMock })),
}));
vi.mock('../../../src/config.js', () => ({
  getConfig: vi.fn(() => config),
}));
vi.mock('../../../src/search/core/text-tokenizer.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/search/core/text-tokenizer.js')>();
  return {
    ...actual,
    tokenizeRankingText: (text: string) => {
      tokenizeSpy(text);
      return actual.tokenizeRankingText(text);
    },
  };
});

const { extractHighlights, MAX_RERANK_PASSAGES_PER_PAGE, MAX_RERANK_PASSAGES_PER_SEARCH } = await import(
  '../../../src/search/highlights.js'
);

function filler(i: number, word = 'filler'): string {
  return `Paragraph ${i} talks about ${word} material that has nothing to do with the subject at hand.`;
}

function page(n: number, paragraphs: string[]): SearchResultItem {
  return { title: `t${n}`, url: `https://example.com/${n}`, snippet: '', relevance_score: 1, markdown_content: paragraphs.join('\n\n') };
}

function scoredTexts(): string[] {
  return (rerankMock.mock.calls[0][1] as RerankCandidate[]).map((c) => c.text);
}

beforeEach(() => {
  config.reranker = 'onnx';
  tokenizeSpy.mockReset();
  rerankMock.mockReset();
  rerankMock.mockImplementation(async (_q: string, cands: RerankCandidate[]): Promise<RerankResult[]> =>
    cands.map((c) => ({ id: c.id, score: 0 })));
});

describe('extractHighlights with reranking off', () => {
  it('runs no lexical first pass and still returns the first paragraph of each page', async () => {
    config.reranker = 'none';
    const paras = Array.from({ length: 300 }, (_, i) => `段落${i}は本題とは関係のない話題について長く説明している文章です。ここには探している内容は何も書かれていません。`);
    const res = await extractHighlights('東京都', [page(1, paras)], 1);
    expect(tokenizeSpy).not.toHaveBeenCalled();
    expect(rerankMock).not.toHaveBeenCalled();
    expect(res.reranker_used).toBe(false);
    expect(res.highlights[0].text).toBe(paras[0]);
    expect(res.citations).toHaveLength(1);
  });
});

describe('extractHighlights per-search passage budget', () => {
  it('sends no more than the search budget to the model across 20 long pages', async () => {
    const pages = Array.from({ length: 20 }, (_, p) =>
      page(p + 1, Array.from({ length: 200 }, (_, i) => filler(i, `vector topic${p}`))));
    await extractHighlights('vector capacity', pages, 10);
    expect(MAX_RERANK_PASSAGES_PER_SEARCH).toBeLessThan(20 * MAX_RERANK_PASSAGES_PER_PAGE);
    expect(scoredTexts().length).toBeLessThanOrEqual(MAX_RERANK_PASSAGES_PER_SEARCH);
  });

  it('gives every page a share of the budget, so a late page can still be picked', async () => {
    const pages = Array.from({ length: 20 }, (_, p) =>
      page(p + 1, Array.from({ length: 200 }, (_, i) => filler(i, `vector topic${p}`))));
    await extractHighlights('vector capacity', pages, 10);
    const cands = rerankMock.mock.calls[0][1] as RerankCandidate[];
    const sent = new Set(cands.map((c) => c.text.match(/topic(\d+)/)![1]));
    expect(sent.size).toBe(20);
  });
});
