import { copyScript } from './bing-script.js';
import type { SearchInput, SearchOutput, SearchResultItem } from '../types.js';

export const MAX_READ = 3;

const INCLUDE_CONTENT_DEPRECATED =
  `include_content is deprecated and will be removed in the next release; use read: N (0-${MAX_READ}) to read the top N result pages`;

// A call that still sends include_content is told, in the response, to move.
export function noteIncludeContentDeprecated(input: SearchInput, output: SearchOutput): void {
  if (input.include_content === undefined) return;
  if (output.notice?.includes(INCLUDE_CONTENT_DEPRECATED)) return;
  output.notice = output.notice ? `${output.notice}; ${INCLUDE_CONTENT_DEPRECATED}` : INCLUDE_CONTENT_DEPRECATED;
}

export type PageReadPlan =
  /** read: N asks for the top N pages only: a failed page is not replaced by a lower one. */
  | { read: boolean; limit: number; exact: true }
  /** An implied read; limit is the most pages to read, undefined reads every candidate. */
  | { read: boolean; limit?: number; exact: false };

// The refusal message for a `read` value outside 0..MAX_READ, or undefined.
// null means unset: many clients send it for an option they leave out.
export function readRefusal(input: SearchInput): string | undefined {
  const n = input.read;
  if (n === undefined || n === null) return undefined;
  if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_READ) return undefined;
  const shown = typeof n === 'number' || typeof n === 'string' ? String(n).slice(0, 40) : typeof n;
  return `read must be a whole number from 0 to ${MAX_READ}; got ${shown}`;
}

// Which result pages a search call reads. `read: N` decides; the deprecated
// include_content maps true to read: MAX_READ and false to read: 0. Otherwise
// pages are read for an answer format (the answer is written from page text),
// include_full_markdown: true (it asks for the bodies) and deep depth (it
// promises the most enrichment), capped by max_fetches. A default search reads
// none.
export function pageReadPlan(input: SearchInput): PageReadPlan {
  const n =
    input.read ??
    (input.include_content === undefined ? undefined : input.include_content ? MAX_READ : 0);
  if (n !== undefined) return { read: n > 0, limit: n, exact: true };
  const implied =
    input.format === 'answer' ||
    input.format === 'stream_answer' ||
    input.include_full_markdown === true ||
    input.search_depth === 'deep';
  return { read: implied, limit: input.max_fetches, exact: false };
}

// content_from_snippet only ever comes with fetch_failed. content_truncated can
// come alone: a page the total character budget left no room for.
export function hasReadOutcome(r: SearchResultItem): boolean {
  return r.markdown_content !== undefined || r.fetch_failed !== undefined || r.content_truncated !== undefined;
}

// A reply merged from two backends that each read their own top N pages keeps
// the read outcomes of the first N merged results that carry one: read: N
// returns N reads. The merge can rank a page neither backend read (a URL both
// return, below N in each list) into the top N; it stays unread and unmarked,
// and the outcomes below it are kept rather than dropped.
// An implied read sets no count, so its merged text is left as read.
export function capMergedPageReads(input: SearchInput, results: SearchResultItem[]): SearchResultItem[] {
  const plan = pageReadPlan(input);
  if (!plan.exact) return results;
  let kept = 0;
  return results.map((r) => {
    if (!hasReadOutcome(r)) return r;
    if (kept < plan.limit) {
      kept++;
      return r;
    }
    return withoutReadOutcome(r);
  });
}

export function withoutReadOutcome(r: SearchResultItem): SearchResultItem {
  const { markdown_content, fetch_failed, content_truncated, content_from_snippet, ...rest } = r;
  return copyScript(rest, r);
}
