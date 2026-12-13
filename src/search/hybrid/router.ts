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
import { canonicalizeUrl } from '../core/canonical-url.js';
import { canonicalResultUrl } from '../dedup.js';
import { mergeResults } from './merge.js';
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

function lastBalancedClose(path: string): number {
  let depth = 0;
  let last = -1;
  for (let i = 0; i < path.length; i++) {
    if (path[i] === '(') depth++;
    if (path[i] === ')' && depth > 0) {
      depth--;
      last = i;
    }
  }
  return last;
}

function linksRemovedSource(answer: string, sourceUrls: string[], visible: SearchOutput['results']): boolean {
  const kept = new Set(visible.map(row => canonicalizeUrl(row.url)));
  const visibleKeys = new Set<string>();
  const removed = new Set<string>();
  for (const original of sourceUrls) {
    const canonical = canonicalizeUrl(original);
    const keys = kept.has(canonical) ? visibleKeys : removed;
    for (const url of [original, canonical]) {
      const parsed = URL.parse(url);
      if (!parsed?.host) continue;
      const host = parsed.host.replace(/^www\./i, '');
      keys.add((host + parsed.pathname.replace(/\/+$/, '')).toLowerCase());
    }
  }

  for (const [run] of answer.toLowerCase().matchAll(/[a-z0-9.\-_~%/:@!$&'()*+,;=?#]+/g)) {
    const candidate = run.replace(/^[([{*_~'"]+/, '')
      .replace(/^(?:https?:\/\/|\/\/)/, '')
      .replace(/^www\./, '')
      .split(/[?#]/, 1)[0];
    const lastClose = lastBalancedClose(candidate);
    for (let end = candidate.length; end > 0; end--) {
      const key = candidate.slice(0, end);
      if (visibleKeys.has(key)) break;
      if (removed.has(key)) return true;
      if (end - 1 === lastClose || !/[.,;:!?)\]}*_~'"/]/.test(candidate[end - 1])) break;
    }
  }
  return false;
}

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
    const sourceUrls: string[] = [];
    const answerMode = input.format === 'answer' || input.format === 'stream_answer';
    const scriptFilterStats = { dropped: 0, ...(answerMode && { sourceUrls }) };
    const result = await this.searchBatch(input, { ...ctx, scriptFilterStats });
    const key = (url: string) => canonicalResultUrl(url).key;
    const finished = finishSearch(input.query, result, scriptFilterStats.dropped, key);
    if (!result.ok || !finished.ok || !result.data.answer) return finished;

    const data = finished.data;
    if (!scriptFilterStats.dropped && data.results.length === result.data.results.length) return finished;

    // XML output can supply citations even when the sample has no numbered references.
    const lostCitation = (data.citations?.length ?? 0) < (result.data.citations?.length ?? 0)
      && /\[\d+\]/.test(result.data.answer);
    if (!lostCitation) {
      for (const row of result.data.results) sourceUrls.push(row.url);
      if (!linksRemovedSource(result.data.answer, sourceUrls, data.results)) return finished;
    }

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
    const callContext = {
      ...ctx,
      ...(this.searxngAvailable && { skipLastResort: true }),
      offQueryRenewed: new Set<string>(),
      deferResultFilter: true,
      scriptSources: new Map<string, object>(),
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

    // A sampled source can fall outside the merged cap before the script filter runs.
    if (coreResult.data.answer) {
      for (const row of coreResult.data.results) ctx.scriptFilterStats?.sourceUrls?.push(row.url);
    }
    const merged = mergeResults(coreResult.data, searxngResult.data, {
      maxResults: input.max_results,
      scriptSources: callContext.scriptSources,
    });

    const totalTime = Math.max(
      coreResult.data.total_time_ms,
      searxngResult.data.total_time_ms,
    );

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

    if (searxngResult.data.warning && !data.warning) {
      data.warning = searxngResult.data.warning;
    }

    // On the merge path the fallback counts as failed when any of its own
    // engines failed; a fallback that answered cleanly, even with nothing, did not.
    const fbReason = searxngResult.data.reason;
    return withFallback(data, fbReason === 'all_engines_failed' || fbReason === 'some_engines_failed');
  }
}
