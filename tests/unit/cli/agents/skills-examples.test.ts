import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';

// WHY: agents copy skill examples into a shell and run them. A skill that names
// a command or flag the installed CLI does not have teaches the agent a call
// that fails every time. Each `wigolo …` example in a skill is run here through
// the real CLI entry for one-shot tools (argument parsing, flag coercion and the
// per-tool executor) with the tool's work replaced by a stub that records the
// input, so a missing command, an unknown flag, a bad enum value or a missing
// argument fails this test.

const calls = vi.hoisted(() => [] as Array<{ tool: string; input: Record<string, unknown> }>);

function stub(tool: string, raw = false) {
  return async (input: Record<string, unknown>) => {
    calls.push({ tool, input });
    return raw ? {} : { ok: true, data: { markdown: '', content_hash: 'cached' } };
  };
}

vi.mock('../../../../src/tools/search.js', () => ({ handleSearch: stub('search') }));
vi.mock('../../../../src/tools/fetch.js', () => ({ handleFetch: stub('fetch') }));
vi.mock('../../../../src/tools/crawl.js', () => ({ handleCrawl: stub('crawl', true) }));
vi.mock('../../../../src/tools/extract.js', () => ({ handleExtract: stub('extract') }));
vi.mock('../../../../src/tools/cache.js', () => ({ handleCache: stub('cache', true) }));
vi.mock('../../../../src/tools/find-similar.js', () => ({ handleFindSimilar: stub('find_similar') }));
vi.mock('../../../../src/tools/research.js', () => ({ handleResearch: stub('research') }));
vi.mock('../../../../src/tools/agent.js', () => ({ handleAgent: stub('agent') }));
vi.mock('../../../../src/tools/diff.js', () => ({ handleDiff: stub('diff') }));
vi.mock('../../../../src/tools/watch.js', () => ({ handleWatch: stub('watch') }));
vi.mock('../../../../src/cache/store.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/cache/store.js')>()),
  getCachedContent: () => ({ markdown: 'cached', contentHash: 'cached' }),
}));

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const SKILLS_DIR = join(REPO_ROOT, 'skills');
const BLOCKS_DIR = join(REPO_ROOT, 'assets', 'blocks');

const TOOL_COMMANDS = ['search', 'fetch', 'crawl', 'extract', 'cache', 'find-similar', 'research', 'agent', 'diff', 'watch'];

interface Example {
  file: string;
  line: string;
}

/** Split a shell command line into words, honouring quotes; stops at a pipe, redirect or comment. */
function shellWords(line: string): string[] {
  const words: string[] = [];
  let cur = '';
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) cur += line[++i];
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
    } else if (ch === ' ' || ch === '\t') {
      if (started) words.push(cur);
      cur = '';
      started = false;
    } else if ('|;&>'.includes(ch) || (ch === '#' && !started)) {
      break;
    } else {
      cur += ch;
      started = true;
    }
  }
  if (quote) throw new Error(`unclosed quote in: ${line}`);
  if (started) words.push(cur);
  return words;
}

function walkMd(dir: string, acc: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkMd(full, acc);
    else if (/\.(md|mdc|block)$/.test(name)) acc.push(full);
  }
  return acc;
}

/** Every `wigolo …` line inside a fenced bash block, with line continuations joined. */
function examplesIn(file: string): Example[] {
  const text = readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
  const out: Example[] = [];
  for (const m of text.matchAll(/```(?:bash|sh|shell)\n([\s\S]*?)```/g)) {
    for (const line of m[1].replace(/\\\n\s*/g, ' ').split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('wigolo ') || trimmed === 'wigolo') {
        out.push({ file: relative(REPO_ROOT, file), line: trimmed });
      }
    }
  }
  return out;
}

function allExamples(): Example[] {
  const files = [...walkMd(SKILLS_DIR, []), ...walkMd(BLOCKS_DIR, [])];
  return files.flatMap(examplesIn);
}

type SchemaProp = { type?: string; enum?: string[]; oneOf?: unknown[]; items?: SchemaProp; properties?: Record<string, SchemaProp> };

