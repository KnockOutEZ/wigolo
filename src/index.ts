#!/usr/bin/env node

import { parseCommand } from './cli/index.js';

async function exitCli(code: number): Promise<void> {
  const { shutdownCli } = await import('./cli/shutdown.js');
  await shutdownCli();
  // A stop signal already chose the exit code (130/143).
  const { isShuttingDown } = await import('./util/shutdown.js');
  if (isShuttingDown()) return;
  // Exit naturally: set the code and let the event loop drain. Forcing
  // process.exit() here races the native ONNX runtime's thread-pool teardown
  // and aborts with `mutex lock failed: Invalid argument`; letting Node shut
  // down on its own tears the native runtime down cleanly. This relies on
  // shutdownCli() releasing every long-lived handle (search engine process,
  // browser pool, model idle timers, DB) so nothing keeps the loop alive.
  process.exitCode = code;
}

// Surface SIGABRT explicitly so the libc++ destructor noise on macOS doesn't
// look like a crash. The CLI has already completed by the time SIGABRT can
// fire — the signal handler simply forces an exit with the recorded code.
process.on('SIGABRT', () => process.exit(process.exitCode ?? 0));

/**
 * CLI entry. Extracted from module top-level to a named async function so the
 * dist entry carries no top-level `await` — a hard requirement for the
 * single-file binary, whose esbuild CJS bundle rejects top-level await.
 * Behaviour is byte-for-byte identical to the previous top-level flow: same
 * command routing, same exit-code recording via `exitCli` (natural event-loop
 * drain, never `process.exit`). Errors set a non-zero code the same way an
 * unhandled top-level rejection would have.
 */
export async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--wait-for-index')) {
    process.env.WIGOLO_WAIT_FOR_INDEX = '1';
  }
  const { command, args } = parseCommand(rawArgs.filter((a) => a !== '--wait-for-index'));
  // Each command's module is imported only when that command runs, so --version
  // and --help never load the database, the models or the browser engine.
  switch (command) {
    case 'help': {
      const { printHelp } = await import('./cli/help.js');
      printHelp();
      process.exitCode = 0;
      return;
    }
    case 'version': {
      const { printVersion } = await import('./cli/help.js');
      printVersion();
      process.exitCode = 0;
      return;
    }
    case 'unknown': {
      const { printUnknownCommand } = await import('./cli/help.js');
      printUnknownCommand(args[0] ?? '');
      process.exitCode = 1;
      return;
    }
  }

  // Agents read skills from their own folders, so bring the copies wigolo
  // installed there up to this version before anything else runs. `skills`
  // and `uninstall` manage those copies themselves.
  if (command !== 'skills' && command !== 'uninstall') {
    const { refreshInstalledSkills } = await import('./cli/agents/skills/refresh.js');
    refreshInstalledSkills();
  }

  // Route the global `fetch` (search engines, HTTP client) through the configured
  // proxy before any command runs; the browser tier reads its own proxy options.
  const { installProxyDispatcher } = await import('./fetch/proxy-dispatcher.js');
  const { installBodyFlowGlobally } = await import('./fetch/body-flow.js');
  installProxyDispatcher();
  installBodyFlowGlobally();

  // The MCP server and the daemon install their own stop handlers.
  if (command !== 'mcp' && command !== 'serve') {
    const { installStopSignals, onStop } = await import('./cli/exit-signals.js');
    const { shutdownCli } = await import('./cli/shutdown.js');
    installStopSignals();
    onStop(shutdownCli);
  }

  switch (command) {
    case 'warmup': {
      const { runWarmup, warmupExitCode, isWarmupHelp, warmupArgsError, WARMUP_USAGE } = await import('./cli/warmup.js');
      if (isWarmupHelp(args)) {
        process.stdout.write(WARMUP_USAGE);
        await exitCli(0);
        break;
      }
      const argsError = warmupArgsError(args);
      if (argsError) {
        process.stderr.write(`wigolo: ${argsError}\n`);
        await exitCli(2);
        break;
      }
      const warmupResult = await runWarmup(args);
      await exitCli(warmupExitCode(warmupResult));
      break;
    }

    case 'serve': {
      const { runDaemon } = await import('./cli/daemon.js');
      runDaemon(args);
      break;
    }

    case 'health': {
      const { runHealthCheck } = await import('./cli/health.js');
      const exitCode = await runHealthCheck(args);
      await exitCli(exitCode);
      break;
    }

    case 'doctor': {
      const { runDoctorIsolated } = await import('./cli/doctor.js');
      const { getConfig } = await import('./config.js');
      const code = await runDoctorIsolated(getConfig().dataDir, {
        probeEngines: args.includes('--probe-engines'),
        fix: args.includes('--fix'),
        json: args.includes('--json'),
      });
      await exitCli(code);
      break;
    }

    case 'auth': {
      const { runAuth } = await import('./cli/auth.js');
      const authCode = await runAuth(args);
      await exitCli(authCode);
      break;
    }

    case 'shell': {
      const { runShell } = await import('./cli/shell.js');
      const shellCode = await runShell(args);
      await exitCli(shellCode);
      break;
    }

    case 'plugin': {
      const { runPluginCommand } = await import('./cli/plugin.js');
      const pluginCode = await runPluginCommand(args);
      await exitCli(pluginCode);
      break;
    }

    case 'init': {
      const { runInit } = await import('./cli/init.js');
      const initCode = await runInit(args);
      await exitCli(initCode);
      break;
    }

    case 'config':
    case 'dashboard': {
      const { runConfig } = await import('./cli/config.js');
      const configCode = await runConfig(args);
      await exitCli(configCode);
      break;
    }

    case 'uninstall': {
      const { runUninstall } = await import('./cli/uninstall.js');
      const uninstallCode = await runUninstall(args);
      await exitCli(uninstallCode);
      break;
    }

    case 'setup': {
      const { runSetupMcp } = await import('./cli/setup-mcp.js');
      const code = await runSetupMcp(args);
      await exitCli(code);
      break;
    }

    case 'skills': {
      const { runSkills } = await import('./cli/skills.js');
      const code = await runSkills(args);
      await exitCli(code);
      break;
    }

    case 'status': {
      const { runStatus } = await import('./cli/status.js');
      const code = await runStatus(args);
      await exitCli(code);
      break;
    }

    case 'tune': {
      const { runTune } = await import('./cli/tune.js');
      const code = await runTune(args);
      await exitCli(code);
      break;
    }

    case 'backfill': {
      const { runBackfill } = await import('./cli/backfill.js');
      const code = await runBackfill(args);
      await exitCli(code);
      break;
    }

    case 'verify': {
      const { runVerifyE2E } = await import('./cli/verify.js');
      const code = await runVerifyE2E(args);
      await exitCli(code);
      break;
    }

    case 'search':
    case 'fetch':
    case 'crawl':
    case 'extract':
    case 'cache':
    case 'find-similar':
    case 'find_similar':
    case 'research':
    case 'agent':
    case 'diff':
    case 'watch': {
      const { runTool } = await import('./cli/tool-run.js');
      const code = await runTool(command, args);
      await exitCli(code);
      break;
    }

    case 'mcp': {
      const { runMcp } = await import('./cli/mcp.js');
      await runMcp(args);
      break;
    }
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
