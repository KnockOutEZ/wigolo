import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { getConfig } from '../config.js';

function log(msg: string): void {
  process.stderr.write(`[wigolo plugin] ${msg}\n`);
}

/** Read one line from the controlling TTY. Closes the readline on completion. */
function promptLine(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  return new Promise<string>((resolve, reject) => {
    let answered = false;
    rl.on('line', (line) => {
      answered = true;
      rl.close();
      resolve(line);
    });
    rl.on('close', () => {
      if (!answered) reject(new Error('no input received'));
    });
    rl.on('error', (err) => {
      rl.close();
      reject(err);
    });
    rl.write(question);
  });
}

function extractRepoName(gitUrl: string): string {
  const invalid = () => new Error('invalid git URL: use an HTTPS or SSH repository URL');
  // `helper::address` hands the URL to another program. An IPv6 host is the one other place for `::`.
  const withoutIpv6Host = gitUrl.replace(/^((?:https|ssh):\/\/(?:[^/?#@[\]]*@)?)\[[0-9a-f:.]+\](?=[:/])/i, '$1');
  if (gitUrl.startsWith('-') || withoutIpv6Host.includes('::') || /[\s\x00-\x1f\x7f-\x9f\\]/u.test(gitUrl)) {
    throw invalid();
  }
  try {
    if (/[\x00-\x1f\x7f-\x9f]/u.test(decodeURIComponent(gitUrl))) throw invalid();
  } catch {
    throw invalid();
  }

  let repoPath: string;
  const scp = /^[A-Za-z0-9_][\w.-]*@([^/:]+):(.+)$/.exec(gitUrl);
  if (scp) {
    if (scp[1].startsWith('-')) throw invalid();
    repoPath = scp[2];
  } else {
    const match = /^(https|ssh):\/\/([^/?#]+)(\/[^?#]*)$/.exec(gitUrl);
    if (!match) throw invalid();
    try {
      const url = new URL(gitUrl);
      const host = decodeURIComponent(url.hostname);
      const user = decodeURIComponent(url.username);
      if (!host || host.startsWith('-') || user.startsWith('-') ||
          (url.protocol === 'ssh:' && url.password)) {
        throw invalid();
      }
      repoPath = match[3];
    } catch {
      throw invalid();
    }
  }

  let name: string;
  try {
    name = decodeURIComponent(repoPath.replace(/\/+$/, '').split('/').pop() ?? '');
  } catch {
    throw invalid();
  }
  return name.endsWith('.git') ? name.slice(0, -4) : name;
}

function validatePluginName(name: string): void {
  if (!name || name.trim().length === 0) {
    throw new Error('plugin name is required');
  }
  // Windows drops trailing dots and spaces, so a name of only those is the plugins directory.
  if (name.includes('/') || name.includes('\\') || name.includes('..') || /^[.\s]+$/.test(name) ||
      name.startsWith('-') || /[\x00-\x1f\x7f-\x9f]/u.test(name)) {
    throw new Error('invalid plugin name: must not start with "-", be only dots, or contain path separators, ".." or control characters');
  }
}

export async function runPluginAdd(gitUrl: string, opts: { assumeYes?: boolean } = {}): Promise<void> {
  if (!gitUrl || gitUrl.trim().length === 0) {
    throw new Error('git url is required');
  }

  const repoName = extractRepoName(gitUrl);
  validatePluginName(repoName);
  if (repoName.startsWith('.')) throw new Error('invalid plugin name: must not start with "."');

  const config = getConfig();
  const pluginsDir = resolve(config.pluginsDir);
  const targetDir = resolve(pluginsDir, repoName);
  if (dirname(targetDir) !== pluginsDir) {
    throw new Error('invalid plugin target: must be a direct child of the plugins directory');
  }
  if (existsSync(targetDir)) {
    throw new Error(
      `plugin "${repoName}" already exists at ${targetDir}. ` +
      `Remove it first: wigolo plugin remove ${repoName}`,
    );
  }

  // Plugins run arbitrary Node code on every wigolo server start. Make the
  // trust boundary visible BEFORE the clone: print the resolved repo name +
  // target directory and require explicit confirmation. --yes / WIGOLO_PLUGIN_AUTO_YES=1
  // bypasses the prompt for scripted installs.
  const autoYes =
    opts.assumeYes ||
    process.env.WIGOLO_PLUGIN_AUTO_YES === '1' ||
    process.env.WIGOLO_PLUGIN_AUTO_YES === 'true';
  if (!autoYes) {
    const banner = [
      '',
      '  ⚠️  wigolo plugin install',
      `      url:    ${gitUrl}`,
      `      repo:   ${repoName}`,
      `      target: ${targetDir}`,
      '',
      '  The cloned repo will run as Node code on every wigolo server start.',
      '  Only continue if you trust the source.',
      '',
    ].join('\n');
    process.stderr.write(banner);
    try {
      // Read a single line of confirmation from TTY without pulling in a
      // dependency. Bail out cleanly when stdin is not a TTY (CI, piped
      // commands) so scripted installs can opt in via --yes.
      if (!process.stdin.isTTY) {
        throw new Error(
          'refusing to install a plugin non-interactively without --yes. ' +
            'Re-run with --yes to bypass the confirmation prompt.',
        );
      }
      const answer = await promptLine('  Install this plugin? [y/N] ');
      if (answer.toLowerCase() !== 'y' && answer.toLowerCase() !== 'yes') {
        throw new Error('plugin install aborted by user');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(message);
    }
  }

  mkdirSync(pluginsDir, { recursive: true });

  log(`cloning ${gitUrl} into ${targetDir}...`);
  try {
    execFileSync('git', ['-c', 'protocol.ext.allow=never', 'clone', '--depth', '1', '--', gitUrl, repoName], {
      cwd: pluginsDir,
      stdio: 'pipe',
      timeout: 60000,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`clone failed: ${message}`);
  }

  log(`plugin "${repoName}" installed successfully`);

  // Check for package.json with main field
  const pkgPath = join(targetDir, 'package.json');
  if (!existsSync(pkgPath)) {
    log('WARNING: plugin has no package.json -- it may not load correctly');
  } else {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { main?: string };
      if (!pkg.main) {
        log('WARNING: package.json has no "main" field -- plugin may not load');
      }
    } catch {
      log('WARNING: package.json is not valid JSON');
    }
  }
}

interface InstalledPlugin {
  name: string;
  version: string;
  dir: string;
}

/** Scan the plugins dir into a structured list. Never throws. */
function collectPlugins(): InstalledPlugin[] {
  const config = getConfig();
  const pluginsDir = config.pluginsDir;

  if (!existsSync(pluginsDir)) return [];

  let entries: string[];
  try {
    entries = readdirSync(pluginsDir);
  } catch {
    return [];
  }

  const plugins: InstalledPlugin[] = [];

  for (const entry of entries) {
    const dir = join(pluginsDir, entry);
    let stat;
    try {
      stat = statSync(dir);
    } catch {
      continue;
    }
    if (!stat.isDirectory() && !stat.isSymbolicLink()) continue;

    let name = entry;
    let version = 'unknown';

    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8')) as {
        name?: string;
        version?: string;
      };
      name = pkg.name ?? entry;
      version = pkg.version ?? 'unknown';
    } catch {
      // package.json missing or malformed -- use directory name
    }

    plugins.push({ name, version, dir });
  }

  return plugins;
}

export function runPluginList(useJson = false): void {
  const plugins = collectPlugins();

  if (useJson) {
    // Single JSON document on stdout; nothing human on stdout.
    process.stdout.write(`${JSON.stringify({ plugins })}\n`);
    return;
  }

  if (plugins.length === 0) {
    log('no plugins installed');
    return;
  }

  log(`installed plugins (${plugins.length}):\n`);
  for (const p of plugins) {
    process.stderr.write(`  ${p.name} (${p.version})\n`);
    process.stderr.write(`    ${p.dir}\n\n`);
  }
}

interface PluginValidation {
  name: string;
  dir: string;
  valid: boolean;
  issues: string[];
}

/**
 * Static validation of every installed plugin: confirms each has a package.json
 * with a `main` field pointing at a file that exists on disk. Deliberately does
 * NOT import the plugin (that would run its code) — this is a lint, not a load.
 */
function validatePlugins(): PluginValidation[] {
  const plugins = collectPlugins();
  return plugins.map((p) => {
    const issues: string[] = [];
    const pkgPath = join(p.dir, 'package.json');
    if (!existsSync(pkgPath)) {
      issues.push('missing package.json');
      return { name: p.name, dir: p.dir, valid: false, issues };
    }
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { main?: string };
      if (!pkg.main) {
        issues.push('package.json has no "main" field');
      } else if (!existsSync(join(p.dir, pkg.main))) {
        issues.push(`"main" entry (${pkg.main}) does not exist`);
      }
    } catch {
      issues.push('package.json is not valid JSON');
    }
    return { name: p.name, dir: p.dir, valid: issues.length === 0, issues };
  });
}

export function runPluginValidate(useJson = false): number {
  const results = validatePlugins();
  const allValid = results.every((r) => r.valid);

  if (useJson) {
    process.stdout.write(`${JSON.stringify({ status: allValid ? 'ok' : 'error', plugins: results })}\n`);
    return allValid ? 0 : 1;
  }

  if (results.length === 0) {
    log('no plugins installed');
    return 0;
  }
  for (const r of results) {
    if (r.valid) {
      process.stderr.write(`  ✓ ${r.name}\n`);
    } else {
      process.stderr.write(`  ✗ ${r.name}: ${r.issues.join('; ')}\n`);
    }
  }
  return allValid ? 0 : 1;
}

export function runPluginRemove(name: string): void {
  validatePluginName(name);

  const config = getConfig();
  const pluginsDir = config.pluginsDir;
  const targetDir = join(pluginsDir, name);

  if (!existsSync(targetDir)) {
    throw new Error(`plugin "${name}" not found at ${targetDir}`);
  }

  log(`removing plugin "${name}"...`);
  try {
    rmSync(targetDir, { recursive: true, force: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`remove "${name}" failed: ${message}`);
  }

  log(`plugin "${name}" removed successfully`);
}

export async function runPluginCommand(args: string[]): Promise<number> {
  const useJson = args.includes('--json');
  const subcommand = args.find((a) => !a.startsWith('-'));

  switch (subcommand) {
    case 'add': {
      const assumeYes = args.includes('--yes') || args.includes('-y');
      const positional = args.filter((a) => !a.startsWith('-'));
      const gitUrl = positional[1];
      if (!gitUrl) {
        process.stderr.write('Usage: wigolo plugin add <git-url> [--yes]\n');
        return 1;
      }
      await runPluginAdd(gitUrl, { assumeYes });
      return 0;
    }
    case 'list':
      runPluginList(useJson);
      return 0;
    case 'validate':
      return runPluginValidate(useJson);
    case 'remove': {
      const positional = args.filter((a) => !a.startsWith('-'));
      const name = positional[1];
      if (!name) {
        process.stderr.write('Usage: wigolo plugin remove <name>\n');
        return 1;
      }
      runPluginRemove(name);
      return 0;
    }
    default:
      process.stderr.write(
        'Usage: wigolo plugin <add|list|validate|remove>\n\n' +
        '  add <git-url> [--yes]   Clone a plugin repository (prompts to confirm)\n' +
        '  list [--json]           List installed plugins\n' +
        '  validate [--json]       Check installed plugins load correctly\n' +
        '  remove <name>           Remove an installed plugin\n',
      );
      return 1;
  }
}
