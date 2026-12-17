import { createInterface } from 'node:readline';
import {
  BROWSER_INSTALL_COMMAND,
  browserInstalledOnDisk,
  findInstalledBrowser,
} from '../fetch/browser-acquire.js';

export interface BrowserDownloadPlan {
  /** True only when the bundled engine is already on disk or the user answered yes. */
  download: boolean;
  /** Why the browser engine is not downloaded, for the setup report. */
  detail?: string;
}

export const BROWSER_DOWNLOAD_QUESTION =
  'No Chrome or Edge found. Download the browser engine for JavaScript-heavy pages (about 500 MB on disk)? [y/N] ';

/** Ask a yes/no question on the terminal. Anything but y/yes is a no. */
export function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  return new Promise<boolean>((resolve) => {
    let answered = false;
    rl.once('close', () => {
      if (!answered) resolve(false);
    });
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      resolve(/^\s*y(es)?\s*$/i.test(answer));
    });
  });
}

/**
 * Whether setup may download the bundled browser engine. An installed Chrome or
 * Edge is used instead of a download. Otherwise only an interactive run asks,
 * and only a yes downloads; an unattended run never does.
 */
export async function planBrowserDownload(opts: {
  interactive: boolean;
  ask?: (question: string) => Promise<boolean>;
}): Promise<BrowserDownloadPlan> {
  // Already on disk: the install step finds it and downloads nothing.
  if (browserInstalledOnDisk(['chromium'])) return { download: true };
  const installed = await findInstalledBrowser();
  if (installed) return { download: false, detail: `using the installed ${installed.name}` };
  const notDownloaded = `not downloaded — run \`${BROWSER_INSTALL_COMMAND}\` or install Chrome or Edge`;
  if (!opts.interactive) return { download: false, detail: notDownloaded };
  const yes = await (opts.ask ?? askYesNo)(BROWSER_DOWNLOAD_QUESTION);
  return yes ? { download: true } : { download: false, detail: notDownloaded };
}
