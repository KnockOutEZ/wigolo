import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Every invocation of `wigolo` — including `--version` and `--help`, which agents
// and installers call to probe the install — runs the entry file. Anything it
// imports at top level is loaded for every command, so a command module there
// drags in the database, the models, the browser engine and the LLM clients
// (about 250 MB for `--version` before commands were loaded on demand).

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SRC_ENTRY = join(ROOT, 'src', 'index.ts');
const DIST = join(ROOT, 'dist');
const DIST_ENTRY = join(DIST, 'index.js');
const VERSION_RSS_BUDGET_BYTES = 80 * 2 ** 20;
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;

// What --version and --help may load: the entry, the argument parser and the help
// text, which lists each tool's flags from the tool schemas.
const PROBE_MODULES = ['index.js', 'cli/index.js', 'cli/help.js', 'cli/flag-bridge.js', 'server/tool-schemas.js'];

function staticImports(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)].map((m) => m[1]);
}

function runEntry(script: string, args: string[]): { stdout: string; stderr: string; status: number | null } {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script, DIST_ENTRY, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

const RUN_ENTRY = `
const entry = process.argv[1];
process.argv = [process.execPath, entry, ...process.argv.slice(2)];
await import((await import('node:url')).pathToFileURL(entry).href);
`;

// Peak resident size as the OS reports it (kilobytes on every platform).
const MEASURE_RSS = `
process.on('exit', () => process.stderr.write('\\n__MAXRSS_KB__=' + process.resourceUsage().maxRSS + '\\n'));
${RUN_ENTRY}`;

// Records every file the module loader loads, via a loader hook on its own thread.
const TRACE_LOADS = `
import { register } from 'node:module';
import { MessageChannel } from 'node:worker_threads';
const hook = "let port; export function initialize(d) { port = d.port; } export async function load(url, ctx, next) { if (url.startsWith('file:')) port.postMessage(url); return next(url, ctx); }";
const loaded = [];
const { port1, port2 } = new MessageChannel();
port1.on('message', (u) => loaded.push(u));
port1.unref();
register('data:text/javascript,' + encodeURIComponent(hook), { data: { port: port2 }, transferList: [port2] });
process.on('exit', () => process.stderr.write('\\n__LOADED__=' + JSON.stringify(loaded) + '\\n'));
${RUN_ENTRY}`;

function loadedFiles(args: string[]): string[] {
  const r = runEntry(TRACE_LOADS, args);
  expect(r.status, r.stderr).toBe(0);
  const line = r.stderr.split('\n').find((l) => l.startsWith('__LOADED__='));
  expect(line, r.stderr).toBeDefined();
  const urls: string[] = JSON.parse(line!.slice('__LOADED__='.length));
  return urls.map((u) => relative(DIST, fileURLToPath(u)).split(sep).join('/'));
}

describe('entry point loads each command on demand', () => {
  it('imports nothing at top level except the argument parser', () => {
    // A command module (or the database/model/browser code it reaches) imported
    // here would load on every invocation; it belongs in its case branch.
    expect(staticImports(SRC_ENTRY)).toEqual(['./cli/index.js']);
    expect(staticImports(join(ROOT, 'src', 'cli', 'index.ts'))).toEqual([]);
  });

  describe('built entry', () => {
    beforeAll(() => {
      if (!existsSync(DIST_ENTRY)) {
        throw new Error('dist/index.js is missing: run `npm run build` before this test');
      }
    });

    it.each([['--version'], ['--help']])('%s loads no command module, database, model or package', (flag) => {
      const files = loadedFiles([flag]);
      // Control: the trace does see the modules this path really loads.
      expect(files).toContain('cli/help.js');
      expect(files.filter((f) => !PROBE_MODULES.includes(f))).toEqual([]);
    });

    it('--version stays within 80 MB of peak resident memory', () => {
      const r = runEntry(MEASURE_RSS, ['--version']);
      expect(r.status, r.stderr).toBe(0);
      const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
      expect(r.stdout.trim()).toBe(`wigolo ${version}`);
      const match = /__MAXRSS_KB__=(\d+)/.exec(r.stderr);
      expect(match, r.stderr).not.toBeNull();
      const peakBytes = Number(match![1]) * 1024;
      expect(peakBytes).toBeLessThanOrEqual(VERSION_RSS_BUDGET_BYTES);
    });
  });
});
