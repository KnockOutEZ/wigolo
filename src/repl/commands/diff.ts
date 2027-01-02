import { createHash } from 'node:crypto';
import type { DiffOutput, FetchInput } from '../../types.js';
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

    // --old/--new keep curated STRING semantics (wrapped below); the schema
    // `old`/`new` objects are excluded from the flag round-trip. The bridge
    // checks every other flag here, before a fetch replaces the cached copy.
    const rest: Record<string, string> = {};
    for (const [k, v] of Object.entries(args.flags)) {
      if (k === 'old' || k === 'new') continue;
      rest[k] = v;
    }
    const bridged = coerceFlags('diff', rest);
    if (bridged.errors.length > 0) {
      return errEnvelope(bridged.errors[0]);
    }

    const input: DiffInput = { ...bridged.input };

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
      const { markdown, content_hash: liveHash, blocked } = fetched.data;
      if (blocked) {
        return errEnvelope(`${url} returned a block page (${blocked.reason}), so there is nothing to compare. The cached copy is unchanged.`);
      }
      // The fetch result is cut to a token budget; the cached row has the whole page.
      const after = getCachedContent(url);
      const stored = after !== null && after.contentHash === liveHash;
      if (!stored && createHash('sha256').update(markdown).digest('hex') !== liveHash) {
        return errEnvelope(`The new copy of ${url} could not be stored, and only part of it is available to compare.`);
      }
      input.old = { markdown: before.markdown };
      input.new = { markdown: stored ? after.markdown : markdown };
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