function valueProblems(path: string, value: unknown, prop: SchemaProp): string[] {
  const problems: string[] = [];
  if (prop.enum && !prop.enum.includes(String(value))) {
    problems.push(`${path}: '${String(value)}' is not one of ${prop.enum.join(', ')}`);
  }
  if ((prop.type === 'number' || prop.type === 'integer') && (typeof value !== 'number' || Number.isNaN(value))) {
    problems.push(`${path}: '${String(value)}' is not a number`);
  }
  const { items, properties } = prop;
  if (items && Array.isArray(value)) {
    value.forEach((item, i) => problems.push(...valueProblems(`${path}[${i}]`, item, items)));
  }
  if (properties && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, inner] of Object.entries(value)) {
      const innerProp = properties[key];
      problems.push(...(innerProp ? valueProblems(`${path}.${key}`, inner, innerProp) : [`${path} has no field '${key}'`]));
    }
  }
  return problems;
}

/** The recorded input must use only the tool's own parameters, with valid enum values and real numbers. */
async function schemaProblems(tool: string, input: Record<string, unknown>): Promise<string[]> {
  const { TOOL_SCHEMAS } = await import('../../../../src/server/tool-schemas.js');
  const schema = TOOL_SCHEMAS[tool as keyof typeof TOOL_SCHEMAS];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    const prop = schema.properties[key] as SchemaProp | undefined;
    if (!prop) {
      problems.push(`${tool} has no parameter '${key}'`);
      continue;
    }
    problems.push(...valueProblems(`${tool}.${key}`, value, prop));
  }
  // The schema cannot say that these are required for one action only.
  if (tool === 'watch' && input.action === 'create') {
    if (!input.url && !input.urls) problems.push('watch create needs a URL');
    if (!(Number(input.interval_seconds) >= 60)) problems.push('watch create needs interval_seconds of at least 60');
  }
  if (tool === 'watch' && ['delete', 'check', 'pause', 'resume'].includes(String(input.action)) && !input.job_id) {
    problems.push(`watch ${String(input.action)} needs a job_id`);
  }
  return problems;
}

/** Run one example against the stubbed CLI; returns why it fails, or an empty list. */
async function validate(line: string): Promise<string[]> {
  const words = shellWords(line);
  if (words[0] !== 'wigolo') return [`does not start with wigolo`];
  const [command, ...args] = words.slice(1);
  const { parseCommand } = await import('../../../../src/cli/index.js');
  const parsed = parseCommand([command ?? '', ...args]);
  if (parsed.command === 'unknown') return [`unknown command '${command}'`];

  if (parsed.command === 'mcp') {
    const { parseToolsFlag } = await import('../../../../src/cli/mcp.js');
    const { isKnownTool } = await import('../../../../src/server/tool-surface.js');
    const tools = parseToolsFlag(args);
    const extra = args.filter((a) => a !== '--tools' && !a.startsWith('--tools=') && a !== tools);
    const bad = (tools ?? '').split(',').filter((t) => t && t !== 'all' && !isKnownTool(t.replace(/-/g, '_')));
    return [...extra.map((a) => `mcp does not take '${a}'`), ...bad.map((t) => `unknown tool '${t}' in --tools`)];
  }
  if (!TOOL_COMMANDS.includes(parsed.command) && parsed.command !== 'find_similar') {
    return [`'${parsed.command}' examples are not checked here; use a one-shot tool command or teach this test to check it`];
  }
  if (args.includes('--help') || args.includes('-h')) return [];

  const { runTool } = await import('../../../../src/cli/tool-run.js');
  calls.length = 0;
  const out: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out.push(String(chunk));
    return true;
  });
  let code: number;
  try {
    code = await runTool(parsed.command, [...parsed.args.filter((a) => a !== '--json'), '--json']);
  } finally {
    write.mockRestore();
  }
  if (code !== 0) {
    const body = out.join('');
    let reason = body.trim();
    try {
      reason = String((JSON.parse(body) as { error?: string }).error ?? reason);
    } catch {
      // keep the raw output
    }
    return [`exit ${code}: ${reason}`];
  }
  if (calls.length === 0) return ['the command ran no tool'];
  const problems: string[] = [];
  for (const c of calls) problems.push(...(await schemaProblems(c.tool, c.input)));
  return problems;
}

