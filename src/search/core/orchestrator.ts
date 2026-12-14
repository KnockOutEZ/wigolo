import { filterBingOutcome, filterBingResults, isBingEngine, noteMixedEngines } from '../bing-script.js';
import type {
  EnginePoolHealth,
  EvidenceScore,
  RawSearchResult,
  ScoreBreakdown,
  SearchEngineOptions,
} from '../../types.js';
import { createLogger } from '../../logger.js';
import { normaliseEngineList } from '../../util/engine-list.js';
import {
  classifyIntentDetailed,
  extractErrorTokens,
  type Vertical,
} from './intent-router.js';
import {
  healthyOutcome,
  renewOffQuerySession,
  runEnginesParallel,
  SEARCH_ENGINE_DEADLINE_MS,
  type EngineEntry,
  type EngineOutcome,
} from './engine-base.js';
import { recencyMultiplier, hasTemporalIntent } from './recency-boost.js';
import { applyAuthorityBoost } from '../reranker/authority-boost.js';
import { domainQualityScore } from './domain-quality.js';
import { lexicalAlignment } from './lexical-alignment.js';
import { detectRareTerms, rareTermFactor, isRareTermMiss } from './rare-terms.js';
import { resolveTimeRange, isDatedOutOfWindow, type TimeRange } from './time-range.js';
import { getConfig } from '../../config.js';
import { guardOffQuery, OFF_QUERY_REASON } from './off-query.js';
import { engineFamily, independentAgreement } from './engine-families.js';

// Hosts matching this regex are demoted when the query is ≤2 tokens — short
// brand-name queries like "next" tend to surface retail collisions
// (next.co.uk fashion, bestbuy.com, etsy.com store fronts) that crowd out
// the intended technical subject. Heuristic; only fires on short queries.
const RETAIL_TLD_RE = /\.(?:co\.uk|shop|store|deals|sale|boutique|fashion)$/i;
const BRAND_COLLISION_PENALTY = 0.3;

function explainEvidence(parts: {
  base: number;
  dq: number;
  la: number;
  recencyMul: number;
  engineConsensus: number;
}): string {
  const tokens: string[] = [];
  tokens.push(`base=${parts.base.toFixed(3)}`);
  tokens.push(`domain=${parts.dq.toFixed(2)}`);
  tokens.push(`lex=${parts.la.toFixed(2)}`);
  if (parts.recencyMul !== 1) tokens.push(`recency=${parts.recencyMul.toFixed(2)}`);
  tokens.push(`engines=${parts.engineConsensus}`);
  return tokens.join(', ');
}

function applyBrandCollisionGuard(query: string, results: RawSearchResult[]): RawSearchResult[] {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length > 2) return results;
  if (results.length === 0) return results;

  return results.map((r) => {
    let host = '';
    try {
      host = new URL(r.url).hostname.toLowerCase();
    } catch {
      return r;
    }
    if (RETAIL_TLD_RE.test(host)) {
      return { ...r, relevance_score: r.relevance_score * BRAND_COLLISION_PENALTY };
    }
    return r;
  });
}
import { resolveEngineWeight } from './engine-quality.js';
import { canonicalizeUrl } from './canonical-url.js';
import { getGeneralEngines, _resetGeneralEnginesForTest } from './verticals/general.js';
import { getNewsEngines, _resetNewsEnginesForTest } from './verticals/news.js';
import { getCodeEngines, _resetCodeEnginesForTest } from './verticals/code.js';
import { getDocsEngines, _resetDocsEnginesForTest } from './verticals/docs.js';
import { getPapersEngines, _resetPapersEnginesForTest } from './verticals/papers.js';
import { getImageEngines, _resetImageEnginesForTest } from './verticals/images.js';
import { capPerSite, MAX_RESULTS_PER_SITE } from './site-cap.js';

const log = createLogger('search');

const RRF_K = 60;
const DEFAULT_MAX_RESULTS = 10;
const DEFAULT_TIMEOUT_MS = 10_000;
// Overall soft deadline for a dispatch wave. The per-engine abort budget
// (options.timeoutMs, 10s) still bounds each engine, but a single straggler
// hanging toward that 10s dragged the whole Promise.all response. This soft
// deadline lets fast + slow-but-real engines return (observed healthy engines
// settle in <1s) while capping the tail: once it elapses, engines still in
// flight are recorded as timed-out and no longer awaited (their request keeps
// running and may still populate cache). Kept well under DEFAULT_TIMEOUT_MS.
const ENGINE_POOL_SOFT_DEADLINE_MS = 3_500;
// Tighter budget applied ONLY to engines the breaker has marked chronically
// unhealthy this session (repeated trips). Stops the pool from paying a
// perma-failing engine's straggler cost on every call while a healthy or
// transiently-slow engine keeps the full pool deadline. Generic + data-driven.
const ENGINE_POOL_CHRONIC_SOFT_DEADLINE_MS = 1_200;
// A last-resort engine starts a browser, so it gets its own, longer wait.
const LAST_RESORT_SOFT_DEADLINE_MS = 16_000;
/** A wave that cannot wait this long for its engines is not started: their
 * requests would be cut off before they could answer. */
export const MIN_WAVE_MS = 1_000;
/** Once engines from two index families return on-topic sets, stragglers get
 * this long before the wave stops waiting for them. */
export const AGREEMENT_GRACE_MS = 300;
/** Reserve engines start once the first engines have had this long without
 * agreeing. Healthy engines settle in under a second. */
