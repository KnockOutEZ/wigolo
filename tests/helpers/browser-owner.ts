// Stands in for a wigolo process that starts a browser, so a test can kill it
// hard. Run with `node --import tsx`. Modes:
//   launch <tmpRoot> <fakeChrome>   start the stand-in Chrome through the
//                                   launcher, print it, and stay up
//   guard <pid> <dir>               put an existing process under the guard,
//                                   print the reaper's pid, and stay up
//   launch-close <tmpRoot> <fakeChrome>  launch, close, then print whether a
//                                   reaper is still running, and stay up
//   guard-exit <pid> <dir>          like guard, then let the event loop drain
import { spawn } from 'node:child_process';
import { launchInstalledChrome } from '../../src/fetch/installed-chrome.js';
import { activeReaperPid, guardBrowser } from '../../src/fetch/browser-reaper.js';

const [mode, a, b] = process.argv.slice(2);

async function launch(): Promise<{
  pid: number;
  profileDir: string;
  close(): Promise<void>;
}> {
  const res = await launchInstalledChrome(
    {},
    {
      locate: async () => '/fake/Google Chrome',
      tmpRoot: a,
      spawn: (_command, args, options) => spawn(process.execPath, [b, ...args], options),
    },
  );
  if (!res.ok) throw new Error(`launch failed: ${res.detail}`);
  return res.chrome;
}

if (mode === 'launch') {
  const chrome = await launch();
  process.stdout.write(
    JSON.stringify({
      pid: chrome.pid,
      profileDir: chrome.profileDir,
      reaper: activeReaperPid(),
    }) + '\n',
  );
} else if (mode === 'guard' || mode === 'guard-exit') {
  guardBrowser(Number(a), b);
  process.stdout.write(JSON.stringify({ reaper: activeReaperPid() }) + '\n');
} else if (mode === 'launch-close') {
  const chrome = await launch();
  const during = activeReaperPid();
  await chrome.close();
  process.stdout.write(
    JSON.stringify({
      during,
      after: activeReaperPid(),
      profileDir: chrome.profileDir,
    }) + '\n',
  );
}
if (mode !== 'guard-exit') setInterval(() => {}, 1 << 30);
