import { compareReports, formatTable, loadReport } from './compare.js';

const paths = process.argv.slice(2);
if (paths.length !== 2) {
  process.stderr.write('usage: npm run referee:compare -- <report A> <report B>  (report.json or run dir)\n');
  process.exit(2);
}

let result;
try {
  result = compareReports(loadReport(paths[0]), loadReport(paths[1]));
} catch (e) {
  process.stderr.write(`cannot read report: ${(e as Error).message}\n`);
  process.exit(2);
}

for (const w of result.warnings) process.stderr.write(`${w}\n`);
process.stdout.write(formatTable(result.rows));
process.exit(result.failed ? 1 : 0);
