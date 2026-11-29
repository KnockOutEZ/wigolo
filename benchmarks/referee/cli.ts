import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killInFlight, runSet } from './runner.js';
import { SETS } from './sets/index.js';

const here = dirname(fileURLToPath(import.meta.url));

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { killInFlight(); process.exit(130); });
}

const setName = flag('set');
const set = setName ? SETS[setName] : undefined;
if (!set) {
  process.stderr.write(`usage: npm run referee -- --set <${Object.keys(SETS).join('|')}> [--build <dir>] [--run <id>]\n`);
  process.exit(2);
}

const { runDir, report, skipped } = await runSet({
  set,
  buildDir: flag('build') ?? join(here, '..', '..', 'dist'),
  runsDir: join(here, 'runs'),
  runId: flag('run'),
});
if (skipped.length) process.stdout.write(`resumed: skipped ${skipped.length} finished task(s)\n`);
process.stdout.write(`${report.summary.passed}/${report.summary.total} passed -> ${runDir}\n`);
process.exit(report.summary.failed ? 1 : 0);
