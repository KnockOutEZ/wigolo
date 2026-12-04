import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchResultItem } from '../../../src/types.js';
import type { RerankCandidate, RerankProvider, RerankResult } from '../../../src/providers/rerank-provider.js';

// Fetch picks its evidence excerpt by running the cross-encoder over the page's passages.
// A long reference page yields 1,000+ passages and the model costs 10 to 25 ms each, so a
// single fetch spent 20 to 48 s choosing one excerpt. A lexical first pass keeps the
// passages that share the query's words; only those reach the model.

const rerankMock = vi.fn();
vi.mock('../../../src/providers/rerank-provider.js', () => ({
  getRerankProvider: vi.fn(async (): Promise<RerankProvider> => ({ modelId: 'mock', rerank: rerankMock })),
}));
vi.mock('../../../src/config.js', () => ({
  getConfig: vi.fn(() => ({ reranker: 'onnx', rerankerModel: 'mock' })),
}));

const { extractHighlights, MAX_RERANK_PASSAGES_PER_PAGE } = await import('../../../src/search/highlights.js');

function filler(i: number, word = 'filler'): string {
  return `Paragraph ${i} talks about ${word} material that has nothing to do with the subject at hand.`;
}

function page(paragraphs: string[]): SearchResultItem {
  return { title: 't', url: 'https://example.com/page', snippet: '', relevance_score: 1, markdown_content: paragraphs.join('\n\n') };
}

// Scores by a fixed text -> score map; unlisted passages score 0. Returns sorted like the real provider.
function scoreBy(scores: Record<string, number>) {
  rerankMock.mockImplementation(async (_q: string, cands: RerankCandidate[]): Promise<RerankResult[]> =>
    cands.map((c) => ({ id: c.id, score: scores[c.text] ?? 0 })).sort((a, b) => b.score - a.score));
}

function scoredTexts(): string[] {
  return (rerankMock.mock.calls[0][1] as RerankCandidate[]).map((c) => c.text);
}

beforeEach(() => {
  rerankMock.mockReset();
  scoreBy({});
});

