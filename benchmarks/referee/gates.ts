export type Direction = 'higher-better' | 'lower-better';

export interface MetricRule {
  direction: Direction;
  /** A worse gated metric makes `referee:compare` exit 1. */
  gate: boolean;
}

/** Keyed by dotted path into the report. Adding a metric later is one line. */
export const METRICS: Record<string, MetricRule> = {
  'summary.passed': { direction: 'higher-better', gate: true },
  'summary.failed': { direction: 'lower-better', gate: true },
  'summary.total': { direction: 'higher-better', gate: false },
  'summary.durationMs': { direction: 'lower-better', gate: false },
  'summary.fetch.wrongAsSuccess': { direction: 'lower-better', gate: true },
  'summary.fetch.correct': { direction: 'higher-better', gate: true },
  'summary.fetch.partial': { direction: 'higher-better', gate: false },
  'summary.fetch.honestFailure': { direction: 'lower-better', gate: false },
  'summary.fetch.challengeHonest': { direction: 'lower-better', gate: false },
  'summary.fetch.medianMs': { direction: 'lower-better', gate: false },
  'summary.fetch.p95Ms': { direction: 'lower-better', gate: false },
  'summary.offtopic.offTopic': { direction: 'lower-better', gate: true },
  'summary.offtopic.onTopic': { direction: 'higher-better', gate: false },
  'summary.offtopic.unjudged': { direction: 'lower-better', gate: false },
  'summary.offtopic.noResults': { direction: 'lower-better', gate: false },
  'summary.offtopic.failed': { direction: 'lower-better', gate: false },
  'summary.searchqa.found': { direction: 'higher-better', gate: true },
  'summary.searchqa.foundUpperBound': { direction: 'higher-better', gate: false },
  'summary.searchqa.notFound': { direction: 'lower-better', gate: false },
  'summary.searchqa.failed': { direction: 'lower-better', gate: false },
  'summary.searchqa.noResults': { direction: 'lower-better', gate: false },
  'summary.searchqa.engineWarnings': { direction: 'lower-better', gate: false },
  'summary.searchqa.medianMs': { direction: 'lower-better', gate: false },
  'summary.searchqa.p95Ms': { direction: 'lower-better', gate: false },
  // Runtime (referee:runtime). Compare flags any worse delta, and search memory and first-fetch time moved ~25% between
  // runs of one build (version memory ~4%), so only the exact count is gated until compare supports thresholds.
  'summary.runtime.leftoverProcesses': { direction: 'lower-better', gate: true },
  'summary.runtime.versionPeakRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.fetchPeakRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.fetchChildRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.searchPeakRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.searchChildRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.firstFetchMs': { direction: 'lower-better', gate: false },
  'summary.runtime.warmFetchMs': { direction: 'lower-better', gate: false },
  'summary.runtime.exitLagMs': { direction: 'lower-better', gate: false },
  // Size (referee:size). Install size is the Phase 2 target; timings depend on the network, so only bytes are gated.
  'summary.size.installBytes': { direction: 'lower-better', gate: true },
  'summary.size.tarballBytes': { direction: 'lower-better', gate: false },
  'summary.size.installMs': { direction: 'lower-better', gate: false },
  'summary.size.packageCount': { direction: 'lower-better', gate: false },
  'summary.size.homeAfterInstallBytes': { direction: 'lower-better', gate: false },
  'summary.size.download.browserBytes': { direction: 'lower-better', gate: false },
  'summary.size.download.rerankerBytes': { direction: 'lower-better', gate: false },
  'summary.size.download.embeddingsBytes': { direction: 'lower-better', gate: false },
  'summary.size.firstUseTotalBytes': { direction: 'lower-better', gate: false },
  // Surface (referee:surface). Bytes an MCP client receives; token counts are estimates (bytes / 4).
  'summary.surface.toolsListBytes': { direction: 'lower-better', gate: false },
  'summary.surface.toolsListTokens': { direction: 'lower-better', gate: false },
  'summary.surface.toolCount': { direction: 'lower-better', gate: false },
  'summary.surface.search.medianBytes': { direction: 'lower-better', gate: false },
  'summary.surface.search.p95Bytes': { direction: 'lower-better', gate: false },
  'summary.surface.search.medianTokens': { direction: 'lower-better', gate: false },
  'summary.surface.search.p95Tokens': { direction: 'lower-better', gate: false },
  'summary.surface.search.withResults': { direction: 'higher-better', gate: false },
  'summary.surface.search.engineWarnings': { direction: 'lower-better', gate: false },
  'summary.surface.search.noResults': { direction: 'lower-better', gate: false },
  'summary.surface.search.failed': { direction: 'lower-better', gate: false },
};
