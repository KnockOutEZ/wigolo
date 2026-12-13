import type { SmartRouter } from '../fetch/router.js';
import type { SearchInput, SearchResultItem } from '../types.js';
import { copyScript, finalResults } from './bing-script.js';
import { fetchContentForResults, type FetchContentContext } from './content-fetch.js';
import { canonicalResultUrl } from './dedup.js';
import { hasObjective, objectiveOrder } from './objective.js';
import { hasReadOutcome, pageReadPlan, withoutReadOutcome } from './page-read.js';

// With an objective, read: N shows the top N displayed results after objective
// ordering as the pages read. Undefined when the call has no objective or no
// exact read count: those calls keep the keyword-order reads.
export function readsFollowObjective(input: SearchInput): boolean {
  const plan = pageReadPlan(input);
  return plan.exact && plan.limit > 0 && hasObjective(input.objective);
}

export function objectiveReadTargets(input: SearchInput, items: SearchResultItem[]): Set<SearchResultItem> | undefined {
  if (!readsFollowObjective(input)) return undefined;
  const top = objectiveOrder(finalResults(input.query, items), input.objective as string);
  return new Set(top.slice(0, pageReadPlan(input).limit));
}

const textLength = (r: SearchResultItem) => r.markdown_content?.length ?? 0;

// Runs after the keyword-order reads and after the search row is written, on
// copies, so it changes only this response. Pages already read keep their
// outcome; objective targets left unread (or cut by the total character budget
// under keyword order) are read now within the budget the kept pages leave.
// Results outside the targets lose their page text: read: N returns N reads.
// Returns the input array unchanged when the targets are exactly the pages read.
export async function readObjectiveTargets(
  input: SearchInput,
  items: SearchResultItem[],
  router: SmartRouter | undefined,
  fetchCtx: FetchContentContext,
): Promise<{ items: SearchResultItem[]; read: number }> {
  const targets = objectiveReadTargets(input, items);
  if (!targets || !router) return { items, read: 0 };
  const readBefore = items.filter(hasReadOutcome);
  if (readBefore.length === targets.size && readBefore.every(r => targets.has(r))) return { items, read: 0 };

  const pending: SearchResultItem[] = [];
  let kept = 0;
  const out = items.map((r) => {
    if (!targets.has(r)) return hasReadOutcome(r) ? withoutReadOutcome(r) : r;
    if (hasReadOutcome(r) && !(r.content_truncated && !r.fetch_failed)) {
      kept += textLength(r);
      return copyScript({ ...r }, r);
    }
    const unread = withoutReadOutcome(r);
    pending.push(unread);
    return unread;
  });
  const ordered = objectiveOrder(pending, input.objective as string);
  if (ordered.length) {
    await fetchContentForResults(ordered, router, {
      ...fetchCtx,
      maxTotalChars: Math.max(0, fetchCtx.maxTotalChars - kept),
      maxFetches: ordered.length,
      candidateCount: ordered.length,
    });
  }
  return { items: out, read: ordered.length };
}

// Response copies of read pages, keyed like the hybrid merge, so a merged
// reply can find text a backend read before evidence stripped it.
export function recordPageReads(reads: Map<string, SearchResultItem> | undefined, items: SearchResultItem[]): void {
  if (!reads) return;
  for (const r of items) {
    if (hasReadOutcome(r)) reads.set(canonicalResultUrl(r.url).key, { ...r });
  }
}

// Gives a merged row the read outcome a backend recorded for its page.
export function restorePageReads(reads: Map<string, SearchResultItem>, items: SearchResultItem[]): SearchResultItem[] {
  return items.map((r) => {
    if (hasReadOutcome(r)) return r;
    const read = reads.get(canonicalResultUrl(r.url).key);
    if (!read) return r;
    const { markdown_content, fetch_failed, content_truncated, content_from_snippet } = read;
    return copyScript({
      ...r,
      ...(markdown_content !== undefined && { markdown_content }),
      ...(fetch_failed !== undefined && { fetch_failed }),
      ...(content_truncated !== undefined && { content_truncated }),
      ...(content_from_snippet !== undefined && { content_from_snippet }),
    }, r);
  });
}
