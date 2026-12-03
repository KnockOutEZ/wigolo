import { loadReport } from './compare.js';
import { checkLimits, formatLimits } from './limits.js';

const paths = process.argv.slice(2);
if (paths.length !== 1) {
  process.stderr.write('usage: npm run referee:limits -- <report>  (report.json or run dir)\n');
  process.exit(2);
}

let report;
try {
  report = loadReport(paths[0]);
} catch (e) {
  process.stderr.write(`cannot read report: ${(e as Error).message}\n`);
  process.exit(2);
}
if (typeof report.set !== 'string' || report.set === '') {
  process.stderr.write(`cannot read report: ${paths[0]} names no set\n`);
  process.exit(2);
}

const { rows, failed } = checkLimits(report);
const where = `${report.version ?? '?'} on ${report.machine?.os ?? '?'} ${report.machine?.arch ?? '?'}`;
if (rows.length === 0) {
  process.stdout.write(`no limits for set "${report.set}" (${where})\n`);
  process.exit(0);
}
process.stdout.write(`limits for set "${report.set}" (${where})\n${formatLimits(rows)}`);
process.exit(failed ? 1 : 0);
