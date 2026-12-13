// CoreSearchProvider — retrieval-only adapter.
//
// Delegates to the core orchestrator (intent routing + per-vertical engines +
// RRF fusion) and maps RawSearchResult to SearchResultItem for the MCP
// `search` tool surface. Array queries dispatch in parallel and are RRF-fused
// across dispatches so callers can hedge phrasings without paying serial cost.

import type { SearchProvider, SearchContext } from '../../providers/search-provider.js';
import type {
  EngineOutcomeSummary,
  EngineTelemetry,
  RawSearchResult,
  SearchInput,
  SearchOutput,
  SearchResultItem,
  StageResult,
} from '../../types.js';
import { finalResults, finishSearch, latinOnly, markDispatch } from '../bing-script.js';
import { scriptByUrl } from '../dedup.js';
import { runV1Search, type OrchestratorOutput } from './orchestrator.js';
import { healthyOutcome, SEARCH_ENGINE_DEADLINE_MS, type EngineOutcome } from './engine-base.js';
import { applyContextRank } from './context-rank.js';
import { dedupAgainstRecentUrls } from './recent-cache-dedup.js';
import { foldRerankIntoOrdering } from './rerank-fold.js';
import { dropRejectedPages, judgeableQuery, rerankerReady } from './single-engine-judge.js';
import { orderByObjective } from '../objective.js';
import { applyScoreFloor, DEFAULT_SEARCH_SCORE_FLOOR } from './score-floor.js';
import { capPerSite, MAX_RESULTS_PER_SITE } from './site-cap.js';
import { recencyDemotion, hasTemporalIntent } from './recency-boost.js';
import {
  detectBrandCollision,
  detectEntityCollision,
  detectLexicalCollision,
  entityQualifiedRewrite,
  topCollisionRewrite,
} from './brand-collision.js';
import { computeFreshnessSignal } from './freshness.js';
import { buildQueryUnderstanding } from './query-understanding.js';
import { detectRareTerms } from './rare-terms.js';
import { extractErrorTokens, resultMatchesErrorToken } from './error-intent.js';
import { buildEngineWarnings } from './engine-warnings.js';
import { faviconUrlFor } from './favicon.js';
import { runSynthesis, synthesisContent } from '../answer-synthesis.js';
import { applyEvidenceDefault, renderCitationsXml } from '../evidence.js';
import { fetchContentForResults, SHUTDOWN_FLAG, TIMEOUT_FLAGS, type FetchContentContext } from '../content-fetch.js';
import { readObjectiveTargets, recordPageReads, type ObjectiveReadMemo } from '../objective-reads.js';
import { MACHINE_FAILURE_CODES } from '../../fetch/machine-failure.js';
import { noteIncludeContentDeprecated, pageReadPlan, readRefusal } from '../page-read.js';
import {
  buildSearchCacheKey,
  cacheSearchResults,
  getCachedSearchResults,
} from '../../cache/store.js';
import { getConfig } from '../../config.js';
import { normaliseEngineList } from '../../util/engine-list.js';
import { createLogger } from '../../logger.js';
import type { Citation } from '../../types.js';
import { isOffQuerySet, matchesCaller, namesSpecies, ownSnippets, withRankedSnippet, MIN_SET_SIZE, OFF_QUERY_REASON } from './off-query.js';
import { withSearchStatus } from '../status.js';

const log = createLogger('search');

const DEFAULT_CONTENT_MAX_CHARS = 30000;
const DEFAULT_MAX_TOTAL_CHARS = 50000;
// Results returned when the caller sets no max_results. Bounds a default reply.
const DEFAULT_MAX_RESULTS = 5;

const RRF_K = 60;

// Per-result damp for an error-intent result that mentions none of the query's
// atomic error tokens. Strong enough to sink broadcaster/dictionary junk below
// on-target fix pages and, in combination with the score floor, trim it out;
// a multiplier (not a drop) so the set is never emptied when no engine indexed
// the token.
const ERROR_TOKEN_MISS_DAMP = 0.15;

// Page-read settings for core search, shared by the keyword-order reads and
// the objective reads (also the hybrid merge's).
export function searchReadOptions(input: SearchInput, start: number): FetchContentContext {
  const config = getConfig();
  const isDeep = input.search_depth === 'deep';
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
    totalDeadline: start + config.searchTotalTimeoutMs,
    forceRefresh: input.force_refresh ?? false,
    narrowSetBudgetMs: config.searchNarrowSetBudgetMs || undefined,
    snippetFallback: true,
    ...(renderNarrowSet && { renderNarrowSet }),
  };
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function matchesAnyDomain(url: string, domains: string[]): boolean {
  const host = hostnameOf(url);
  if (!host) return false;
  for (const raw of domains) {
    const needle = raw.toLowerCase().replace(/^\./, '');
    if (host === needle || host.endsWith(`.${needle}`)) return true;
  }
  return false;
}

function hasPageText(item: SearchResultItem): boolean {
  return typeof item.markdown_content === 'string' && item.markdown_content.length > 0;
}

// Whether a cached row records a finished read of this page: its text (empty
// when the page loaded and the extractor found none), a body dropped by the
// char budget, or a failure of the page itself. A page the fetch router reports
// as blocked carries that error in fetch_failed, never empty text. A timeout
// belongs to the call that hit it, and a missing browser engine to this
// machine, not the page, and a read cut short by a server stop to neither, so
// in these cases the page counts as unread.
function pageReadSettled(item: SearchResultItem): boolean {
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

function withoutPageText(item: SearchResultItem): SearchResultItem {
  const { markdown_content, fetch_failed, content_truncated, content_from_snippet, ...rest } = item;
  return rest;
}

// Recall backfill buffer. The downstream score-floor + stale
// demotion drop junk from the dispatched set; without an over-fetch they have
// nothing to backfill from and the response thins below max_results. Mirror
// the research module's 40%-over buffer (research/pipeline.ts): ask the
// orchestrator for max_results + ceil(40%) so the floor can trim and the final
// slice still refills to max_results. Returns undefined when the caller set no
// max_results — the orchestrator default already over-fetches relative to a
// typical floor in that case.
const RECALL_BUFFER_RATIO = 0.4;
function bufferedMaxResults(maxResults: number | undefined): number | undefined {
  if (typeof maxResults !== 'number' || maxResults <= 0) return maxResults;
  return maxResults + Math.ceil(maxResults * RECALL_BUFFER_RATIO);
}

function normalizeArrayQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of queries) {
    if (typeof raw !== 'string') continue;
    const q = raw.trim();
    if (q.length === 0) continue;
    const key = q.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}

