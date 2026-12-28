import { isDeepStrictEqual } from 'node:util';
import { existsSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import { createLogger } from '../../../logger.js';
import { getVersion } from '../utils.js';
import { listPackNames } from './catalog.js';
import { windsurfBlockRefusal } from './executor.js';
import { planSkills } from './planner.js';
import { readReceipts, withReceiptsLock, canonicalKey } from './receipts.js';
import type { ReceiptEntry } from './receipts.js';
import { SUPPORTED_AGENTS, WINDSURF_DIGEST_PACK, resolveTarget } from './targets.js';
import type { ApplyResult, PlanAction } from './types.js';

const log = createLogger('cli');

/**
 * The project folder a project-scope receipt was installed for, and the agents
 * whose target is that receipt's path. Derived from the path itself, because a
 * project install lives under `<project>/<agent dir>`.
 */
function locate(key: string, entry: ReceiptEntry, home: string): { cwd: string; agents: string[] } | undefined {
  const probe = home;
  const matched: string[] = [];
  let cwd: string | undefined;
  for (const agent of entry.agents) {
    if (!(SUPPORTED_AGENTS as readonly string[]).includes(agent)) continue;
    const t = resolveTarget(agent, entry.scope, probe, home);
    if (!t) continue;
    const dest = t.kind === 'skill-dirs' ? dirname(key) : key;
    if (entry.scope === 'global') {
      if (canonicalKey(t.basePath) === dest) matched.push(agent);
      continue;
    }
    const suffix = relative(probe, t.basePath);
    if (!dest.endsWith(sep + suffix)) continue;
    const root = dest.slice(0, dest.length - suffix.length - 1);
    if (cwd === undefined || cwd === root) {
      cwd = root;
      matched.push(agent);
    }
  }
  if (matched.length === 0) return undefined;
  return { cwd: cwd ?? process.cwd(), agents: matched };
}

/** A skill the user removed by hand stays removed: only refresh what is still there. */
function stillInstalled(a: PlanAction): boolean {
  if (a.kind === 'skill-dirs') return existsSync(a.path);
  if (a.kind === 'fenced-block') return (a.currentContent ?? '').includes('<!-- wigolo:start');
  return a.currentContent !== undefined;
}

/**
 * Startup may advance receipts for identical copies only. An editor can
 * save after the last read, so never apply an install plan here.
 */
export function refreshInstalledSkills(): ApplyResult | undefined {
  try {
    const version = getVersion();
    const receipts = readReceipts();
    const stale = Object.entries(receipts).filter(([, e]) =>
      Object.values(e.packs).some((p) => p.version !== version),
    );
    if (stale.length === 0) return undefined;

    const known = new Set([...listPackNames(), WINDSURF_DIGEST_PACK]);
    const home = homedir();
    const total: ApplyResult = { written: [], removed: [], refused: [], notices: [] };
    const current: Array<{ key: string; packs: string[] }> = [];

    for (const [key, entry] of stale) {
      const packs = Object.entries(entry.packs)
        .filter(([name, p]) => p.version !== version && known.has(name))
        .map(([name]) => name);
      const where = locate(key, entry, home);
      if (packs.length === 0 || !where) continue;
      const plan = planSkills({ packs, scope: entry.scope, agents: where.agents, cwd: where.cwd });
      for (const action of plan.actions) {
        if (action.canonicalKey !== key || !stillInstalled(action)) continue;
        if (action.status === 'refuse') {
          total.refused.push(action);
          continue;
        }
        const reason = action.kind === 'fenced-block'
          ? windsurfBlockRefusal(action, entry.packs[WINDSURF_DIGEST_PACK]?.files[WINDSURF_DIGEST_PACK])
          : action.status === 'unchanged' ? undefined : 'skill changes require review before explicit installation';
        if (reason) total.refused.push({ ...action, status: 'refuse', reason });
        else current.push({ key, packs: action.packs });
      }
    }

    // Same bytes in the new version: nothing to write, but the receipt now
    // belongs to this version so the next start skips it.
    if (current.length > 0) {
      withReceiptsLock((store) => {
        for (const { key, packs } of current) {
          for (const pack of packs) {
            const p = store[key]?.packs[pack];
            // Another installer may have committed a new receipt since planning.
            if (p && isDeepStrictEqual(p, receipts[key].packs[pack])) p.version = version;
          }
        }
        return { store, result: undefined };
      });
    }

    if (total.refused.length > 0) {
      log.debug('left skill files unchanged for review with wigolo skills add --dry-run', {
        paths: total.refused.map((r) => r.relPath ?? r.path),
      });
    }
    return total;
  } catch (err) {
    log.warn('could not update installed skills', { error: err instanceof Error ? err.message : String(err) });
    return undefined;
  }
}
