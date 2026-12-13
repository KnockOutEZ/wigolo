// Stand-in for the installed Chrome in launcher tests. Records how it was
// started, then behaves as FAKE_CHROME_MODE says:
//   ok        write DevToolsActivePort into the profile and stay up (default)
//   exit      exit at once with code 21, like Chrome refusing a profile in use
//   hang      stay up and never write the port file
//   stubborn  like ok, but ignore SIGTERM
//   helper    like ok, plus a helper process (like Chrome's renderer or GPU
//             process) that on SIGTERM takes 150 ms to shut down and writes
//             into the profile while it does, after the main process is gone;
//             it notes the SIGTERM in <FAKE_CHROME_LOG>.term
//   stubborn-helper  like helper, but the helper ignores SIGTERM and keeps
//             writing into the profile until it is killed
//   orphan-helper  like stubborn-helper, but the main process exits on its own
//             250 ms after the port file appears, leaving the helper behind in
//             its process group (as Chrome's renderers outlive a crashed main)
//   anon-helper  like helper, but the helper's command line does not name the
//             profile (as Chrome's crash handler), so only its process group
//             ties it to the browser
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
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

const mode = process.env.FAKE_CHROME_MODE ?? 'ok';

// The helper writes the port file itself once its SIGTERM handling is in
// place, so a launch only succeeds when the helper is ready to misbehave.
const HELPER = `
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const [arg, stubborn] = process.argv.slice(1);
const profile = arg || process.env.FAKE_HELPER_PROFILE;
const scribble = () => {
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'Late Helper Write'), String(Date.now()));
};
if (stubborn === '1') {
  process.on('SIGTERM', () => {});
  setInterval(scribble, 50);
} else {
  process.on('SIGTERM', () => {
    if (process.env.FAKE_CHROME_LOG) appendFileSync(process.env.FAKE_CHROME_LOG + '.term', process.pid + '\\n');
    setTimeout(() => { scribble(); process.exit(0); }, 150);
  });
}
if (process.env.FAKE_CHROME_LOG) {
  const start = JSON.parse(process.env.FAKE_HELPER_START);
  appendFileSync(process.env.FAKE_CHROME_LOG, JSON.stringify({ ...start, helperPid: process.pid }) + '\\n');
}
writeFileSync(join(profile, 'DevToolsActivePort'), '45123\\n/devtools/browser/fake-id\\n');
setInterval(() => {}, 1 << 30);
`;

// The launcher reads the PID as soon as the port appears. The helper must
// publish both in order even if its parent is descheduled during spawn.
const start = { pid: process.pid, args, profile, entriesAtStart };
const stubbornHelper = mode === 'stubborn-helper' || mode === 'orphan-helper';
const anon = mode === 'anon-helper';
if ((mode === 'helper' || anon || stubbornHelper) && profile) {
  const helper = spawn(process.execPath, ['-e', HELPER, anon ? '' : profile, stubbornHelper ? '1' : '0'], {
    stdio: 'ignore',
    env: {
      ...process.env,
      FAKE_HELPER_START: JSON.stringify(start),
      ...(anon ? { FAKE_HELPER_PROFILE: profile } : {}),
    },
  });
  if (mode === 'orphan-helper') {
    helper.unref();
    const portFile = join(profile, 'DevToolsActivePort');
    const waitForPort = setInterval(() => {
      if (!existsSync(portFile)) return;
      clearInterval(waitForPort);
      setTimeout(() => process.exit(0), 250);
    }, 10);
  }
} else if (process.env.FAKE_CHROME_LOG) {
  appendFileSync(
    process.env.FAKE_CHROME_LOG,
    JSON.stringify({ ...start, helperPid: null }) + '\n',
  );
}

if (mode === 'exit') process.exit(21);
if (mode === 'stubborn') process.on('SIGTERM', () => {});
if ((mode === 'ok' || mode === 'stubborn') && profile) {
  writeFileSync(join(profile, 'DevToolsActivePort'), '45123\n/devtools/browser/fake-id\n');
}
setInterval(() => {}, 1 << 30);
