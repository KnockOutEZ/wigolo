import type {
  SearchProvider,
  SearchContext,
} from '../../providers/search-provider.js';
import type {
  SearchInput,
  SearchOutput,
  StageResult,
} from '../../types.js';
import { createLogger } from '../../logger.js';
import { evaluateSignals } from './signals.js';
import { isOffQueryAfterRanking, OFF_QUERY_REASON } from '../core/off-query.js';
import { normalizeQueryVariants } from '../query.js';
import { mergeResults } from './merge.js';
import { applyRequestedCitations } from '../evidence.js';
import { capMergedPageReads } from '../page-read.js';
import { withSearchStatus, engineCountsFromTelemetry } from '../status.js';
import { LEGACY_NO_RESULTS_REASON } from '../legacy/searxng-orchestrator.js';

const log = createLogger('hybrid');

/**
 * Actionable message surfaced per-request when a fallback signal fires in
 * hybrid mode but the search-engine sidecar is not available. Names BOTH fixes
 * because stderr boot lines are invisible to MCP callers (D1). Capability
 * language only.
 */
const SIDECAR_UNAVAILABLE_WARNING =
  'A stronger fallback search was wanted but the search engine sidecar is not available. ' +
  'To enable it, set WIGOLO_SEARXNG_URL to an external instance, or run `wigolo warmup --searxng` to install it.';

export class HybridSearchProvider implements SearchProvider {
  readonly name = 'hybrid' as const;

  constructor(
    private readonly core: SearchProvider,
    private readonly searxng: SearchProvider,
    /**
     * Whether the sidecar can actually serve the fallback (external URL or an
     * installed, ready process). Defaults true so the merge path is exercised
     * unchanged; when false and a signal fires, the fallback is SKIPPED and a
     * per-request warning is attached instead (D1 degrade).
     */
    private readonly searxngAvailable: boolean = true,
  ) {}

  async search(
    input: SearchInput,
    ctx: SearchContext,
  ): Promise<StageResult<SearchOutput>> {
    const pendingSearchWrites: Array<() => void> = [];
    const result = await this.searchAndMerge(input, { ...ctx, pendingSearchWrites });
    if (result.ok && result.data.results.length > 0) {
      for (const write of pendingSearchWrites) write();
    }
    return result;
  }

  private async searchAndMerge(input: SearchInput, ctx: SearchContext): Promise<StageResult<SearchOutput>> {
    const coreResult = await this.core.search(input, ctx);
    if (!coreResult.ok) {
      log.warn('core search failed; not running fallback', {
        error: coreResult.error,
        reason: coreResult.error_reason,
      });
      return coreResult;
    }

    const fired = evaluateSignals(input, coreResult.data);

    if (fired.length === 0) {
      log.debug('no fallback signal fired; returning core result');
      return {
        ok: true,
        data: { ...coreResult.data, fallback_signal: null },
      };
    }

    const signalLabel = fired.join('+');

    // D1 degrade: a signal fired but the sidecar can't serve the fallback. Skip
    // it and surface a per-request, actionable warning rather than searching
    // with empty engines (which returns junk).
    if (!this.searxngAvailable) {
      log.warn('fallback signal fired but search engine sidecar unavailable; skipping fallback', {
        signals: fired,
      });
      const data: SearchOutput = { ...coreResult.data, fallback_signal: signalLabel };
      if (!data.warning) data.warning = SIDECAR_UNAVAILABLE_WARNING;
      return { ok: true, data };
    }

    log.info('fallback signal fired; running searxng', { signals: fired });

    // The fallback counts as one more engine in the status.
    const withFallback = (data: SearchOutput, fallbackFailed: boolean): StageResult<SearchOutput> => {
      const core = engineCountsFromTelemetry(data);
      return withSearchStatus(
        { ok: true, data },
        { total: core.total + 1, failed: core.failed + (fallbackFailed ? 1 : 0) },
      );
    };

    let searxngResult: StageResult<SearchOutput>;
    try {
      searxngResult = await this.searxng.search(input, ctx);
    } catch (err) {
      log.warn('searxng fallback threw; returning core result', {
        error: String(err),
        signals: fired,
      });
      return withFallback({ ...coreResult.data, fallback_signal: signalLabel }, true);
    }

    if (!searxngResult.ok) {
      log.warn('searxng fallback failed; returning core result', {
        error: searxngResult.error,
        reason: searxngResult.error_reason,
        signals: fired,
      });
      // A zero-result error with no engine errors means the fallback answered with nothing.
      const answeredEmpty =
        searxngResult.error === 'no_results' && searxngResult.error_reason === LEGACY_NO_RESULTS_REASON;
      return withFallback({ ...coreResult.data, fallback_signal: signalLabel }, !answeredEmpty);
    }

    const merged = mergeResults(coreResult.data, searxngResult.data, {
      maxResults: input.max_results,
    });

    const totalTime = Math.max(
      coreResult.data.total_time_ms,
      searxngResult.data.total_time_ms,
    );

    const queries = normalizeQueryVariants(input.query);
    const fresh = merged.results.filter(page => !page.cached);
    if (!input.exact_match && fresh.length > 0 && isOffQueryAfterRanking(queries, fresh)) {
      // Keep search diagnostics. Answers, images and citations from core describe an earlier set.
      const core = coreResult.data;
      const pool = core.engine_pool;
      const refused: SearchOutput = {
        query: core.query,
        results: [],
        engines_used: merged.engines_used,
        total_time_ms: totalTime,
        response_time_ms: totalTime,
        search_time_ms: core.search_time_ms,
        fetch_time_ms: core.fetch_time_ms,
        queries_executed: core.queries_executed,
        query_understanding: core.query_understanding,
        engine_outcomes: merged.engine_outcomes,
        engine_telemetry: core.engine_telemetry,
        engine_warnings: core.engine_warnings,
        notice: core.notice,
        engine_pool: {
          healthy: pool?.healthy ?? 0,
          total: pool?.total ?? 0,
          degraded: true,
          reasons: [...new Set([...(pool?.reasons ?? []), OFF_QUERY_REASON])],
        },
        warning: 'all engines failed or no results',
        fallback_signal: signalLabel,
        ...(input.include_images || input.category === 'images' ? { images: [] } : {}),
      };
      return withSearchStatus({ ok: true, data: refused });
    }

    const data: SearchOutput = {
      ...coreResult.data,
      results: capMergedPageReads(input, merged.results),
      engines_used: merged.engines_used,
      total_time_ms: totalTime,
      fallback_signal: signalLabel,
    };

    if (merged.engine_outcomes) {
      data.engine_outcomes = merged.engine_outcomes;
    } else {
      delete data.engine_outcomes;
    }

    if (coreResult.data.results.length === 0 && merged.results.length > 0) {
      // Only the fallback synthesized from the pages we are returning.
      const fallback = searxngResult.data;
      const returnedUrls = new Set(data.results.map(page => page.url));
      data.answer = fallback.answer;
      data.warning = fallback.warning;
      data.evidence = fallback.evidence?.filter(passage => returnedUrls.has(passage.url));
      data.citations = fallback.citations?.filter(citation => returnedUrls.has(citation.url));
      delete data.citations_xml;
      applyRequestedCitations(input.citation_format, data);
    } else if (searxngResult.data.warning && !data.warning) {
      data.warning = searxngResult.data.warning;
    }

    // On the merge path the fallback counts as failed when any of its own
    // engines failed; a fallback that answered cleanly, even with nothing, did not.
    const fbReason = searxngResult.data.reason;
    return withFallback(data, fbReason === 'all_engines_failed' || fbReason === 'some_engines_failed');
  }
}
