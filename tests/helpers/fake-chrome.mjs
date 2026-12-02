// Stand-in for the installed Chrome in launcher tests. Records how it was
// started, then behaves as FAKE_CHROME_MODE says:
//   ok     write DevToolsActivePort into the profile and stay up (default)
//   exit   exit at once with code 21, like Chrome refusing a profile in use
//   hang   stay up and never write the port file
import { appendFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dirArg = args.find((a) => a.startsWith('--user-data-dir='));
const profile = dirArg ? dirArg.slice('--user-data-dir='.length) : null;
let entriesAtStart = -1;
try {
  if (profile) entriesAtStart = readdirSync(profile).length;
} catch {
  entriesAtStart = -2;
}

if (process.env.FAKE_CHROME_LOG) {
  appendFileSync(
    process.env.FAKE_CHROME_LOG,
    JSON.stringify({ pid: process.pid, args, profile, entriesAtStart }) + '\n',
  );
}

const mode = process.env.FAKE_CHROME_MODE ?? 'ok';
if (mode === 'exit') process.exit(21);
if (mode === 'ok' && profile) {
  writeFileSync(join(profile, 'DevToolsActivePort'), '45123\n/devtools/browser/fake-id\n');
}
setInterval(() => {}, 1 << 30);
