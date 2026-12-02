#!/usr/bin/env node

import { parseCommand } from './cli/index.js';
import { runWarmup, warmupExitCode, isWarmupHelp, warmupArgsError, WARMUP_USAGE } from './cli/warmup.js';
import { runDaemon } from './cli/daemon.js';
import { runHealthCheck } from './cli/health.js';
import { runDoctorIsolated } from './cli/doctor.js';
import { runShell } from './cli/shell.js';
import { runAuth } from './cli/auth.js';
import { runPluginCommand } from './cli/plugin.js';
import { runInit } from './cli/init.js';
import { runConfig } from './cli/config.js';
import { runMcp } from './cli/mcp.js';
import { runUninstall } from './cli/uninstall.js';
import { runSetupMcp } from './cli/setup-mcp.js';
import { runSkills } from './cli/skills.js';
import { runStatus } from './cli/status.js';
import { runTune } from './cli/tune.js';
import { runBackfill } from './cli/backfill.js';
import { runVerifyE2E } from './cli/verify.js';
import { printHelp, printVersion, printUnknownCommand } from './cli/help.js';
import { runTool } from './cli/tool-run.js';
import { getConfig } from './config.js';
import { installProxyDispatcher } from './fetch/proxy-dispatcher.js';
import { installBodyFlowGlobally } from './fetch/body-flow.js';
import { shutdownCli } from './cli/shutdown.js';

async function exitCli(code: number): Promise<void> {
  await shutdownCli();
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
  // Route the global `fetch` (search engines, HTTP client) through the configured
  // proxy before any command runs; the browser tier reads its own proxy options.
  installProxyDispatcher();
  installBodyFlowGlobally();
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--wait-for-index')) {
    process.env.WIGOLO_WAIT_FOR_INDEX = '1';
  }
  const { command, args } = parseCommand(rawArgs.filter((a) => a !== '--wait-for-index'));

  switch (command) {
    case 'warmup': {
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

    case 'serve':
      runDaemon(args);
      break;

    case 'health': {
      const exitCode = await runHealthCheck(args);
      await exitCli(exitCode);
      break;
    }

    case 'doctor': {
      const code = await runDoctorIsolated(getConfig().dataDir, {
        probeEngines: args.includes('--probe-engines'),
        fix: args.includes('--fix'),
        json: args.includes('--json'),
      });
      await exitCli(code);
      break;
    }

    case 'auth': {
      const authCode = await runAuth(args);
      await exitCli(authCode);
      break;
    }

    case 'shell': {
      const shellCode = await runShell(args);
      await exitCli(shellCode);
      break;
    }

    case 'plugin': {
      const pluginCode = await runPluginCommand(args);
      await exitCli(pluginCode);
      break;
    }

    case 'init': {
      const initCode = await runInit(args);
      await exitCli(initCode);
      break;
    }

    case 'config':
    case 'dashboard': {
      const configCode = await runConfig(args);
      await exitCli(configCode);
      break;
    }

    case 'uninstall': {
      const uninstallCode = await runUninstall(args);
      await exitCli(uninstallCode);
      break;
    }

    case 'setup': {
      const code = await runSetupMcp(args);
      await exitCli(code);
      break;
    }

    case 'skills': {
      const code = await runSkills(args);
      await exitCli(code);
      break;
    }

    case 'status': {
      const code = await runStatus(args);
      await exitCli(code);
      break;
    }

    case 'tune': {
      const code = await runTune(args);
      await exitCli(code);
      break;
    }

    case 'backfill': {
      const code = await runBackfill(args);
      await exitCli(code);
      break;
    }

    case 'verify': {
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
      const code = await runTool(command, args);
      await exitCli(code);
      break;
    }

    case 'help':
      printHelp();
      await exitCli(0);
      break;

    case 'version':
      printVersion();
      await exitCli(0);
      break;

    case 'unknown':
      printUnknownCommand(args[0] ?? '');
      await exitCli(1);
      break;

    case 'mcp': {
      await runMcp();
      break;
    }
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
