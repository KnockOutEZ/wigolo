import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';

// WHY: skills are copied into each agent's own folder. Without a refresh, an
// upgraded wigolo keeps serving the agent the skill text of the version that
// first installed it — commands and flags that may no longer exist. These
// tests age an install to look like an older version left it, then check that
// starting wigolo brings it to this version with no extra step, while never
// overwriting a user's edit or bringing back a skill the user removed.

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
