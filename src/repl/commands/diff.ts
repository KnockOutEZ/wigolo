import type {
  DiffOutput,
  DiffOutputShape,
  DiffGranularity,
  FetchInput,
} from '../../types.js';
import type { ParsedArgs } from '../parser.js';
import type { ReplDeps } from './types.js';
import { handleDiff, type DiffInput } from '../../tools/diff.js';
import { handleFetch } from '../../tools/fetch.js';
import { getCachedContent } from '../../cache/store.js';
import { coerceFlags } from '../../cli/flag-bridge.js';
import { createLogger } from '../../logger.js';

const log = createLogger('repl');

export type DiffExecOutput = DiffOutput & { error?: string };

const USAGE =
  'Usage: diff <url> [--output=unified|hunks|summary] [--granularity=line|word|section]' +
  ' | diff --old="text" --new="text"';

function errEnvelope(reason: string): DiffExecOutput {
  return { changed: false, error: reason };
}

/**
 * One-shot diff. Two shapes:
 *   diff <url>                 — fetch the URL live and diff the copy that was
 *                                cached before, even an expired one, against
 *                                it. Populate the cache first with
 *                                `wigolo fetch <url>` / `wigolo crawl`.
 *   diff --old=… --new=…       — inline text diff, no network.
 */
export async function executeDiff(args: ParsedArgs, deps: ReplDeps): Promise<DiffExecOutput> {
  try {
    const url = args.positional[0];
    const oldInline = args.flags.old;
    const newInline = args.flags.new;

    const output = args.flags.output as DiffOutputShape | undefined;
    const granularity = args.flags.granularity as DiffGranularity | undefined;

    // --old/--new keep curated STRING semantics (wrapped below); the schema
    // `old`/`new` objects are excluded from the flag round-trip. Reject any
    // OTHER stray flag via the bridge so typos fail loudly.
    const rest: Record<string, string> = {};
    for (const [k, v] of Object.entries(args.flags)) {
      if (k === 'old' || k === 'new' || k === 'output' || k === 'granularity') continue;
      rest[k] = v;
    }
    const bridged = coerceFlags('diff', rest);
    if (bridged.errors.length > 0) {
      return errEnvelope(bridged.errors[0]);
    }

    const input: DiffInput = {};
    if (output) input.output = output;
    if (granularity) input.granularity = granularity;

    if (oldInline !== undefined || newInline !== undefined) {
      // Inline mode — pure text diff, no fetch.
      input.old = { markdown: oldInline ?? '' };
      input.new = { markdown: newInline ?? '' };
    } else if (url) {
      // The live fetch overwrites the cached row, so keep the old body first.
      const before = getCachedContent(url);
      if (!before) {
        return errEnvelope(`No cached copy of ${url} to compare with. Run \`wigolo fetch ${url}\` first, then diff after the page changes.`);
      }
      const fetchInput: FetchInput = { url, force_refresh: true };
      const fetched = await handleFetch(fetchInput, deps.router);
      if (!fetched.ok) {
        return errEnvelope(fetched.error_reason);
      }
      // The fetch result is cut to a token budget; the cached row has the whole page.
      const after = getCachedContent(url);
      const whole = after !== null && after.contentHash === fetched.data.content_hash;
      input.old = { markdown: before.markdown };
      input.new = { markdown: whole ? after.markdown : fetched.data.markdown };
    } else {
      return errEnvelope(USAGE);
    }

    log.debug('executing diff command', { url, flags: args.flags });
    const r = await handleDiff(input);
    if (!r.ok) {
      return errEnvelope(r.error_reason);
    }
    return r.data;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error('diff command failed', { error: msg });
    return errEnvelope(msg);
  }
}
