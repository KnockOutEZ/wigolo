import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';

// An editor can save after the install plan is built. Startup may confirm
// identical copies, but only explicit installation may replace skill files.

let tmpHome: string;
let tmpData: string;
let tmpCwd: string;

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: vi.fn(() => tmpHome) };
});

vi.mock('../../../../../src/config.js', () => ({
  getConfig: vi.fn(() => ({ dataDir: tmpData })),
}));

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..');
const OLD_VERSION = '0.0.1';
const OLD_TEXT = '---\nname: wigolo-search\ndescription: old\n---\n\nCall the search MCP tool.\n';

async function engine() {
  return import('../../../../../src/cli/agents/skills/index.js');
}
async function refresh() {
  return (await import('../../../../../src/cli/agents/skills/refresh.js')).refreshInstalledSkills;
}

function receiptsFile(): string {
  return join(tmpData, 'skills', 'receipts.json');
}

type Store = Record<string, { packs: Record<string, { version: string; files: Record<string, string> }> }>;

function readStore(): Store {
  return JSON.parse(readFileSync(receiptsFile(), 'utf-8')) as Store;
}

function keyEndingWith(store: Store, ...parts: string[]): string {
  const key = Object.keys(store).find((k) => k.endsWith(sep + join(...parts)));
  if (!key) throw new Error(`no receipt for ${parts.join('/')}`);
  return key;
}

function canonical(pack: string, rel = 'SKILL.md'): string {
  return readFileSync(join(REPO_ROOT, 'skills', pack, rel), 'utf-8').replace(/\r\n/g, '\n');
}

/** Make an installed pack look like an older wigolo wrote it: old bytes, old version, matching hash. */
async function age(key: string, pack: string, rel: string, text: string | null): Promise<void> {
  const { sha256 } = await import('../../../../../src/cli/agents/skills/snapshot.js');
  const store = readStore();
  const entry = store[key].packs[pack];
  entry.version = OLD_VERSION;
  if (text !== null) {
    writeFileSync(join(key, rel), text, 'utf-8');
    entry.files[rel] = sha256(text);
  }
  writeFileSync(receiptsFile(), JSON.stringify(store, null, 2), 'utf-8');
}

beforeEach(() => {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  tmpHome = join(tmpdir(), `wigolo-refresh-home-${stamp}`);
  tmpData = join(tmpdir(), `wigolo-refresh-data-${stamp}`);
  tmpCwd = join(tmpdir(), `wigolo-refresh-cwd-${stamp}`);
  for (const d of [tmpHome, tmpData, tmpCwd]) mkdirSync(d, { recursive: true });
  vi.resetModules();
});