function fuseRankedLists(lists: RawSearchResult[][]): RawSearchResult[] {
  const scores = new Map<string, number>();
  const firstSeen = new Map<string, RawSearchResult>();
  for (const list of lists) {
    for (let rank = 0; rank < list.length; rank++) {
      const r = list[rank];
      const prev = scores.get(r.url) ?? 0;
      scores.set(r.url, prev + 1 / (RRF_K + rank + 1));
      if (!firstSeen.has(r.url)) firstSeen.set(r.url, r);
    }
  }
  const maxScore = Math.max(0, ...scores.values());
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([url, score]) => {
      const base = firstSeen.get(url);
      if (!base) return undefined;
      return {
        ...base,
        relevance_score: maxScore > 0 ? score / maxScore : 0,
      };
    })
    .filter((r): r is RawSearchResult => r !== undefined);
}

// Build at most ONE quoted-phrase variant for a COMPOUND-term query. Quoting
// the compound token coaxes exact-match pages out of engines that support
// phrase queries — engines otherwise drop hyphens and search the dominant
// single term. Compound-only by design: a concept phrase fires for nearly every
// multi-word query, so quoting it would spend an extra engine sweep on almost
// every call; concept-phrase queries are handled purely rank-side. Returns null
// when no compound token is present.
function buildRareTermVariant(query: string): string | null {
  const rare = detectRareTerms(query);
  if (rare.compoundTokens.length === 0) return null;
  let v = query;
  for (const t of rare.compoundTokens) {
    // quote the first occurrence of each compound token, case-insensitively
    const re = new RegExp(`(^|\\s)(${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=\\s|$)`, 'i');
    v = v.replace(re, (_m, pre, tok) => `${pre}"${tok}"`);
  }
  return v !== query ? v : null;
}

const sameQuery = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

// The one rewrite a single-query search may add, chosen before dispatch and
// run beside the query inside the same deadline. An error query gets its bare
// error token(s) or nothing: engines that miss the long form often answer the
// token alone, and the other rewrites anchor the wrong head. Otherwise the
// entity or collision rewrite comes before the compound quote: a wrong-entity
// set is off-topic, while ranking still demotes results that miss a compound.
function chooseRewrite(query: string): string | null {
  const errorTokens = extractErrorTokens(query);
  const candidates =
    errorTokens.length > 0
      ? [errorTokens.join(' ')]
      : [
          detectEntityCollision(query) !== null ? entityQualifiedRewrite(query) : null,
          topCollisionRewrite(query),
          buildRareTermVariant(query),
        ];
  return candidates.find((c): c is string => c !== null && !sameQuery(c, query)) ?? null;
}

/** True unless every engine skipped the query: a request went to at least one. */
function reachedAnEngine(dispatch: OrchestratorOutput): boolean {
  const outcomes = dispatch.outcomes ?? [];
  return outcomes.length === 0 || outcomes.some((o) => !o.skipped);
}

function skipReason(o: EngineOutcome): NonNullable<EngineTelemetry['reason']> {
  if (o.notAwaited) return 'not_needed';
  if (o.paced) return 'paced';
  return o.restReason ?? 'breaker_open';
}

function isRankedOffQuery(
  queries: string[], pages: RawSearchResult[], candidates: RawSearchResult[], dispatched: string[],
): boolean {
  // Blanked echoes still show which scripts the set uses.
  const shown = pages.map(withRankedSnippet);
  return isOffQuerySet(queries, ownSnippets(pages, dispatched).map(withRankedSnippet), shown) &&
    !queries.some(query => namesSpecies(query, pages, candidates));
}

export class CoreSearchProvider implements SearchProvider {
  readonly name = 'core' as const;

