import { cacheSearchResults } from '../cache/store.js';
import { getConfig } from '../config.js';
import type { SmartRouter } from '../fetch/router.js';
import { createLogger } from '../logger.js';
import type { SearchInput, SearchResultItem } from '../types.js';
import { MACHINE_FAILURE_CODES } from '../fetch/machine-failure.js';
import { SHUTDOWN_FLAG, TIMEOUT_FLAGS, fetchContentForResults, type FetchContentContext } from './content-fetch.js';
import { canonicalResultUrl } from './dedup.js';
import { readTargets } from './objective.js';
import { pageReadPlan } from './page-read.js';

const log = createLogger('search');
const DEFAULT_CONTENT_MAX_CHARS = 30000;
const DEFAULT_MAX_TOTAL_CHARS = 50000;

// Whether a cached row records a finished read of this page: its text (empty
// when the page loaded and the extractor found none), a body dropped by the
// char budget, or a failure of the page itself. A page the fetch router reports
// as blocked carries that error in fetch_failed, never empty text. A timeout
// belongs to the call that hit it, and a missing browser engine to this
// machine, not the page, and a read cut short by a server stop to neither, so
// in these cases the page counts as unread.
export function pageReadSettled(item: SearchResultItem): boolean {
  if (item.fetch_failed) {
    return (
      !TIMEOUT_FLAGS.has(item.fetch_failed) &&
      !MACHINE_FAILURE_CODES.has(item.fetch_failed) &&
      item.fetch_failed !== SHUTDOWN_FLAG
    );
  }
  return typeof item.markdown_content === 'string' || item.content_truncated === true;
}

// Resolves when `work` settles or the deadline passes, whichever is first.
async function raceDeadline(work: Promise<unknown>, deadline: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
  });
  try {
    await Promise.race([
      work.catch((err) => log.debug('browser prewarm failed', { error: String(err) })),
      expiry,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function readOptions(input: SearchInput, router: SmartRouter, start: number, pages: SearchResultItem[]): Promise<FetchContentContext> {
  const readPlan = pageReadPlan(input);
  const config = getConfig();
  const isDeep = input.search_depth === 'deep';
  const totalDeadline = start + config.searchTotalTimeoutMs;
  if (
    config.searchPrewarmBrowser &&
    typeof router.prewarmBrowser === 'function' &&
    Date.now() < totalDeadline
  ) {
    await raceDeadline(router.prewarmBrowser(), totalDeadline);
  }
  const candidateCount = Math.min(readPlan.limit ?? pages.length, pages.length);
  const renderNarrowSet =
    input.include_domains?.length && config.searchNarrowRenderMaxCandidates > 0
      ? { maxCandidates: config.searchNarrowRenderMaxCandidates }
      : undefined;
  return {
    contentMaxChars: input.content_max_chars ?? DEFAULT_CONTENT_MAX_CHARS,
    maxContentChars: input.max_content_chars,
    maxTotalChars: input.max_total_chars ?? DEFAULT_MAX_TOTAL_CHARS,
    fetchTimeoutMs: isDeep ? config.searchFetchTimeoutDeepMs : config.searchFetchTimeoutBalancedMs,
    stageBudgetMs: isDeep ? config.searchStageBudgetDeepMs : config.searchStageBudgetBalancedMs,
    totalDeadline,
    forceRefresh: input.force_refresh ?? false,
    maxFetches: readPlan.limit,
    candidateCount,
    narrowSetBudgetMs: config.searchNarrowSetBudgetMs || undefined,
    snippetFallback: true,
    ...(renderNarrowSet && { renderNarrowSet }),
  };
}

export interface ReadRow {
  key: string;
  items: SearchResultItem[];
  engines: string[];
  searchedAt?: string;
  fallback?: boolean;
}

// Only core rows need to distinguish a reordered read from a keyword prefix.
export function takeGuidedFlag(items: SearchResultItem[]): boolean {
  const first: (SearchResultItem & { _guidedRead?: boolean }) | undefined = items[0];
  if (!first?._guidedRead) return false;
  delete first._guidedRead;
  return true;
}

export function saveReadRow(row: ReadRow, guided = false): void {
  try {
    // The cache retains keyword order even when another order spent the text budget.
    const items = guided && !row.fallback ? row.items.map((item, i) => i ? item : { ...item, _guidedRead: true }) : row.items;
    cacheSearchResults(row.key, items, row.engines, row.searchedAt);
  } catch (err) {
    log.debug('search cache write failed', { error: String(err) });
  }
}

function clearRead(item: SearchResultItem) {
  delete item.markdown_content;
  delete item.content_truncated;
  delete item.fetch_failed;
  delete item.content_from_snippet;
}

export class GuidedReads {
  readonly rows: ReadRow[] = [];
  constructor(private readonly start: number) {}

  async read(input: SearchInput, results: SearchResultItem[], router: SmartRouter) {
    const plan = pageReadPlan(input);
    if (!plan.exact) return;
    const targets = readTargets(input, results, plan.limit);
    for (const item of results) if (!targets.includes(item)) clearRead(item);
    const missing = targets.filter(item => !pageReadSettled(item));
    for (const item of missing) clearRead(item);
    let options: FetchContentContext | undefined;
    const fetch = async (pages: SearchResultItem[]) => {
      if (!router || !pages.length) return;
      options ??= await readOptions(input, router, this.start, targets);
      await fetchContentForResults(pages, router, { ...options, maxTotalChars: Infinity });
    };
    // Budget cached and fresh bodies together in display order.
    await fetch(missing);
    let remaining = Math.max(0, input.max_total_chars ?? DEFAULT_MAX_TOTAL_CHARS);
    const updated = new Set(missing);
    for (const item of targets) {
      const text = item.markdown_content ?? '';
      if (item.content_truncated && text.length < remaining) {
        const retry = { ...item };
        clearRead(retry);
        await fetch([retry]);
        if (!retry.fetch_failed && (retry.markdown_content?.length ?? 0) > text.length) {
          clearRead(item);
          Object.assign(item, retry);
          updated.add(item);
        }
      }
      if (item.markdown_content === undefined || item.content_from_snippet) continue;
      if (item.markdown_content.length > remaining || remaining === 0) {
        item.content_truncated = true;
        if (remaining) item.markdown_content = item.markdown_content.slice(0, remaining);
        else delete item.markdown_content;
      }
      remaining -= item.markdown_content?.length ?? 0;
    }
    const byUrl = new Map(targets.map(page => [canonicalResultUrl(page.url).key, page]));
    for (const row of this.rows) {
      let changed = false;
      for (const item of row.items) {
        const page = byUrl.get(canonicalResultUrl(item.url).key);
        if (!page || page === item || !updated.has(page)) continue;
        clearRead(item);
        for (const key of ['markdown_content', 'content_truncated', 'fetch_failed', 'content_from_snippet'] as const) {
          if (page[key] !== undefined) Object.assign(item, { [key]: page[key] });
        }
        changed = true;
      }
      if (!row.searchedAt || changed) saveReadRow(row, true);
    }
  }
}
