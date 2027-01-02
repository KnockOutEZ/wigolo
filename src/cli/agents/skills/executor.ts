import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  linkSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
  rmdirSync,
  rmSync,
  readdirSync,
  lstatSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { mergeBlock, removeBlock, getVersion, readAsset } from '../utils.js';
import { normalizeEol, loadPack, loadLegacyHashes, listPackNames } from './catalog.js';
import { sha256, snapshotPath } from './snapshot.js';
import {
  canonicalKey,
  isKeyWithinBounds,
  withReceiptsLock,
  readReceipts,
} from './receipts.js';
import type { ReceiptEntry as RcptEntry } from './receipts.js';
import { resolveTarget, SUPPORTED_AGENTS, WINDSURF_DIGEST_PACK } from './targets.js';
import { GLOBAL_RULES_MAX, LINKED_PACK_REASON, planSkills, windsurfBlock } from './planner.js';
import type {
  ApplyResult,
  ListEntry,
  ListState,
  PlanAction,
  PlanOptions,
  Scope,
  SkillsPlan,
} from './types.js';

/** lstat WITHOUT following links — is the leaf a symlink right now? */
function isSymlinkNow(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

type WriteOutcome = 'written' | 'unchanged' | 'refused-symlink';

/**
 * Write only if bytes differ (LF-normalized), NEVER following a symlink.
 *
 * The destination leaf is lstat'd immediately before the write (TOCTOU guard):
 * - symlink present + NOT authorized ⇒ refuse (never write through the link).
 * - symlink present + authorized ⇒ unlink the LINK, then write a real file.
 */
function writeIfChanged(
  path: string,
  content: string,
  replaceSymlink: boolean,
): WriteOutcome {
  const desired = normalizeEol(content);
  if (isSymlinkNow(path)) {
    if (!replaceSymlink) return 'refused-symlink';
    // Authorized: remove the link (file or dir symlink) before writing.
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {
      unlinkSync(path);
    }
  } else if (existsSync(path)) {
    try {
      if (normalizeEol(readFileSync(path, 'utf-8')) === desired) return 'unchanged';
    } catch {
      // fall through to write
    }
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, desired, 'utf-8');
  return 'written';
}

// Write privately first. Linking the finished inode publishes it only if the
// name is still free. Drives without hard links (exFAT, some network mounts) get
// an exclusive write instead: it keeps an existing file too, but shows mid-write.
function publishNewFiles(
  action: PlanAction,
  files: Array<{ path: string; content: string }>,
  result: ApplyResult,
): boolean {
  const staged: Array<{ source: string; path: string }> = [];
  try {
    for (const { path, content } of files) {
      const parent = dirname(path);
      mkdirSync(parent, { recursive: true });
      const source = join(mkdtempSync(join(parent, '.wigolo-stage-')), 'content');
      staged.push({ source, path });
      writeFileSync(source, content, { encoding: 'utf-8', flag: 'wx' });
    }
    for (const { source, path } of staged) {
      try {
        try {
          linkSync(source, path);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err;
          writeFileSync(path, readFileSync(source), { flag: 'wx' });
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        const reason = code === 'EEXIST'
          ? 'file or symlink appeared after planning'
          : `could not safely create file (${code ?? 'write failed'})`;
        result.refused.push({ ...action, status: 'refuse', reason: `${reason}: ${path}. Review before retrying.` });
        return false;
      }
      result.written.push(path);
    }
    return true;
  } finally {
    // Published paths may already contain editor saves. Never unlink them.
    for (const { source } of staged) {
      try { unlinkSync(source); } catch { /* staging may have failed */ }
      try { rmdirSync(dirname(source)); } catch { /* never remove other contents */ }
    }
  }
}

/** Receipt last, only after all writes for an action succeed. */
export function applySkillsPlan(plan: SkillsPlan): ApplyResult {
  const result: ApplyResult = { written: [], removed: [], refused: [], notices: [] };

  for (const action of plan.actions) {
    if (action.status === 'refuse') {
      result.refused.push(action);
      continue;
    }
    if (action.status === 'unchanged') continue;

    // Reject stale replacement plans and links introduced since planning.
    // Unlinking first would make rollback race a new occupant of the path.
    if (action.kind === 'skill-dirs' && (action.replaceSymlink || isSymlinkNow(action.path))) {
      result.refused.push({ ...action, status: 'refuse', reason: LINKED_PACK_REASON });
      continue;
    }

    // Adoption authorizes a receipt only, never a replacement write.
    const changedAdoption = action.kind === 'skill-dirs'
      ? action.files.some((f) => f.status === 'adopt' && snapshotPath(f.absPath).sha256 !== sha256(f.content ?? ''))
      : action.status === 'adopt' && snapshotPath(action.path).sha256 !== sha256(action.ownedContent ?? '');
    if (changedAdoption) {
      result.refused.push({ ...action, status: 'refuse', reason: 'file changed before adoption. Review before retrying.' });
      continue;
    }
    if (action.kind === 'skill-dirs') {
      applySkillDirsAction(action, result);
    } else {
      applyOwnedOrFencedAction(action, result);
    }
  }

  return result;
}

function applySkillDirsAction(action: PlanAction, result: ApplyResult): void {
  const packName = action.packs[0];

  const additions = action.files.filter((f) => f.status === 'create')
    .sort((a, b) => Number(a.relPath === 'SKILL.md') - Number(b.relPath === 'SKILL.md'))
    .map((f) => ({ path: f.absPath, content: normalizeEol(f.content ?? '') }));
  if (!publishNewFiles(action, additions, result)) return;

  for (const f of action.files) {
    if (f.status !== 'update') continue;
    const authorized = f.replaceSymlink === true;
    if (f.expectedHash !== undefined && !isSymlinkNow(f.absPath) && snapshotPath(f.absPath).sha256 !== f.expectedHash) {
      result.refused.push({
        ...action, path: f.absPath, relPath: f.relPath, status: 'refuse',
        reason: 'file changed after planning. Review before retrying.', files: [],
      });
      return;
    }
    const outcome = writeIfChanged(f.absPath, f.content ?? '', authorized);
    if (outcome === 'refused-symlink') {
      result.refused.push({
        ...action, path: f.absPath, relPath: f.relPath, status: 'refuse',
        reason: 'symlink appeared at destination after planning', files: [],
      });
      return;
    }
    if (outcome === 'written') result.written.push(f.absPath);
  }
  recordReceipt(action, packName);
}

function applyOwnedOrFencedAction(action: PlanAction, result: ApplyResult): void {
  const content = action.ownedContent ?? '';
  if (action.status === 'adopt') {
    recordReceipt(action, WINDSURF_DIGEST_PACK);
    return;
  }
  // A new block can also be an append to an existing shared file.
  if (action.status === 'create' && action.currentContent === undefined) {
    const text = action.kind === 'fenced-block' ? content.trimEnd() + '\n' : normalizeEol(content);
    if (publishNewFiles(action, [{ path: action.path, content: text }], result)) {
      recordReceipt(action, WINDSURF_DIGEST_PACK);
    }
    return;
  }
  // TOCTOU guard: a symlink planted at the owned/fenced file after planning
  // is refused unless the plan authorized replacement (force + symlink dest).
  if (isSymlinkNow(action.path)) {
    if (action.replaceSymlink) {
      try {
        rmSync(action.path, { recursive: true, force: true });
      } catch {
        try {
          unlinkSync(action.path);
        } catch {
          // best-effort
        }
      }
    } else {
      result.refused.push({
        ...action,
        status: 'refuse',
        reason: 'symlink appeared at destination after planning — refusing to write through it (target left untouched)',
        files: [],
      });
      return;
    }
  }
  if (action.kind === 'fenced-block') {
    // ownedContent is already wrapped in wigolo:start/end markers by the
    // planner. mergeBlock replaces/inserts the marked block idempotently.
    const before = existsSync(action.path) ? readFileSync(action.path, 'utf-8') : '';
    mergeBlock(action.path, content);
    const after = readFileSync(action.path, 'utf-8');
    if (before !== after) result.written.push(action.path);
  } else {
    // owned-rules-file
    if (writeIfChanged(action.path, content, false) === 'written') {
      result.written.push(action.path);
    }
  }
  recordReceipt(action, WINDSURF_DIGEST_PACK);
}

const BLOCK_START = '<!-- wigolo:start';
const BLOCK_END = '<!-- wigolo:end -->';

/**
 * Extract the wigolo fenced block from a shared file — the exact byte range the
 * receipt hashes. Returns undefined when no complete block is present.
 */
function extractWigoloBlock(content: string): string | undefined {
  const s = content.indexOf(BLOCK_START);
  const e = content.indexOf(BLOCK_END);
  if (s === -1 || e === -1 || e < s) return undefined;
  return content.slice(s, e + BLOCK_END.length);
}

/**
 * Startup refresh of the block in a shared rules file. It replaces only a block
 * that still matches its receipt, and keeps every other byte of the file. The
 * installer's merge also repairs markers and trims nearby text, which needs an
 * explicit install.
 */
export function refreshWindsurfBlock(action: PlanAction, receiptHash: string | undefined, result: ApplyResult): void {
  const refuse = (reason: string): void => {
    result.refused.push({ ...action, status: 'refuse', reason });
  };
  const replacement = action.ownedContent;
  if (!receiptHash || !replacement || isSymlinkNow(action.path)) {
    return refuse('cannot verify the installed Windsurf block');
  }
  const raw = readFileSync(action.path);
  const before = raw.toString('utf-8');
  const block = extractWigoloBlock(before);
  if (!block || !raw.equals(Buffer.from(before)) || sha256(block) !== receiptHash ||
      before.indexOf(BLOCK_START) !== before.lastIndexOf(BLOCK_START) ||
      before.indexOf(BLOCK_END) !== before.lastIndexOf(BLOCK_END)) {
    return refuse('Windsurf block was edited or its markers are ambiguous');
  }
  if (normalizeEol(block) !== replacement) {
    const after = before.replace(block, () => replacement);
    if (normalizeEol(after).length > GLOBAL_RULES_MAX) return refuse('Windsurf rules would exceed the size limit');
    if (!readFileSync(action.path).equals(raw)) return refuse('file changed while it was being updated');
    writeFileSync(action.path, after, 'utf-8');
    result.written.push(action.path);
  }
  recordReceipt(action, WINDSURF_DIGEST_PACK);
}

function recordReceipt(action: PlanAction, packName: string): void {
  const key = action.canonicalKey;
  const version = getVersion();
  const files: Record<string, string> = {};
  if (action.kind === 'skill-dirs') {
    for (const f of action.files) {
      files[f.relPath] = sha256(f.content ?? '');
    }
  } else {
    files[packName] = sha256(normalizeEol(action.ownedContent ?? ''));
  }
  const adopted = action.kind === 'skill-dirs' && action.files.some((f) => f.adopted);

  withReceiptsLock((store) => {
    const existing = store[key];
    const agents = new Set([...(existing?.agents ?? []), ...action.agents]);
    const entry: RcptEntry = existing ?? {
      scope: action.scope,
      agents: [],
      packs: {},
      installedAt: new Date().toISOString(),
    };
    entry.scope = action.scope;
    entry.agents = [...agents].sort();
    entry.packs[packName] = { version, files };
    if (adopted) entry.adopted = true;
    store[key] = entry;
    return { store, result: undefined };
  });
}

/** Public entry: plan + apply in one call. */
export function installSkills(opts: PlanOptions): ApplyResult {
  return applySkillsPlan(planSkills(opts));
}

// ---------------------------------------------------------------------------
// Remove
// ---------------------------------------------------------------------------

interface RemoveOptions {
  packs?: string[];
  scope: Scope;
  agents?: string[];
  cwd: string;
  force?: boolean;
  /**
   * Preview mode: compute the SAME remove/refuse/notice action list and
   * hash-verify against receipt/canonical/legacy, but touch NEITHER the
   * filesystem NOR receipts. `result.removed` then lists what WOULD be removed.
   */
  dryRun?: boolean;
}

/**
 * Remove selected packs for selected agents at a scope. Receipt-driven with a
 * hash-verify per file; falls back to catalog/legacy-hash verification when no
 * receipt exists. Shared-path receipts decrement agents[]; files delete only
 * when agents[] empties. Pack dir removed only if empty afterward.
 */
export function removeSkills(opts: RemoveOptions): ApplyResult {
  const home = homedir();
  const result: ApplyResult = { written: [], removed: [], refused: [], notices: [] };
  const agents = opts.agents && opts.agents.length ? opts.agents : [...SUPPORTED_AGENTS];
  const packs = opts.packs && opts.packs.length ? opts.packs : listPackNames();
  const legacy = loadLegacyHashes();

  // Windsurf holds a single all-tools digest, not per-pack subdirs. Touch it
  // only when packs are unspecified (remove-all) or the digest pseudo-pack is
  // explicitly named — a `remove wigolo-search` must NOT strip the digest.
  const explicitPacks = opts.packs && opts.packs.length ? opts.packs : undefined;
  const touchWindsurf = !explicitPacks || explicitPacks.includes(WINDSURF_DIGEST_PACK);

  for (const agent of agents) {
    const t = resolveTarget(agent, opts.scope, opts.cwd, home);
    if (!t) continue;

    if (t.kind === 'skill-dirs') {
      for (const packName of packs) {
        if (packName === WINDSURF_DIGEST_PACK) continue; // not a skill-dirs pack
        removeSkillDirPack(t.basePath, packName, agent, opts, legacy, home, result);
      }
    } else if (touchWindsurf) {
      removeWindsurf(t.basePath, agent, opts, home, result);
    }
  }

  if (!opts.dryRun) pruneStaleReceipts();
  return result;
}

/**
 * Pure preview of a remove: same action list, ZERO fs/receipt mutation. Returns
 * a plan-shaped view so the CLI renders it exactly like an add dry-run.
 */
export function planRemove(opts: RemoveOptions): SkillsPlan {
  const res = removeSkills({ ...opts, dryRun: true });
  const actions: PlanAction[] = [];
  for (const p of res.removed) {
    actions.push({
      agents: [], packs: [], path: p, status: 'remove',
      kind: 'skill-dirs', scope: opts.scope, canonicalKey: p, files: [],
    });
  }
  for (const r of res.refused) actions.push(r);
  return { scope: opts.scope, cwd: opts.cwd, actions, notes: res.notices };
}

function removeSkillDirPack(
  base: string,
  packName: string,
  agent: string,
  opts: RemoveOptions,
  legacy: Record<string, Set<string>>,
  home: string,
  result: ApplyResult,
): void {
  const packDir = join(base, packName);
  const key = canonicalKey(packDir);

  if (!isKeyWithinBounds(key, opts.cwd, home)) {
    result.refused.push({
      agents: [agent], packs: [packName], path: packDir, status: 'refuse',
      reason: 'receipt/target key outside structural bounds — refusing to delete',
      kind: 'skill-dirs', scope: opts.scope, canonicalKey: key, files: [],
    });
    return;
  }

  const store = readReceipts();
  const entry = store[key];
  const packReceipt = entry?.packs[packName];

  // Determine which files are safe to remove.
  let relFiles: string[];
  if (packReceipt) {
    relFiles = Object.keys(packReceipt.files);
  } else {
    // No receipt: enumerate the catalog pack's files.
    let pack;
    try {
      pack = loadPack(packName);
    } catch {
      return; // unknown pack, nothing to do
    }
    relFiles = Object.keys(pack.files);
  }

  // Non-member removal: the receipt records this path as owned by OTHER agents
  // and NOT the one being removed. Removing on that agent's behalf must NOT
  // delete files owned by the recorded agents — no-op with an ownership notice.
  if (packReceipt && entry && entry.agents.length > 0 && !entry.agents.includes(agent)) {
    result.notices.push(
      `${packName}: path owned by: ${entry.agents.join(', ')} — not removed (agent ${agent} is not an owner)`,
    );
    return;
  }

  // Shared ownership: if the receipt lists other agents, decrement first.
  if (entry && entry.agents.length > 1 && entry.agents.includes(agent)) {
    if (!opts.dryRun) {
      withReceiptsLock((s) => {
        const e = s[key];
        if (e) {
          e.agents = e.agents.filter((a) => a !== agent);
          s[key] = e;
        }
        return { store: s, result: undefined };
      });
    }
    result.notices.push(`${packName}: ${agent} detached; files retained for remaining agents`);
    return;
  }

  // Verify + delete each file.
  const modified: string[] = [];
  const toDelete: string[] = [];
  for (const rel of relFiles) {
    const abs = join(packDir, rel);
    const snap = snapshotPath(abs);
    if (snap.kind === 'absent') continue;
    if (snap.kind === 'symlink') {
      result.refused.push({
        agents: [agent], packs: [packName], path: abs, relPath: rel, status: 'refuse',
        reason: `symlink — managed elsewhere; use force to replace, not remove`,
        kind: 'skill-dirs', scope: opts.scope, canonicalKey: key, files: [],
      });
      continue;
    }
    const onDisk = snap.sha256;
    const receiptHash = packReceipt?.files[rel];
    const legacyKey = `${packName}/${rel}`;
    let canonicalHash: string | undefined;
    try {
      canonicalHash = sha256(loadPack(packName).files[rel] ?? '');
    } catch {
      canonicalHash = undefined;
    }
    const known =
      (receiptHash !== undefined && onDisk === receiptHash) ||
      (onDisk !== undefined && onDisk === canonicalHash) ||
      (onDisk !== undefined && (legacy[legacyKey]?.has(onDisk) ?? false));

    if (known || opts.force) {
      toDelete.push(abs);
    } else {
      modified.push(rel);
    }
  }

  if (modified.length && !opts.force) {
    result.refused.push({
      agents: [agent], packs: [packName], path: packDir, status: 'refuse',
      reason: `user-modified files (use force to remove): ${modified.join(', ')}`,
      kind: 'skill-dirs', scope: opts.scope, canonicalKey: key, files: [],
    });
    // Still remove the verified-safe ones? No — abort this pack to avoid
    // partial teardown that surprises the user.
    return;
  }

  if (opts.dryRun) {
    // Preview: record what WOULD be removed, no fs/receipt mutation.
    for (const abs of toDelete) result.removed.push(abs);
    return;
  }

  for (const abs of toDelete) {
    try {
      unlinkSync(abs);
      result.removed.push(abs);
    } catch {
      // best-effort
    }
  }

  // Prune now-empty subdirs (e.g. rules/) so a pack with no survivors collapses.
  pruneEmptySubdirs(packDir);

  // Remove pack dir only if empty; else list survivors.
  if (existsSync(packDir)) {
    const survivors = safeReaddir(packDir);
    if (survivors.length === 0) {
      try {
        rmdirSync(packDir);
      } catch {
        // leave
      }
    } else {
      result.notices.push(
        `${packDir}: left in place — ${survivors.length} non-managed file(s) survive: ${survivors.join(', ')}`,
      );
    }
  }

  // Drop the pack from the receipt (or the whole entry if it was the last pack).
  withReceiptsLock((s) => {
    const e = s[key];
    if (e) {
      delete e.packs[packName];
      if (Object.keys(e.packs).length === 0) delete s[key];
      else s[key] = e;
    }
    return { store: s, result: undefined };
  });
}

function removeWindsurf(
  base: string,
  agent: string,
  opts: RemoveOptions,
  home: string,
  result: ApplyResult,
): void {
  const key = canonicalKey(base);
  if (!isKeyWithinBounds(key, opts.cwd, home)) {
    result.refused.push({
      agents: [agent], packs: [WINDSURF_DIGEST_PACK], path: base, status: 'refuse',
      reason: 'windsurf key outside structural bounds', kind: 'fenced-block',
      scope: opts.scope, canonicalKey: key, files: [],
    });
    return;
  }
  const snap = snapshotPath(base);
  if (snap.kind === 'symlink') {
    result.refused.push({
      agents: [agent], packs: [WINDSURF_DIGEST_PACK], path: base, status: 'refuse',
      reason: 'symlink — never unlinked', kind: 'fenced-block',
      scope: opts.scope, canonicalKey: key, files: [],
    });
    return;
  }
  if (snap.kind === 'absent') {
    if (!opts.dryRun) dropWindsurfReceipt(key);
    return;
  }

  if (opts.scope === 'global') {
    // fenced-block: strip the wigolo block (only if a block is present).
    if (opts.dryRun) {
      if (extractWigoloBlock(snapshotPath(base, true).content ?? '') !== undefined) {
        result.removed.push(`${base} (wigolo block)`);
      }
    } else if (removeBlock(base)) {
      result.removed.push(`${base} (wigolo block)`);
    }
  } else {
    // owned-rules-file: verify then delete the whole file.
    const onDisk = snap.sha256;
    const store = readReceipts();
    const receiptHash = store[key]?.packs[WINDSURF_DIGEST_PACK]?.files[WINDSURF_DIGEST_PACK];
    const canonical = sha256(
      normalizeEol(safeAsset('blocks/windsurf/rules-project.md')),
    );
    const known =
      (receiptHash !== undefined && onDisk === receiptHash) || onDisk === canonical;
    if (known || opts.force) {
      if (opts.dryRun) {
        result.removed.push(base);
        return;
      }
      try {
        unlinkSync(base);
        result.removed.push(base);
      } catch {
        // best-effort
      }
    } else {
      result.refused.push({
        agents: [agent], packs: [WINDSURF_DIGEST_PACK], path: base, status: 'refuse',
        reason: 'user-modified windsurf rules (use force)', kind: 'owned-rules-file',
        scope: opts.scope, canonicalKey: key, files: [],
      });
      return;
    }
  }
  if (!opts.dryRun) dropWindsurfReceipt(key);
}

function dropWindsurfReceipt(key: string): void {
  withReceiptsLock((s) => {
    const e = s[key];
    if (e) {
      delete e.packs[WINDSURF_DIGEST_PACK];
      if (Object.keys(e.packs).length === 0) delete s[key];
      else s[key] = e;
    }
    return { store: s, result: undefined };
  });
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Depth-first remove empty descendant dirs (not the root itself). */
function pruneEmptySubdirs(root: string): void {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const sub = join(root, e.name);
      pruneEmptySubdirs(sub);
      try {
        if (readdirSync(sub).length === 0) rmdirSync(sub);
      } catch {
        // leave non-empty / unremovable
      }
    }
  }
}

function safeAsset(rel: string): string {
  try {
    return normalizeEol(readAsset(rel));
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// removeAllSkills — uninstall sweep
// ---------------------------------------------------------------------------

interface RemoveAllOptions {
  cwd: string;
  force?: boolean;
}

/**
 * Uninstall sweep. Runs a receipts pass (structural-bounds-checked against the
 * CURRENT cwd — a project-scope receipt from another directory does NOT match
 * this cwd's target shape and is refused, not swept) plus a receipt-less pass
 * enumerating every targets-table path for ALL supported agents × BOTH scopes.
 * Each file resolves per the REMOVE order; unremovable ⇒ left + reported.
 */
export function removeAllSkills(opts: RemoveAllOptions): ApplyResult {
  const home = homedir();
  const result: ApplyResult = { written: [], removed: [], refused: [], notices: [] };

  // Pass 1: receipts (bounds-checked). Delete each receipt-listed file if its
  // hash verifies (or force).
  const store = readReceipts();
  for (const [key, entry] of Object.entries(store)) {
    if (!isKeyWithinBounds(key, opts.cwd, home)) {
      // A project-scope receipt keyed outside this cwd is almost always an
      // install run from a different project directory — point the user there.
      const reason =
        entry.scope === 'project'
          ? `project-scope install from another directory (${key}) — run \`wigolo uninstall\` (or \`wigolo skills remove\`) from that project directory`
          : 'receipt key outside structural bounds — refusing to delete';
      result.refused.push({
        agents: entry.agents, packs: Object.keys(entry.packs), path: key, status: 'refuse',
        reason, kind: 'skill-dirs',
        scope: entry.scope, canonicalKey: key, files: [],
      });
      continue;
    }
    sweepReceiptEntry(key, entry, opts.force ?? false, result);
  }

  // Pass 2: receipt-less enumeration of every targets-table path.
  const packNames = listPackNames();
  const legacy = loadLegacyHashes();
  for (const agent of SUPPORTED_AGENTS) {
    for (const scope of ['project', 'global'] as const) {
      const t = resolveTarget(agent, scope, opts.cwd, home);
      if (!t) continue;
      if (t.kind === 'skill-dirs') {
        for (const packName of packNames) {
          removeSkillDirPack(t.basePath, packName, agent, { scope, cwd: opts.cwd, force: opts.force }, legacy, home, result);
        }
      } else {
        removeWindsurf(t.basePath, agent, { scope, cwd: opts.cwd, force: opts.force }, home, result);
      }
    }
  }

  pruneStaleReceipts();
  return result;
}

function sweepReceiptEntry(
  key: string,
  entry: RcptEntry,
  force: boolean,
  result: ApplyResult,
): void {
  for (const [packName, pr] of Object.entries(entry.packs)) {
    if (packName === WINDSURF_DIGEST_PACK) continue; // handled by pass 2
    for (const [rel, hash] of Object.entries(pr.files)) {
      const abs = join(key, rel);
      const snap = snapshotPath(abs);
      if (snap.kind === 'absent') continue;
      if (snap.kind === 'symlink') {
        result.refused.push({
          agents: entry.agents, packs: [packName], path: abs, relPath: rel, status: 'refuse',
          reason: 'symlink — never removed', kind: 'skill-dirs',
          scope: entry.scope, canonicalKey: key, files: [],
        });
        continue;
      }
      if (snap.sha256 === hash || force) {
        try {
          unlinkSync(abs);
          result.removed.push(abs);
        } catch {
          // best-effort
        }
      } else {
        result.refused.push({
          agents: entry.agents, packs: [packName], path: abs, relPath: rel, status: 'refuse',
          reason: 'user-modified (use force)', kind: 'skill-dirs',
          scope: entry.scope, canonicalKey: key, files: [],
        });
      }
    }
    if (existsSync(key) && safeReaddir(key).length === 0) {
      try {
        rmdirSync(key);
      } catch {
        // leave
      }
    }
  }
}

/** Drop receipt entries whose target no longer exists on disk. */
function pruneStaleReceipts(): void {
  withReceiptsLock((store) => {
    for (const [key, entry] of Object.entries(store)) {
      const anyLive = Object.values(entry.packs).some((pr) =>
        Object.keys(pr.files).some((rel) => {
          const abs = entry.packs[WINDSURF_DIGEST_PACK] ? key : join(key, rel);
          return existsSync(abs);
        }),
      );
      if (!anyLive && !existsSync(key)) delete store[key];
    }
    return { store, result: undefined };
  });
}

// ---------------------------------------------------------------------------
// listSkills
// ---------------------------------------------------------------------------

/** Report install state per (agent, scope, pack). NEVER writes. */
export function listSkills(opts: PlanOptions): ListEntry[] {
  const home = homedir();
  const out: ListEntry[] = [];
  const agents = opts.agents && opts.agents.length ? opts.agents : [...SUPPORTED_AGENTS];
  const packs = opts.packs && opts.packs.length ? opts.packs : listPackNames();
  const legacy = loadLegacyHashes();
  const store = readReceipts();
  const version = getVersion();

  for (const agent of agents) {
    const t = resolveTarget(agent, opts.scope, opts.cwd, home);
    if (!t) continue;

    if (t.kind !== 'skill-dirs') {
      const key = canonicalKey(t.basePath);
      const snap = snapshotPath(t.basePath, true);
      const receipt = store[key]?.packs[WINDSURF_DIGEST_PACK];
      const receiptHash = receipt?.files[WINDSURF_DIGEST_PACK];
      let state: ListState = 'absent';
      if (snap.kind === 'symlink') {
        state = 'managed-externally';
      } else if (snap.kind === 'file') {
        if (t.kind === 'fenced-block') {
          // The receipt hashes the BLOCK only, not the whole shared file. A
          // file with NO wigolo block and no receipt is 'absent' (user's own
          // global rules), not 'adopted'.
          const block = extractWigoloBlock(snap.content ?? '');
          if (block === undefined) {
            state = receiptHash ? 'stale' : 'absent';
          } else {
            const blockHash = sha256(block);
            if (receiptHash && blockHash === receiptHash) state = 'installed';
            else if (receiptHash) state = 'modified';
            else state = 'adopted';
          }
        } else {
          // owned-rules-file: the whole file is ours — whole-file compare.
          const onDisk = snap.sha256;
          if (receiptHash && onDisk === receiptHash) state = 'installed';
          else if (receiptHash) state = 'modified';
          else state = 'adopted';
        }
      } else if (receiptHash) {
        state = 'stale';
      }
      if (state === 'installed' && receipt && receipt.version !== version) {
        const digest = t.kind === 'fenced-block'
          ? windsurfBlock(safeAsset('blocks/windsurf/rules-global.md'))
          : safeAsset('blocks/windsurf/rules-project.md');
        if (sha256(digest) !== receiptHash) state = 'outdated';
      }
      out.push({ agent, scope: opts.scope, pack: WINDSURF_DIGEST_PACK, path: t.basePath, state });
      continue;
    }

    for (const packName of packs) {
      const packDir = join(t.basePath, packName);
      const key = canonicalKey(packDir);
      const entry = store[key];
      const packReceipt = entry?.packs[packName];
      const slot = snapshotPath(packDir);

      if (slot.kind === 'symlink') {
        out.push({ agent, scope: opts.scope, pack: packName, path: packDir, state: 'managed-externally' });
        continue;
      }
      if (slot.kind === 'absent') {
        out.push({
          agent, scope: opts.scope, pack: packName, path: packDir,
          state: packReceipt ? 'stale' : 'absent',
        });
        continue;
      }

      // Present dir — inspect files.
      let pack;
      try {
        pack = loadPack(packName);
      } catch {
        out.push({ agent, scope: opts.scope, pack: packName, path: packDir, state: 'absent' });
        continue;
      }
      let anyModified = false;
      let anyAdopted = false;
      let allCanonical = true;
      let matchesReceipt = packReceipt !== undefined;
      for (const [rel, content] of Object.entries(pack.files)) {
        const snap = snapshotPath(join(packDir, rel));
        const canonicalHash = sha256(content);
        const onDisk = snap.sha256;
        const receiptHash = packReceipt?.files[rel];
        if (snap.kind !== 'file') { allCanonical = false; matchesReceipt = false; continue; }
        if (receiptHash !== undefined && onDisk !== receiptHash) anyModified = true;
        if (receiptHash !== undefined && onDisk !== receiptHash) matchesReceipt = false;
        if (onDisk !== canonicalHash) allCanonical = false;
        if (receiptHash === undefined && (onDisk === canonicalHash || (onDisk !== undefined && legacy[`${packName}/${rel}`]?.has(onDisk)))) {
          anyAdopted = true;
        }
      }

      let state: ListState;
      if (packReceipt) {
        if (anyModified) state = 'modified';
        else if (packReceipt.version !== version && !allCanonical) state = 'outdated';
        else state = 'installed';
        void matchesReceipt;
      } else if (anyAdopted) {
        state = 'adopted';
      } else {
        state = allCanonical ? 'installed' : 'modified';
      }
      out.push({ agent, scope: opts.scope, pack: packName, path: packDir, state });
    }
  }

  return out;
}

export type { RemoveOptions, RemoveAllOptions };