let dataDir: string;
const priorDataDir = process.env.WIGOLO_DATA_DIR;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'wigolo-skill-examples-'));
  process.env.WIGOLO_DATA_DIR = dataDir;
  const { resetConfig } = await import('../../../../src/config.js');
  resetConfig();
});

afterAll(async () => {
  if (priorDataDir === undefined) delete process.env.WIGOLO_DATA_DIR;
  else process.env.WIGOLO_DATA_DIR = priorDataDir;
  const { resetConfig } = await import('../../../../src/config.js');
  resetConfig();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('skill examples run as written against the CLI', () => {
  const examples = allExamples();

  it('every one-shot tool command has at least one example', () => {
    const used = new Set(examples.map((e) => shellWords(e.line)[1]));
    const missing = TOOL_COMMANDS.filter((c) => !used.has(c));
    expect(missing, 'tool commands no skill shows').toEqual([]);
  });

  it('catches a misspelled value inside a browser step', async () => {
    const line = `wigolo fetch https://example.com --actions='[{"type":"clik","selector":"#more"}]'`;
    expect(await validate(line)).toEqual([expect.stringContaining("'clik' is not one of")]);
  });

  for (const ex of examples) {
    it(`${ex.file}: ${ex.line}`, async () => {
      expect(await validate(ex.line)).toEqual([]);
    });
  }
});

// WHY: `wigolo init` writes these rules into files an agent reads in every
// session. A rule that says to call a tool the MCP server leaves off by default
// makes each session start with a tool_disabled error.
describe('agent rules templates offer only default tools as MCP tools', () => {
  for (const file of walkMd(BLOCKS_DIR, [])) {
    it(relative(REPO_ROOT, file), async () => {
      const { TOOL_SCHEMAS } = await import('../../../../src/server/tool-schemas.js');
      const { DEFAULT_MCP_TOOLS } = await import('../../../../src/server/tool-surface.js');
      const off = Object.keys(TOOL_SCHEMAS).filter((t) => !(DEFAULT_MCP_TOOLS as readonly string[]).includes(t));
      expect(off).toContain('cache');
      const text = readFileSync(file, 'utf-8');
      const named = off.filter((t) => text.includes(`\`${t}\``) || text.includes(`${t}({`));
      if (named.length > 0) expect(text, `names ${named.join(', ')} without the setting`).toContain('WIGOLO_TOOLS');
      const asTool = off.filter((t) => new RegExp(`\\| \`${t}\` \\||(?:run|probe) \`${t}\`|^${t}\\(\\{`, 'im').test(text));
      expect(asTool, 'tools shown as MCP calls that are off by default').toEqual([]);
    });
  }
});

describe('the example check rejects what the CLI rejects', () => {
  it('an unknown command', async () => {
    expect((await validate('wigolo serch "react hooks"')).join()).toMatch(/unknown command/);
  });

  it('an unknown flag', async () => {
    expect((await validate('wigolo research "deno vs node" --depthh=quick')).join()).toMatch(/unknown flag --depthh/);
  });

  it('a value outside a flag enum', async () => {
    expect((await validate('wigolo research "deno vs node" --depth=deep')).join()).toMatch(/not valid/);
  });

  it('a missing required argument', async () => {
    expect((await validate('wigolo fetch --section=Install')).join()).toMatch(/Usage: fetch/);
  });

  it('a diff output shape that does not exist', async () => {
    expect((await validate('wigolo diff --old="a" --new="b" --output=patch')).join()).toMatch(/not valid/);
  });

  it('a watch job without an interval', async () => {
    expect((await validate('wigolo watch add https://example.com')).join()).toMatch(/interval_seconds/);
  });

  it('an unknown tool in mcp --tools', async () => {
    expect((await validate('wigolo mcp --tools research,reserch')).join()).toMatch(/unknown tool 'reserch'/);
  });

  it('a valid example passes', async () => {
    expect(await validate("wigolo search 'react hooks' --domains=react.dev --limit=3")).toEqual([]);
  });
});