export const RESERVE_HEDGE_MS = 1_500;
// A non-general vertical returning fewer than this after fusion is starved:
// its engine pool is too thin for the query. We backfill from the general
// pool rather than shipping a near-empty set.
const STARVATION_FLOOR = 3;
// Pool-collapse floor: when fewer than HALF of the dispatched engines returned
// results (rounded up), the pool has collapsed — engines resting, refused, or
// empty on this query class. Half is the natural collapse signal: a 5-engine
// pool down to 2 healthy is limping, down to 1 is collapsed.
function poolHealthFloor(dispatchedCount: number): number {
  return Math.ceil(dispatchedCount / 2);
}
// Absolute contributing-engine count at/below which the pool is THIN (paired
// with a "some engine dropped out" check at the use site): so few engines
// returned results that cross-engine RRF voting can no longer outvote a
// single-engine off-topic hit on an ambiguous head token (the reproduced
// runtime.tv leak). Keyed on absolute contributors, NOT `< dispatched` alone,
// so a routinely-empty engine (Wikipedia on a multi-word query → 7 of 8
// healthy) never trips it. Advisory only — surfaced as the 'thin_pool' reason,
// never gates ranking or the junk-floor emptying.
const THIN_POOL_MAX_CONTRIBUTORS = 2;
// Undated results on a recency-bound query are kept but demoted so dated,
// in-window pages win the top slots without collapsing recall.
const UNDATED_DEMOTION = 0.3;
// Absolute pre-normalisation confidence floor for the degraded-pool
// normalisation guard (gate d). Max-normalisation divides every score by the
// top score, so a single-junk degraded pool's top result becomes 1.0 BY
// CONSTRUCTION — the live-incident ~1.0 mechanism. When the pool is degraded
// AND the top pre-normalised final is below this floor, the stretch is skipped
// so a low-confidence junk survivor is not manufactured into a 1.0 evidence
// score. Measured against real RRF×lexical scores: a lexically-strong survivor
// scores ~0.3 (still stretched), a zero-lexical junk survivor ~0.006 (not
// stretched). Healthy pools always normalise regardless of score.
const RANK_DEGRADED_CONFIDENCE_FLOOR = 0.05;

