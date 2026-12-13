// Relevance check for pools that only one search engine answered.
//
// Default ranking is model-free: with several engines, agreement between them
// separates answers from pages that merely repeat a few of the question's
// words. With one engine there is no agreement to read, and the neutral fold
// keeps every page above the score floor, so shopping pages that share generic
// words ("Cloud storage deals" for a question about encrypted backups) take
// slots from the page that names the question's subject. Word-level rules
// could not tell those apart (capitalized task phrases, partial names), so
// this asks the local cross-encoder instead, and only for these pools.
import { existsSync } from 'node:fs';
import type { RawSearchResult } from '../../types.js';
import { getConfig } from '../../config.js';
import { createLogger } from '../../logger.js';
import {
  rerankInputText,
  RERANK_RELEVANCE_THRESHOLD,
  RERANK_TIER_MARGIN,
  RERANK_WINDOW,
  type RerankFn,
} from './rerank-fold.js';

const log = createLogger('search');

// The same bar the fold uses for its confidently-relevant tier: the model must
// back at least one page before its rejections are trusted.
const CONFIDENT_LOGIT = RERANK_RELEVANCE_THRESHOLD + RERANK_TIER_MARGIN;

/**
 * True when the local reranker can run without a download: it is the configured
 * reranker and warmup has put its weights on disk. The cache module is imported
 * here, not at load, so a search that never asks keeps away from model files.
 */
export async function rerankerReady(): Promise<boolean> {
  const config = getConfig();
  if (config.reranker !== 'onnx') return false;
  const { rerankModelFile } = await import('../../providers/rerank-cache.js');
  return existsSync(rerankModelFile(config.dataDir));
}

function providerRerank(): RerankFn {
  return async (query, candidates) => {
    const { getRerankProvider } = await import('../../providers/rerank-provider.js');
    const provider = await getRerankProvider();
    const scored = await provider.rerank(query, candidates, candidates.length);
    return new Map(scored.map((s) => [s.id, s.score]));
  };
}

/**
 * Drops pages the cross-encoder scores below its decision boundary, provided it
 * scores some page in the same window as clearly relevant. Order and scores of
 * the kept pages are unchanged; pages past the ranking window are left to the
 * score floor. Any model failure returns the pool as it came in.
 */
export async function dropRejectedPages(
  results: RawSearchResult[],
  queries: string[],
  opts: { maxResults?: number; rerank?: RerankFn } = {},
): Promise<RawSearchResult[]> {
  if (results.length <= 1 || queries.length === 0) return results;
  const size = Math.min(results.length, Math.max(opts.maxResults ?? 0, RERANK_WINDOW));
  const window = results.slice(0, size);
  const candidates = window.map((r, i) => ({ id: String(i), text: rerankInputText(r.title, r.snippet, r.url) }));
  const rerank = opts.rerank ?? providerRerank();
  const logits = new Array<number>(size).fill(-Infinity);
  try {
    for (const query of queries) {
      const scores = await rerank(query, candidates);
      for (let i = 0; i < size; i++) {
        const s = scores.get(String(i));
        if (typeof s === 'number' && s > logits[i]) logits[i] = s;
      }
    }
  } catch (err) {
    log.debug('single-engine relevance check failed, keeping the pool', { error: String(err) });
    return results;
  }
  if (!(Math.max(...logits) > CONFIDENT_LOGIT)) return results;
  const rejected = (i: number) => Number.isFinite(logits[i]) && logits[i] < RERANK_RELEVANCE_THRESHOLD;
  return results.filter((_, i) => i >= size || !rejected(i));
}
