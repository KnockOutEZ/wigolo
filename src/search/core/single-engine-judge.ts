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
//
// The model alone is not enough: forum threads, issues and community pages
// that paraphrase a question ("Is it just me?" for a loud fan after an update)
// score as low as shopping pages. So a page is removed only when it is also
// shaped like a store, listing or ad page; every other page stays.
import { existsSync } from 'node:fs';
import type { RawSearchResult } from '../../types.js';
import { getConfig } from '../../config.js';
import { createLogger } from '../../logger.js';
import { STOPWORDS } from './lexical-alignment.js';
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

// A page is removed only below this logit. Measured with the shipped model:
// shopping pages and generic-word decoys in the replay fixtures score -2.08 or
// lower (one shopping page that names the subject scores -1.44), while docs,
// download and tutorial pages with generic snippets score -1.33 or higher.
// The cut sits halfway between those two bands.
export const REJECT_LOGIT = -1.7;

// The model reads English. Words that mark a query as written in another
// language skip the check, so such a search ranks as it does without a model.
// Name particles ("de la", "van der") and words that also occur in English
// queries ("Los Angeles", "Lake Como", "per", "sin") are left out.
const NON_ENGLISH_WORDS: ReadonlySet<string> = new Set([
  'para', 'por', 'cómo', 'qué', 'una', 'sur', 'pour', 'avec', 'dans', 'une', 'quel', 'quelle',
  'wie', 'ich', 'und', 'mit', 'für', 'unter', 'nicht', 'ist', 'ein', 'eine', 'oder', 'auf',
  'não', 'uma', 'della', 'hoe', 'het', 'een', 'voor', 'niet',
]);
const LATIN_TEXT = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]*$/u;

let unavailable = false;

/** Clears the process-wide record of a failed model load. */
export function _resetSingleEngineJudgeForTest(): void {
  unavailable = false;
}

export function looksEnglish(query: string): boolean {
  if (!LATIN_TEXT.test(query)) return false;
  return !query.toLowerCase().split(/[\s,;:!?¿¡()]+/u).some((w) => NON_ENGLISH_WORDS.has(w));
}

function contentTokens(query: string): Set<string> {
  const tokens = new Set<string>();
  for (const word of query.toLowerCase().normalize('NFKC').split(/\s+/u)) {
    const joined = word.replace(/[^\p{L}\p{N}]+/gu, '');
    for (const t of [joined, ...word.split(/[^\p{L}\p{N}]+/u)]) {
      if (t.length >= 3 && !STOPWORDS.has(t)) tokens.add(t);
    }
  }
  return tokens;
}

// A host named after a query word (requests.readthedocs.io for a requests
// question, nodejs.org, python.org) is the subject's own site, never a page
// that shares only generic words.
function hostCarries(url: string, tokens: Set<string>): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const labels = host.split('.').slice(0, -1);
  return labels.some((label) => tokens.has(label) || label.split('-').some((part) => tokens.has(part)));
}

const COMMERCIAL_SEGMENTS: ReadonlySet<string> = new Set([
  'dp', 'itm', 'product', 'products', 'shop', 'store', 'buy', 'cart', 'checkout', 'sch', 'listing',
  'listings', 'marketplace', 'offers', 'deals', 'sale', 'jobs', 'rentals',
]);
const COMMERCIAL_HOST_LABELS: ReadonlySet<string> = new Set([
  'shop', 'store', 'deals', 'offers', 'outlet', 'rentals', 'homes', 'hotels', 'flights', 'tours', 'jobs', 'tickets', 'booking',
]);
const COMMERCIAL_TEXT = new RegExp([
  String.raw`[$€£¥₹]\s?\d`,
  String.raw`\d+(?:[.,]\d+)?\s?(?:usd|eur|gbp)\b`,
  String.raw`\d+\s?%\s?off\b`,
  String.raw`\b(?:buy|shop|shopping|sale|deals?|discounts?|coupons?|cheap|free shipping|add to cart|in stock|for sale|rentals?|book now|order now|apply now)\b`,
].join('|'), 'iu');

