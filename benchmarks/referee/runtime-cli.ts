import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './args.js';
import { buildRuntimeReport, cleanup, measureAll, setRoot, writeReport } from './runtime.js';

const here = dirname(fileURLToPath(import.meta.url));

let args: ReturnType<typeof parseArgs> = {};
try { args = parseArgs(process.argv.slice(2), ['build', 'run']); } catch (e) {
  process.stderr.write(`${(e as Error).message}\nusage: npm run referee:runtime -- [--build <dir with index.js>] [--run <id>]\n`);
  process.exit(2);
}

if (process.platform === 'win32') {
  process.stderr.write('referee:runtime samples memory with `ps`, which Windows does not have; run it on macOS or Linux\n');
  process.exit(2);
}

const buildDir = resolve(args.build ?? join(here, '..', '..', 'dist'));
const root = mkdtempSync(join(tmpdir(), 'wigolo-runtime-'));
setRoot(root);

for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
  process.on(sig, () => { void cleanup().finally(() => process.exit(code)); });
}

let steps;
try {
  steps = await measureAll(buildDir, root);
} finally {
  await cleanup();
}
const runId = args.run ?? `runtime-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const report = buildRuntimeReport(runId, buildDir, steps);
const dir = writeReport(join(here, 'runs'), report);
for (const [k, v] of Object.entries(report.summary)) if (k.startsWith('runtime.')) process.stdout.write(`${k}: ${v}\n`);
for (const t of report.tasks) if (!t.ok) process.stdout.write(`FAILED ${t.taskId}: ${t.detail}\n`);
process.stdout.write(`${report.summary.passed}/${report.summary.total} steps passed -> ${dir}\n`);
process.exit(report.summary.failed ? 1 : 0);
