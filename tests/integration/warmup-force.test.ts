import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfig } from '../../src/config.js';

// Force must clear stale state before bootstrap, independent of installed runtimes.
vi.mock('../../src/searxng/bootstrap.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/searxng/bootstrap.js')>(),
  checkPythonAvailable: () => true,
  bootstrapNativeSearxng: vi.fn(),
}));
vi.mock('../../src/python-env.js', () => ({ checkVenvModule: () => ({ available: true }) }));

import { bootstrapNativeSearxng } from '../../src/searxng/bootstrap.js';
import { runWarmup } from '../../src/cli/warmup.js';

describe('warmup --force (integration)', () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'wigolo-warmupforce-'));
    vi.stubEnv('WIGOLO_DATA_DIR', dataDir);
    vi.stubEnv('SEARXNG_MODE', 'native');
    vi.stubEnv('WIGOLO_SEARXNG_URL', '');
    resetConfig();
  });
  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    resetConfig();
  });

  it('wipes a pre-existing failed state and re-bootstraps', async () => {
    mkdirSync(join(dataDir, 'searxng'), { recursive: true });
    writeFileSync(join(dataDir, 'state.json'), JSON.stringify({ status: 'failed', attempts: 3 }));
    writeFileSync(join(dataDir, 'bootstrap.lock'), JSON.stringify({ pid: 999999999, startedAt: new Date().toISOString() }));
    writeFileSync(join(dataDir, 'searxng.lock'), JSON.stringify({ pid: 999999999, port: 8888 }));
    writeFileSync(join(dataDir, 'searxng.port'), '8888');

    vi.mocked(bootstrapNativeSearxng).mockImplementationOnce(async () => {
      for (const name of ['state.json', 'searxng', 'searxng.lock', 'searxng.port', 'bootstrap.lock']) {
        expect(existsSync(join(dataDir, name)), name).toBe(false);
      }
    });
    const result = await runWarmup(['--force', '--searxng']);
    expect(result.searxng).toBe('bootstrapped');
    expect(bootstrapNativeSearxng).toHaveBeenCalledWith(dataDir);
  });
});
