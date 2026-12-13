import { orderByObjective } from '../objective.js';
import { matchesCaller } from '../core/off-query.js';
import { finalResults, finishSearch, latinOnly, markDispatch } from '../bing-script.js';
import type {
  SearchInput,
  SearchOutput,
  SearchResultItem,
  RawSearchResult,
  SearchEngine,
  StageResult,
  Mode,
} from '../../types.js';
import type { SmartRouter } from '../../fetch/router.js';
import type { SearchContext } from '../../providers/search-provider.js';
import { canonicalResultUrl, deduplicateResults, scriptByUrl } from '../dedup.js';
import { decomposeQuery } from '../query.js';
import { validateLinks } from '../validator.js';
import { rerankResults } from '../rerank.js';
import { applyAllFilters } from '../filters.js';
import { runSynthesis } from '../answer-synthesis.js';
import { applyEvidenceDefault } from '../evidence.js';
import { normalizeQueries, fanOutSearch, synthesizeIntent, expandIfSingle, hasGeneratedSuffix } from '../multi-query.js';
import { withSearchStatus, type EngineCounts } from '../status.js';
import { filterByLanguageWithFallback } from '../language-filter.js';
import { hasRecencyIntent } from '../reranker/recency.js';
import { buildSearchCacheKey, cacheSearchResults, getCachedSearchResults } from '../../cache/store.js';
import { normaliseEngineList } from '../../util/engine-list.js';
import { fetchContentForResults, type FetchContentContext } from '../content-fetch.js';
import { readObjectiveTargets, recordPageReads, startObjectiveReads, type ObjectiveReadMemo } from '../objective-reads.js';
import { pageReadPlan } from '../page-read.js';
import { getConfig } from '../../config.js';
import { resolveMode } from '../../util/mode.js';
import { createLogger } from '../../logger.js';

const log = createLogger('search');

const DEFAULT_MAX_RESULTS = 5;
const MAX_RESULTS_CAP = 20;
const DEFAULT_CONTENT_MAX_CHARS = 30000;
const DEFAULT_MAX_TOTAL_CHARS = 50000;

// collect the set of URLs whose RAW (pre-dedup) title+snippet matched any
// exact phrase across any engine. Used to rescue URLs whose dedup-collapsed
// variant happens to lack the phrase even though another engine's copy had it.
function collectExactMatchUrls(
  results: RawSearchResult[],
  phrases: string[],
): Set<string> {
  const hits = new Set<string>();
  if (phrases.length === 0) return hits;
  for (const r of results) {
    const hay = `${r.title} ${r.snippet}`.toLowerCase();
    if (phrases.some((p) => hay.includes(p))) hits.add(r.url);
  }
  return hits;
}

// when format=answer/stream_answer, the synthesized answer + citations are
// the contract. Per-result markdown_content is pure overhead (~3× cost in the
// bench) — drop it unless the caller explicitly asked for include_full_markdown.
// Exported for direct unit testing — keeps the strip behavior pinned across
// all current and future legacy call sites.
export function stripMarkdownBodiesForAnswerMode(
  input: SearchInput,
  results: SearchResultItem[],
): void {
  // Self-protect: only strip in answer mode. All current call sites are
  // already gated by `format === 'answer' || 'stream_answer'`, but the guard
  // here keeps the function safe to call from any future legacy path.
  if (input.format !== 'answer' && input.format !== 'stream_answer') return;
  if (input.include_full_markdown) return;
  for (const r of results) {
    if (r.markdown_content !== undefined) r.markdown_content = undefined;
  }
}

/**
 * The configured instance was queried but produced nothing because it errored,
 * so every result came from the fallback engines. Say so instead of serving
 * them silently. An instance that answered with zero results stays quiet.
 */
/** The reason on a zero-result error when no engine failed: the engines answered with nothing. */
export const LEGACY_NO_RESULTS_REASON = 'No results found';

