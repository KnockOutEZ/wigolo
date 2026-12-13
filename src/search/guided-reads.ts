import { getConfig } from '../config.js';
import type { SmartRouter } from '../fetch/router.js';
import { handleFetch } from '../tools/fetch.js';
import type { SearchInput, SearchResultItem } from '../types.js';
import { abortRejection, timeoutSignal } from '../util/abort.js';
import { readTargets } from './objective.js';
import { pageReadPlan } from './page-read.js';

function clearRead(item: SearchResultItem) {
  delete item.markdown_content;
  delete item.content_truncated;
  delete item.fetch_failed;
  delete item.content_from_snippet;
}

// Keyword reads are already persisted. Keep their outcomes on the exact result
// that produced them and spend the response budget in display order.
export async function readGuidedPages(
  input: SearchInput, results: SearchResultItem[], router: SmartRouter, start: number,
) {
  const plan = pageReadPlan(input);
  if (!plan.exact) return;
  const targets = readTargets(input, results, plan.limit);
  for (const item of results) if (!targets.includes(item)) clearRead(item);

  const config = getConfig();
  const deadline = start + config.searchTotalTimeoutMs;
  const timeout = input.search_depth === 'deep' ? config.searchFetchTimeoutDeepMs : config.searchFetchTimeoutBalancedMs;
  async function load(item: SearchResultItem) {
    const left = deadline - Date.now();
    if (left <= 0) {
      if (!item.content_truncated) item.fetch_failed = 'total_timeout';
      return;
    }
    const timer = timeoutSignal(Math.min(left, timeout), 'timeout');
    try {
      const result = await Promise.race([
        handleFetch({
          url: item.url,
          max_chars: input.content_max_chars ?? 30_000,
          max_content_chars: input.max_content_chars,
          force_refresh: input.force_refresh,
        }, router, timer.signal),
        abortRejection(timer.signal),
      ]);
      if (result.ok) {
        if (item.content_truncated && result.data.markdown.length <= (item.markdown_content?.length ?? 0)) return;
        clearRead(item);
        item.markdown_content = result.data.markdown;
      } else if (!item.content_truncated) item.fetch_failed = result.error;
    } catch (error) {
      if (!item.content_truncated) item.fetch_failed = timer.signal.aborted ? 'timeout' : String(error);
    } finally {
      timer.cancel();
    }
  }

  await Promise.all(targets.filter(item =>
    item.markdown_content === undefined && !item.content_truncated && !item.fetch_failed,
  ).map(load));
  let remaining = Math.max(0, input.max_total_chars ?? 50_000);
  for (const item of targets) {
    if (item.content_truncated && (item.markdown_content?.length ?? 0) < remaining) await load(item);
    if (item.markdown_content === undefined || item.content_from_snippet) continue;
    if (item.markdown_content.length > remaining || remaining === 0) {
      item.content_truncated = true;
      if (remaining) item.markdown_content = item.markdown_content.slice(0, remaining);
      else delete item.markdown_content;
    }
    remaining -= item.markdown_content?.length ?? 0;
  }
}
