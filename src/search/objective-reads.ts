import type { SmartRouter } from '../fetch/router.js';
import type { SearchInput, SearchResultItem } from '../types.js';
import { copyScript, finalResults } from './bing-script.js';
import { fetchContentForResults, TIMEOUT_FLAGS, type FetchContentContext } from './content-fetch.js';
import { canonicalResultUrl } from './dedup.js';
import { hasObjective, objectiveOrder } from './objective.js';
import { hasReadOutcome, pageReadPlan, withoutReadOutcome } from './page-read.js';

/** One read per page for a search call, shared by every backend of a hybrid call. */
export type ObjectiveReadMemo = Map<string, Promise<SearchResultItem>>;

// With an objective, read: N shows the top N displayed results after objective
// ordering as the pages read. Calls without an objective or without an exact
// read count keep the keyword-order reads.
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

// The whole page within the per-page limits; the caller applies the total
// character budget. A failed or timed-out read is shared like a success.
function readOnce(memo: ObjectiveReadMemo, row: SearchResultItem, router: SmartRouter, fetchCtx: FetchContentContext): Promise<SearchResultItem> {
  const key = canonicalResultUrl(row.url).key;
  const known = memo.get(key);
  if (known) return known;
  const probe: SearchResultItem = { title: row.title, url: row.url, snippet: row.snippet, relevance_score: row.relevance_score };
  const read = fetchContentForResults([probe], router, {
    ...fetchCtx,
    maxTotalChars: Number.MAX_SAFE_INTEGER,
    maxFetches: 1,
    candidateCount: 1,
    snippetFallback: false,
  }).then(() => probe, (err: unknown) => ({ ...probe, fetch_failed: err instanceof Error ? err.message : String(err) }));
  memo.set(key, read);
  return read;
}

// Starts reading the objective targets the keyword-order read will not open,
// so both reads run at once. The search row never sees these reads.
export function startObjectiveReads(
  input: SearchInput,
  items: SearchResultItem[],
  keywordReads: SearchResultItem[],
  router: SmartRouter | undefined,
  fetchCtx: FetchContentContext,
  memo: ObjectiveReadMemo,
): void {
  const targets = objectiveReadTargets(input, items);
  if (!targets || !router) return;
  for (const t of targets) {
    if (!keywordReads.includes(t)) void readOnce(memo, t, router, fetchCtx);
  }
}

function applyRead(row: SearchResultItem, read: SearchResultItem, fetchCtx: FetchContentContext): void {
  if (read.fetch_failed !== undefined) {
    row.fetch_failed = read.fetch_failed;
    // The snippet stands in for a timed-out page as in the keyword-order read.
    if (fetchCtx.snippetFallback && TIMEOUT_FLAGS.has(read.fetch_failed) && row.snippet) {
      row.markdown_content = row.snippet;
      row.content_from_snippet = true;
    }
    return;
  }
  row.markdown_content = read.markdown_content ?? '';
}

// Runs after the keyword-order reads and after the search row is written, on
// copies, so it changes only this response. Read: N returns the top N after
// objective ordering:
// - a target already read keeps its text and is not read again, even when the
//   character budget cut it;
// - an unread target is read once per call (see readOnce), unless the budget
//   is already spent by the targets ranked above it;
// - the total character budget is spent again in objective order;
// - a target whose read fails keeps fetch_failed, and a page read under keyword
//   order stands in for it so the reply is never left with less text than the
//   keyword reads gave.
// Returns the input array unchanged when the targets are exactly the pages read.
export async function readObjectiveTargets(
  input: SearchInput,
  items: SearchResultItem[],
  router: SmartRouter | undefined,
  fetchCtx: FetchContentContext,
  memo: ObjectiveReadMemo,
): Promise<{ items: SearchResultItem[]; read: number }> {
  const targets = objectiveReadTargets(input, items);
  if (!targets) return { items, read: 0 };
  const readBefore = items.filter(hasReadOutcome);
  if (readBefore.length === targets.size && readBefore.every(r => targets.has(r))) return { items, read: 0 };

  const copies = new Map<SearchResultItem, SearchResultItem>();
  const standIns: Array<{ index: number; source: SearchResultItem }> = [];
  const out = items.map((r, index) => {
    if (targets.has(r)) {
      const copy = hasReadOutcome(r) ? copyScript({ ...r }, r) : withoutReadOutcome(r);
      copies.set(r, copy);
      return copy;
    }
    if (!hasReadOutcome(r)) return r;
    if (textLength(r) > 0 && r.fetch_failed === undefined) standIns.push({ index, source: r });
    return withoutReadOutcome(r);
  });

  const ordered = objectiveOrder([...targets], input.objective as string).map(r => copies.get(r) as SearchResultItem);
  const budget = fetchCtx.maxTotalChars;
  const toRead: SearchResultItem[] = [];
  const noRoom = new Set<SearchResultItem>();
  let keptAbove = 0;
  for (const row of ordered) {
    if (hasReadOutcome(row)) keptAbove += textLength(row);
    else if (!router) continue;
    else if (keptAbove < budget) toRead.push(row);
    else noRoom.add(row);
  }
  const reads = router
    ? await Promise.all(toRead.map(row => readOnce(memo, row, router, fetchCtx)))
    : [];
  toRead.forEach((row, i) => applyRead(row, reads[i], fetchCtx));

  let used = 0;
  let failed = 0;
  for (const row of ordered) {
    if (row.fetch_failed !== undefined) {
      failed++;
      continue;
    }
    if (noRoom.has(row)) {
      row.content_truncated = true;
      continue;
    }
    if (!hasReadOutcome(row)) {
      failed++;
      continue;
    }
    const text = row.markdown_content ?? '';
    const room = Math.max(0, budget - used);
    if (text.length > room) {
      row.markdown_content = text.slice(0, room);
      row.content_truncated = true;
    }
    used += row.markdown_content?.length ?? 0;
  }

  for (const { index, source } of standIns.slice(0, failed)) {
    const room = Math.max(0, budget - used);
    if (room === 0) break;
    const text = (source.markdown_content ?? '').slice(0, room);
    out[index] = copyScript({ ...source, markdown_content: text, ...(text.length < textLength(source) && { content_truncated: true }) }, source);
    used += text.length;
  }
  return { items: out, read: toRead.length };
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
