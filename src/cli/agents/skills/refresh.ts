import { isDeepStrictEqual } from 'node:util';
import { existsSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import { createLogger } from '../../../logger.js';
import { getVersion } from '../utils.js';
import { listPackNames } from './catalog.js';
import { applySkillsPlan, refreshWindsurfBlock } from './executor.js';
import { planSkills } from './planner.js';
import { readReceipts, withReceiptsLock, canonicalKey } from './receipts.js';
import type { ReceiptEntry } from './receipts.js';
import { snapshotPath } from './snapshot.js';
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

/** An older wigolo must not put its own skills back over a newer one's. */
function isNewer(installed: string, running: string): boolean {
  const core = (v: string): number[] => v.split('-')[0].split('.').map((n) => Number(n) || 0);
  const a = core(installed);
  const b = core(running);
  for (let i = 0; i < 3; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

/** True when every file about to be replaced still holds what wigolo wrote. */
function stillOurs(action: PlanAction, entry: ReceiptEntry): boolean {
  const hashes = entry.packs[action.packs[0]]?.files ?? {};
  const unchanged = (path: string, rel: string): boolean =>
    hashes[rel] !== undefined && snapshotPath(path).sha256 === hashes[rel];
  if (action.kind === 'skill-dirs') {
    return action.files.every((f) => f.status !== 'update' || unchanged(f.absPath, f.relPath));
  }
  return action.status !== 'update' || unchanged(action.path, action.packs[0]);
}

/**
 * Bring every skill install wigolo recorded up to the running version.
 *
 * Skills are copied into each agent's own folder, so an upgrade would leave the
 * agent reading the old text. Every wigolo start calls this. Only files that
 * still match what wigolo wrote are replaced; each one is checked again right
 * before the write, so an edit saved after planning is kept. Never throws.
 */
export function refreshInstalledSkills(): ApplyResult | undefined {
  try {
    const version = getVersion();
    const receipts = readReceipts();
    const needsUpdate = (p: { version: string }): boolean => p.version !== version && !isNewer(p.version, version);
    const stale = Object.entries(receipts).filter(([, e]) => Object.values(e.packs).some(needsUpdate));
    if (stale.length === 0) return undefined;

    const known = new Set([...listPackNames(), WINDSURF_DIGEST_PACK]);
    const home = homedir();
    const total: ApplyResult = { written: [], removed: [], refused: [], notices: [] };
    const current: Array<{ key: string; packs: string[] }> = [];

    for (const [key, entry] of stale) {
      const packs = Object.entries(entry.packs)
        .filter(([name, p]) => needsUpdate(p) && known.has(name))
        .map(([name]) => name);
      const where = locate(key, entry, home);
      if (packs.length === 0 || !where) continue;
      const plan = planSkills({ packs, scope: entry.scope, agents: where.agents, cwd: where.cwd });
      for (const action of plan.actions) {
        if (action.canonicalKey !== key || !stillInstalled(action)) continue;
        if (action.status === 'refuse') {
          total.refused.push(action);
        } else if (action.kind === 'fenced-block') {
          refreshWindsurfBlock(action, entry.packs[WINDSURF_DIGEST_PACK]?.files[WINDSURF_DIGEST_PACK], total);
        } else if (action.status === 'unchanged') {
          current.push({ key, packs: action.packs });
        } else if (!stillOurs(action, entry)) {
          total.refused.push({ ...action, status: 'refuse', reason: 'file changed since wigolo installed it' });
        } else {
          const result = applySkillsPlan({ ...plan, actions: [action] });
          total.written.push(...result.written);
          total.refused.push(...result.refused);
        }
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

    if (total.written.length > 0) {
      log.info('updated installed skills to this version', { version, files: total.written.length });
    }
    if (total.refused.length > 0) {
      log.debug('left edited skill files unchanged; review them with `wigolo skills add --dry-run`', {
        paths: total.refused.map((r) => r.relPath ?? r.path),
      });
    }
    return total;
  } catch (err) {
    log.warn('could not update installed skills', { error: err instanceof Error ? err.message : String(err) });
    return undefined;
  }
}