afterEach(() => {
  for (const d of [tmpHome, tmpData, tmpCwd]) rmSync(d, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('refreshInstalledSkills', () => {
  it('replaces an untouched older copy with this version and records the new version', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'global', agents: ['claude-code'], packs: ['wigolo-search'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-search');
    await age(key, 'wigolo-search', 'SKILL.md', OLD_TEXT);

    const result = (await refresh())();

    expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toBe(canonical('wigolo-search'));
    expect(result?.written).toContain(join(tmpHome, '.claude', 'skills', 'wigolo-search', 'SKILL.md'));
    const { getVersion } = await import('../../../../../src/cli/agents/utils.js');
    expect(readStore()[key].packs['wigolo-search'].version).toBe(getVersion());
  });

  it.each(['SKILL.md', 'rules/synthesis.md', 'missing leaf', 'project rules'])(
    'keeps a concurrent save to %s and leaves the whole pack for the user',
    async (target) => {
      const { installSkills } = await engine();
      const winds = target === 'project rules';
      const pack = winds ? 'wigolo-digest' : 'wigolo';
      installSkills({ scope: 'project', agents: [winds ? 'windsurf' : 'codex'], cwd: tmpCwd });
      const key = keyEndingWith(readStore(), winds ? 'wigolo.md' : 'wigolo');
      const rel = target === 'missing leaf' ? 'rules/cache-first.md' : target;
      const dest = winds ? key : join(key, rel);
      if (winds) {
        const { sha256 } = await import('../../../../../src/cli/agents/skills/snapshot.js');
        const store = readStore();
        writeFileSync(key, OLD_TEXT);
        store[key].packs[pack] = { version: OLD_VERSION, files: { [pack]: sha256(OLD_TEXT) } };
        writeFileSync(receiptsFile(), JSON.stringify(store));
      } else {
        await age(key, pack, 'SKILL.md', OLD_TEXT);
        if (target === 'missing leaf') renameSync(dest, dest + '.old');
        else if (rel !== 'SKILL.md') await age(key, pack, rel, 'Older supporting rule');
      }
      const before = readStore();
      const planner = await import('../../../../../src/cli/agents/skills/planner.js');
      const plan = planner.planSkills;
      const saved = 'External edit\r\n';
      const spy = vi.spyOn(planner, 'planSkills').mockImplementationOnce((opts) => {
        const snapshot = plan(opts);
        if (winds) {
          writeFileSync(dest + '.editor', saved);
          renameSync(dest + '.editor', dest);
        } else {
          writeFileSync(dest, saved, { flag: target === 'missing leaf' ? 'wx' : 'w' });
        }
        return snapshot;
      });
      try {
        const result = (await refresh())();
        expect(spy).toHaveBeenCalledOnce();
        expect(readFileSync(dest, 'utf-8')).toBe(saved);
        if (!winds && target !== 'SKILL.md') expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toBe(OLD_TEXT);
        expect(result?.written).toEqual([]);
        expect(result?.refused).toHaveLength(1);
        expect(readStore()).toEqual(before);
      } finally {
        spy.mockRestore();
      }
    },
  );

  it('leaves a file the user edited alone', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'global', agents: ['claude-code'], packs: ['wigolo-search'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-search');
    await age(key, 'wigolo-search', 'SKILL.md', OLD_TEXT);
    writeFileSync(join(key, 'SKILL.md'), `${OLD_TEXT}\nMy own notes.\n`, 'utf-8');

    const result = (await refresh())();

    expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toContain('My own notes.');
    expect(result?.refused.length).toBe(1);
  });

  it('does not bring back a skill the user deleted by hand', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'global', agents: ['claude-code'], packs: ['wigolo-search'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-search');
    await age(key, 'wigolo-search', 'SKILL.md', OLD_TEXT);
    rmSync(key, { recursive: true, force: true });

    (await refresh())();

    expect(existsSync(key)).toBe(false);
  });

  it('stamps an install whose bytes did not change, so the next start does no work', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'global', agents: ['claude-code'], packs: ['wigolo-fetch'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-fetch');
    await age(key, 'wigolo-fetch', 'SKILL.md', null);

    const run = await refresh();
    expect(run()?.written).toEqual([]);
    expect(readStore()[key].packs['wigolo-fetch'].version).not.toBe(OLD_VERSION);
    expect(run()).toBeUndefined();
  });

  it('does not stamp a newer installer receipt that arrived after planning', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'global', agents: ['claude-code'], packs: ['wigolo-fetch'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-fetch');
    await age(key, 'wigolo-fetch', 'SKILL.md', null);
    const concurrent = readStore();
    concurrent[key].packs['wigolo-fetch'].version = '9.9.9';
    const planner = await import('../../../../../src/cli/agents/skills/planner.js');
    const plan = planner.planSkills;
    const spy = vi.spyOn(planner, 'planSkills').mockImplementationOnce((opts) => {
      const snapshot = plan(opts);
      writeFileSync(receiptsFile(), JSON.stringify(concurrent));
      return snapshot;
    });
    try {
      expect((await refresh())()?.written).toEqual([]);
      expect(spy).toHaveBeenCalledOnce();
      expect(readStore()).toEqual(concurrent);
    } finally {
      spy.mockRestore();
    }
  });

  it('refreshes a project install in its own project, wherever wigolo starts', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'project', agents: ['codex', 'cursor', 'gemini-cli'], packs: ['wigolo-research'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.agents', 'skills', 'wigolo-research');
    await age(key, 'wigolo-research', 'SKILL.md', OLD_TEXT.replace('wigolo-search', 'wigolo-research'));

    (await refresh())();

    expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toBe(canonical('wigolo-research'));
    // Only the recorded install is touched: no new per-agent folders appear.
    expect(existsSync(join(tmpCwd, '.cursor'))).toBe(false);
    expect(existsSync(join(tmpHome, '.agents'))).toBe(false);
  });

  it('finishes an update that stopped after the first file', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'project', agents: ['codex'], packs: ['wigolo'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.agents', 'skills', 'wigolo');
    await age(key, 'wigolo', 'SKILL.md', OLD_TEXT);
    await age(key, 'wigolo', 'rules/synthesis.md', 'Older supporting rule');
    // The new text landed, but the receipt still holds the old hash.
    writeFileSync(join(key, 'SKILL.md'), canonical('wigolo'), 'utf-8');

    const result = (await refresh())();

    expect(result?.refused).toEqual([]);
    expect(readFileSync(join(key, 'rules/synthesis.md'), 'utf-8')).toBe(canonical('wigolo', 'rules/synthesis.md'));
    const { sha256 } = await import('../../../../../src/cli/agents/skills/snapshot.js');
    expect(readStore()[key].packs.wigolo.files['SKILL.md']).toBe(sha256(canonical('wigolo')));
  });

  it.skipIf(process.platform === 'win32')('refreshes a project whose skills folder is a link, when started there', async () => {
    const shared = join(tmpData, 'shared-skills');
    mkdirSync(shared);
    mkdirSync(join(tmpCwd, '.agents'));
    symlinkSync(shared, join(tmpCwd, '.agents', 'skills'));
    const { installSkills } = await engine();
    installSkills({ scope: 'project', agents: ['codex'], packs: ['wigolo-search'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), 'shared-skills', 'wigolo-search');
    await age(key, 'wigolo-search', 'SKILL.md', OLD_TEXT);

    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(tmpCwd);
    try {
      (await refresh())();
    } finally {
      cwd.mockRestore();
    }

    expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toBe(canonical('wigolo-search'));
  });

  describe('global Windsurf rules', () => {
    const pack = 'wigolo-digest';
    const old = '<!-- wigolo:start -->\nOld rules\n<!-- wigolo:end -->';
    const prefix = '# Personal rules  \r\n\r\n';
    const suffix = '\r\n    keep this indentation  ';

    async function setup(block: string, withHash = true) {
      const { installSkills } = await engine();
      const { sha256 } = await import('../../../../../src/cli/agents/skills/snapshot.js');
      installSkills({ scope: 'global', agents: ['windsurf'], cwd: tmpCwd });
      const store = readStore();
      const key = keyEndingWith(store, 'global_rules.md');
      const canonicalBlock = readFileSync(key, 'utf-8').trimEnd();
      store[key].packs[pack] = { version: OLD_VERSION, files: withHash ? { [pack]: sha256(old) } : {} };
      writeFileSync(receiptsFile(), JSON.stringify(store));
      writeFileSync(key, prefix + block + suffix);
      return { key, store, canonicalBlock };
    }

    it.each([
      { reason: 'user edits inside the block', block: old.replace('Old rules', 'My own notes') },
      { reason: 'a missing end marker', block: old.split('<!-- wigolo:end')[0] },
      { reason: 'reversed markers', block: '<!-- wigolo:end -->\n<!-- wigolo:start -->' },
      { reason: 'duplicate blocks', block: old + '\n' + old },
      { reason: 'a missing receipt hash', block: old, withHash: false },
    ])('refuses $reason without changing the file or receipt', async ({ block, withHash }) => {
      const { key, store } = await setup(block, withHash);
      const run = await refresh();
      for (let i = 0; i < 2; i++) {
        const result = run();
        expect(readFileSync(key, 'utf-8')).toBe(prefix + block + suffix);
        expect(readStore()).toEqual(store);
        expect(result?.written).toEqual([]);
        expect(result?.refused).toHaveLength(1);
      }
    });

    it('preserves non-UTF-8 bytes outside the block by refusing the update', async () => {
      const { key, store } = await setup(old);
      const bytes = Buffer.concat([Buffer.of(0xff), readFileSync(key)]);
      writeFileSync(key, bytes);
      expect((await refresh())()?.refused).toHaveLength(1);
      expect(readFileSync(key)).toEqual(bytes);
      expect(readStore()).toEqual(store);
    });

    it('marks a verified current block up to date without rewriting the shared file', async () => {
      const { key, store, canonicalBlock } = await setup(old);
      const { sha256 } = await import('../../../../../src/cli/agents/skills/snapshot.js');
      const bytes = prefix + canonicalBlock.replaceAll('\n', '\r\n') + suffix;
      writeFileSync(key, bytes);
      store[key].packs[pack].files[pack] = sha256(canonicalBlock);
      writeFileSync(receiptsFile(), JSON.stringify(store));
      const run = await refresh();
      expect(run()?.written).toEqual([]);
      expect(readFileSync(key, 'utf-8')).toBe(bytes);
      expect(run()).toBeUndefined();
    });

    it('leaves a removed block absent', async () => {
      const { key, store } = await setup('');
      expect((await refresh())()?.written).toEqual([]);
      expect(readFileSync(key, 'utf-8')).toBe(prefix + suffix);
      expect(readStore()).toEqual(store);
    });

    it('updates only a verified block and records the replacement once', async () => {
      const { key, canonicalBlock } = await setup(old.replaceAll('\n', '\r\n'));
      const { sha256 } = await import('../../../../../src/cli/agents/skills/snapshot.js');
      const run = await refresh();
      expect(run()?.written).toHaveLength(1);
      expect(readFileSync(key, 'utf-8')).toBe(prefix + canonicalBlock + suffix);
      expect(readStore()[key].packs[pack].files[pack]).toBe(sha256(canonicalBlock));
      expect(run()).toBeUndefined();
    });

    it.each(['in-place', 'rename'])('preserves an external %s save after the last block hash', async (mode) => {
      const { key, store } = await setup(old);
      const saved = prefix + old.replace('Old rules', 'Editor change') + suffix + '\nNew personal rule';
      const snapshot = await import('../../../../../src/cli/agents/skills/snapshot.js');
      const hash = snapshot.sha256;
      let edited = false;
      const spy = vi.spyOn(snapshot, 'sha256').mockImplementation((text) => {
        const digest = hash(text);
        // The editor ignores Wigolo's locks. Its save finishes after the
        // verified bytes have been read but before refresh can use them.
        if (!edited && text === old) {
          edited = true;
          if (mode === 'rename') {
            writeFileSync(key + '.editor', saved);
            renameSync(key + '.editor', key);
          } else {
            writeFileSync(key, saved);
          }
        }
        return digest;
      });
      try {
        const result = (await refresh())();
        expect(edited).toBe(true);
        expect(readFileSync(key, 'utf-8')).toBe(saved);
        expect(readStore()).toEqual(store);
        expect(result?.written).toEqual([]);
        expect(result?.refused).toHaveLength(1);
      } finally {
        spy.mockRestore();
      }
    });
  });

  it('refreshes the windsurf rules file', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'project', agents: ['windsurf'], cwd: tmpCwd });
    const store = readStore();
    const key = keyEndingWith(store, '.windsurf', 'rules', 'wigolo.md');
    const { sha256 } = await import('../../../../../src/cli/agents/skills/snapshot.js');
    writeFileSync(key, 'old digest\n', 'utf-8');
    store[key].packs['wigolo-digest'] = { version: OLD_VERSION, files: { 'wigolo-digest': sha256('old digest\n') } };
    writeFileSync(receiptsFile(), JSON.stringify(store), 'utf-8');

    (await refresh())();

    expect(readFileSync(key, 'utf-8')).toContain('wigolo search');
  });

  it.each([
    ['0.4.1-beta.2', '0.4.1-beta.1', true],
    ['0.4.1-beta.10', '0.4.1-beta.9', true],
    ['0.4.1', '0.4.1-beta.1', true],
    ['0.5.0-beta.1', '0.4.1', true],
    ['0.4.1-beta.1', '0.4.1-beta.2', false],
    ['0.4.1-beta.1', '0.4.1', false],
    ['0.4.1', '0.5.0-beta.1', false],
    ['0.4.1', '0.4.1', false],
  ])('treats installed %s against running %s as newer: %s', async (installed, running, newer) => {
    const { isNewer } = await import('../../../../../src/cli/agents/skills/refresh.js');
    expect(isNewer(installed, running)).toBe(newer);
  });

  it('keeps an edit saved between planning and the write', async () => {
    const { installSkills, planSkills, applySkillsPlan } = await engine();
    const opts = { scope: 'global' as const, agents: ['claude-code'], packs: ['wigolo-search'], cwd: tmpCwd };
    installSkills(opts);
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-search');
    await age(key, 'wigolo-search', 'SKILL.md', OLD_TEXT);
    const plan = planSkills(opts);
    writeFileSync(join(key, 'SKILL.md'), 'My edit', 'utf-8');

    const result = applySkillsPlan(plan);

    expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toBe('My edit');
    expect(result.refused).toHaveLength(1);
  });

  it.skipIf(process.platform === 'win32')('records every agent when two of them share one linked folder', async () => {
    mkdirSync(join(tmpHome, '.agents', 'skills'), { recursive: true });
    mkdirSync(join(tmpHome, '.claude'));
    symlinkSync(join(tmpHome, '.agents', 'skills'), join(tmpHome, '.claude', 'skills'));
    const { installSkills } = await engine();

    const result = installSkills({ scope: 'global', agents: ['claude-code', 'codex'], packs: ['wigolo-search'], cwd: tmpCwd });

    expect(result.refused).toEqual([]);
    const entries = Object.values(readStore()) as unknown as Array<{ agents: string[] }>;
    expect(entries.map((e) => [...e.agents].sort())).toEqual([['claude-code', 'codex']]);
  });

  it('does not put older skills back when an older wigolo starts', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'global', agents: ['claude-code'], packs: ['wigolo-search'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-search');
    await age(key, 'wigolo-search', 'SKILL.md', OLD_TEXT);
    const store = readStore();
    store[key].packs['wigolo-search'].version = '999.0.0';
    writeFileSync(receiptsFile(), JSON.stringify(store));

    expect((await refresh())()).toBeUndefined();
    expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toBe(OLD_TEXT);
    expect(readStore()).toEqual(store);
  });

  it('does nothing when no skills were installed', async () => {
    expect((await refresh())()).toBeUndefined();
    expect(existsSync(receiptsFile())).toBe(false);
  });
});

describe('starting wigolo after an upgrade', () => {
  it('updates the installed skills before the command runs', async () => {
    const { installSkills } = await engine();
    installSkills({ scope: 'global', agents: ['claude-code'], packs: ['wigolo-research'], cwd: tmpCwd });
    const key = keyEndingWith(readStore(), '.claude', 'skills', 'wigolo-research');
    await age(key, 'wigolo-research', 'SKILL.md', OLD_TEXT.replace('wigolo-search', 'wigolo-research'));

    const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO_ROOT, 'src', 'index.ts'), 'research', '--help'], {
      cwd: REPO_ROOT,
      encoding: 'utf-8',
      timeout: 60_000,
      env: {
        ...process.env,
        HOME: tmpHome,
        USERPROFILE: tmpHome,
        WIGOLO_DATA_DIR: tmpData,
        WIGOLO_CONFIG_PATH: join(tmpData, 'config.json'),
      },
    });

    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('wigolo research <question>');
    expect(readFileSync(join(key, 'SKILL.md'), 'utf-8')).toBe(canonical('wigolo-research'));
  }, 60_000);
});
