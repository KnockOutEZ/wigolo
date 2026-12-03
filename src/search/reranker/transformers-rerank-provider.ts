import { join } from 'node:path';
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
  /**
   * A model whose download finished while the tokenizer load was still
   * pending. The load only completes when BOTH are ready, so without this the
   * weights would sit resident with nobody able to release them.
   */
  private acquiredModel: Model | null = null;
  /** Models already released, so a second release is a no-op. */
  private released = new WeakSet<object>();
  private loadPromise: Promise<{ tokenizer: Tokenizer; model: Model }> | null = null;
  /** Bumped by `dispose()`; a load that resolves late must not store weights. */
  private loadGeneration = 0;
  /** Generation of the in-flight load in `loadPromise`. */
  private loadPromiseGeneration = -1;
  readonly modelId: string;
  /** Token cap per (query, document) pair, from `rerankerMaxLength`. */
  private readonly maxLength: number;

  constructor() {
    this.modelId = 'Xenova/ms-marco-MiniLM-L-6-v2';
    // A fractional value from settings would make the tokenizer throw.
    this.maxLength = Math.floor(Number(getConfig().rerankerMaxLength));
  }

  async warmup(): Promise<void> {
    await this.load();
  }

  /**
   * Release the ONNX session behind a loaded model. Best-effort: a failed
   * release is logged and never thrown.
   */
  private async releaseModel(model: Model | null): Promise<void> {
    if (!model) return;
    // Releasing twice is a no-op: the stale-load path and dispose() can both
    // reach the same model, and the ONNX session must be torn down once.
    if (this.released.has(model as object)) return;
    this.released.add(model as object);
    try {
      const m = model as unknown as { dispose?: () => Promise<unknown> };
      if (typeof m.dispose === 'function') await m.dispose();
    } catch (err) {
      log.debug('reranker dispose failed', { error: err instanceof Error ? err.message : String(err) });
    }
  }

  private load(): Promise<{ tokenizer: Tokenizer; model: Model }> {
    if (this.tokenizer && this.model) {
      return Promise.resolve({ tokenizer: this.tokenizer, model: this.model });
    }
    if (this.loadPromise) return this.loadPromise;

    log.info('Loading rerank model', { modelId: this.modelId });
    const cacheDir = join(getConfig().dataDir, 'transformers');
    // Direct the library at a writable cache under the wigolo data dir so
    // models don't end up in a user home cache the daemon can't manage.
    env.cacheDir = cacheDir;

    const generation = this.loadGeneration;
    // The model THIS attempt acquired. Tracked per attempt so a failed attempt
    // can release exactly what it acquired: `acquiredModel` alone is not enough,
    // because a retry overwrites it and the failed attempt's model would be
    // left resident with no owner to release it.
    let attemptModel: Model | null = null;
    // Set once this attempt has failed. A model still downloading at that
    // moment has no owner left to release it — the catch below has already
    // run and never saw it — so its own callback has to release it.
    let attemptFailed = false;
    // Both downloads stay inside the limited context: the download cap has to
    // apply to the model fetch too, so the fetch cannot start before the limit.
    this.loadPromise = withDownloadLimit(() => {
      // The two halves are tracked separately: the model can finish downloading
      // while the tokenizer is still loading, and a dispose in that window must
      // release the model even though the load never completes.
      const modelPromise = AutoModelForSequenceClassification.from_pretrained(this.modelId).then(async (model) => {
        if (attemptFailed) {
          // This attempt already failed, so the catch below has run and never
          // saw this model. Nothing else points at it either — release it
          // here or it stays resident for the life of the process.
          await this.releaseModel(model);
          throw new Error('load attempt failed before its model resolved');
        }
        if (generation !== this.loadGeneration) {
          // A dispose landed while the model was downloading. Nobody else will
          // release it, so do it here.
          await this.releaseModel(model);
          throw new Error('reranker disposed during initialization');
        }
        attemptModel = model;
        this.acquiredModel = model;
        return model;
      });
      return Promise.all([AutoTokenizer.from_pretrained(this.modelId), modelPromise]);
    })
      .then(async ([tokenizer, model]) => {
        if (generation !== this.loadGeneration) {
          // A dispose landed while this load was in flight — the readiness
          // timeout, most often. Publishing the model now would leave the
          // weights resident with no owner to release them, so release them
          // here instead and report the load as abandoned.
          await this.releaseModel(model);
          throw new Error('reranker disposed during initialization');
        }
        this.tokenizer = tokenizer;
        this.model = model;
        this.acquiredModel = null;
        return { tokenizer, model };
      })
      .catch(async (err: unknown) => {
        // This attempt has failed. A model that is still downloading now has
        // no owner: the catch below never saw it, and the attempt is over.
        // Flag it so the model's own callback releases it when it resolves.
        attemptFailed = true;
        // Release what THIS attempt acquired. A tokenizer failure after the
        // model resolved would otherwise leak the weights: the catch clears
        // `loadPromise`, the retry overwrites `acquiredModel`, and the failed
        // attempt's model is then resident with nothing left pointing at it.
        if (attemptModel) {
          await this.releaseModel(attemptModel);
          // Only clear the shared reference if it still points at this
          // attempt's model — a newer attempt may have replaced it already.
          if (this.acquiredModel === attemptModel) this.acquiredModel = null;
        }
        // Only clear the promise this load owns: a newer load may have
        // replaced it while this one was in flight.
        if (this.loadPromiseGeneration === generation) {
          this.loadPromise = null;
          this.loadPromiseGeneration = -1;
        }
        throw wrapLoadError(err);
      });

    this.loadPromiseGeneration = generation;
    return this.loadPromise;
  }

  async rerank(
    query: string,
    candidates: RerankCandidate[],
    topK = candidates.length,
  ): Promise<RerankResult[]> {
    if (candidates.length === 0) return [];

    const { tokenizer, model } = await this.load();

    // Build batch: query repeated against each document.
    const queries = candidates.map(() => query);
    const docs = candidates.map((c) => c.text);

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

    const scored: RerankResult[] = candidates.map((c, i) => ({
      id: c.id,
      score: Number(data[i * stride]),
    }));

    return scored.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  // Release the underlying ONNX session before process exit. Without this,
  // the runtime's worker threads race during C++ destructor teardown and
  // surface as `mutex lock failed: Invalid argument` on macOS.
  async dispose(): Promise<void> {
    // Bump the generation first: a load that is still in flight must not
    // publish its model after this release.
    this.loadGeneration += 1;
    // Release the published model, or the one whose download finished while
    // the tokenizer was still pending — the load never completed in that
    // case, so `this.model` is still null and the weights would leak.
    const model = this.model ?? this.acquiredModel;
    this.model = null;
    this.acquiredModel = null;
    this.tokenizer = null;
    this.loadPromise = null;
    this.loadPromiseGeneration = -1;
    await this.releaseModel(model);
  }
}
