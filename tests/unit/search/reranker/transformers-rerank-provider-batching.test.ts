import { describe, it, expect, vi, beforeEach } from 'vitest';

// A long page splits into ~1,000+ passages. Sending them to the cross-encoder
// in one forward pass made attention memory grow with the passage count and
// drove a single fetch past 4 GB. These tests pin that the model only ever
// sees a bounded slice of pairs, and that slicing does not change the ranking.

const h = vi.hoisted(() => ({
  tokenizerBatchSizes: [] as number[],
  modelBatchSizes: [] as number[],
  labels: 1,
}));

vi.mock('@huggingface/transformers', () => ({
  AutoTokenizer: {
    from_pretrained: vi.fn(async () =>
      (texts: string[], options: { text_pair: string[] }) => {
        h.tokenizerBatchSizes.push(texts.length);
        return { input_ids: { dims: [texts.length, 32] }, docs: options.text_pair };
      },
    ),
  },
  AutoModelForSequenceClassification: {
    from_pretrained: vi.fn(async () => async (inputs: { docs: string[] }) => {
      h.modelBatchSizes.push(inputs.docs.length);
      // Score is the number embedded in the document text, so the expected
      // order is known regardless of which slice a document landed in.
      // With `labels` > 1 each row carries extra outputs after the relevance
      // score, which must be skipped when reading row i.
      const data = inputs.docs.flatMap((d) => [
        Number(d.split(' ')[1]),
        ...Array.from({ length: h.labels - 1 }, () => -1),
      ]);
      return { logits: { data, dims: [inputs.docs.length, h.labels] } };
    }),
  },
  env: { cacheDir: '' },
}));

vi.mock('../../../../src/config.js', () => ({
  getConfig: () => ({ dataDir: '/tmp/wigolo-rerank-batching-test', rerankerMaxLength: 512 }),
}));

import {
  TransformersRerankProvider,
  RERANK_BATCH_SIZE,
} from '../../../../src/search/reranker/transformers-rerank-provider.js';

// Deterministic shuffle of scores 0..n-1 so the best documents are spread
// across different slices, including the last partial one.
function candidates(n: number): Array<{ id: string; text: string }> {
  return Array.from({ length: n }, (_, i) => {
    const score = (i * 7919) % n;
    return { id: `c${i}`, text: `doc ${score}` };
  });
}

describe('TransformersRerankProvider batching', () => {
  beforeEach(() => {
    h.tokenizerBatchSizes.length = 0;
    h.modelBatchSizes.length = 0;
    h.labels = 1;
  });

  it('sends no empty batch when the candidate count is an exact multiple of the batch size', async () => {
    // The real tokenizer throws "text array must be non-empty" on an empty
    // batch, which would drop the whole rerank to the fallback ranking.
    await new TransformersRerankProvider().rerank('query', candidates(RERANK_BATCH_SIZE * 2));
    expect(h.modelBatchSizes).toEqual([RERANK_BATCH_SIZE, RERANK_BATCH_SIZE]);
  });

  it('reads the first output of each row when the model has more than one label', async () => {
    h.labels = 2;
    const input = candidates(RERANK_BATCH_SIZE + 3);
    const results = await new TransformersRerankProvider().rerank('query', input);
    const expected = input
      .map((c) => ({ id: c.id, score: Number(c.text.split(' ')[1]) }))
      .sort((a, b) => b.score - a.score);
    expect(results).toEqual(expected);
  });

  it('never runs the model on more than one batch of pairs, however many candidates a page yields', async () => {
    const n = 1369; // passage count of a real large reference page
    await new TransformersRerankProvider().rerank('query', candidates(n));
    expect(Math.max(...h.modelBatchSizes)).toBeLessThanOrEqual(RERANK_BATCH_SIZE);
    expect(Math.max(...h.tokenizerBatchSizes)).toBeLessThanOrEqual(RERANK_BATCH_SIZE);
    expect(h.modelBatchSizes.reduce((a, b) => a + b, 0)).toBe(n);
  });

  it('keeps the batch small enough to bound memory on long pages', () => {
    expect(RERANK_BATCH_SIZE).toBeGreaterThan(0);
    expect(RERANK_BATCH_SIZE).toBeLessThanOrEqual(16);
  });

  it('ranks across batches exactly as one pass would: every id keeps its own score', async () => {
    const n = RERANK_BATCH_SIZE * 3 + 5;
    const input = candidates(n);
    const results = await new TransformersRerankProvider().rerank('query', input);
    expect(results).toHaveLength(n);
    const expected = input
      .map((c) => ({ id: c.id, score: Number(c.text.split(' ')[1]) }))
      .sort((a, b) => b.score - a.score);
    expect(results).toEqual(expected);
  });

  it('applies topK after scoring every batch, so the best item in the last batch still wins', async () => {
    const n = RERANK_BATCH_SIZE * 2 + 1;
    const input = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, text: `doc ${i === n - 1 ? 9999 : i}` }));
    const results = await new TransformersRerankProvider().rerank('query', input, 2);
    expect(results.map((r) => r.id)).toEqual([`c${n - 1}`, `c${n - 2}`]);
  });

  it('runs a small candidate list in a single pass', async () => {
    await new TransformersRerankProvider().rerank('query', candidates(3));
    expect(h.modelBatchSizes).toEqual([3]);
  });
});
