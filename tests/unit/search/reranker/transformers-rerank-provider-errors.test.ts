import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@huggingface/transformers', () => ({
  AutoTokenizer: { from_pretrained: vi.fn() },
  AutoModelForSequenceClassification: { from_pretrained: vi.fn() },
  env: { cacheDir: '' },
}));

import {
  AutoTokenizer,
  AutoModelForSequenceClassification,
} from '@huggingface/transformers';
import { TransformersRerankProvider } from '../../../../src/search/reranker/transformers-rerank-provider.js';

const tk = vi.mocked(AutoTokenizer.from_pretrained);
const mdl = vi.mocked(AutoModelForSequenceClassification.from_pretrained);

describe('TransformersRerankProvider error wrapping', () => {
  beforeEach(() => {
    tk.mockReset();
    mdl.mockReset();
  });

  it('wraps tokenizer_class TypeError as actionable "run wigolo warmup"', async () => {
    const cause = new TypeError(
      "Cannot read properties of undefined (reading 'tokenizer_class')",
    );
    tk.mockRejectedValue(cause);
    mdl.mockRejectedValue(cause);

    const provider = new TransformersRerankProvider();
    await expect(provider.warmup()).rejects.toThrow(
      /Reranker model not downloaded — run `wigolo warmup`/,
    );
  });

  it('wraps fetch failed as actionable warmup hint', async () => {
    tk.mockRejectedValue(new TypeError('fetch failed'));
    mdl.mockRejectedValue(new TypeError('fetch failed'));
    const provider = new TransformersRerankProvider();
    await expect(provider.warmup()).rejects.toThrow(/wigolo warmup/);
  });

  it('wraps ENOTFOUND DNS failure as actionable warmup hint', async () => {
    const err = Object.assign(new Error('getaddrinfo ENOTFOUND huggingface.co'), { code: 'ENOTFOUND' });
    tk.mockRejectedValue(err);
    mdl.mockRejectedValue(err);
    const provider = new TransformersRerankProvider();
    await expect(provider.warmup()).rejects.toThrow(/wigolo warmup/);
  });

  it('passes through unrelated errors with a generic prefix', async () => {
    tk.mockRejectedValue(new RangeError('out of memory'));
    mdl.mockRejectedValue(new RangeError('out of memory'));
    const provider = new TransformersRerankProvider();
    await expect(provider.warmup()).rejects.toThrow(
      /Failed to load reranker model: out of memory/,
    );
  });

  it('allows a fresh load attempt after a prior failure', async () => {
    tk.mockRejectedValueOnce(new TypeError('fetch failed'));
    mdl.mockRejectedValueOnce(new TypeError('fetch failed'));
    const provider = new TransformersRerankProvider();
    await expect(provider.warmup()).rejects.toThrow(/wigolo warmup/);

    // Second call should hit the mocks again (loadPromise cleared).
    tk.mockRejectedValueOnce(new RangeError('different failure'));
    mdl.mockRejectedValueOnce(new RangeError('different failure'));
    await expect(provider.warmup()).rejects.toThrow(/different failure/);
  });

  it('a load that resolves after dispose() releases the model instead of publishing it', async () => {
    // WHY: the reranker readiness budget can expire while the model download is
    // still in flight. The provider is then disposed, and the load resolves
    // late. Publishing that model would leave the weights resident with no
    // owner to release them, so the late resolve must release it instead.
    const model = { dispose: vi.fn(async () => undefined) };
    const tokenizer = { some: 'tokenizer' };
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    tk.mockImplementation(() => gate.then(() => tokenizer) as never);
    mdl.mockImplementation(() => gate.then(() => model) as never);

    const provider = new TransformersRerankProvider();
    const warmup = provider.warmup();
    // Dispose while the load is still in flight.
    await provider.dispose();
    release();

    await expect(warmup).rejects.toThrow(/disposed during initialization/);
    // The late-resolved model was released, not kept resident.
    expect(model.dispose).toHaveBeenCalledTimes(1);
  });

  it('releases an acquired model when dispose() lands while the tokenizer is still pending', async () => {
    // WHY: the load completes only when BOTH the tokenizer and the model are
    // ready. If the model finishes downloading first and dispose() lands
    // while the tokenizer is still loading, the published model is still
    // null — so a dispose that only looks at the published model releases
    // nothing and the weights leak. The acquired model must be released even
    // though the load never completed.
    const model = { dispose: vi.fn(async () => undefined) };
    const tokenizer = { some: 'tokenizer' };
    let releaseTokenizer: () => void = () => {};
    const tokenizerGate = new Promise<void>((r) => { releaseTokenizer = r; });
    tk.mockImplementation(() => tokenizerGate.then(() => tokenizer) as never);
    mdl.mockResolvedValue(model as never);

    const provider = new TransformersRerankProvider();
    const warmup = provider.warmup();
    // Let the model resolve while the tokenizer stays pending.
    await new Promise((r) => setTimeout(r, 0));
    await provider.dispose();
    // The acquired model was released even though the load never completed.
    expect(model.dispose).toHaveBeenCalledTimes(1);
    releaseTokenizer();
    await expect(warmup).rejects.toThrow(/disposed during initialization/);
    // Releasing twice is a no-op: the ONNX session is torn down once.
    expect(model.dispose).toHaveBeenCalledTimes(1);
  });

  it('releases the model a failed attempt acquired, so a retry cannot leak it', async () => {
    // WHY: the tokenizer can fail after the model has resolved. The catch
    // cleared `loadPromise` but `acquiredModel` still pointed at that model,
    // and the next attempt overwrote it — so the failed attempt's model was
    // left resident with nothing pointing at it, and a dispose() that landed
    // while the retry was still pending released only the newer model.
    const modelA = { dispose: vi.fn(async () => undefined) };
    const modelB = { dispose: vi.fn(async () => undefined) };
    const tokenizer = { some: 'tokenizer' };

    // Attempt 1: the model resolves, the tokenizer fails.
    tk.mockRejectedValueOnce(new Error('tokenizer boom'));
    mdl.mockResolvedValueOnce(modelA as never);
    const provider = new TransformersRerankProvider();
    await expect(provider.warmup()).rejects.toThrow(/tokenizer boom/);

    // Attempt 2: the model resolves, the tokenizer never settles.
    let releaseTokenizer = () => {};
    const tokenizerGate = new Promise<void>((r) => { releaseTokenizer = r; });
    tk.mockImplementation(() => tokenizerGate.then(() => tokenizer) as never);
    mdl.mockResolvedValueOnce(modelB as never);
    const warmup = provider.warmup();
    await new Promise((r) => setTimeout(r, 0));

    // The first attempt's model was released when that attempt failed.
    expect(modelA.dispose).toHaveBeenCalledTimes(1);
    // The retry's model is still held — it is the one dispose() must release.
    expect(modelB.dispose).not.toHaveBeenCalled();

    await provider.dispose();
    expect(modelB.dispose).toHaveBeenCalledTimes(1);
    // Releasing the retry's model must not release the failed attempt's again.
    expect(modelA.dispose).toHaveBeenCalledTimes(1);

    releaseTokenizer();
    await expect(warmup).rejects.toThrow(/disposed during initialization/);
  });
  it('releases a model that resolves after its attempt already failed', async () => {
    // WHY: the tokenizer can fail before the model download finishes. The catch
    // then ran while the attempt's model was still null, so nothing was
    // released; the late model stored itself in `acquiredModel`, and a later
    // successful attempt cleared that reference — leaving the failed attempt's
    // model resident for the life of the process with no owner to release it.
    const modelA = { dispose: vi.fn(async () => undefined) };
    let releaseModel = () => {};
    const modelGate = new Promise<void>((r) => { releaseModel = r; });
    tk.mockRejectedValueOnce(new Error('tokenizer boom'));
    mdl.mockImplementation(() => modelGate.then(() => modelA) as never);

    const provider = new TransformersRerankProvider();
    await expect(provider.warmup()).rejects.toThrow(/tokenizer boom/);

    // The model download finishes only now — the attempt is already over.
    releaseModel();
    await new Promise((r) => setTimeout(r, 10));

    // Nobody else owned the late model, so its own callback released it.
    expect(modelA.dispose).toHaveBeenCalledTimes(1);
  });
});