function instanceFailureWarning(
  engines: SearchEngine[],
  enginesUsed: Iterable<string>,
  errors: string[],
): string | undefined {
  if (!engines.some((e) => e.name === 'searxng')) return undefined;
  if ([...enginesUsed].includes('searxng')) return undefined;
  const failure = errors.find((e) => /^searxng[:(]/.test(e));
  if (!failure) return undefined;
  const reason = failure.slice(failure.indexOf(':') + 1).trim();
  return `Search engine instance failed (${reason}); results come from fallback engines only.`;
}

// The legacy fan-out keeps no per-engine telemetry; its error strings start
// with the engine name ("bing: ..." or "bing(query): ...").
function legacyEngineCounts(attempted: number, errors: string[]): EngineCounts {
  const failed = new Set(errors.map((e) => /^[^(:]+/.exec(e)?.[0] ?? e)).size;
  return { total: Math.max(attempted, failed), failed };
}

// Stored sets are filtered and capped, so the key carries every option that
// shapes the set; a narrower request's set never answers a broader one, and a
// hit needs no re-filtering. The mode is always set, so a legacy key never
// equals a bare query: rows from older builds (query-only keys) are never read
// and age out with their TTL. JSON keeps a query list apart from a string
// that contains " | ", and a string apart from a list.
export function legacyCacheKey(query: string | string[], input: SearchInput, mode: Mode): string {
  return buildSearchCacheKey(JSON.stringify(query), {
    category: input.category,
    include_domains: input.include_domains,
    exclude_domains: input.exclude_domains,
    max_results: input.max_results,
    from_date: input.from_date,
    to_date: input.to_date,
    language: input.language,
    time_range: input.time_range,
    exact_match: input.exact_match,
    search_engines: input.search_engines,
    mode,
    search_depth: input.search_depth === 'deep' ? 'deep' : undefined,
  });
}

// A call that does not read pages must not get page text an earlier call stored.
function withoutPageText(results: SearchResultItem[]): SearchResultItem[] {
  return results.map(({ markdown_content, fetch_failed, content_truncated, content_from_snippet, ...rest }) => rest);
}

function noResults(errors: string[]): StageResult<SearchOutput> {
  return {
    ok: false,
    error: 'no_results',
    error_reason: errors.length > 0 ? errors.join('; ') : LEGACY_NO_RESULTS_REASON,
    stage: 'search',
  };
}

export async function runSearxngSearch(
  input: SearchInput,
  ctx: SearchContext,
): Promise<StageResult<SearchOutput>> {
  const errors: string[] = [];
  const result = await runLegacyBatch(input, ctx, errors);
  if (ctx.deferResultFilter) return result;
  const finished = finishSearch(input.query, result);
  if (input.format !== 'answer' && input.format !== 'stream_answer' &&
      result.ok && result.data.results.length && finished.ok && !finished.data.results.length) {
    return noResults(errors);
  }
  return orderByObjective(finished, input.objective);
}

async function runLegacyBatch(input: SearchInput, ctx: SearchContext, errors: string[]): Promise<StageResult<SearchOutput>> {
  const { engines, router, backendStatus, samplingServer, onProgress } = ctx;
  const mode = resolveMode(input.mode);
  const start = Date.now();
  const config = getConfig();

  const RETIRED_FORMATS = new Set(['full', 'context', 'highlights']);
  const VALID_FORMATS = new Set(['answer', 'stream_answer']);

  if (input.format != null) {
    const fmt = String(input.format);
    if (RETIRED_FORMATS.has(fmt)) {
      return {
        ok: false,
        error: 'invalid_format',
        error_reason: `format renamed; omit it (evidence needs read: 1-3) or pass 'answer'/'stream_answer' for synthesis`,
        stage: 'search',
      };
    }
    if (!VALID_FORMATS.has(fmt)) {
      return {
        ok: false,
        error: 'invalid_format',
        error_reason: `unknown format='${fmt}'. Valid: omit (result list), 'answer', 'stream_answer'`,
        stage: 'search',
      };
    }
  }

  const maxResults = Math.min(input.max_results ?? DEFAULT_MAX_RESULTS, MAX_RESULTS_CAP);
  // An image result's url is its source page, not the asset; never read it.
  const readPlan = pageReadPlan(input);
  const includeContent = readPlan.read && input.category !== 'images';
  const contentMaxChars = input.content_max_chars ?? DEFAULT_CONTENT_MAX_CHARS;
  const maxContentChars = input.max_content_chars;
  const maxTotalChars = input.max_total_chars ?? DEFAULT_MAX_TOTAL_CHARS;
  const totalTimeoutMs = config.searchTotalTimeoutMs;
  const fetchTimeoutMs = config.searchFetchTimeoutMs;
  // A function: recency intent below can turn on force_refresh.
  const readOptions = (): FetchContentContext => ({
    contentMaxChars,
    maxContentChars,
    maxTotalChars,
    fetchTimeoutMs,
    totalDeadline: start + totalTimeoutMs,
    forceRefresh: input.force_refresh ?? false,
  });
  // Objective reads are extra page loads: they get the stage budget core
  // search gives its reads, not the legacy per-page timeout alone.
  const objectiveReadOptions = (): FetchContentContext => ({
    ...readOptions(),
    stageBudgetMs: input.search_depth === 'deep' ? config.searchStageBudgetDeepMs : config.searchStageBudgetBalancedMs,
  });
  const objectiveReads: ObjectiveReadMemo = ctx.objectiveReads ?? new Map();

  // when the query has temporal intent ("latest", "recent", "this week", current year),
  // bypass cache and constrain engines to recent results. Existing recency-boost in rerank
  // already biases newer published_date once results land; this gates the upstream retrieval.
  {
    const queryStr = Array.isArray(input.query) ? input.query.join(' ') : input.query;
    if (typeof queryStr === 'string' && hasRecencyIntent(queryStr)) {
      if (input.force_refresh !== false) input.force_refresh = true;
      if (!input.time_range) input.time_range = 'week';
    }
  }

  // Progress notifications are only emitted for stream_answer format
  const streamProgress = input.format === 'stream_answer' ? onProgress : undefined;
  const emit = async (progress: number, total: number, message: string): Promise<void> => {
    if (!streamProgress) return;
    try {
      await streamProgress({ progress, total, message });
    } catch (err) {
      log.debug('progress notification failed', { error: String(err) });
    }
  };

  // exact_match: wrap each query string in double quotes so engines that
  // honour `"..."` filter to phrase matches. Post-filter below drops any
  // result whose title+snippet lacks the unquoted phrase.
  const exactPhrases: string[] = [];
  if (input.exact_match) {
    if (typeof input.query === 'string') {
      const trimmed = input.query.trim().replace(/^"|"$/g, '');
      if (trimmed) exactPhrases.push(trimmed.toLowerCase());
      input.query = trimmed ? `"${trimmed}"` : input.query;
    } else if (Array.isArray(input.query)) {
      const quoted: string[] = [];
      for (const q of input.query) {
        if (typeof q !== 'string') {
          quoted.push(q as unknown as string);
          continue;
        }
        const trimmed = q.trim().replace(/^"|"$/g, '');
        if (trimmed) exactPhrases.push(trimmed.toLowerCase());
        quoted.push(trimmed ? `"${trimmed}"` : q);
      }
      input.query = quoted;
    }
  }

  let normalizedQuery: string | string[] = input.query;
  let autoExpanded = false;
  if (mode !== 'cache' && typeof normalizedQuery === 'string') {
    normalizedQuery = expandIfSingle(normalizedQuery);
    autoExpanded = true;
  }

  const isMultiQuery = Array.isArray(normalizedQuery);

  // --- Multi-query path ---
  if (isMultiQuery) {
    const normalizedQueries = normalizeQueries(normalizedQuery as string[]);

    if (normalizedQueries.length === 0) {
      return {
        ok: false,
        error: 'invalid_input',
        error_reason: 'All queries were empty after normalization',
        stage: 'search',
      };
    }

    const displayQuery = autoExpanded && typeof input.query === 'string'
      ? input.query
      : normalizedQueries[0];
    const cacheKey = legacyCacheKey(normalizedQueries, input, mode);

    const staleMaxSeconds = mode === 'cache' ? config.fastStaleMaxHours * 3600 : 0;
    const cached = input.force_refresh
      ? null
      : getCachedSearchResults(cacheKey, { staleMaxSeconds });
    if (cached && !includeContent) {
      log.info('serving multi-query search results from cache', {
        queries: normalizedQueries,
        stale: cached.stale ?? false,
      });
      const stamped: SearchResultItem[] = withoutPageText(cached.results).slice(0, maxResults).map(r => ({
        ...r,
        cached: true,
        cached_at: cached.searched_at,
        ...(cached.stale ? { stale: true } : {}),
      }));
      const _elapsedMq1 = Date.now() - start;
      const output: SearchOutput = {
        ranking_path: 'cache',
        results: stamped,
        query: displayQuery,
        engines_used: cached.engines_used,
        total_time_ms: _elapsedMq1,
        response_time_ms: _elapsedMq1,
        queries_executed: normalizedQueries,
      };
      const warning = backendStatus?.consumeWarning();
      if (warning) output.warning = warning;
      if (input.format === 'answer' || input.format === 'stream_answer') {
        const synth = await runSynthesis({
          query: displayQuery,
          results: output.results,
          samplingServer,
          maxTotalChars,
        });
        if (!synth.ok) {
          output.error = synth.error;
          (output as unknown as Record<string, unknown>).error_reason = synth.error_reason;
          (output as unknown as Record<string, unknown>).stage = synth.stage;
          if (synth.hint) (output as unknown as Record<string, unknown>).hint = synth.hint;
        } else {
          output.answer = synth.data.answer;
          output.citations = synth.data.citations;
          if (input.format === 'stream_answer') output.streaming = true;
          if (synth.data.warning) {
            output.warning = output.warning ? `${output.warning}; ${synth.data.warning}` : synth.data.warning;
          }
        }
        stripMarkdownBodiesForAnswerMode(input, output.results);
      } else if (includeContent && output.results.length > 0 && mode !== 'cache') {
        await applyEvidenceDefault(input, output, output.results, displayQuery);
      }
      return withSearchStatus({ ok: true, data: output });
    }

    let activeEngines = engines;
    if (input.search_engines && input.search_engines.length > 0) {
      const wanted = normaliseEngineList(input.search_engines) ?? [];
      activeEngines = engines.filter(e => wanted.includes(e.name.toLowerCase()));
      if (activeEngines.length === 0) {
        log.warn('no engines matched search_engines filter, using all', { requested: input.search_engines });
        activeEngines = engines;
      }
    }

    await emit(1, 5, `Running ${normalizedQueries.length} search queries across engines...`);

    const checkSuffixes = autoExpanded && !input.exact_match && !ctx.deferResultFilter &&
      hasGeneratedSuffix(normalizedQueries);
    const directUrls = new Set<string>();
    const { results: rawResults, enginesUsed, errors: batchErrors, attempted } = await fanOutSearch(
      normalizedQueries,
      mode === 'cache' ? activeEngines.slice(0, 1) : activeEngines,
      {
        onResult: checkSuffixes ? (query, page) => {
          if (query === normalizedQueries[0]) directUrls.add(canonicalResultUrl(page.url).key);
        } : undefined,
        originalQuery: autoExpanded ? displayQuery : undefined,
        offQueryRenewed: ctx.offQueryRenewed,
        maxResults,
        timeRange: input.time_range,
        language: input.language,
        includeDomains: input.include_domains,
        excludeDomains: input.exclude_domains,
        fromDate: input.from_date,
        toDate: input.to_date,
        category: input.category,
      },
    );

    errors.push(...batchErrors);

    const filterTargetMq = (input.language ?? 'en').slice(0, 2).toLowerCase();
    const filteredMq = filterByLanguageWithFallback(rawResults, {
      target: filterTargetMq,
      dropThreshold: 0.7,
    });
    const filterWarningsMq = filteredMq.warnings.join('; ');
    const filteredRaw = filteredMq.results;

    if (filteredRaw.length === 0 && input.format !== 'answer' && input.format !== 'stream_answer') {
      return noResults(errors);
    }

    await emit(2, 5, `Deduplicating and ranking ${filteredRaw.length} results...`);

    // snapshot the URLs that matched the phrase pre-dedup so we can
    // rescue results whose post-dedup variant lacks the phrase.
    const exactMatchUrlsMq = collectExactMatchUrls(filteredRaw, exactPhrases);

    let merged = deduplicateResults(filteredRaw);
    const restoreScript = scriptByUrl([...rawResults, ...merged], ctx.scriptSources);

    merged = applyAllFilters(merged, {
      includeDomains: input.include_domains,
      excludeDomains: input.exclude_domains,
      fromDate: input.from_date,
      toDate: input.to_date,
      category: input.category,
    });

    if (exactPhrases.length > 0) {
      merged = merged.filter((r) => {
        if (exactMatchUrlsMq.has(r.url)) return true;
        const hay = `${r.title} ${r.snippet}`.toLowerCase();
        return exactPhrases.some((p) => hay.includes(p));
      });
    }

    const intentString = synthesizeIntent(normalizedQueries);
    let rescored = false;
    merged = await rerankResults(intentString, merged, {
      skip: mode === 'cache',
      useReranker: input.search_depth === 'deep',
      onReranked: () => { rescored = true; },
    });
    if (mode !== 'cache') merged = await validateLinks(merged);
    merged = merged.slice(0, maxResults);

    let results: SearchResultItem[] = merged.map(m => restoreScript({
      title: m.title,
      url: m.url,
      snippet: m.snippet,
      relevance_score: m.relevance_score,
      ...(m.published_date ? { published_date: m.published_date } : {}),
    }));

    const searchElapsed = Date.now() - start;
    let fetchElapsed = 0;

    if (includeContent && results.length > 0) {
      await emit(3, 5, `Fetching content from ${results.length} sources...`);
      const fetchStart = Date.now();
      const keywordReads = readPlan.exact ? results.slice(0, readPlan.limit) : results;
      startObjectiveReads(input, results, keywordReads, router, objectiveReadOptions(), objectiveReads);
      await fetchContentForResults(keywordReads, router, {
        ...readOptions(),
        maxFetches: readPlan.limit,
      });
      fetchElapsed = Date.now() - fetchStart;
    }

    // A zero-result run must not be served back later as "empty", and a set
    // built while an engine failed is incomplete: a hit would skip the retry
    // and drop the failure from the status and warning.
    if (results.length > 0 && errors.length === 0) {
      try {
        cacheSearchResults(cacheKey, results, enginesUsed);
      } catch (err) {
        log.warn('failed to cache multi-query search results', { error: String(err) });
      }
    }

    // Explicit arrays share this cache key and must see the full set.
    if (checkSuffixes) {
      results = results.filter(page =>
        directUrls.has(canonicalResultUrl(page.url).key) || matchesCaller(displayQuery, page),
      );
      if (!results.length && input.format !== 'answer' && input.format !== 'stream_answer') {
        return { ok: false, error: 'no_results', error_reason: LEGACY_NO_RESULTS_REASON, stage: 'search' };
      }
    }

    // Objective reads change this response only: the row above keeps the keyword-order reads.
    if (includeContent && results.length > 0) {
      const guidedStart = Date.now();
      const guided = await readObjectiveTargets(input, results, router, objectiveReadOptions(), objectiveReads);
      results = guided.items;
      if (guided.read > 0) fetchElapsed += Date.now() - guidedStart;
      recordPageReads(ctx.pageReads, results);
    }

    const _elapsedMq2 = Date.now() - start;
    const output: SearchOutput = {
      ranking_path: rescored ? 'ml' : 'standard',
      results,
      query: displayQuery,
      engines_used: enginesUsed,
      total_time_ms: _elapsedMq2,
      response_time_ms: _elapsedMq2,
      search_time_ms: searchElapsed,
      fetch_time_ms: fetchElapsed,
      queries_executed: normalizedQueries,
    };
    const combinedMq = [
      filterWarningsMq,
      instanceFailureWarning(activeEngines, enginesUsed, errors),
      backendStatus?.consumeWarning(),
    ].filter(Boolean).join('; ');
    if (combinedMq) output.warning = combinedMq;
    if (input.format === 'answer' || input.format === 'stream_answer') {
      const sources = ctx.deferResultFilter ? results : finalResults(input.query, results);
      if (results.length && !sources.length) {
        stripMarkdownBodiesForAnswerMode(input, results);
        return withSearchStatus({ ok: true, data: output }, legacyEngineCounts(attempted, errors));
      }
      const synth = await runSynthesis({
        query: displayQuery,
        results: sources,
        samplingServer,
        maxTotalChars,
      });
      if (!synth.ok) {
        output.error = synth.error;
        (output as unknown as Record<string, unknown>).error_reason = synth.error_reason;
        (output as unknown as Record<string, unknown>).stage = synth.stage;
        if (synth.hint) (output as unknown as Record<string, unknown>).hint = synth.hint;
      } else {
        output.answer = synth.data.answer;
        output.citations = synth.data.citations;
        if (input.format === 'stream_answer') output.streaming = true;
        if (synth.data.warning) {
          output.warning = output.warning ? `${output.warning}; ${synth.data.warning}` : synth.data.warning;
        }
      }
      stripMarkdownBodiesForAnswerMode(input, results);
    } else if (includeContent && results.length > 0 && mode !== 'cache') {
      await applyEvidenceDefault(input, output, results, displayQuery);
    }
    return withSearchStatus({ ok: true, data: output }, legacyEngineCounts(attempted, errors));
  }

  // --- Single-query path ---
  // Reachable only via mode='cache' with a string input. default/stealth string inputs
  // are converted to string[] by expandIfSingle above and handled by the multi-query path.
  const queryStr = input.query as string;

  const staleMaxSeconds = mode === 'cache' ? config.fastStaleMaxHours * 3600 : 0;
  const cached = input.force_refresh
    ? null
    : getCachedSearchResults(legacyCacheKey(queryStr, input, mode), { staleMaxSeconds });
  if (cached && !includeContent) {
    log.info('serving search results from cache', {
      query: queryStr,
      stale: cached.stale ?? false,
    });
    const stamped: SearchResultItem[] = withoutPageText(cached.results).slice(0, maxResults).map(r => ({
      ...r,
      cached: true,
      cached_at: cached.searched_at,
      ...(cached.stale ? { stale: true } : {}),
    }));
    const _elapsedSq1 = Date.now() - start;
    const output: SearchOutput = {
      ranking_path: 'cache',
      results: stamped,
      query: queryStr,
      engines_used: cached.engines_used,
      total_time_ms: _elapsedSq1,
      response_time_ms: _elapsedSq1,
    };
    const warning = backendStatus?.consumeWarning();
    if (warning) output.warning = warning;
    if (input.format === 'answer' || input.format === 'stream_answer') {
      const synth = await runSynthesis({
        query: queryStr,
        results: output.results,
        samplingServer,
        maxTotalChars,
      });
      if (!synth.ok) {
        output.error = synth.error;
        (output as unknown as Record<string, unknown>).error_reason = synth.error_reason;
        (output as unknown as Record<string, unknown>).stage = synth.stage;
        if (synth.hint) (output as unknown as Record<string, unknown>).hint = synth.hint;
      } else {
        output.answer = synth.data.answer;
        output.citations = synth.data.citations;
        if (input.format === 'stream_answer') output.streaming = true;
        if (synth.data.warning) {
          output.warning = output.warning ? `${output.warning}; ${synth.data.warning}` : synth.data.warning;
        }
      }
      stripMarkdownBodiesForAnswerMode(input, output.results);
    } else if (includeContent && output.results.length > 0 && mode !== 'cache') {
      await applyEvidenceDefault(input, output, output.results, queryStr);
    }
    return withSearchStatus({ ok: true, data: output });
  }

  let activeEngines = engines;
  if (input.search_engines && input.search_engines.length > 0) {
    const wanted = normaliseEngineList(input.search_engines) ?? [];
    activeEngines = engines.filter(e => wanted.includes(e.name.toLowerCase()));
    if (activeEngines.length === 0) {
      log.warn('no engines matched search_engines filter, using all', { requested: input.search_engines });
      activeEngines = engines;
    }
  }

  const subQueries = decomposeQuery(queryStr);
  log.debug('query decomposition', { original: queryStr, parts: subQueries.length });

  const effectiveEngines = mode === 'cache' ? activeEngines.slice(0, 1) : activeEngines;

  await emit(1, 5, `Running ${subQueries.length} search queries across ${effectiveEngines.length} engines...`);

  const allRaw: RawSearchResult[] = [];
  const enginesUsed = new Set<string>();

  const hasFilterAttrition = !!(input.include_domains?.length || input.exclude_domains?.length);
  const overfetchFactor = hasFilterAttrition ? 3 : 2;

  const offQueryRenewed = ctx.offQueryRenewed ?? new Set<string>();
  const searchPromises = effectiveEngines.flatMap(engine =>
    subQueries.map(async (query) => {
      try {
        const results = await engine.search(query, {
          originalQuery: queryStr,
          rawResults: true,
          offQueryRenewed,
          maxResults: maxResults * overfetchFactor,
          timeRange: input.time_range,
          language: input.language,
          includeDomains: input.include_domains,
          excludeDomains: input.exclude_domains,
          fromDate: input.from_date,
          toDate: input.to_date,
          category: input.category,
        });
        for (const r of results) {
          allRaw.push(markDispatch(r, latinOnly(queryStr)));
          enginesUsed.add(engine.name);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log.warn('engine search failed', { engine: engine.name, query, error: msg });
        errors.push(`${engine.name}: ${msg}`);
      }
    }),
  );

  await Promise.allSettled(searchPromises);

  const filterTargetSq = (input.language ?? 'en').slice(0, 2).toLowerCase();
  const filteredSq = filterByLanguageWithFallback(allRaw, {
    target: filterTargetSq,
    dropThreshold: 0.4,
  });
  const filterWarningsSq = filteredSq.warnings.join('; ');
  const filteredAllRaw = filteredSq.results;

  if (filteredAllRaw.length === 0 && input.format !== 'answer' && input.format !== 'stream_answer') {
    return noResults(errors);
  }

  await emit(2, 5, `Deduplicating and ranking ${filteredAllRaw.length} results...`);

  // snapshot exact-phrase hits pre-dedup, then union with post-dedup
  // matches when filtering (same rationale as the multi-query path above).
  const exactMatchUrlsSq = collectExactMatchUrls(filteredAllRaw, exactPhrases);

  let merged = deduplicateResults(filteredAllRaw);
  const restoreScript = scriptByUrl([...allRaw, ...merged], ctx.scriptSources);

  merged = applyAllFilters(merged, {
    includeDomains: input.include_domains,
    excludeDomains: input.exclude_domains,
    fromDate: input.from_date,
    toDate: input.to_date,
    category: input.category,
  });

  if (exactPhrases.length > 0) {
    merged = merged.filter((r) => {
      if (exactMatchUrlsSq.has(r.url)) return true;
      const hay = `${r.title} ${r.snippet}`.toLowerCase();
      return exactPhrases.some((p) => hay.includes(p));
    });
  }

  if (mode !== 'cache') merged = await validateLinks(merged);

  merged = merged.slice(0, maxResults);

  let results: SearchResultItem[] = merged.map(m => restoreScript({
    title: m.title,
    url: m.url,
    snippet: m.snippet,
    relevance_score: m.relevance_score,
    ...(m.published_date ? { published_date: m.published_date } : {}),
  }));

  const searchElapsed = Date.now() - start;
  let fetchElapsed = 0;

  if (includeContent && results.length > 0) {
    await emit(3, 5, `Fetching content from ${results.length} sources...`);
    const fetchStart = Date.now();
    const keywordReads = readPlan.exact ? results.slice(0, readPlan.limit) : results;
    startObjectiveReads(input, results, keywordReads, router, objectiveReadOptions(), objectiveReads);
    await fetchContentForResults(keywordReads, router, {
      ...readOptions(),
      maxFetches: readPlan.limit,
    });
    fetchElapsed = Date.now() - fetchStart;
  }

  if (results.length > 0 && errors.length === 0) {
    try {
      cacheSearchResults(legacyCacheKey(queryStr, input, mode), results, [...enginesUsed]);
    } catch (err) {
      log.warn('failed to cache search results', { error: String(err) });
    }
  }

  if (includeContent && results.length > 0) {
    const guidedStart = Date.now();
    const guided = await readObjectiveTargets(input, results, router, objectiveReadOptions(), objectiveReads);
    results = guided.items;
    if (guided.read > 0) fetchElapsed += Date.now() - guidedStart;
    recordPageReads(ctx.pageReads, results);
  }

  const _elapsedSq2 = Date.now() - start;
  const output: SearchOutput = {
    ranking_path: 'standard',
    results,
    query: queryStr,
    engines_used: [...enginesUsed],
    total_time_ms: _elapsedSq2,
    response_time_ms: _elapsedSq2,
    search_time_ms: searchElapsed,
    fetch_time_ms: fetchElapsed,
  };
  const combinedSq = [
    filterWarningsSq,
    instanceFailureWarning(effectiveEngines, enginesUsed, errors),
    backendStatus?.consumeWarning(),
  ].filter(Boolean).join('; ');
  if (combinedSq) output.warning = combinedSq;
  if (input.format === 'answer' || input.format === 'stream_answer') {
    const sources = ctx.deferResultFilter ? results : finalResults(input.query, results);
    if (results.length && !sources.length) {
      stripMarkdownBodiesForAnswerMode(input, results);
      return withSearchStatus({ ok: true, data: output }, legacyEngineCounts(effectiveEngines.length, errors));
    }
    const synth = await runSynthesis({
      query: queryStr,
      results: sources,
      samplingServer,
      maxTotalChars,
    });
    if (!synth.ok) {
      output.error = synth.error;
      (output as unknown as Record<string, unknown>).error_reason = synth.error_reason;
      (output as unknown as Record<string, unknown>).stage = synth.stage;
      if (synth.hint) (output as unknown as Record<string, unknown>).hint = synth.hint;
    } else {
      output.answer = synth.data.answer;
      output.citations = synth.data.citations;
      if (input.format === 'stream_answer') output.streaming = true;
      if (synth.data.warning) {
        output.warning = output.warning ? `${output.warning}; ${synth.data.warning}` : synth.data.warning;
      }
    }
    stripMarkdownBodiesForAnswerMode(input, results);
  } else if (includeContent && results.length > 0 && mode !== 'cache') {
    await applyEvidenceDefault(input, output, results, queryStr);
  }
  return withSearchStatus({ ok: true, data: output }, legacyEngineCounts(effectiveEngines.length, errors));
}

