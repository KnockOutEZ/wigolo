import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './args.js';
import { buildSurfaceReport, cleanup, loadQueries, measureSurface, setRoot, TOKEN_RULE, writeSurfaceReport } from './surface.js';

const here = dirname(fileURLToPath(import.meta.url));

let args: ReturnType<typeof parseArgs> = {};
try { args = parseArgs(process.argv.slice(2), ['build', 'run']); } catch (e) {
  process.stderr.write(`${(e as Error).message}\nusage: npm run referee:surface -- [--build <dir with index.js>] [--run <id>]\n`);
  process.exit(2);
}

const buildDir = resolve(args.build ?? join(here, '..', '..', 'dist'));
const root = mkdtempSync(join(tmpdir(), 'wigolo-surface-'));
setRoot(root);
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
  process.on(sig, () => { void cleanup().finally(() => process.exit(code)); });
}

let result;
try {
  result = await measureSurface(buildDir, root, loadQueries());
} finally {
  await cleanup();
}
const runId = args.run ?? `surface-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const report = buildSurfaceReport(runId, buildDir, result);
const dir = writeSurfaceReport(join(here, 'runs'), report, result.serverStderr);
for (const [k, v] of Object.entries(report.summary)) if (k.startsWith('surface.')) process.stdout.write(`${k}: ${v}\n`);
process.stdout.write(`${TOKEN_RULE}\n${report.summary.passed}/${report.summary.total} calls returned results -> ${dir}\n`);
process.exit(report.summary.failed ? 1 : 0);