describe('extractHighlights on a long page', () => {
  it('sends at most 64 passages of one page to the model, however long the page is', async () => {
    const paras = Array.from({ length: 1400 }, (_, i) => filler(i));
    await extractHighlights('Vec in std::vec', [page(paras)], 1);
    expect(MAX_RERANK_PASSAGES_PER_PAGE).toBe(64);
    expect(rerankMock).toHaveBeenCalledTimes(1);
    expect(scoredTexts()).toHaveLength(64);
  });

  it('still finds the passage that matches the query deep in the page', async () => {
    const target = 'The capacity of a vector is the amount of space allocated for any future elements.';
    const paras = Array.from({ length: 1000 }, (_, i) => filler(i));
    paras[870] = target;
    scoreBy({ [target]: 5 });
    // Title case, as page titles usually are; the passage has the words in lower case.
    const res = await extractHighlights('Vector Capacity', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
    expect(res.highlights[0].text).toBe(target);
    expect(res.reranker_used).toBe(true);
  });

  it('weighs a word that is rare on the page above one that is everywhere', async () => {
    // "vec" sits in every passage, several times; "reserve" in one. A plain overlap count would
    // fill the budget with passages that repeat "vec" and drop the one about reserving.
    const target = 'Reserves capacity for at least additional more elements, see reserve for the details.';
    const paras = Array.from({ length: 300 }, (_, i) => `Vec item ${i}: a vec of vec values, vec after vec, vec again and vec.`);
    paras[200] = target;
    scoreBy({ [target]: 5 });
    await extractHighlights('Vec reserve', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
  });

  it('prefers a passage that keeps returning to the query word over ones that mention it once', async () => {
    const paras = Array.from({ length: 200 }, (_, i) => filler(i, 'capacity'));
    // Longer than the filler, so only the repeats can lift it.
    const target = 'Capacity grows on every push to the vector; its capacity is never shrunk automatically, and capacity can be reserved early on.';
    paras[150] = target;
    await extractHighlights('capacity', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
  });

  it('prefers a short passage about the query word over long ones that mention it in passing', async () => {
    const long = (i: number) => `${filler(i, 'capacity')} ${'Unrelated words pad out this long passage. '.repeat(8)}`;
    const paras = Array.from({ length: 200 }, (_, i) => long(i));
    const target = 'Vector capacity explained here in a short note of moderate size.';
    paras[150] = target;
    await extractHighlights('capacity', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
  });

  it('finds the matching passage deep in a long page written in Cyrillic', async () => {
    const paras = Array.from({ length: 300 }, (_, i) => `Абзац ${i} рассказывает о посторонних вещах, которые к теме не относятся.`);
    const target = 'Ёмкость вектора показывает, сколько элементов поместится без перераспределения памяти.';
    paras[250] = target;
    await extractHighlights('Ёмкость вектора', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
  });

  it('finds the matching passage deep in a long Japanese page, where words have no spaces', async () => {
    const paras = Array.from({ length: 300 }, (_, i) => `段落${i}は本題とは関係のない話題について長く説明している文章です。ここには探している内容は何も書かれていません。`);
    const target = '東京都は日本の首都であり、二十三の特別区と多摩地域と島しょ部から成り立っている非常に大きな自治体である。';
    paras[250] = target;
    await extractHighlights('東京都', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
  });

  it('matches a one-character CJK query inside a longer run of text', async () => {
    const paras = Array.from({ length: 300 }, (_, i) => `段落${i}は本題とは関係のない話題について長く説明している文章です。ここには探している内容は何も書かれていません。`);
    const target = '猫が窓辺で眠っている様子を観察すると、季節ごとに選ぶ場所が少しずつ変わっていくことがはっきりと分かるようになる。';
    paras[250] = target;
    await extractHighlights('猫', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
  });

  it('prefers CJK text with the query characters together over text where they are scattered', async () => {
    // Every filler holds 東, 京 and 都, but never side by side; only the target says 東京都.
    const paras = Array.from({ length: 300 }, (_, i) => `段落${i}では東の空と京の町と都の風について、本題とは関係のない昔の思い出を、とりとめもなく長々と語っている。`);
    // Each of 東, 京 and 都 appears once here, and the passage is longer than the filler, so only
    // the bigrams 東京 and 京都 can lift it.
    const target = '東京都は日本の中心にあり、二十三の特別区と多摩地域と島しょ部から成り立っている非常に大きな自治体であることが広く知られている。';
    paras[250] = target;
    await extractHighlights('東京都', [page(paras)], 1);
    expect(scoredTexts()).toContain(target);
  });

  it('keeps the opening passages, in page order, when no passage shares a word with the query', async () => {
    const paras = Array.from({ length: 200 }, (_, i) => filler(i));
    await extractHighlights('https://example.com/report.pdf', [page(paras)], 1);
    expect(scoredTexts()).toEqual(paras.slice(0, 64));
  });

  it('spends the budget on passages that share a word with the query before any that do not', async () => {
    const paras = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? filler(i) : filler(i, 'vector')));
    await extractHighlights('vector', [page(paras)], 1);
    const sent = scoredTexts();
    expect(sent).toHaveLength(64);
    expect(sent.every((t) => t.includes('vector'))).toBe(true);
  });

  it('scores a page of 64 passages or fewer in full, so its excerpt cannot change', async () => {
    const paras = Array.from({ length: 64 }, (_, i) => filler(i));
    await extractHighlights('vector capacity', [page(paras)], 1);
    expect(scoredTexts()).toEqual(paras);
  });

  it('gives each page its own budget and maps the pick back to the right page and span', async () => {
    const a = Array.from({ length: 100 }, (_, i) => filler(i, 'alpha'));
    const b = Array.from({ length: 100 }, (_, i) => filler(i, 'beta'));
    const target = 'Beta release notes describe the vector capacity change in full detail here.';
    b[90] = target;
    scoreBy({ [target]: 9 });
    const second = { ...page(b), url: 'https://example.com/b', title: 'B' };
    const res = await extractHighlights('vector capacity', [page(a), second], 1);
    expect(scoredTexts()).toHaveLength(128);
    const h = res.highlights[0];
    expect(h.text).toBe(target);
    expect(h.source_index).toBe(2);
    expect(h.source_url).toBe('https://example.com/b');
    const md = second.markdown_content as string;
    expect(md.slice(h.source_span!.start, h.source_span!.end)).toBe(target);
  });
});
