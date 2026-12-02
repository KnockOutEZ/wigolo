export type Direction = 'higher-better' | 'lower-better';

/** How much worse a gated metric may get before compare calls it a regression, and the reruns that number came from. */
export interface Tolerance {
  amount: number;
  source: string;
}

/** A gated metric worse by more than its tolerance makes `referee:compare` exit 1. */
export type MetricRule =
  | { direction: Direction; gate: true; tolerance: Tolerance }
  | { direction: Direction; gate: false };

// Tolerances are the largest change seen between two runs of one build (0.3.5) on one machine, recorded 2026-12-02:
// set runs and referee:size/runtime on a developer Mac, and two runs of the manual Referee workflow per set on CI.
const TASKS: Tolerance = {
  amount: 3,
  source: 'search-qa on CI Ubuntu passed 97 and 94 (runs 46784159699, 46784177050); other sets moved by 0 or 1',
};

/** Keyed by dotted path into the report. Adding a metric later is one line. */
export const METRICS: Record<string, MetricRule> = {
  'summary.passed': { direction: 'higher-better', gate: true, tolerance: TASKS },
  'summary.failed': { direction: 'lower-better', gate: true, tolerance: TASKS },
  'summary.total': { direction: 'higher-better', gate: false },
  'summary.durationMs': { direction: 'lower-better', gate: false },
  'summary.fetch.wrongAsSuccess': {
    direction: 'lower-better',
    gate: true,
    tolerance: { amount: 0, source: 'honesty count, kept exact; it did not move between runs' },
  },
  'summary.fetch.correct': {
    direction: 'higher-better',
    gate: true,
    tolerance: { amount: 1, source: 'developer Mac: fetch-docs-news 15 and 14, fetch-apps-shops 14 and 15' },
  },
  'summary.fetch.partial': { direction: 'higher-better', gate: false },
  'summary.fetch.honestFailure': { direction: 'lower-better', gate: false },
  'summary.fetch.challengeHonest': { direction: 'lower-better', gate: false },
  'summary.fetch.medianMs': { direction: 'lower-better', gate: false },
  'summary.fetch.p95Ms': { direction: 'lower-better', gate: false },
  'summary.offtopic.offTopic': {
    direction: 'lower-better',
    gate: true,
    tolerance: { amount: 0, source: 'honesty count, kept exact; it was 0 in every run' },
  },
  'summary.offtopic.onTopic': { direction: 'higher-better', gate: false },
  'summary.offtopic.unjudged': { direction: 'lower-better', gate: false },
  'summary.offtopic.noResults': { direction: 'lower-better', gate: false },
  'summary.offtopic.failed': { direction: 'lower-better', gate: false },
  'summary.searchqa.found': {
    direction: 'higher-better',
    gate: true,
    tolerance: {
      amount: 11,
      source: 'CI Ubuntu found 14 and 3 with the same engine answering (runs 46784159699, 46784177050); macOS 8 and 5',
    },
  },
  'summary.searchqa.foundUpperBound': { direction: 'higher-better', gate: false },
  'summary.searchqa.notFound': { direction: 'lower-better', gate: false },
  'summary.searchqa.failed': { direction: 'lower-better', gate: false },
  'summary.searchqa.noResults': { direction: 'lower-better', gate: false },
  'summary.searchqa.engineWarnings': { direction: 'lower-better', gate: false },
  'summary.searchqa.medianMs': { direction: 'lower-better', gate: false },
  'summary.searchqa.p95Ms': { direction: 'lower-better', gate: false },
  // Runtime (referee:runtime). Search memory and first-fetch time moved ~25% between runs of one build (version memory
  // ~4%), so only the exact count is gated.
  'summary.runtime.leftoverProcesses': {
    direction: 'lower-better',
    gate: true,
    tolerance: { amount: 0, source: 'exact: a leftover process is a defect; it was 0 in every run' },
  },
  'summary.runtime.versionPeakRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.fetchPeakRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.fetchChildRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.searchPeakRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.searchChildRssBytes': { direction: 'lower-better', gate: false },
  'summary.runtime.firstFetchMs': { direction: 'lower-better', gate: false },
  'summary.runtime.warmFetchMs': { direction: 'lower-better', gate: false },
  'summary.runtime.exitLagMs': { direction: 'lower-better', gate: false },
  // Size (referee:size). Install size is the Phase 2 target; timings depend on the network, so only bytes are gated.
  'summary.size.installBytes': {
    direction: 'lower-better',
    gate: true,
    tolerance: { amount: 2972, source: 'two installs of 0.3.5 on one Mac: 754806244 and 754809216 bytes (0.3.4: 1157)' },
  },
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
