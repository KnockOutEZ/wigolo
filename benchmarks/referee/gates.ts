export type Direction = 'higher-better' | 'lower-better';

/** How much worse a gated metric may get before compare calls it a regression, and the reruns that number came from. */
export interface Tolerance {
  amount: number;
  source: string;
}

/** A tolerance that depends on the set, for counts whose noise grows with the set. A set not listed gets 0. */
export interface SetTolerance {
  bySet: Record<string, (Tolerance & { byOS?: Record<string, number> }) | { amount: 'report-only'; source: string }>;
}

/** A gated metric worse by more than its tolerance makes `referee:compare` exit 1. */
export type MetricRule =
  | { direction: Direction; gate: true; tolerance: Tolerance | SetTolerance }
  | { direction: Direction; gate: false };

/** The allowed worsening for a comparison of set `a` against set `b`: the smaller of the two when the sets differ. */
export function toleranceFor(t: Tolerance | SetTolerance, a: string, b: string, os?: string): number | 'report-only' {
  if (!('bySet' in t)) return t.amount;
  const amount = (set: string) => {
    const entry = t.bySet[set];
    if (os && entry?.amount !== 'report-only' && entry?.byOS) return entry.byOS[os] ?? entry.amount;
    return entry?.amount ?? 0;
  };
  const left = amount(a);
  const right = amount(b);
  if (left === 'report-only') return right;
  if (right === 'report-only') return left;
  return Math.min(left, right);
}

const OFF_TOPIC = {
  amount: 16,
  byOS: { darwin: 4, linux: 16, win32: 13 },
  source: 'Pass ranges on macOS 17–21, Ubuntu 14–30 and Windows 17–30. The largest spread is the fallback.',
};

export function offTopicOS(os: unknown): string | undefined {
  if (typeof os !== 'string') return undefined;
  const platform = os.trim().toLowerCase().split(/\s+/)[0];
  return Object.hasOwn(OFF_TOPIC.byOS, platform) ? platform : undefined;
}

export const OFF_TOPIC_FALLBACK = OFF_TOPIC.amount;

// Manual Referee on main 777b687a, 2026-12-13.
// search-qa: 49051167997, 49051827451, 49052833066, 49053585662, 49054670806.
// off-topic: 49051178047, 49051837066, 49052842561, 49053595538, 49054680725.
// Other sets retain the developer Mac measurements from 0.3.5 on 2026-12-02.
const TASKS: SetTolerance = {
  bySet: {
    'search-qa': {
      amount: 'report-only',
      source: 'macOS runs 49051827451 and 49052833066 differed by 19 passes and 16 found answers',
    },
    'off-topic': OFF_TOPIC,
    'fetch-docs-news': { amount: 1, source: 'developer Mac passed 23 and 22' },
    'fetch-apps-shops': { amount: 1, source: 'developer Mac passed 19 and 20' },
    runtime: { amount: 0, source: 'developer Mac passed 4 and 4' },
    size: { amount: 0, source: 'developer Mac passed 4 and 4' },
  },
};

/** A ceiling one report must stay under on its own, unlike a tolerance, which compares two reports. */
export interface Limit {
  max: number;
  source: string;
}

/** Ceilings per set, keyed like METRICS. A number above its limit, or missing, makes `referee:limits` exit 1. */
export const LIMITS: Record<string, Record<string, Limit>> = {
  'search-qa': {
    'summary.searchqa.medianMs': {
      max: 3000,
      source: 'Phase 1 target. CI Ubuntu, 38 runs of main search code: 37 at 768-1,957 ms, one at 3,802 when an engine hung',
    },
    'summary.searchqa.p95Ms': {
      max: 8000,
      source: 'Phase 1 target. CI Ubuntu, 38 runs of main search code: 1,424-3,855 ms; same-build runs up to 2,147 ms apart',
    },
  },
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
    tolerance: { amount: 0, source: 'All five runs of 777b687a returned 0 off-topic sets on each OS' },
  },
  'summary.offtopic.onTopic': { direction: 'higher-better', gate: false },
  'summary.offtopic.unjudged': { direction: 'lower-better', gate: false },
  'summary.offtopic.noResults': { direction: 'lower-better', gate: false },
  'summary.offtopic.failed': { direction: 'lower-better', gate: false },
  'summary.searchqa.found': { direction: 'higher-better', gate: false },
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
    tolerance: {
      amount: 2972,
      source: 'developer Mac: committed 0.3.5 report 754806244 bytes, both 2026-12-02 installs 754809216 (0.3.4: 1157)',
    },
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