// Wrap every error/status-code token in the query in double quotes in place so
// engines treat the code as one atom (substring matching on an unquoted code
// lets glossary/definition junk rank). Idempotent: already-quoted tokens are
// left alone.
function quoteErrorTokens(query: string): string {
  const tokens = extractErrorTokens(query);
  if (tokens.length === 0) return query;
  let out = query;
  for (const tok of tokens) {
    // Replace the bare token (not one already inside quotes) with a quoted form.
    const re = new RegExp(`(?<!")\\b${escapeRegExp(tok)}\\b(?!")`, 'g');
    out = out.replace(re, `"${tok}"`);
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Build a `site:` operator group for engines that honour it, e.g.
// ` (site:a.com OR site:b.com)`. Only emitted for a small domain set —
// beyond that the operator string bloats and some engines choke.
const MAX_SITE_SCOPE_DOMAINS = 3;
function siteScopeSuffix(includeDomains?: string[]): string {
  if (!includeDomains?.length || includeDomains.length > MAX_SITE_SCOPE_DOMAINS) {
    return '';
  }
  const clauses = includeDomains
    .map((d) => d.trim().replace(/^\./, ''))
    .filter(Boolean)
    .map((d) => `site:${d}`);
  if (clauses.length === 0) return '';
  return clauses.length === 1 ? ` ${clauses[0]}` : ` (${clauses.join(' OR ')})`;
}

// Hard freshness window: drop DATED results whose parsed published_date is
// provably outside the requested [fromDate, toDate] window. Per-result on the
// isDatedOutOfWindow predicate — undated / unparseable results survive (kept
// conservatively, consistent with the undated-demotion path). Uses parsed
// calendar time, not a string compare, so a dated-but-old result in a non-ISO
// format (e.g. "Jan 15, 2026") can no longer slip a week window. Non-empty
// guarantee: if the window would drop everything, the pre-filter set is kept so
// scarce in-window coverage never collapses to zero results.
function applyFreshnessWindow(
  results: RawSearchResult[],
  fromDate: string | undefined,
  toDate: string | undefined,
): RawSearchResult[] {
  if (!fromDate && !toDate) return results;
  const kept = results.filter((r) => !isDatedOutOfWindow(r.published_date, fromDate, toDate));
  return kept.length > 0 ? kept : results;
}

export interface OrchestratorInput {
  defaultRanking?: boolean;
  callerQueries?: readonly string[];
  query: string;
  originalQuery?: string;
  category?: Vertical;
  fromDate?: string;
  toDate?: string;
  maxResults?: number;
  timeoutMs?: number;
  language?: string;
  includeDomains?: string[];
  excludeDomains?: string[];
  /** When true, each returned result carries a `_score_breakdown` field.
   * Wired from SearchInput.include_engine_outcomes at the provider layer. */
  includeScoreBreakdown?: boolean;
  /** ISO 3166-1 alpha-2 country code. Threaded to engines that support a
   * geographic boost; advisory, not a strict filter. */
  country?: string;
  /** Caller-supplied freshness window. Overrides any date hint inferred
   * from the query text. Resolved to a `fromDate` relative to now and
   * passed to engines; results older than the window are post-filtered
   * out (unless they have no published_date — kept conservatively). */
  timeRange?: TimeRange;
  /** When true, the query is wrapped in double quotes before dispatch
   * (engines that honour `"..."` treat it as a phrase match) and any
   * result whose title+snippet does not contain the unquoted query as a
   * case-insensitive substring is dropped post-rerank. */
  exactMatch?: boolean;
  /** Caller-supplied engine allowlist. When non-empty, only engines whose
   * name matches an entry (case-insensitive) are dispatched. Wired from
   * SearchInput.search_engines via the MCP schema and CLI --search-engines. */
  engineFilter?: string[];
  /** When true, the last-resort engines never run. Set by a caller that has
   * its own fallback ready (hybrid mode with a ready sidecar). */
  skipLastResort?: boolean;
  /** Wait for the other variants' direct engines before starting a browser. */
  allowLastResort?: () => Promise<boolean>;
  /** The provider needs the full browser set for verification after fusion. */
  deferBrowserLimit?: boolean;
  /** Epoch ms by which every wave of this call must be done. Pass the same
   * value to each call of one search. Defaults to now +
   * {@link SEARCH_ENGINE_DEADLINE_MS}. */
  deadlineAt?: number;
  /** Engines whose answering session was discarded in this search. Pass the same
   * set to each call of one search so no engine renews twice in it. */
  offQueryRenewed?: Set<string>;
}

export interface OrchestratorOutput {
  vertical: Vertical;
  results: RawSearchResult[];
  enginesUsed: string[];
  outcomes: EngineOutcome[];
  degraded: boolean;
  warning?: string;
  /** Set when the engine pool degraded during this dispatch — e.g. a thin
   * vertical starved and was backfilled from the general pool. Carries the
   * merged engine count + the reasons that fired. Consumed by core-provider,
   * which surfaces it as SearchOutput.engine_pool. */
  pool_degraded?: EnginePoolHealth;
}

function getEntriesForVertical(vertical: Vertical): EngineEntry[] {
  switch (vertical) {
    case 'general':
      return getGeneralEngines();
    case 'news':
      return getNewsEngines();
    case 'code':
      return getCodeEngines();
    case 'docs':
      return getDocsEngines();
    case 'papers':
      return getPapersEngines();
    case 'images':
      return getImageEngines();
  }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function matchesDomain(host: string, domain: string): boolean {
  const needle = domain.toLowerCase().replace(/^\./, '');
  if (!host) return false;
  return host === needle || host.endsWith(`.${needle}`);
}

// include_domains is a HARD whitelist: any result whose hostname does not
// match an entry is dropped (host-suffix match — `docs.foo.com` matches
// `foo.com`). exclude_domains is the symmetric hard drop. Earlier versions
// applied a soft floor that demoted off-domain results when matches were
// below 3; that leaked off-domain URLs into responses. Hard enforcement
// matches what wigolo advertises.
function applyDomainFilters(
  results: RawSearchResult[],
  includeDomains?: string[],
  excludeDomains?: string[],
): RawSearchResult[] {
  let filtered = results;

  if (excludeDomains?.length) {
    filtered = filtered.filter((r) => {
      const host = hostnameOf(r.url);
      if (!host) return false;
      return !excludeDomains.some((d) => matchesDomain(host, d));
    });
  }

  if (!includeDomains?.length) return filtered;

  return filtered.filter((r) => {
    const host = hostnameOf(r.url);
    if (!host) return false;
    return includeDomains.some((d) => matchesDomain(host, d));
  });
}

// Defensive per-engine dedup: keep first occurrence by URL.
function dedupWithinEngine(results: RawSearchResult[]): RawSearchResult[] {
  const seen = new Set<string>();
  const out: RawSearchResult[] = [];
  for (const r of results) {
    if (seen.has(r.url)) continue;
    seen.add(r.url);
    out.push(r);
  }
  return out;
}

interface RunV1SearchOptions {
  priorDirectOutcomes?: readonly EngineOutcome[];
  rawResults?: boolean;
  _isFallback?: boolean;
}

function withoutOptIn(entries: EngineEntry[]): EngineEntry[] {
  return entries.filter((e) => e.optIn !== true);
}

function applyEngineAllowlist(entries: EngineEntry[], allowlist: string[]): EngineEntry[] {
  const lowered = allowlist.map((n) => n.toLowerCase());
  const filtered = entries.filter((e) => lowered.includes(e.engine.name.toLowerCase()));
  return filtered;
}

// Every vertical in the registry, used to decide whether an engineFilter names
// a CONFIGURED engine somewhere in the system even when it is unavailable in
// the vertical being dispatched. A filter that is recognised anywhere must
// never fall back to the full roster of the current vertical — that would
// dispatch engines the caller did not select. Only a filter that matches no
// configured engine at all (caller typo) keeps the full-roster fallback.
const ALL_VERTICALS = Object.keys({
  general: true,
  news: true,
  code: true,
  docs: true,
  papers: true,
  images: true,
} satisfies Record<Vertical, true>) as Vertical[];

function isEngineFilterRecognisedAnywhere(allowlist: string[]): boolean {
  return ALL_VERTICALS.some(
    (v) => applyEngineAllowlist(getEntriesForVertical(v), allowlist).length > 0,
  );
}

function withOffQueryReason(
  results: RawSearchResult[],
  outcomes: EngineOutcome[],
  pool: EnginePoolHealth | undefined,
): EnginePoolHealth | undefined {
  if (
    results.length > 0 ||
    !outcomes.some((o) => o.offQuery) ||
    outcomes.some((o) => o.ok && o.results.length > 0)
  ) {
    return pool;
  }
  const reasons = pool?.reasons ?? [];
  return {
    healthy: pool?.healthy ?? 0,
    total: pool?.total ?? outcomes.length,
    degraded: true,
    reasons: reasons.includes(OFF_QUERY_REASON) ? reasons : [...reasons, OFF_QUERY_REASON],
  };
}

export async function runV1Search(
  input: OrchestratorInput,
  opts: RunV1SearchOptions = {},
): Promise<OrchestratorOutput> {
  const out = await runBatch(input, opts);
  if (opts.rawResults) return out;
  const query = input.originalQuery ?? input.query;
  return {
    ...out,
    results: filterBingResults(query, out.results),
    outcomes: out.outcomes.map((o) => isBingEngine(o.engine) ? { ...o, results: filterBingOutcome(query, o.results) } : o),
  };
}

async function runBatch(input: OrchestratorInput, opts: RunV1SearchOptions): Promise<OrchestratorOutput> {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  const deadlineAt = input.deadlineAt ?? Date.now() + SEARCH_ENGINE_DEADLINE_MS;
  const timeLeft = () => deadlineAt - Date.now();
  const offQueryRenewed = input.offQueryRenewed ?? new Set<string>();
  if (query.length === 0 || timeLeft() < MIN_WAVE_MS) {
    if (query.length === 0) log.warn('orchestrator received empty query');
    else log.info('search deadline reached before dispatch', { timeLeftMs: timeLeft() });
    return {
      vertical: 'general',
      results: [],
      enginesUsed: [],
      outcomes: [],
      degraded: true,
    };
  }

  // exact_match: quote the whole query for engines that honour `"..."`. Strip
  // any existing surrounding quotes so we don't double-wrap. Otherwise, quote
  // any code-shaped tokens in place so a code is matched as one atom and
  // glossary/definition junk can't rank on a bare substring match. This uses
  // the BROAD token set (quoting an acronym is benign); docs-suppression and
  // dictionary demotion gate on the STRICT queryHasErrorToken instead.
  const hasQuotableToken = extractErrorTokens(query).length > 0;
  const engineQuery = input.exactMatch
    ? `"${query.replace(/^"|"$/g, '')}"`
    : hasQuotableToken
      ? quoteErrorTokens(query)
      : query;
  const exactPhrase = input.exactMatch
    ? query.replace(/^"|"$/g, '').toLowerCase()
    : '';

  const timeRangeHint = resolveTimeRange(input.timeRange);
  const callerHasDateBound = !!(input.fromDate || input.toDate || timeRangeHint);
  const classification = classifyIntentDetailed(query, {
    hint: input.category,
    hasDateBound: callerHasDateBound,
  });
  const vertical = classification.vertical;
  const defaultRanking = input.defaultRanking ?? vertical !== 'images';
  // time_range > from/to_date > inferred-from-query hint.
  const dateHint = timeRangeHint ?? classification.dateHint;

  const effectiveFromDate = input.fromDate ?? dateHint?.fromDate;
  const effectiveToDate = input.toDate ?? dateHint?.toDate;
  const hasDateBound = !!(effectiveFromDate || effectiveToDate);

  const allEntries = getEntriesForVertical(vertical);

  // A date bound no longer narrows the
  // engine set. The previous behaviour dropped every date-naive engine the
  // moment one date-aware engine was present, which collapsed a date-bounded
  // news search to HN-Algolia alone (2 results). Server-side date filtering
  // is best-effort: engines that support it get fromDate/toDate in options;
  // engines that don't still run and contribute recall. Their results are
  // freshness-filtered client-side below (effectiveFromDate/effectiveToDate
  // post-filter), which drops older-than-window results while keeping
  // within-window AND undated ones — so recall isn't sacrificed for results
  // that merely lack a parseable published_date.
  //
  // Opt-in engines join only when named in the allowlist below. The fill
  // engines filter the same way, so none can pull them in.
  let entries = withoutOptIn(allEntries);

  // Apply caller-supplied engine allowlist (SearchInput.search_engines).
  // Normalise ONCE up front (trim, lowercase, dedupe, sort) and use that
  // normalised list at every gate below — the first engines and the fill.
  // Normalising at the gates (rather than raw-matching) keeps the orchestrator consistent with the cache-key fingerprint in
  // cache/store.ts, which trims the same value: a whitespace-padded valid name
  // like [' duckduckgo '] must dispatch ONLY that engine, not miss the
  // allowlist and dispatch the full roster (which would then be cached under
  // the trimmed single-engine key). An all-blank list normalises to null,
  // i.e. treated as "no filter". Case-insensitive match against engine name.
  // Named engines match the whole roster, opt-in ones included. If no entry
  // matches, check GLOBAL recognition: a filter naming an engine configured
  // only in ANOTHER vertical (e.g. a code-vertical engine requested on a
  // general search) dispatches nothing rather than the full roster — the
  // caller selected engines this vertical cannot provide, not "every engine".
  // Fall back to the default roster ONLY when the filter matches no configured
  // engine anywhere (caller typo or unknown engine name).
  const engineAllowlist = normaliseEngineList(input.engineFilter);
  let named = false;
  if (engineAllowlist && engineAllowlist.length > 0) {
    const allowlisted = applyEngineAllowlist(allEntries, engineAllowlist);
    if (allowlisted.length > 0) {
      entries = allowlisted;
      named = true;
    } else if (isEngineFilterRecognisedAnywhere(engineAllowlist)) {
      log.warn(
        'engineFilter matches configured engines in other verticals but none here — dispatching nothing to keep the selection restricted',
        { vertical, engineAllowlist },
      );
      entries = [];
    }
  }

  // Last-resort engines wait until the rest of the search has failed.
  const priorDirect = opts.priorDirectOutcomes ?? [];
  const onlyLastResort = priorDirect.length === 0 && named && entries.every(e => e.lastResort);
  const lastResortEntries = input.skipLastResort
    ? []
    : entries.filter((e) => e.lastResort === true);
  entries = entries.filter((e) => e.lastResort !== true);

  const options: SearchEngineOptions = {
    rawResults: true,
    originalQuery: input.originalQuery ?? query,
    offQueryRenewed,
    maxResults: input.maxResults ?? DEFAULT_MAX_RESULTS,
    timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    language: input.language,
    includeDomains: input.includeDomains,
    excludeDomains: input.excludeDomains,
    fromDate: effectiveFromDate,
    toDate: effectiveToDate,
    country: input.country,
    timeRange: input.timeRange,
    category: vertical === 'general' ? undefined : vertical,
  };

  const canonKey = (url: string): string => {
    try {
      return canonicalizeUrl(url);
    } catch {
      return url;
    }
  };

  // Agreement, fill and final ranking all revisit the same engine answers.
  const checked = new Map<EngineOutcome, EngineOutcome>();
  const checkAnswer = (answer: EngineOutcome): EngineOutcome => {
    const cached = checked.get(answer);
    if (cached) return cached;
    const [guarded] = guardOffQuery(query, [answer]);
    checked.set(answer, guarded);
    return guarded;
  };

  const applyCallerFilters = (answers: readonly EngineOutcome[], dated = true): EngineOutcome[] =>
    answers.map((o) => ({
      ...o,
      results: applyDomainFilters(o.results, input.includeDomains, input.excludeDomains).filter(
        (r) =>
          (!dated || !isDatedOutOfWindow(r.published_date, effectiveFromDate, effectiveToDate)) &&
          (!exactPhrase || `${r.title} ${r.snippet}`.toLowerCase().includes(exactPhrase)),
      ),
    }));

  // Agreement alone does not end a wave while the kept answers are still short
  // of what the caller asked for: the engines still out are what would fill it.
  const requestedMax = input.maxResults ?? DEFAULT_MAX_RESULTS;
  const keptCount = (kept: readonly EngineOutcome[]): number => {
    const urls = new Set<string>();
    for (const o of kept) if (o.ok) for (const r of o.results) urls.add(canonKey(r.url));
    return urls.size;
  };

  log.info('orchestrator dispatching engines', {
    vertical,
    engineCount: entries.length,
    hasDateBound,
  });

  // engineQuery carries the error-token quoting (if any). For a small
  // include_domains set we additionally inject a `site:` operator group so
  // engines that honour it narrow at the source; applyDomainFilters below is
  // still the hard post-filter safety net.
  const primaryDispatchQuery = engineQuery + siteScopeSuffix(input.includeDomains);
  // Reserves wait out the start of the first dispatch and join it only when
  // its engines are slow or failing. An engine the caller named runs at once.
  const reserveEntries = named ? [] : entries.filter((e) => e.reserve);
  entries = entries.filter((e) => !reserveEntries.includes(e));

  // Fill engines start inside the same dispatch when its answers fall short:
  // the same engines without the `site:` group when a site-scoped query finds
  // too few on-domain pages, and the general pool when a topic pool finds
  // fewer than STARVATION_FLOOR. Each is asked once per search.
  const siteScoped = siteScopeSuffix(input.includeDomains) !== '';
  const broadEntries = siteScoped
    ? (entries.length > 0 ? entries : reserveEntries).map(
        (e): EngineEntry => ({
          ...e,
          engine: {
            name: e.engine.name,
            search: (_q, o) => e.engine.search(engineQuery, o),
            onOffQuery: e.engine.onOffQuery?.bind(e.engine),
          },
        }),
      )
    : [];
  const asked = new Set([...entries, ...reserveEntries].map((e) => e.engine.name.toLowerCase()));
  const generalEntries =
    vertical === 'general' || vertical === 'images'
      ? []
      : (engineAllowlist && engineAllowlist.length > 0
          ? applyEngineAllowlist(getGeneralEngines(), engineAllowlist)
          : withoutOptIn(getGeneralEngines()).filter((e) => !e.reserve)
        ).filter((e) => e.lastResort !== true && !asked.has(e.engine.name.toLowerCase()));
  const starvationFloor = Math.min(requestedMax, STARVATION_FLOOR);
  const fill = (settled: readonly EngineOutcome[], poolLeftMs: number | undefined): EngineEntry[] => {
    // A request with less than this left would be cut off before it answered.
    if (poolLeftMs !== undefined && poolLeftMs < MIN_WAVE_MS) return [];
    // As applyFreshnessWindow does, the date window gives way when it would drop every result.
    const answers = settled.map(checkAnswer);
    const count = keptCount(applyCallerFilters(answers)) || keptCount(applyCallerFilters(answers, false));
    const wanted = count < requestedMax ? [...broadEntries] : [];
    // A topic pool with nothing at all is left to the fallback to general below.
    if (count > 0 && count < starvationFloor) wanted.push(...generalEntries);
    return wanted;
  };

  // The dispatch waits at most the pool budget and never past the call
  // deadline; a chronically-tripped engine, or one that already missed the
  // deadline earlier in this call, gets the tighter budget. It stops
  // waiting once two independent engines agree (plus a short grace).
  const dispatchedEntries: EngineEntry[] = [...entries];
  const answered = await runEnginesParallel(entries, primaryDispatchQuery, options, {
    softDeadlineMs: Math.min(ENGINE_POOL_SOFT_DEADLINE_MS, timeLeft()),
    chronicSoftDeadlineMs: ENGINE_POOL_CHRONIC_SOFT_DEADLINE_MS,
    slowEngines: new Set(priorDirect.filter((o) => o.timedOut === true).map((o) => o.engine)),
    enough: (settled) => {
      const kept = applyCallerFilters(settled.map(checkAnswer));
      return keptCount(kept) >= requestedMax && independentAgreement(query, kept);
    },
    graceMs: AGREEMENT_GRACE_MS,
    reserves: reserveEntries,
    hedgeMs: RESERVE_HEDGE_MS,
    fill,
    onStart: (e) => dispatchedEntries.push(e),
  });
  const outcomes = answered.map(checkAnswer);
  // An engine whose set was dropped resets through its hook, once per search;
  // the query is not retried here. A plain-request answer had no session.
  outcomes.forEach((o, i) => {
    const engine = dispatchedEntries[i]?.engine;
    if (!o.offQuery || !engine || !renewOffQuerySession(engine, answered[i].results, offQueryRenewed)) return;
    log.info('engine answered off the query; renewing its session', { engine: o.engine });
  });
  // The first engines and any started reserves make up the pool whose health
  // is judged below; fill engines only add answers.
  const isPool = (i: number): boolean => i < entries.length || reserveEntries.includes(dispatchedEntries[i]);
  const poolOutcomes = outcomes.filter((_, i) => isPool(i));
  const startedGeneral = dispatchedEntries.some((e) => generalEntries.includes(e));
  if (startedGeneral) {
    log.info('vertical starved below floor, started the general pool', { from: vertical, floor: starvationFloor });
  }

  const wantsRecency =
    vertical === 'news' || hasDateBound || hasTemporalIntent(query);
  // Undated results are demoted (not dropped) when the caller set an explicit
  // recency window on a recency-sensitive query: news vertical, or a caller
  // date bound / temporal-intent query. Keeps recall while letting dated
  // in-window pages win the top slots.
  const demoteUndated = hasDateBound && wantsRecency;

  const rare = detectRareTerms(query);
  const hasRareTerms = rare.compoundTokens.length > 0 || rare.conceptPhrase !== null;
  const breakdowns = input.includeScoreBreakdown
    ? new Map<string, ScoreBreakdown>()
    : undefined;
  // Sub-ticket 3.8: explainable per-result score breakdown, always emitted.
  const evidenceScores = new Map<string, EvidenceScore>();
  // exact_match phrase awareness: canonical keys whose contributing engine's
  // title+snippet contained the exact phrase. Hoisted so the post-fusion
  // exact-phrase filter can read it; repopulated on each scoreOutcomes call.
  const nonBingUrls = new Set<string>();
  const urlExactMatchHit = new Set<string>();

  // Fuse + score a set of engine outcomes into a sorted result list.
  // `entryList` must be positionally aligned with `outcomeList` so per-engine
  // weight/secondary metadata lines up.
  function scoreOutcomes(
    outcomeList: EngineOutcome[],
    entryList: EngineEntry[],
    useDefaultRanking: boolean,
  ): RawSearchResult[] {
    const fused = new Map<string, number>();
    const urlToResult = new Map<string, RawSearchResult>();
    const urlPrimaryCount = new Map<string, number>();
    const urlSecondaryCount = new Map<string, number>();
    nonBingUrls.clear();
    urlExactMatchHit.clear();
    // An engine asked both with and without the `site:` group can return one
    // URL twice. Count each (engine, canonical-url) pair ONCE (first, best-
    // rank occurrence wins) so its RRF contribution + consensus are not
    // double-summed.
    const countedByEngine = new Set<string>();
    // Engines sharing an upstream index (engine-families.ts) cast one vote per
    // URL: the family's best contribution, not the sum of its members.
    const bestByFamily = new Map<string, number>();

    for (let i = 0; i < outcomeList.length; i++) {
      const outcome = outcomeList[i];
      if (!outcome.ok || outcome.results.length === 0) continue;
      const dedupedResults = dedupWithinEngine(outcome.results);
      outcome.results = dedupedResults;
      const engineName = entryList[i].engine.name;
      const weight = resolveEngineWeight(
        engineName,
        entryList[i].weight,
        entryList[i].quality,
      );
      const isSecondary = entryList[i].secondary === true;
      for (let j = 0; j < dedupedResults.length; j++) {
        const r = dedupedResults[j];
        const rank = j + 1;
        const base = weight / (RRF_K + rank);
        const recMul = wantsRecency ? recencyMultiplier(r.published_date) : 1.0;
        const key = canonKey(r.url);
        if (!isBingEngine(r.engine)) nonBingUrls.add(key);
        const engineUrlKey = `${engineName} ${key}`;
        if (countedByEngine.has(engineUrlKey)) {
          // Same engine already contributed this URL in an earlier wave —
          // still record first-seen result/exact-phrase, but don't re-sum.
          if (!urlToResult.has(key)) urlToResult.set(key, r);
          continue;
        }
        countedByEngine.add(engineUrlKey);
        const contribution = base * recMul;
        const familyUrlKey = useDefaultRanking ? `${engineFamily(engineName)} ${key}` : engineUrlKey;
        const prevBest = bestByFamily.get(familyUrlKey) ?? 0;
        const gain = Math.max(0, contribution - prevBest);
        if (gain > 0) bestByFamily.set(familyUrlKey, contribution);
        fused.set(key, (fused.get(key) ?? 0) + gain);
        if (!urlToResult.has(key)) urlToResult.set(key, r);
        if (isSecondary) {
          urlSecondaryCount.set(key, (urlSecondaryCount.get(key) ?? 0) + 1);
        } else {
          urlPrimaryCount.set(key, (urlPrimaryCount.get(key) ?? 0) + 1);
        }
        if (exactPhrase) {
          const hay = `${r.title} ${r.snippet}`.toLowerCase();
          if (hay.includes(exactPhrase)) urlExactMatchHit.add(key);
        }
      }
    }

    // Write the raw RRF score (small, ~0.016 range) into relevance_score so
    // downstream additive boosters (authority) dominate engine arrival order.
    let scored: RawSearchResult[] = [...fused.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([key, score]) => {
        const base = urlToResult.get(key);
        return base ? { ...base, relevance_score: score } : undefined;
      })
      .filter((r): r is RawSearchResult => r !== undefined);

    // Cap generic authority per-result for rare-term MISSES only.
    const capUrls = hasRareTerms
      ? new Set(scored.filter((r) => isRareTermMiss(r, rare)).map((r) => r.url))
      : undefined;
    scored = applyAuthorityBoost(query, scored, { capUrls });
    scored = applyBrandCollisionGuard(query, scored);

    if (breakdowns) breakdowns.clear();
    evidenceScores.clear();
    scored = scored.map((r) => {
      const key = canonKey(r.url);
      const base = r.relevance_score;
      const dq = domainQualityScore(r.url, vertical, query);
      const la = lexicalAlignment(query, r.title, r.snippet);
      const primaryCount = urlPrimaryCount.get(key) ?? 0;
      const secondaryCount = urlSecondaryCount.get(key) ?? 0;
      const isSecondaryOnly = primaryCount === 0 && secondaryCount > 0;
      const secondaryPenalty = isSecondaryOnly && la < 0.5 ? 0.3 : 1.0;
      const recencyMul = wantsRecency ? recencyMultiplier(r.published_date) : 1.0;
      // Demote undated results on a recency-bound query so dated in-window
      // pages outrank them, without dropping them (recall preserved).
      const undatedMul = demoteUndated && !r.published_date ? UNDATED_DEMOTION : 1.0;
      const rtf = rareTermFactor({ title: r.title, url: r.url, snippet: r.snippet }, rare);
      const final = base * dq * (0.5 + 0.5 * la) * secondaryPenalty * rtf * undatedMul;
      if (breakdowns) {
        breakdowns.set(r.url, {
          base,
          domain_quality: dq,
          lexical_alignment: la,
          final,
        });
      }
      evidenceScores.set(r.url, {
        final,
        components: {
          base_rrf: base,
          context_cosine: 0,
          domain_quality: dq,
          lexical_alignment: la,
          recency_boost: recencyMul,
          engine_consensus: primaryCount + secondaryCount,
          rare_terms: rtf,
        },
        explanation: explainEvidence({
          base,
          dq,
          la,
          recencyMul,
          engineConsensus: primaryCount + secondaryCount,
        }),
      });
      return { ...r, relevance_score: final };
    });

    scored.sort((a, b) => b.relevance_score - a.relevance_score);
    return scored;
  }

  const allOutcomes = outcomes;
  let merged = scoreOutcomes(allOutcomes, dispatchedEntries, defaultRanking);

  merged = applyDomainFilters(merged, input.includeDomains, input.excludeDomains);

  merged = applyFreshnessWindow(merged, effectiveFromDate, effectiveToDate);
  if (exactPhrase) {
    // union of (urlExactMatchHit observed during ingest) ∪ (post-merge
    // title+snippet match on the urlToResult variant). The post-merge check
    // catches the case where engines were rewritten/reranked between ingest
    // and this point; the ingest set rescues URLs whose preferred variant
    // (kept by urlToResult, first-seen wins) didn't have the phrase but
    // another engine's variant did.
    merged = merged.filter((r) => {
      const key = canonKey(r.url);
      if (urlExactMatchHit.has(key)) return true;
      const hay = `${r.title} ${r.snippet}`.toLowerCase();
      return hay.includes(exactPhrase);
    });
  }

  let poolDegraded: EnginePoolHealth | undefined;

  const primaryHealthy = poolOutcomes.filter((o) => o.ok && o.results.length > 0).length;
  // Engines left in flight after an agreement are not part of the pool's health.
  // A reserve that gave nothing did not help, but no first engine dropped out
  // because of it, so it does not count against the pool either. With no first
  // engines, the reserves are the pool.
  const idleReserves = new Set(
    entries.length === 0
      ? []
      : poolOutcomes.filter((o, i) => i >= entries.length && !(o.ok && o.results.length > 0)),
  );
  const poolCount = (list: readonly EngineOutcome[]): number =>
    list.filter((o) => !o.notAwaited && !idleReserves.has(o)).length;
  const primaryCounted = poolCount(poolOutcomes);

  // A starved topic pool that started the general pool says so: the answers
  // came partly from outside the topic's own engines.
  if (startedGeneral) {
    poolDegraded = {
      healthy: allOutcomes.filter((o) => o.ok && o.results.length > 0).length,
      total: poolCount(allOutcomes),
      degraded: true,
      reasons: ['starvation_redispatch'],
    };
  }

  // Every direct engine refused: it failed, was resting or had its set dropped
  // as off-topic, or it missed the soft deadline, so its answer is not read.
  // An engine that answered with results, or was paced out, is healthy, and
  // the lane stays shut: pacing
  // is shared by every search in a process, so a burst paces every engine out.
  // The lane's set goes through the same off-topic check.
  const allDirectRefused = (priorDirect.length > 0 || allOutcomes.length > 0)
    && !priorDirect.some(healthyOutcome)
    && !allOutcomes.some(healthyOutcome);
  const usedLastResort = lastResortEntries.length > 0
    && allDirectRefused
    && (!input.allowLastResort || await input.allowLastResort());
  let browserDomainsEmpty = false;
  if (usedLastResort) {
    log.info('no engine gave a usable set, running the last-resort lane', {
      vertical,
      engines: lastResortEntries.map((e) => e.engine.name),
    });
    // Its own wait, not the call deadline: without the lane this search returns nothing.
    const rendered = await runEnginesParallel(lastResortEntries, primaryDispatchQuery, options, {
      softDeadlineMs: LAST_RESORT_SOFT_DEADLINE_MS,
    });
    const lane = guardOffQuery(query, rendered.map(o => ({
      ...o,
      results: applyDomainFilters(o.results, input.includeDomains, input.excludeDomains),
    })));
    browserDomainsEmpty = rendered.some(o => o.engine === 'bing_browser' && o.results.length > 0)
      && lane.every(o => o.ok && !o.results.length);
    allOutcomes.push(...(input.originalQuery ? guardOffQuery(input.originalQuery, lane) : lane));
    dispatchedEntries.push(...lastResortEntries);
    // Browser verification requires evidence in the title or snippet.
    merged = scoreOutcomes(allOutcomes, dispatchedEntries, false);
    merged = applyDomainFilters(merged, input.includeDomains, input.excludeDomains);
    merged = applyFreshnessWindow(merged, effectiveFromDate, effectiveToDate);
    if (exactPhrase) {
      merged = merged.filter((r) => {
        const key = canonKey(r.url);
        if (urlExactMatchHit.has(key)) return true;
        const hay = `${r.title} ${r.snippet}`.toLowerCase();
        return hay.includes(exactPhrase);
      });
    }
  }

  const deferLimit = usedLastResort && input.deferBrowserLimit;
  let results = defaultRanking || deferLimit ? merged : merged.slice(0, requestedMax);

  // Pool COLLAPSE signal (distinct from a benign start of the general pool):
  // the primary wave left fewer than half the dispatched engines healthy — the
  // burst-collapse shape of the live incident, where the pool fell to one
  // degraded survivor. This is the ONLY degradation that triggers the
  // downstream zero-lexical junk-floor gates; a thin-vertical starvation
  // re-dispatch (which recovered genuine recall) must NOT. Surfaced as a
  // dedicated reason so the core-provider floor can gate on it precisely.
  // The fallback may have no direct engines of its own.
  const poolCollapsed = allDirectRefused ||
    (primaryCounted > 0 && primaryHealthy < poolHealthFloor(primaryCounted));
  if (poolCollapsed) {
    const reasons = poolDegraded?.reasons ?? [];
    poolDegraded = {
      healthy: poolDegraded?.healthy ?? primaryHealthy,
      total: poolDegraded?.total ?? primaryCounted,
      degraded: true,
      reasons: reasons.includes('pool_collapsed') ? reasons : [...reasons, 'pool_collapsed'],
    };
  } else if (
    primaryCounted > 0 &&
    primaryHealthy <= THIN_POOL_MAX_CONTRIBUTORS &&
    primaryHealthy < primaryCounted
  ) {
    // THIN-pool signal (advisory only, distinct from collapse). Two conditions,
    // both required:
    //   (a) ABSOLUTE contributors <= THIN_POOL_MAX_CONTRIBUTORS — so few engines
    //       returned results that cross-engine RRF voting can no longer outvote
    //       a single-engine off-topic hit on an ambiguous head token (the
    //       reproduced runtime.tv leak). Keyed on absolute count, NOT
    //       `< dispatched` alone: a single routinely-empty engine (Wikipedia on
    //       a multi-word query) leaving 7 of 8 healthy is an excellent pool.
    //   (b) at least one dispatched engine dropped out (`< dispatched`) — the
    //       pool is thin BECAUSE engines went dark, not because the vertical's
    //       roster is small by design. A fully-healthy 1-engine vertical (e.g. a
    //       code vertical whose lone engine returned a rich set) is its normal
    //       state, not a degradation, so it must not be flagged.
    // Purely informational so the caller/agent knows results came from a thin
    // pool; deliberately NOT the 'pool_collapsed' string, so it never engages
    // the downstream zero-lexical junk-floor emptying gate (reserved for a
    // genuine collapse).
    const reasons = poolDegraded?.reasons ?? [];
    poolDegraded = {
      healthy: poolDegraded?.healthy ?? primaryHealthy,
      total: poolDegraded?.total ?? primaryCounted,
      degraded: true,
      reasons: reasons.includes('thin_pool') ? reasons : [...reasons, 'thin_pool'],
    };
  }
  if (usedLastResort) {
    poolDegraded = {
      healthy: allOutcomes.filter((o) => o.ok && o.results.length > 0).length,
      total: poolCount(allOutcomes),
      degraded: true,
      reasons: [...(poolDegraded?.reasons ?? []), 'last_resort'],
    };
  }
  if (results.length > 0) {
    const maxFinal = Math.max(...results.map((r) => r.relevance_score));
    // Skip the stretch-to-1.0 only on a COLLAPSED pool whose top pre-normalised
    // score is below the confidence floor: normalising there would manufacture a
    // ~1.0 evidence score on a low-confidence junk survivor (the live incident).
    // A benign starvation-redispatch degrade still normalises — it recovered
    // real recall and its results must not be starved below the score floor. A
    // healthy pool, or a confident-collapsed top, also still normalises.
    const skipStretch = poolCollapsed && maxFinal < RANK_DEGRADED_CONFIDENCE_FLOOR;
    if (maxFinal > 0 && !skipStretch) {
      results = results.map((r) => ({ ...r, relevance_score: r.relevance_score / maxFinal }));
    }
  }

  const threshold = getConfig().relevanceThreshold;
  if (threshold > 0) {
    results = results.filter((r) => r.relevance_score >= threshold);
  }
  // Cap per site after the threshold and before the cut, so other sites'
  // results are still in the list and dropped results take no slot.
  if (defaultRanking && !deferLimit) {
    const callerQueries = input.callerQueries ?? [input.originalQuery ?? query];
    results = capPerSite(results, MAX_RESULTS_PER_SITE, callerQueries).slice(0, requestedMax);
  }

  if (breakdowns) {
    results = results.map((r) => {
      const bd = breakdowns.get(r.url);
      return bd ? { ...r, _score_breakdown: bd } : r;
    });
  }

  // Attach evidence_score using the final renormalised relevance_score so
  // the explainability matches what callers see in relevance_score.
  results = results.map((r) => {
    const ev = evidenceScores.get(r.url);
    if (!ev) return r;
    return { ...r, evidence_score: { ...ev, final: r.relevance_score } };
  });

  const enginesUsed = allOutcomes
    .filter((o) => o.ok && o.results.length > 0)
    .map((o) => o.engine);

  const degraded = allOutcomes.every((o) => !o.ok) || results.length === 0;

  if (degraded) {
    log.warn('orchestrator returning degraded result', {
      vertical,
      attempted: allOutcomes.length,
      ok: allOutcomes.filter((o) => o.ok).length,
      resultCount: results.length,
    });
  }

  // Fallback: any non-general vertical that came back degraded gets one
  // automatic retry as general. Code in particular is prone to empty results
  // (GH code search returns nothing + SO times out → empty), but this is
  // generic safety net for every vertical except general (which has nowhere
  // to fall back to). Images explicitly opt out: callers who asked for image
  // search would be confused to receive HTML-page results, so a degraded
  // image vertical surfaces empty + engine_warnings rather than silently
  // morphing into a general search.
  if (degraded && vertical !== 'general' && vertical !== 'images' && !opts._isFallback) {
    // Keep a RECOGNIZED engineFilter restricted across the fallback. If the
    // filter matched configured engines in this vertical but none of them
    // exist in the general roster, recursing would re-enter the allowlist
    // gate with zero matches and silently restore the FULL general roster,
    // running engines the caller never selected. Skip the fallback in that
    // case and surface the degraded result. An unrecognized filter (typo)
    // still falls back to the full general roster as before, and a filter
    // that matches general engines falls back normally (the gate in the
    // recursive call restricts dispatch to the matched engines).
    let skipFallback = false;
    if (engineAllowlist && engineAllowlist.length > 0) {
      const matchedHere = applyEngineAllowlist(allEntries, engineAllowlist).length > 0;
      const matchedGeneral =
        applyEngineAllowlist(getEntriesForVertical('general'), engineAllowlist).length > 0;
      skipFallback = matchedHere && !matchedGeneral;
    }
    if (!skipFallback) {
      log.info('vertical degraded, falling back to general', { from: vertical });
      const fb = await runBatch({ ...input, category: 'general', deadlineAt, offQueryRenewed }, { _isFallback: true, priorDirectOutcomes: allOutcomes });
      // Keep every engine this vertical dispatched (failures, skips, off-query
      // drops and empty answers) so the response reports what really ran; the
      // reason follows the combined result.
      const kept = allOutcomes;
      const outcomes = [...kept, ...fb.outcomes];
      const counted = fb.pool_degraded
        ? { ...fb.pool_degraded, total: fb.pool_degraded.total + poolCount(kept) }
        : undefined;
      const pool = withOffQueryReason(fb.results, outcomes, counted);
      return { ...fb, outcomes, ...(pool ? { pool_degraded: pool } : {}) };
    }
    log.info(
      'vertical degraded; engineFilter matches no general engine — skipping fallback to keep the filter restricted',
      { from: vertical },
    );
  }

  for (const row of results) {
    if (isBingEngine(row.engine) && nonBingUrls.has(canonKey(row.url))) noteMixedEngines(row);
  }

  poolDegraded = withOffQueryReason(results, allOutcomes, poolDegraded);

  return {
    vertical,
    results,
    enginesUsed,
    outcomes: allOutcomes,
    degraded,
    ...(browserDomainsEmpty ? { warning: 'Browser search found results, but your domain filters excluded all of them.' } : {}),
    ...(onlyLastResort ? { warning: 'Select at least one direct engine. Browser search runs only after all direct engines refuse.' } : {}),
    ...(poolDegraded ? { pool_degraded: poolDegraded } : {}),
  };
}

export function _resetOrchestratorVerticalsForTest(): void {
  _resetGeneralEnginesForTest();
  _resetNewsEnginesForTest();
  _resetCodeEnginesForTest();
  _resetDocsEnginesForTest();
  _resetPapersEnginesForTest();
  _resetImageEnginesForTest();
}
