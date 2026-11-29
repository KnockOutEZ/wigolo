import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './args.js';
import { killInFlight, runSet } from './runner.js';
import { SETS } from './sets/index.js';

const here = dirname(fileURLToPath(import.meta.url));

const usage = (reason: string): never => {
  process.stderr.write(`${reason}\nusage: npm run referee -- --set <${Object.keys(SETS).join('|')}> [--build <dir>] [--run <id>]\n`);
  return process.exit(2);
};

let args: ReturnType<typeof parseArgs> = {};
try { args = parseArgs(process.argv.slice(2)); } catch (e) { usage((e as Error).message); }

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { killInFlight(); process.exit(130); });
}

const set = args.set ? SETS[args.set] : undefined;
if (!set) usage(args.set ? `unknown set "${args.set}"` : 'missing --set');

const { runDir, report, skipped } = await runSet({
  set: set!,
  buildDir: args.build ?? join(here, '..', '..', 'dist'),
  runsDir: join(here, 'runs'),
  runId: args.run,
});
if (skipped.length) process.stdout.write(`resumed: skipped ${skipped.length} finished task(s)\n`);
process.stdout.write(`${report.summary.passed}/${report.summary.total} passed -> ${runDir}\n`);
process.exit(report.summary.failed ? 1 : 0);