  async search(input: SearchInput, ctx: SearchContext): Promise<StageResult<SearchOutput>> {
    const isArray = Array.isArray(input.query);
    const queries = isArray
      ? normalizeArrayQueries(input.query as string[])
      : typeof input.query === 'string' && input.query.trim() !== ''
        ? [input.query.trim()]
        : [];

    if (queries.length === 0) {
      return {
        ok: false,
        error: 'invalid_input',
        error_reason: 'Query is empty',
        stage: 'search',
      };
    }

    const refusal = readRefusal(input);
    if (refusal) {
      return { ok: false, error: 'invalid_input', error_reason: refusal, stage: 'search' };
    }

    // The images vertical is first-class on core via
    // the DDG Image (zero-key) + Brave Image (key-gated) adapters. Earlier
    // releases returned `unsupported_category` here; that branch is gone.
    const category = input.category;
    const depth = input.search_depth ?? 'balanced';
    // For image search the per-result `url` is the SOURCE page, not the
    // asset — fetching it would extract HTML the caller didn't ask for and
    // waste budget. We short-circuit include_content so the orchestrator
    // never spins up the router pool for an images call.
    const isImagesCategory = category === 'images';
    const defaultRanking = depth === 'balanced' && !isImagesCategory;
    // Result pages are read only on request (see pageReadPlan). A default
    // search returns title, URL and snippet without starting a browser.
    const readPlan = pageReadPlan(input);
    const readPages = readPlan.read && depth !== 'fast' && !isImagesCategory;

    const start = Date.now();

    // Display query is the first input string (back-compat) so consumers can
    // still echo what was asked; arrays just join with " | " for clarity.
    const displayQuery = isArray ? (input.query as string[]).filter(Boolean).join(' | ') : queries[0];
    // Cache key includes filter params (sub-ticket 2.3) — without this,
    // include_domains / max_results / exclude_domains are silently ignored
    // on cache hits.
    const cacheKey = buildSearchCacheKey(queries.join(' | '), {
      category: input.category,
      include_domains: input.include_domains,
      exclude_domains: input.exclude_domains,
      max_results: input.max_results,
      from_date: input.from_date,
      to_date: input.to_date,
      language: input.language,
      time_range: input.time_range,
      exact_match: input.exact_match,
      search_depth: depth,
      reranker: getConfig().reranker,
      search_engines: input.search_engines,
      // The row stores page text already cut to these limits.
      ...(readPages && {
        content_max_chars: input.content_max_chars,
        max_content_chars: input.max_content_chars,
        max_total_chars: input.max_total_chars,
      }),
    });

    const scriptFilterStats = ctx.scriptFilterStats ?? { dropped: 0 };
    let items: SearchResultItem[] = [];
    let enginesUsed: string[] = [];
    let allDegraded = false;
    const dispatchWarnings = new Set<string>();
    const browserFailures = new Map<string, string>();
    let insufficientBrowserResults = false;
    let searchElapsed = 0;
    let fetchElapsed = 0;
    let contentFetched = false;
    let servedFromCache = false;
    let rescored = false;
    let cachedAt: string | undefined;
    let engineOutcomes: EngineOutcomeSummary[] | undefined;
    let engineTelemetry: EngineTelemetry[] | undefined;
    // Reasons any dispatch reported its engine pool degraded (e.g. a thin
    // vertical starved and backfilled from general). Surfaced on engine_pool.
    const poolReasons = new Set<string>();
    let pageTextNotCached = false;

    if (!input.force_refresh) {
      try {
        const cached = getCachedSearchResults(cacheKey);
        // The cache key ignores the read count, so a row answers a call that
        // reads pages only when each page that call would read is settled in
        // the row: the top N for read: N, the top max_fetches (or every
        // result) for an implied read. Backup bodies sit past that cap.
        // ultra-fast is cache-only and cannot read pages, so it serves the row
        // and says the text is missing.
        const textMissing =
          readPages && (cached?.results ?? []).slice(0, readPlan.limit).some((r) => !pageReadSettled(r));
        if (cached && !cached.stale && (!textMissing || depth === 'ultra-fast')) {
          if (textMissing) pageTextNotCached = true;
          // Defence-in-depth (sub-ticket 2.3): re-apply caller filters on
          // top of the cached payload before returning, so even if the
          // cache key omits a future filter, that filter still applies.
          let filtered = cached.results;
          if (input.include_domains?.length) {
            filtered = filtered.filter((r) => matchesAnyDomain(r.url, input.include_domains!));
          }
          if (input.exclude_domains?.length) {
            filtered = filtered.filter((r) => !matchesAnyDomain(r.url, input.exclude_domains!));
          }
          const maxResults = input.max_results ?? DEFAULT_MAX_RESULTS;
          if (maxResults >= 0) {
            filtered = filtered.slice(0, maxResults);
          }
          // A row can hold text for more pages than a read: N call reads.
          const textLimit = readPages ? (readPlan.exact ? (readPlan.limit ?? 0) : filtered.length) : 0;
          items = filtered.map((r, i) => {
            const item = { ...r, cached: true, cached_at: cached.searched_at };
            return i < textLimit ? item : withoutPageText(item);
          });
          enginesUsed = cached.engines_used;
          servedFromCache = true;
          cachedAt = cached.searched_at;
          // A row whose read pages are all settled stands in for the read, even
          // when every one of them had empty text.
          contentFetched = items.some(hasPageText) || (readPages && !textMissing);
        }
      } catch (err) {
        log.debug('cache lookup failed', { error: String(err) });
      }
    }

    const readOptions = () => searchReadOptions(input, start);
    const objectiveReads: ObjectiveReadMemo = ctx.objectiveReads ?? new Map();

    let ultraFastMiss = false;
    if (!servedFromCache && depth === 'ultra-fast') {
      ultraFastMiss = true;
    }

    // The rewrite this search ran, if any. Reported in
    // query_understanding.rewrites so it is not mistaken for caller input.
    const autoRewrites: string[] = [];
    // Every query actually dispatched: the caller's queries plus the rewrite.
    // Surfaced as SearchOutput.queries_executed. Defaults to the caller's
    // queries so cache hits and ultra-fast misses still report what was asked.
    const queriesExecuted: string[] = [...queries];

    if (!servedFromCache && !ultraFastMiss) {
      // A caller who passes several queries supplied their own variants.
      const rewrite = category !== 'images' && queries.length === 1 ? chooseRewrite(queries[0]) : null;
      const dispatchQueries = rewrite ? [...queries, rewrite] : queries;
      const callers = rewrite ? [...queries, queries[0]] : queries;
      if (rewrite) log.debug('query rewrite firing', { original: queries[0], rewrite });

      // Recall backfill: the orchestrator slices to the
      // maxResults it is handed, so the downstream score-floor + stale
      // demotion would have NOTHING to backfill from when they drop junk —
      // leaving fewer than max_results even when good survivors exist. Mirror
      // the research module's pattern: over-fetch a small buffer here so the
      // floor can trim and the final slice still refills to max_results. The
      // buffer is bounded (40% over, like research) so engine load stays
      // proportional; when no max_results is set the orchestrator default
      // already over-fetches relative to a typical floor, so we leave it.
      const dispatchMaxResults = bufferedMaxResults(input.max_results);
      // One engine deadline for this search, shared by every dispatch.
      const engineDeadlineAt = Date.now() + SEARCH_ENGINE_DEADLINE_MS;
      // At most one session renewal per engine across this search's dispatches.
      const offQueryRenewed = ctx.offQueryRenewed ?? new Set<string>();

      // A variant reports once: at its browser gate, or on completion if it
      // never reached that gate (including a vertical's general fallback).
      const reportHealth: Array<(healthy: boolean) => void> = [];
      const directHealth = dispatchQueries.map(() => new Promise<boolean>(resolve => reportHealth.push(resolve)));
      const allRefused = Promise.all(directHealth).then(health => !health.some(Boolean));
      const dispatches = await Promise.all(
        dispatchQueries.map(async (q, i) => {
          const report = reportHealth[i];
          const out = await runV1Search({
            query: q,
            defaultRanking,
            callerQueries: queries,
            originalQuery: callers[i],
            category,
            fromDate: input.from_date,
            toDate: input.to_date,
            maxResults: dispatchMaxResults,
            deferBrowserLimit: true,
            language: input.language,
            includeDomains: input.include_domains,
            excludeDomains: input.exclude_domains,
            includeScoreBreakdown: input.include_engine_outcomes,
            country: input.country,
            timeRange: input.time_range,
            exactMatch: input.exact_match,
            engineFilter: input.search_engines,
            deadlineAt: engineDeadlineAt,
            // A fast search is engines only: it never waits on a browser.
            skipLastResort: ctx.skipLastResort || depth === 'fast',
            offQueryRenewed,
            allowLastResort: () => {
              report(false);
              return allRefused;
            },
          }, { rawResults: true }).catch((error: unknown) => {
            report(true); // A failed dispatch cannot establish that every engine refused.
            throw error;
          });
          report(out.outcomes?.some(healthyOutcome) ?? false);
          return out;
        }),
      );

      if (rewrite) autoRewrites.push(rewrite);
      // A variant every engine skipped (paced out of the time budget, or
      // resting) reached no engine, so it is not reported as run.
      queriesExecuted.length = 0;
      queriesExecuted.push(...dispatchQueries.filter((_, i) => reachedAnEngine(dispatches[i])));

      const sources = ctx.scriptSources ?? new Map<string, object>();
      const lists = dispatches.map((dispatch, i) => {
        const latin = latinOnly(callers[i]);
        // Outcomes still include contributors below the dispatch cap.
        for (const outcome of dispatch.outcomes ?? []) {
          scriptByUrl(outcome.results.map(row => markDispatch(row, latin)), sources);
        }
        return dispatch.results.map(row => markDispatch(row, latin));
      });
      const fused = lists.length === 1 ? lists[0] : fuseRankedLists(lists);
      const restoreScript = scriptByUrl(lists.flat(), sources);

      const enginesUsedSet = new Set<string>();
      for (const d of dispatches) {
        for (const e of d.enginesUsed) enginesUsedSet.add(e);
      }
      enginesUsed = [...enginesUsedSet];
      allDegraded = dispatches.every((d) => d.degraded);
      for (const d of dispatches) {
        if (d.warning) dispatchWarnings.add(d.warning);
        for (const reason of d.pool_degraded?.reasons ?? []) poolReasons.add(reason);
      }

      if (input.include_engine_outcomes) {
        // Flatten per-dispatch outcomes into a single array, summarized so we
        // never leak the raw RawSearchResult payload into telemetry.
        engineOutcomes = [];
        for (const d of dispatches) {
          for (const o of d.outcomes) {
            engineOutcomes.push({
              engine: o.engine,
              ok: o.ok,
              latency_ms: o.latencyMs,
              result_count: o.results.length,
              ...(o.error ? { error: o.error } : {}),
              ...(o.skipped ? { skipped: true } : {}),
            });
          }
        }
      }

      // Always emit richer engine_telemetry. Aggregate by engine name across
      // dispatches (multi-query): sum latency, result_count, dedup_kept.
      const telemetryByEngine = new Map<string, EngineTelemetry>();
      const fusedUrlSet = new Set(fused.map((r) => r.url));
      const browserVariants: NonNullable<EngineTelemetry['variants']> = [];
      for (const [i, d] of dispatches.entries()) {
        for (const o of d.outcomes ?? []) {
          const existing = telemetryByEngine.get(o.engine);
          const skipped = o.skipped || o.notAwaited;
          const outcome: EngineTelemetry['outcome'] = skipped
            ? 'skipped'
            : o.ok
              ? 'ok'
              : 'error';
          if (o.engine === 'bing_browser') {
            browserVariants.push({
              query: dispatchQueries[i], outcome, result_count: o.results.length,
              ...(o.error ? { error: o.error } : {}),
            });
          }
          const kept = o.results.reduce(
            (acc, r) => (fusedUrlSet.has(r.url) ? acc + 1 : acc),
            0,
          );
          if (existing) {
            existing.latency_ms += o.latencyMs;
            existing.result_count += o.results.length;
            existing.dedup_kept += kept;
            // A query that stopped waiting for this engine says nothing about
            // it: any real attempt from another query decides the row.
            if (o.notAwaited) continue;
            if (existing.reason === 'not_needed') {
              existing.outcome = outcome;
              delete existing.reason;
              delete existing.error;
            }
            if (outcome !== 'ok' && existing.outcome === 'ok') existing.outcome = outcome;
            if (o.error && !existing.error) existing.error = o.error;
            if (skipped && !existing.reason) existing.reason = skipReason(o);
            if (o.cooldownRemainingMs !== undefined && existing.cooldown_remaining_ms === undefined) {
              existing.cooldown_remaining_ms = o.cooldownRemainingMs;
            }
            if (o.transport) existing.transport = o.transport;
          } else {
            telemetryByEngine.set(o.engine, {
              name: o.engine,
              latency_ms: o.latencyMs,
              result_count: o.results.length,
              outcome,
              dedup_kept: kept,
              ...(o.error ? { error: o.error } : {}),
              ...(skipped ? { reason: skipReason(o) } : {}),
              ...(o.cooldownRemainingMs !== undefined
                ? { cooldown_remaining_ms: o.cooldownRemainingMs }
                : {}),
              ...(o.transport ? { transport: o.transport } : {}),
            });
          }
        }
      }
      const browser = telemetryByEngine.get('bing_browser');
      if (browser && browserVariants.length > 1) {
        browser.variants = browserVariants;
        if (browserVariants.some(v => v.outcome === 'ok')) {
          browser.outcome = 'ok';
          delete browser.error;
          delete browser.reason;
          delete browser.cooldown_remaining_ms;
        }
      }
      engineTelemetry = [...telemetryByEngine.values()];

      // `engines_used` = engines that contributed >= 1 result
      // to the deduped fused list (semantic — "who ended up in the answer").
      // `engine_telemetry` already carries the per-engine dedup_kept count;
      // deriving `engines_used` from it here keeps the two surfaces in sync
      // and rules out empty/errored engines that the old code would still
      // list because they "fired ok" but contributed nothing.
      //
      // Fall back to the union of `dispatch.enginesUsed` only when the
      // dispatch layer didn't surface any telemetry rows (mocks in tests,
      // legacy paths) — that path mirrors the pre-M1 behavior so the
      // top-level array is never empty when engines actually fired.
      if (engineTelemetry.length > 0) {
        enginesUsed = engineTelemetry
          .filter((t) => t.dedup_kept > 0)
          .map((t) => t.name);
      } else {
        const enginesUsedSet = new Set<string>();
        for (const d of dispatches) {
          for (const e of d.enginesUsed) enginesUsedSet.add(e);
        }
        enginesUsed = [...enginesUsedSet];
      }

      let processed = fused;

      // fast tier skips embedding rerank + agent_context rerank for latency.
      if (depth !== 'fast' && (input.agent_context?.text || input.agent_context?.intent)) {
        const contextText = input.agent_context.text ?? input.agent_context.intent;
        processed = await applyContextRank(processed, queries[0], contextText);
      }

      const beforeExclusion = processed.length;
      if (input.agent_context?.recent_urls?.length) {
        processed = dedupAgainstRecentUrls(processed, input.agent_context.recent_urls);
      }

      const excludedRecent = processed.length < beforeExclusion;

      // Keep balanced scores on the same scale at the floor without loading a model.
      if (defaultRanking) {
        processed = await foldRerankIntoOrdering(processed, {
          queries,
          maxResults: input.max_results,
          rerank: null,
        });
      } else if (
        depth === 'deep' &&
        !isImagesCategory &&
        (getConfig().reranker === 'onnx' || getConfig().reranker === 'remote')
      ) {
        processed = await foldRerankIntoOrdering(processed, {
          queries,
          deep: true,
          maxResults: input.max_results,
        });
      }

      // Stale-result demotion: on a temporal-intent query an
      // out-of-date page must lose its slot to a fresher one. The RRF-fusion
      // recency BOOST (orchestrator.ts) only lifts recent results — it cannot
      // push a stale one down. This applies the demotion penalty exactly once,
      // here at the final-ordering seam (after rerank-fold, before the floor),
      // so it is the authoritative last word on staleness and is never
      // overwritten by an upstream re-score. Gated on temporal intent so
      // evergreen queries (no date sensitivity) are untouched; undated and
      // recent results carry a factor of 1.0 and are unaffected.
      const demoteForRecency = queries.some((q) => hasTemporalIntent(q));
      if (demoteForRecency) {
        const now = new Date();
        processed = [...processed]
          .map((r) => ({ r, demoted: r.relevance_score * recencyDemotion(r.published_date, now) }))
          .sort((a, b) => b.demoted - a.demoted)
          .map(({ r, demoted }) => ({ ...r, relevance_score: demoted }));
      }

      // Atomic error-token survival damp: for an error-intent query, a result
      // that mentions none of the query's atomic error tokens
      // (ERR_MODULE_NOT_FOUND, error[E0499], ...) is off-target junk — the
      // broadcaster (err.ee), dictionary ("ERR" definition) and unrelated-brand
      // pages that general engines substring-match against the shortest error
      // fragment. Applied at the final-ordering seam so it is the last word
      // before the floor, PER-RESULT on a hit/miss predicate (a query merely
      // containing an uppercase word is never tagged as an error, so a normal
      // query is untouched). Damps rather than drops so a token that no engine
      // indexed still leaves the pool non-empty; the score floor then trims the
      // damped junk below the floor. Single-query only, mirroring the bare-token
      // recall variant: an array caller supplies their own phrasings (which may
      // mix error and non-error sub-queries), so damping the merged pool on one
      // sub-query's token would suppress on-topic results from its siblings.
      const errorIntentTokens =
        queries.length === 1 ? extractErrorTokens(queries[0]) : [];
      if (errorIntentTokens.length > 0) {
        processed = [...processed]
          .map((r) => {
            const onTarget = resultMatchesErrorToken(
              { title: r.title, url: r.url, snippet: r.snippet },
              errorIntentTokens,
            );
            return {
              r,
              damped: onTarget ? r.relevance_score : r.relevance_score * ERROR_TOKEN_MISS_DAMP,
            };
          })
          .sort((a, b) => b.damped - a.damped)
          .map(({ r, damped }) => ({ ...r, relevance_score: damped }));
      }

      // With one engine there is no cross-engine agreement to separate an answer
      // from pages sharing only generic words, so the local reranker, when it is
      // already on disk, rejects those. Error queries keep the token damp above;
      // non-English queries and arrays of phrasings rank as before.
      if (defaultRanking && enginesUsed.length === 1 && errorIntentTokens.length === 0 &&
          judgeableQuery(queries) && await rerankerReady()) {
        processed = await dropRejectedPages(processed, queries[0], { maxResults: input.max_results });
      }

      // Relevance-score floor: the LAST trim before the slice, so
      // an upstream slice cannot bypass it and the near-zero/negative junk the
      // rerank-fold scored into the tier-0 band never consumes a top-N slot.
      // The user-settable relevanceThreshold raises the floor; it never lowers
      // the default below DEFAULT_SEARCH_SCORE_FLOOR. applyScoreFloor always
      // keeps the single best result so the set is never emptied.
      const configuredThreshold = getConfig().relevanceThreshold;
      const floor = Math.max(DEFAULT_SEARCH_SCORE_FLOOR, configuredThreshold);
      // Pool-COLLAPSE signal from the orchestrator dispatch(es): only a genuine
      // health collapse (all-but-one engine down under burst — the 'pool_collapsed'
      // reason) triggers the score-floor's zero-lexical junk-floor gates. A benign
      // starvation-redispatch degrade (which recovered real recall) is
      // deliberately excluded, so it is NOT emptied. The gate withdraws the
      // top-1 exemption + per-engine rescue from a zero-lexical survivor
      // (per-result on the evidence-components lexical_alignment); a collapsed
      // pool that is entirely zero-lexical empties and surfaces 'no_lexical_match'.
      const poolIsDegraded = dispatches.some((d) =>
        d.pool_degraded?.reasons?.includes('pool_collapsed'),
      );
      const lexicalAlignmentOf = (r: RawSearchResult): number =>
        r.evidence_score?.components.lexical_alignment ?? 0;
      // Per-engine keep guarantee: a dominant vertical whose pages share the
      // query's doc-phrase tokens scores high on lexical alignment and
      // monopolises the kept set, flooring out ANOTHER engine's correct-entity
      // results entirely (the kept-0 case). Rescue each engine's best result
      // when the query-wide floor would leave it with none — keeps cross-engine
      // keep like-for-like. Per-result on `engine`, one rescue per engine.
      rescored = processed.some(
        (r) => r.evidence_score?.components.cross_encoder !== undefined,
      );
      const floored = applyScoreFloor(processed, floor, {
        perEngineKeep: 1,
        degraded: poolIsDegraded,
        lexicalAlignmentOf,
      });
      // A degraded pool that the lexical gate emptied entirely (every survivor
      // was zero-lexical junk) surfaces 'no_lexical_match' so callers see WHY
      // the response is empty rather than a bare zero-result.
      if (poolIsDegraded && floored.kept.length === 0 && processed.length > 0) {
        poolReasons.add('no_lexical_match');
        if (processed.every(r => r.engine === 'bing_browser')) {
          allDegraded = true;
          dispatchWarnings.add('Browser search found no titles or snippets that matched your query closely enough.');
        }
      }
      const maxResults = input.max_results ?? DEFAULT_MAX_RESULTS;
      const hasBrowser = floored.kept.some(r => r.engine === 'bing_browser');
      const candidates = hasBrowser
        ? finalResults(input.query, floored.kept.map(r => restoreScript({ ...r })))
        : floored.kept;
      scriptFilterStats.dropped += floored.kept.length - candidates.length;
      const unverifiedBrowserSet = (pages: RawSearchResult[]) =>
        hasBrowser && pages.every(r => r.engine === 'bing_browser') &&
        (pages.length < MIN_SET_SIZE || queries.every(q => isOffQuerySet(q, pages)));
      const unverified = unverifiedBrowserSet(candidates);
      insufficientBrowserResults = unverified && candidates.length > 0 && candidates.length < MIN_SET_SIZE;
      const ranked = defaultRanking ? capPerSite(candidates, MAX_RESULTS_PER_SITE, queries) : candidates;
      let selected = unverified ? [] : ranked.slice(0, maxResults);
      if (!ctx.deferResultFilter && !input.exact_match && isRankedOffQuery(queries, selected, candidates, dispatchQueries) &&
          (!excludedRecent || isOffQuerySet(queries, fused))) {
        selected = [];
        poolReasons.add(OFF_QUERY_REASON);
        allDegraded = true;
      }
      const laneRejected = dispatches.some(d => d.outcomes?.some(o => o.engine === 'bing_browser' && o.offQuery));
      if (unverified || (candidates.length === 0 && laneRejected)) {
        poolReasons.add(OFF_QUERY_REASON);
        allDegraded = true;
        browserFailures.set(OFF_QUERY_REASON, 'The last-resort browser search found no results it could verify for your query.');
      }
      items = selected.map((r) => {
        const freshness = computeFreshnessSignal(r.url, r.published_date);
        return restoreScript({
          title: r.title,
          url: r.url,
          snippet: r.snippet,
          relevance_score: r.relevance_score,
          ...(r.published_date ? { published_date: r.published_date } : {}),
          // Omit the field entirely when the freshness
          // helper returns undefined (the "no parseable date" case) so the
          // response shape stays clean.
          ...(freshness ? { freshness_signal: freshness } : {}),
          ...(r.evidence_score ? { evidence_score: r.evidence_score } : {}),
          ...(r.image_url ? { image_url: r.image_url } : {}),
          ...(r.image_alt ? { image_alt: r.image_alt } : {}),
          // Image-search fields: only set when the engine carried
          // them — non-image engines leave these undefined so the response
          // shape stays slim for general/code/docs/papers verticals.
          ...(r.thumbnail_url ? { thumbnail_url: r.thumbnail_url } : {}),
          ...(typeof r.width === 'number' && typeof r.height === 'number'
            ? { width: r.width, height: r.height }
            : {}),
          ...(r._score_breakdown ? { _score_breakdown: r._score_breakdown } : {}),
        });
      });

      searchElapsed = Date.now() - start;

      if (readPages && ctx.router && items.length > 0) {
        const config = getConfig();
        const fetchStart = Date.now();
        // Pre-launch the browser engine before enrichment so the first
        // hydration fetch doesn't pay the cold-start inline. Best-effort +
        // idempotent; latency-only. Awaited so the launch overlaps setup rather
        // than the per-fetch critical path.
        // Bounded by the search deadline: a slow browser start must not hold
        // the search; pages it could not reach in time are marked not read.
        const totalDeadline = start + config.searchTotalTimeoutMs;
        if (
          config.searchPrewarmBrowser &&
          typeof ctx.router.prewarmBrowser === 'function' &&
          Date.now() < totalDeadline
        ) {
          await raceDeadline(ctx.router.prewarmBrowser(), totalDeadline);
        }
        // Candidate set the fetcher will hydrate: min(maxFetches, items). A
        // NARROW set grants each URL a proportionally larger per-URL budget.
        const candidateCount =
          readPlan.limit !== undefined
            ? Math.min(readPlan.limit, items.length)
            : items.length;
        // A domain-narrowed search (include_domains) whose candidate set is
        // small forces the browser-render path so JS-heavy documentation SPAs
        // yield real content instead of an empty HTTP shell. The narrow bound
        // (candidateCount <= maxCandidates) is enforced inside the fetcher, so
        // even a many-result include_domains search stays on the fast auto path.
        await fetchContentForResults(readPlan.exact ? items.slice(0, readPlan.limit) : items, ctx.router, {
          ...readOptions(),
          maxFetches: readPlan.limit,
          candidateCount,
        });
        fetchElapsed = Date.now() - fetchStart;
        contentFetched = true;
      }

      if (selected.some(r => r.engine !== 'bing_browser')) {
        try {
          cacheSearchResults(cacheKey, items, enginesUsed);
        } catch (err) {
          log.debug('search cache write failed', { error: String(err) });
        }
      }

      // Dispatch provenance belongs to this response only. Cache the full ranked set above.
      if (rewrite && !ctx.deferResultFilter && !input.exact_match && selected.length) {
        const direct = new Set(lists[0].map(page => page.url));
        const evidence = ownSnippets(selected, dispatchQueries);
        const remaining = selected.filter((page, i) => direct.has(page.url) || matchesCaller(queries[0], evidence[i]));
        if (!remaining.length || (remaining.length < selected.length && unverifiedBrowserSet(remaining))) {
          items = [];
          poolReasons.add(OFF_QUERY_REASON);
          allDegraded = true;
        } else if (remaining.length < selected.length) {
          const kept = new Set(remaining.map(page => page.url));
          items = items.filter(page => kept.has(page.url));
        }
      }
    }
    void cachedAt;

    // Objective reads change this response only: the search row above keeps
    // the keyword-order reads.
    if (readPages && depth !== 'ultra-fast' && items.length > 0) {
      const guidedStart = Date.now();
      const guided = await readObjectiveTargets(input, items, ctx.router, readOptions(), objectiveReads);
      if (guided.read > 0) {
        items = guided.items;
        fetchElapsed += Date.now() - guidedStart;
        contentFetched = true;
      }
      recordPageReads(ctx.pageReads, items);
    }

    // category 'images' is rejected above, so by this point `category` is
    // either undefined or a vertical the orchestrator accepts.
    // `rewrites` reports the rewrite wigolo added, never the caller's own
    // alternates. queries_executed carries the full dispatched-query list.
    const queryUnderstanding = buildQueryUnderstanding(displayQuery, {
      category,
      language: input.language,
      rewrites: [...autoRewrites],
    });

    if (input.include_favicon) {
      for (const it of items) {
        const fav = faviconUrlFor(it.url);
        if (fav) it.favicon = fav;
      }
    }

    const totalTimeMs = Date.now() - start;
    // Promote per-engine errors out of debug-only telemetry
    // into a top-level array so every caller sees broken engines. Empty
    // array on cache hits or all-ok runs (cleaner than `undefined?.length`).
    const engineWarnings = buildEngineWarnings(engineTelemetry);
    // Pool health: total = engines dispatched, healthy = engines that returned
    // ≥1 result. Degraded when any didn't contribute OR a dispatch flagged a
    // degrade reason (e.g. starvation re-dispatch). Single "pool degraded to N
    // engines" surface. Cache hits omit it (no telemetry to source from). An
    // engine the search stopped waiting for on agreement is in neither count.
    const enginePool = engineTelemetry
      ? (() => {
          const counted = engineTelemetry.filter((t) => t.reason !== 'not_needed');
          const total = counted.length;
          const healthy = counted.filter((t) => t.result_count > 0).length;
          const reasons = [...poolReasons];
          const degraded = healthy < total || reasons.length > 0;
          return {
            healthy,
            total,
            degraded,
            ...(reasons.length > 0 ? { reasons } : {}),
          };
        })()
      : undefined;
    const data: SearchOutput = {
      ranking_path: servedFromCache || ultraFastMiss ? 'cache' : rescored ? 'ml' : 'standard',
      results: items,
      query: displayQuery,
      engines_used: enginesUsed,
      total_time_ms: totalTimeMs,
      response_time_ms: totalTimeMs,
      search_time_ms: searchElapsed,
      fetch_time_ms: fetchElapsed,
      query_understanding: queryUnderstanding,
      ...(queriesExecuted.length > 0 ? { queries_executed: [...queriesExecuted] } : {}),
      ...(engineOutcomes ? { engine_outcomes: engineOutcomes } : {}),
      ...(engineTelemetry ? { engine_telemetry: engineTelemetry } : {}),
      // Always emit on engine-pool path (telemetry present); cache hits
      // intentionally omit since there's no telemetry to source from.
      ...(engineTelemetry ? { engine_warnings: engineWarnings } : {}),
      ...(enginePool ? { engine_pool: enginePool } : {}),
    };

    // Try the brand-domain check first (cheap, requires
    // top-3 to actually carry a brand TLD). Then the entity-collision v2 check
    // — fires on a proper-noun-head + generic-tail query ("Phoenix framework
    // deployment") regardless of the top-3 hosts. Finally the lexical dev-term
    // collision check — fires on "useState" etc. Every path emits the same
    // warning shape.
    const collisionWarning =
      detectBrandCollision(displayQuery, items.map((i) => i.url)) ??
      detectEntityCollision(displayQuery) ??
      detectLexicalCollision(displayQuery);
    if (collisionWarning) data.brand_collision_warning = collisionWarning;

    if (input.include_images || isImagesCategory) {
      // S11a: when the caller asked for the images category explicitly, we
      // ALWAYS aggregate the top-level `images[]` array (even without
      // include_images=true) — the contract of `category: 'images'` is that
      // image data is the primary payload, not an opt-in extra.
      data.images = items
        .filter((it) => typeof it.image_url === 'string' && it.image_url.length > 0)
        .map((it) => ({
          url: it.image_url!,
          ...(it.image_alt ? { alt: it.image_alt } : {}),
          source_url: it.url,
          ...(it.thumbnail_url ? { thumbnail_url: it.thumbnail_url } : {}),
          ...(typeof it.width === 'number' && typeof it.height === 'number'
            ? { width: it.width, height: it.height }
            : {}),
          ...(it.title ? { title: it.title } : {}),
        }));
    }

    if (allDegraded) {
      const browser = engineWarnings.find(w => w.engine === 'bing_browser');
      const selected = normaliseEngineList(input.search_engines);
      const direct = engineWarnings.find(w => w.engine === 'bing');
      const bothSelected = selected?.includes('bing') && selected.includes('bing_browser');
      const refusedBeforeSmallSet = insufficientBrowserResults && direct?.code === 'http_403';
      if (!items.length && direct && (refusedBeforeSmallSet || (bothSelected && browser))) {
        const reason = direct.code === 'http_403' ? 'Bing refused the direct search.' : 'The direct Bing search failed.';
        dispatchWarnings.add(reason);
        if (bothSelected && browser?.message) browserFailures.set(browser.code, browser.message);
      }
      if (browser && browserFailures.has(browser.code)) browser.in_warning = true;
      data.warning = [...dispatchWarnings, ...browserFailures.values()].join(' ') || 'all engines failed or no results';
    }

    if (ultraFastMiss) {
      data.notice = 'cache miss, retry with search_depth=fast or higher';
    } else if (pageTextNotCached) {
      data.notice = 'page text was not cached for every page this call reads; results without it carry snippets only, retry with search_depth=balanced to read pages';
    }
    noteIncludeContentDeprecated(input, data);

    const answerMode = input.format === 'answer' || input.format === 'stream_answer';
    const sources = answerMode && !ctx.deferResultFilter ? finalResults(input.query, items) : items;
    // Preserve synthesis diagnostics for an originally empty search.
    if (answerMode && (sources.length > 0 || items.length === 0)) {
      const synthResult = await runSynthesis({
        query: displayQuery,
        results: sources,
        samplingServer: ctx.samplingServer,
        maxTotalChars: input.max_total_chars ?? DEFAULT_MAX_TOTAL_CHARS,
      });

      if (synthResult.ok) {
        if (scriptFilterStats.sourceUrls) {
          for (const row of sources) {
            if (synthResult.data.fallback_level !== 1 || synthesisContent(row).trim()) {
              scriptFilterStats.sourceUrls.push(row.url);
            }
          }
        }
        data.answer = synthResult.data.answer;
        if (synthResult.data.citations.length > 0) {
          data.citations = synthResult.data.citations;
        }
        if (synthResult.data.synthesis_status) {
          data.synthesis_status = synthResult.data.synthesis_status;
          data.synthesis_provider = synthResult.data.synthesis_provider;
          data.synthesis_model = synthResult.data.synthesis_model;
          data.synthesis_advice = synthResult.data.synthesis_advice;
        }
      }
      const synthesisWarning = synthResult.ok
        ? synthResult.data.warning
        : `Synthesis failed: ${synthResult.error_reason}`;
      if (synthesisWarning) {
        const prefix = data.warning?.replace(/[.]?$/, '. ');
        data.warning = (prefix ?? '') + synthesisWarning;
      }

      if (input.format === 'stream_answer') {
        data.streaming = true;
      }
    } else if (!answerMode && items.length > 0 && contentFetched) {
      await applyEvidenceDefault(input, data, items, displayQuery);
    }

    if (answerMode && !input.include_full_markdown) {
      for (const r of items) {
        if (r.markdown_content !== undefined) r.markdown_content = undefined;
      }
    }

    if (input.citation_format) {
      if (!data.citations || data.citations.length === 0) {
        const built: Citation[] = sources.map((r, i) => ({
          index: i + 1,
          url: r.url,
          title: r.title,
          snippet: r.snippet,
        }));
        if (built.length > 0) data.citations = built;
      }
      if (input.citation_format === 'anthropic_tags' && data.citations && data.citations.length > 0 && !data.citations_xml) {
        data.citations_xml = renderCitationsXml(data.citations);
      }
    }

    if (!ctx.deferResultFilter && !items.length && poolReasons.has(OFF_QUERY_REASON)) {
      return finishSearch(input.query, {
        ok: true, data: { status: 'failed', reason: 'off_query', ...data },
      }, scriptFilterStats.dropped);
    }
    const result = withSearchStatus({ ok: true, data });
    if (ctx.deferResultFilter) return result;
    return orderByObjective(finishSearch(input.query, result, scriptFilterStats.dropped), input.objective);
  }
}
