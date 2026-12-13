import { orderByObjective } from '../objective.js';
import { finishSearch } from '../bing-script.js';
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
import { buildStructuredFallback } from '../answer-synthesis.js';
import { renderCitationsXml } from '../citations.js';
import { canonicalResultUrl } from '../dedup.js';
import { mergeResults } from './merge.js';
import { capMergedPageReads } from '../page-read.js';
import { readObjectiveTargets, readsFollowObjective, restorePageReads } from '../objective-reads.js';
import { searchReadOptions } from '../core/core-provider.js';
import { applyEvidenceDefault } from '../evidence.js';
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
    return orderByObjective(await this.searchAndFilter(input, ctx), input.objective);
  }

  private async searchAndFilter(input: SearchInput, ctx: SearchContext): Promise<StageResult<SearchOutput>> {
    const sourceUrls: string[] = [];
    const answerMode = input.format === 'answer' || input.format === 'stream_answer';
    const scriptFilterStats = { dropped: 0, ...(answerMode && { sourceUrls }) };
    const result = await this.searchBatch(input, { ...ctx, scriptFilterStats });
    const key = (url: string) => canonicalResultUrl(url).key;
    const finished = finishSearch(input.query, result, scriptFilterStats.dropped, key);
    if (!result.ok || !finished.ok || !result.data.answer) return finished;

    const data = finished.data;
    if (data.results.length === result.data.results.length) return finished;

    const visible = new Set(data.results);
    const removed = new Set(result.data.results.filter(row => !visible.has(row)).map(row => key(row.url)));
    if (!sourceUrls.some(url => removed.has(key(url)))) return finished;

    const fallback = buildStructuredFallback(data.results, data.query);
    if (fallback.answer) {
      data.answer = fallback.answer;
      data.citations = fallback.citations;
      if (input.citation_format === 'anthropic_tags') data.citations_xml = renderCitationsXml(fallback.citations);
    } else {
      delete data.answer;
      delete data.citations;
      delete data.citations_xml;
    }
    return finished;
  }

  private async searchBatch(input: SearchInput, ctx: SearchContext): Promise<StageResult<SearchOutput>> {
    const start = Date.now();
    const callContext = {
      ...ctx,
      ...(this.searxngAvailable && { skipLastResort: true }),
      offQueryRenewed: new Set<string>(),
      deferResultFilter: true,
      scriptSources: new Map<string, object>(),
      ...(readsFollowObjective(input) && { pageReads: new Map(), objectiveReads: new Map() }),
    };
    const coreResult = await this.core.search(input, callContext);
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
      searxngResult = await this.searxng.search(input, callContext);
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
      scriptSources: callContext.scriptSources,
    });

    const totalTime = Math.max(
      coreResult.data.total_time_ms,
      searxngResult.data.total_time_ms,
    );

    const paths = [coreResult.data.ranking_path, searxngResult.data.ranking_path];
    const data: SearchOutput = {
      ...coreResult.data,
      ranking_path: paths.includes('ml') ? 'ml' : 'standard',
      results: capMergedPageReads(input, merged.results),
      engines_used: merged.engines_used,
      total_time_ms: totalTime,
      fallback_signal: signalLabel,
    };

    // Each backend read its own objective top N; the merge can rank a page
    // neither read into the top N, so the merged reply reads its own.
    if (callContext.pageReads && callContext.objectiveReads) {
      const restored = restorePageReads(callContext.pageReads, merged.results);
      const answerMode = input.format === 'answer' || input.format === 'stream_answer';
      // An answer was already written and its page text is not returned: read nothing.
      const router = answerMode && !input.include_full_markdown ? undefined : ctx.router;
      const guided = await readObjectiveTargets(input, restored, router, searchReadOptions(input, start), callContext.objectiveReads);
      data.results = guided.items;
      if (answerMode) {
        if (!input.include_full_markdown) {
          for (const r of data.results) r.markdown_content = undefined;
        }
      } else {
        delete data.evidence;
        delete data.citations;
        delete data.citations_xml;
        await applyEvidenceDefault(input, data, data.results, data.query);
      }
    }

    if (merged.engine_outcomes) {
      data.engine_outcomes = merged.engine_outcomes;
    } else {
      delete data.engine_outcomes;
    }

    if (searxngResult.data.warning && !data.warning) {
      data.warning = searxngResult.data.warning;
    }

    // On the merge path the fallback counts as failed when any of its own
    // engines failed; a fallback that answered cleanly, even with nothing, did not.
    const fbReason = searxngResult.data.reason;
    return withFallback(data, fbReason === 'all_engines_failed' || fbReason === 'some_engines_failed');
  }
}
