import type { SearchInput, SearchOutput } from '../types.js';

export const MAX_READ = 3;

const INCLUDE_CONTENT_DEPRECATED =
  `include_content is deprecated and will be removed in the next release; use read: N (0-${MAX_READ}) to read the top N result pages`;

// A call that still sends include_content is told, in the response, to move.
export function noteIncludeContentDeprecated(input: SearchInput, output: SearchOutput): void {
  if (input.include_content === undefined) return;
  if (output.notice?.includes(INCLUDE_CONTENT_DEPRECATED)) return;
  output.notice = output.notice ? `${output.notice}; ${INCLUDE_CONTENT_DEPRECATED}` : INCLUDE_CONTENT_DEPRECATED;
}

export interface PageReadPlan {
  read: boolean;
  /** Most result pages to read; undefined reads every candidate. */
  limit?: number;
  /** read: N asks for the top N pages only: a failed page is not replaced by a lower one. */
  exact: boolean;
}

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
