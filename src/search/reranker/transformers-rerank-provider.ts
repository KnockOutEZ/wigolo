import { rerankCacheDir, RERANK_MODEL_ID } from '../../providers/rerank-cache.js';
import {
  AutoTokenizer,
  AutoModelForSequenceClassification,
  env,
} from '@huggingface/transformers';
import type {
  RerankProvider,
  RerankCandidate,
  RerankResult,
} from '../../providers/rerank-provider.js';
import { createLogger } from '../../logger.js';
import { getConfig } from '../../config.js';
import { withDownloadLimit } from '../../fetch/body-flow.js';
import { markNativeSessionCreated } from '../../util/native-exit.js';

const log = createLogger('reranker');

// Cross-encoder reranker via Transformers.js.
//
// The high-level `pipeline('text-classification', ...)` API does not pass
// `text_pair`, so it can't drive a cross-encoder properly. We therefore
// load the tokenizer + sequence-classification model directly: feed
// (query, document) pairs to the tokenizer and read raw logits from the
// model. ms-marco-MiniLM-L-6-v2 is a single-output regressor (num_labels=1)
// where higher logit = more relevant, so the logit is used as the rerank
// score with no further transform.
type Tokenizer = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
type Model = Awaited<ReturnType<typeof AutoModelForSequenceClassification.from_pretrained>>;

// Pairs per model forward pass. Peak memory grows with this (measured on a
// 977-passage page: 8 -> 0.63 GB, 32 -> 0.95 GB, all at once -> killed past
// 3.8 GB) while throughput stays flat, so the batch is kept small.
export const RERANK_BATCH_SIZE = 8;

interface LogitsTensor {
  data: ArrayLike<number>;
  dims: number[];
}

// Recognize the noisy huggingface fetch failure signature and replace it
// with an actionable instruction. Transformers.js parses a config that
// failed to download, then dereferences `tokenizer_class` on undefined.
function wrapLoadError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  const looksLikeMissingModel =
    /tokenizer_class|tokenizer_config|preprocessor_config|fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ENETUNREACH/i.test(
      message,
    );
  if (looksLikeMissingModel) {
    return new Error(
      `Reranker model not downloaded — run \`wigolo warmup\` (cause: ${message})`,
    );
  }
  return new Error(`Failed to load reranker model: ${message}`);
}

export class TransformersRerankProvider implements RerankProvider {
  private tokenizer: Tokenizer | null = null;
  private model: Model | null = null;
  private loadPromise: Promise<{ tokenizer: Tokenizer; model: Model }> | null = null;
  readonly modelId: string;
  /** Token cap per (query, document) pair, from `rerankerMaxLength`. */
  private readonly maxLength: number;
  /** Load only from the local cache: a missing file fails instead of downloading. */
  private readonly localOnly: boolean;

  constructor(opts: { localOnly?: boolean } = {}) {
    this.modelId = RERANK_MODEL_ID;
    this.localOnly = opts.localOnly === true;
    // A fractional value from settings would make the tokenizer throw.
    this.maxLength = Math.floor(Number(getConfig().rerankerMaxLength));
  }

  async warmup(): Promise<void> {
    await this.load();
  }

  private load(): Promise<{ tokenizer: Tokenizer; model: Model }> {
    if (this.tokenizer && this.model) {
      return Promise.resolve({ tokenizer: this.tokenizer, model: this.model });
    }
    if (this.loadPromise) return this.loadPromise;

    log.info('Loading rerank model', { modelId: this.modelId });
    const cacheDir = rerankCacheDir(getConfig().dataDir);
    // Direct the library at a writable cache under the wigolo data dir so
    // models don't end up in a user home cache the daemon can't manage.
    env.cacheDir = cacheDir;

    this.loadPromise = withDownloadLimit(() => Promise.all([
      AutoTokenizer.from_pretrained(this.modelId, { local_files_only: this.localOnly }),
      // The session exists once the model resolves, even if the tokenizer fails.
      AutoModelForSequenceClassification.from_pretrained(this.modelId, { local_files_only: this.localOnly }).then((model) => {
        markNativeSessionCreated();
        return model;
      }),
    ]))
      .then(([tokenizer, model]) => {
        this.tokenizer = tokenizer;
        this.model = model;
        return { tokenizer, model };
      })
      .catch((err: unknown) => {
        this.loadPromise = null;
        throw wrapLoadError(err);
      });

    return this.loadPromise;
  }

  async rerank(
    query: string,
    candidates: RerankCandidate[],
    topK = candidates.length,
  ): Promise<RerankResult[]> {
    if (candidates.length === 0) return [];

    const { tokenizer, model } = await this.load();

    // Each pair is scored independently, so slicing the forward pass does not
    // change any score; it caps model memory at one batch instead of the
    // whole candidate list (a long page yields 1,000+ passages).
    const scored: RerankResult[] = [];
    for (let start = 0; start < candidates.length; start += RERANK_BATCH_SIZE) {
      const batch = candidates.slice(start, start + RERANK_BATCH_SIZE);
      const scores = await this.scoreBatch(tokenizer, model, query, batch.map((c) => c.text));
      batch.forEach((c, i) => scored.push({ id: c.id, score: scores[i] }));
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  private async scoreBatch(
    tokenizer: Tokenizer,
    model: Model,
    query: string,
    docs: string[],
  ): Promise<number[]> {
    const queries = docs.map(() => query);

    // Without `max_length` the tokenizer pads to the longest pair and truncates
    // at the model's own limit (512). With `max_length` it pads every pair to
    // that length, so the cap is applied only when the longest pair exceeds it.
    const base = { text_pair: docs, padding: true, truncation: true };
    let inputs = tokenizer(queries, base);
    const longest = Number(inputs?.input_ids?.dims?.[1]);
    if (this.maxLength > 0 && longest > this.maxLength) {
      inputs = tokenizer(queries, { ...base, max_length: this.maxLength });
    }

    const outputs = (await model(inputs)) as { logits: LogitsTensor };
    const logits = outputs.logits;
    // logits shape is [batch, 1] for single-label regression rerankers.
    // For multi-label heads (rare for rerankers) we still take the first
    // value as the relevance score.
    const stride = logits.dims.length >= 2 ? logits.dims[1] : 1;
    const data = logits.data;
    return docs.map((_, i) => Number(data[i * stride]));
  }

  // Release the underlying ONNX session before process exit. Without this,
  // the runtime's worker threads race during C++ destructor teardown and
  // surface as `mutex lock failed: Invalid argument` on macOS.
  async dispose(): Promise<void> {
    const model = this.model;
    this.model = null;
    this.tokenizer = null;
    this.loadPromise = null;
    if (!model) return;
    try {
      const m = model as unknown as { dispose?: () => Promise<unknown> };
      if (typeof m.dispose === 'function') await m.dispose();
    } catch (err) {
      log.debug('reranker dispose failed', { error: err instanceof Error ? err.message : String(err) });
    }
  }
}
