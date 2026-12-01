import { SSRF_CODES, type SsrfCode } from '../../watch/ssrf.js';

/**
 * REST error envelope + HTTP status mapping. Every non-200 response carries the
 * full envelope in the body. Status is keyed on exact codes/stages — NEVER a
 * substring scan of free text (a reason sentence containing "timeout" must not
 * map to 504; 504 only comes from the route-deadline path).
 */

export interface ErrorEnvelope {
  ok: false;
  error: string;
  error_reason: string;
  stage?: string;
  hint?: string;
}

export interface HttpError {
  status: number;
  body: ErrorEnvelope;
  headers: Record<string, string>;
}

export function errorEnvelope(
  error_reason: string,
  error: string,
  extra: { stage?: string; hint?: string } = {},
): ErrorEnvelope {
  return {
    ok: false,
    error,
    error_reason,
    ...(extra.stage ? { stage: extra.stage } : {}),
    ...(extra.hint ? { hint: extra.hint } : {}),
  };
}

function err(
  status: number,
  reason: string,
  error: string,
  extra: { stage?: string; hint?: string } = {},
  headers: Record<string, string> = {},
): HttpError {
  return { status, body: errorEnvelope(reason, error, extra), headers };
}

export function invalidJson(): HttpError {
  return err(400, 'invalid_json', 'Request body is not valid JSON', {
    stage: 'parse',
    hint: 'Send a JSON object matching the tool input schema.',
  });
}

export function invalidInput(detail: string): HttpError {
  return err(400, 'invalid_input', detail, { stage: 'validate' });
}

export function unauthorized(hint: string): HttpError {
  return err(401, 'unauthorized', 'Missing or invalid bearer token', { hint });
}

export function forbidden(reason: string, hint: string): HttpError {
  return err(403, reason, 'Request forbidden', { hint });
}

export function notFound(): HttpError {
  return err(404, 'not_found', 'No such route', {
    hint: 'See GET /v1/tools for the available endpoints.',
  });
}

export function methodNotAllowed(allow: string): HttpError {
  return err(405, 'method_not_allowed', `Method not allowed; use ${allow}`, {}, { Allow: allow });
}

export function bodyTooLarge(capBytes: number): HttpError {
  return err(413, 'body_too_large', 'Request body exceeds the size cap', {
    hint: `The body cap for this route is ${capBytes} bytes. Set WIGOLO_SERVE_MAX_BODY_BYTES to raise it.`,
  });
}

export function tooManyRequests(): HttpError {
  return err(
    429,
    'too_many_requests',
    'The server has too many in-flight requests',
    { hint: 'Retry after a short delay; concurrency is bounded by WIGOLO_SERVE_MAX_CONCURRENCY.' },
    { 'Retry-After': '5' },
  );
}

export function internalError(): HttpError {
  return err(500, 'internal_error', 'Internal server error');
}

export function notImplemented(tool: string): HttpError {
  return err(501, 'not_implemented', `The ${tool} route is not implemented yet`, {
    stage: 'dispatch',
  });
}

export function routeTimeout(tool: string): HttpError {
  return err(504, 'route_timeout', `The ${tool} route exceeded its deadline`, {
    stage: 'dispatch',
    hint: 'Reduce the request scope or raise WIGOLO_SERVE_TIMEOUT_SCALE.',
  });
}

// ── StageResult status mapping ──────────────────────────────────────────────

/** Exact unavailability reason codes → 503. */
const UNAVAILABILITY_REASONS = new Set(['browser_engine_unavailable', 'browser_disabled', 'search_backend_unavailable']);

/** Exact fetch-stage upstream failure reason codes → 502. */
const FETCH_UPSTREAM_REASONS = new Set(['blocked_by_challenge', 'fetch_failed', 'upstream_error', 'http_error', 'response_too_large']);

/** Explicit (stage, reason) semantic-validation allowlist → 400. */
const SEMANTIC_VALIDATION_REASONS = new Set([
  'invalid_url',
  'invalid_input',
  'invalid_schema',
  'invalid_mode',
  'missing_required_field',
  'unsupported_scheme',
]);

/** Upstream HTTP failures are coded `http_<status>` (see tools/fetch.ts) → 502. */
const HTTP_STATUS_CODE = /^http_\d{3}$/;

/**
 * A tool failure. NOTE the field convention here is the inverse of
 * `ErrorEnvelope` above: on a StageResult `error` is the machine code and
 * `error_reason` is the human sentence.
 */
export interface StageFailure {
  error: string;
  error_reason: string;
  stage: string;
}

/**
 * Map a StageResult failure to an HTTP status. Conservative + table-driven:
 * 503 for known unavailability, 502 for fetch-stage upstream failures, 400 for
 * the explicit semantic-validation allowlist, else 500. Keyed on the machine
 * code (`error`), never a substring scan of the `error_reason` sentence.
 */
export function statusForStageResult(f: StageFailure): number {
  if (UNAVAILABILITY_REASONS.has(f.error)) return 503;
  if (f.stage === 'fetch' && (FETCH_UPSTREAM_REASONS.has(f.error) || HTTP_STATUS_CODE.test(f.error))) return 502;
  if (SEMANTIC_VALIDATION_REASONS.has(f.error)) return 400;
  return 500;
}

const SSRF_CODE_SET = new Set<string>(Object.values(SSRF_CODES) as SsrfCode[]);

/**
 * Map a crawl/cache in-band error to an HTTP status. The value passed is either
 * a stable ssrf code (→ 400) or an upstream fetch reason code (→ 502); anything
 * else (free-text messages) → 500. No substring matching.
 */
export function statusForCrawlCacheError(errorKey: string): number {
  if (SSRF_CODE_SET.has(errorKey)) return 400;
  if (FETCH_UPSTREAM_REASONS.has(errorKey)) return 502;
  return 500;
}

/** Human sentence for each failed-search reason code. */
const SEARCH_FAILED_SENTENCES: Record<string, string> = {
  all_engines_failed: 'Every search engine failed',
  some_engines_failed: 'No results, and some search engines failed',
  off_query: 'The search engines answered with pages unrelated to the query',
};

export function searchFailedSentence(reason: string | undefined): string {
  return (reason ? SEARCH_FAILED_SENTENCES[reason] : undefined) ?? 'Search failed';
}

/**
 * Search returns `ok:true` with a `status`. `failed` (no results, engines
 * failed upstream) → 502, the same class as an upstream fetch failure.
 * `ok`/`partial`/`empty` stay 200 → null (no remap). A body without a status
 * falls back to the older rule: a set `error` → 500.
 */
export function statusForSearchData(data: { status?: unknown; error?: unknown }): number | null {
  if (data && data.status !== undefined) return data.status === 'failed' ? 502 : null;
  if (data && typeof data.error === 'string' && data.error.length > 0) return 500;
  return null;
}
