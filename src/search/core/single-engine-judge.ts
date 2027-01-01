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
// score as low as shopping pages. So a page is removed only when it is a
// candidate: it shows commercial evidence, it is not a discussion or editorial
// page, and the query does not ask for listings or offers.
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

const RETAIL_PAGE_SEGMENTS: ReadonlySet<string> = new Set(['dp', 'itm', 'sch', 'cart', 'checkout']);
const PRODUCT_SEGMENTS: ReadonlySet<string> = new Set(['product', 'products', 'item', 'items', 'p', 'dp']);

/**
 * Whether a URL has a retail shape: a product page (`/dp/`, `/gp/product/`,
 * `/itm/`, `/product(s)/<slug>`, `/p/<digits>`), a retail search (`/s?k=`, `/sch/`),
 * a cart or checkout, or a product under `/shop/` or `/store/`.
 */
function retailUrl(url: URL): boolean {
  const segments = url.pathname.toLowerCase().split('/').filter(Boolean);
  if (segments[0] === 's' && url.searchParams.has('k')) return true;
  return segments.some((seg, i) => {
    const next = segments[i + 1];
    if (RETAIL_PAGE_SEGMENTS.has(seg)) return true;
    if (seg === 'gp') return next === 'product';
    if (seg === 'product' || seg === 'products') return next !== undefined;
    if (seg === 'p') return /^\d+$/u.test(next ?? '');
    if (seg === 'shop' || seg === 'store') {
      return next !== undefined && (PRODUCT_SEGMENTS.has(next) || /^\d{3,}$/u.test(next));
    }
    return false;
  });
}

const SHOP_HOST_LABELS: ReadonlySet<string> = new Set([
  'shop', 'store', 'stores', 'deals', 'offers', 'outlet', 'coupons', 'mall', 'buy',
  // Listing and booking hosts. Queries that ask for these skip the check (listingIntent).
  'hotels', 'hotel', 'tours', 'tour', 'jobs', 'job', 'rentals', 'rental', 'homes', 'realty', 'realestate',
  'tickets', 'booking', 'flights',
]);
// Publishers also file articles under /deals/ and /store/. Those paths alone do not identify a shop.
const SHOP_SEGMENTS: ReadonlySet<string> = new Set(['offers', 'sale', 'coupons', 'promo', 'shop']);
// Selling calls to action. A price alone, or a bare "buy" or "sale", is not
// evidence: forum threads quote prices and ask whether to buy.
const SELLING_TEXT = /\b(?:add to cart|buy now|shop now|free shipping|in stock|order now)\b|\b\d+\s?% off\b|\bfrom [$€£]\s?\d/iu;

const DISCUSSION_SEGMENTS: ReadonlySet<string> = new Set([
  'comments', 'threads', 'thread', 'topic', 'forum', 'forums', 'community', 'discussions', 'questions', 'answers',
  'issues', 'pull', 'blog', 'news', 'article', 'articles', 'review', 'reviews', 'wiki', 'docs',
  'go', 'careers-advice', 'advice', 'things-to-do', 'guide', 'guides', 'travel-guide', 'stories', 'magazine',
]);
const DISCUSSION_HOST_LABELS: ReadonlySet<string> = new Set([
  'forum', 'forums', 'community', 'support', 'help', 'docs', 'news', 'blog',
  'stackexchange', 'stackoverflow', 'superuser', 'quora',
]);

const LISTING_INTENT = new RegExp(String.raw`\b(?:jobs?|hiring|careers|rent|rentals?|apartments?|homes|houses|house for|real estate|for sale|flights|hotels|tickets|coupons?|deals?|buy|prices?|cheap|best price)\b`, 'iu');

/** Whether a query asks for listings or offers, whose answers are listing and shop pages. */
export function listingIntent(query: string): boolean {
  return LISTING_INTENT.test(query);
}

function hostLabels(url: URL): string[] {
  return url.hostname.toLowerCase().split('.').slice(0, -1).flatMap((label) => [label, ...label.split('-')]);
}

function discussionPage(url: URL): boolean {
  if (hostLabels(url).some((label) => DISCUSSION_HOST_LABELS.has(label))) return true;
  const segments = url.pathname.toLowerCase().replace(/_/gu, '-').split('/').filter(Boolean);
  if (url.hostname.toLowerCase().endsWith('reddit.com') && segments[0] === 'r') return true;
  return segments.some((seg, i) => DISCUSSION_SEGMENTS.has(seg) || (seg === 't' && segments[i + 1] !== undefined));
}

/**
 * Whether the check may remove a page: it shows commercial evidence (a retail
 * URL, a shop, listing or booking host, a shop path segment or selling text)
 * and is not a discussion or editorial page (forums, Q&A, issues, blogs, news, reviews, wikis, docs).
 */
export function removalCandidate(page: Pick<RawSearchResult, 'url' | 'title' | 'snippet'>): boolean {
  let url: URL;
  try {
    url = new URL(page.url);
  } catch {
    return false;
  }
  if (discussionPage(url)) return false;
  if (retailUrl(url)) return true;
  if (hostLabels(url).some((label) => SHOP_HOST_LABELS.has(label))) return true;
  if (url.pathname.toLowerCase().split('/').some((seg) => SHOP_SEGMENTS.has(seg))) return true;
  return SELLING_TEXT.test(`${page.title}\n${page.snippet}`);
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

/**
 * Whether a pool's query qualifies: one English query that does not ask for
 * listings or offers. Array callers supply their own phrasings.
 */
export function judgeableQuery(queries: string[]): boolean {
  return queries.length === 1 && looksEnglish(queries[0]) && !listingIntent(queries[0]);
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
 * Drops removal candidates ({@link removalCandidate}) the cross-encoder
 * scores below {@link REJECT_LOGIT}, provided it scores some page in the same
 * window as clearly relevant. A page that is not a candidate, or whose host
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
  if (!window.some((r) => removalCandidate(r))) return results;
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
    return typeof s !== 'number' || s >= REJECT_LOGIT || !removalCandidate(r) || hostCarries(r.url, tokens);
  });
}
