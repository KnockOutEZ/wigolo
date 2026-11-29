import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureSize, parseSizeArgs } from './measure-size.js';

const here = dirname(fileURLToPath(import.meta.url));

let args;
try {
  args = parseSizeArgs(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`${(e as Error).message}\nusage: npm run referee:size -- [--published <version>] [--run <id>]\n`);
  process.exit(2);
}

process.stderr.write(`measuring ${args.mode === 'source' ? 'the current source (npm pack; run npm run build first)' : `wigolo@${args.version}`}; this downloads about 1 GB\n`);
const { runDir, report } = await measureSize(args, join(here, '..', '..'), join(here, 'runs'));
for (const [k, v] of Object.entries(report.summary)) if (k.startsWith('size.')) process.stdout.write(`${k}: ${v}\n`);
process.stdout.write(`${report.summary.passed}/${report.summary.total} steps ok -> ${runDir}\n`);
process.exit(report.summary.failed ? 1 : 0);