/**
 * Whether a page is shaped like a store, listing or ad page: a product, cart,
 * search or listing URL, a shop-named host, or a price or sales wording in its
 * title or snippet. Forums, issue trackers, docs and articles carry none of these.
 */
export function commercialSignal(page: Pick<RawSearchResult, 'url' | 'title' | 'snippet'>): boolean {
  if (COMMERCIAL_TEXT.test(`${page.title}\n${page.snippet}`)) return true;
  let url: URL;
  try {
    url = new URL(page.url);
  } catch {
    return false;
  }
  const labels = url.hostname.toLowerCase().split('.').slice(0, -1);
  if (labels.some((label) => label.split('-').some((part) => COMMERCIAL_HOST_LABELS.has(part)))) return true;
  const segments = url.pathname.toLowerCase().split('/').filter(Boolean);
  if (segments[0] === 's' && url.searchParams.has('k')) return true;
  return segments.some((seg, i) =>
    COMMERCIAL_SEGMENTS.has(seg) ||
    seg.includes('for-sale') ||
    (seg === 'gp' && segments[i + 1] === 'product') ||
    (seg === 'p' && /^\d+$/u.test(segments[i + 1] ?? '')));
}

/**
 * True when the local reranker can run without a download: it is the configured
 * reranker, every file its loader reads is on disk, and no earlier load in this
 * process failed. The cache module is imported here, not at load, so a search
 * that never asks keeps away from model files.
 */
export async function rerankerReady(): Promise<boolean> {
  const config = getConfig();
  if (unavailable || config.reranker !== 'onnx') return false;
  const { rerankModelFiles } = await import('../../providers/rerank-cache.js');
  return rerankModelFiles(config.dataDir).every((file) => existsSync(file));
}

/** Whether a pool's query qualifies: one English query. Array callers supply their own phrasings. */
export function judgeableQuery(queries: string[]): boolean {
  return queries.length === 1 && looksEnglish(queries[0]);
}

function providerRerank(): RerankFn {
  return async (query, candidates) => {
    const { getRerankProvider } = await import('../../providers/rerank-provider.js');
    const provider = await getRerankProvider({ localOnly: true });
    const scored = await provider.rerank(query, candidates, candidates.length);
    return new Map(scored.map((s) => [s.id, s.score]));
  };
}

/**
 * Drops store and listing pages ({@link commercialSignal}) the cross-encoder
 * scores below {@link REJECT_LOGIT}, provided it scores some page in the same
 * window as clearly relevant. A page without a commercial signal, or whose host
 * carries a query word, is never dropped. Order and scores of the kept pages are
 * unchanged; pages past the ranking window are left to the score floor. A model
 * failure returns the pool as it came in and turns the check off for the process.
 */
export async function dropRejectedPages(
  results: RawSearchResult[],
  query: string,
  opts: { maxResults?: number; rerank?: RerankFn } = {},
): Promise<RawSearchResult[]> {
  if (results.length <= 1 || !query.trim()) return results;
  const size = Math.min(results.length, Math.max(opts.maxResults ?? 0, RERANK_WINDOW));
  const window = results.slice(0, size);
  const candidates = window.map((r, i) => ({ id: String(i), text: rerankInputText(r.title, r.snippet, r.url) }));
  let scores: Map<string, number>;
  try {
    scores = await (opts.rerank ?? providerRerank())(query, candidates);
  } catch (err) {
    unavailable = true;
    log.debug('single-engine relevance check failed, keeping the pool', { error: String(err) });
    return results;
  }
  const logits = window.map((_, i) => scores.get(String(i)));
  if (!logits.some((s) => typeof s === 'number' && s > CONFIDENT_LOGIT)) return results;
  const tokens = contentTokens(query);
  return results.filter((r, i) => {
    if (i >= size) return true;
    const s = logits[i];
    return typeof s !== 'number' || s >= REJECT_LOGIT || !commercialSignal(r) || hostCarries(r.url, tokens);
  });
}
