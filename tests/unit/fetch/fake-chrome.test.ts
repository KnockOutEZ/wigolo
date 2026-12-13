import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

it('makes the helper PID available at port publication even when the parent stalls in spawn', async () => {
  const profile = fs.mkdtempSync(join(tmpdir(), 'helper-order-'));
  const log = join(profile, 'startup');
  const port = join(profile, 'DevToolsActivePort');
  const helperPid = process.pid + 1;
  let startupAtPort: unknown;
  const argv = process.argv;
  const helperFs = {
    ...fs,
    writeFileSync(file: string, data: string) {
      fs.writeFileSync(file, data);
      if (file === port && fs.existsSync(log)) {
        startupAtPort = JSON.parse(fs.readFileSync(log, 'utf8'));
      }
    },
  };

  vi.useFakeTimers();
  try {
    process.argv = [...argv.slice(0, 2), `--user-data-dir=${profile}`];
    vi.stubEnv('FAKE_CHROME_MODE', 'helper');
    vi.stubEnv('FAKE_CHROME_LOG', log);

    // Run the actual helper script synchronously so the parent cannot log after spawn yet.
    vi.mocked(spawn).mockImplementationOnce((command, args, options) => {
      const [, script, ...params] = args;
      runInNewContext(script, {
        process: { pid: helperPid, argv: [command, ...params], env: options.env, on: vi.fn() },
        setInterval: vi.fn(),
        require: (id: string) => id === 'node:fs' ? helperFs : require(id),
      });
      return { pid: helperPid } as ReturnType<typeof spawn>;
    });

    await import('../../helpers/fake-chrome.mjs');
    expect(fs.existsSync(port)).toBe(true);
    expect(startupAtPort).toMatchObject({ pid: process.pid, helperPid });
  } finally {
    process.argv = argv;
    vi.unstubAllEnvs();
    vi.useRealTimers();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
