import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WarmupResult } from '../../../src/cli/warmup.js';

// WHY (#777): scripts and install checks read the exit code, not the body. A
// warmup whose requested component failed must exit non-zero, while a
// component that was skipped on purpose (not requested, disabled, or a
// fallback to the built-in backend) must not turn a good setup into a failure.

const runWarmupMock = vi.fn<(flags?: string[]) => Promise<WarmupResult>>();

vi.mock('../../../src/cli/warmup.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/cli/warmup.js')>();
  return { ...actual, runWarmup: runWarmupMock };
});
vi.mock('../../../src/cli/shutdown.js', () => ({ shutdownCli: vi.fn(async () => {}) }));
vi.mock('../../../src/fetch/proxy-dispatcher.js', () => ({ installProxyDispatcher: vi.fn() }));
vi.mock('../../../src/fetch/body-flow.js', () => ({ installBodyFlowGlobally: vi.fn() }));

const { warmupExitCode } = await vi.importActual<typeof import('../../../src/cli/warmup.js')>(
  '../../../src/cli/warmup.js',
);

describe('warmupExitCode', () => {
  it('is 0 when every requested component is ok', () => {
    expect(
      warmupExitCode({
        playwright: 'ok',
        searxng: 'bootstrapped',
        reranker: 'ok',
        firefox: 'ok',
        webkit: 'ok',
        embeddings: 'ok',
      }),
    ).toBe(0);
    expect(warmupExitCode({ playwright: 'ok', searxng: 'ready' })).toBe(0);
  });

  it('is 1 when any single requested component failed', () => {
    const allOk: WarmupResult = { playwright: 'ok', searxng: 'skipped', reranker: 'ok', firefox: 'ok', webkit: 'ok', embeddings: 'ok' };
    expect(warmupExitCode({ ...allOk, playwright: 'failed', playwrightError: 'download failed' })).toBe(1);
    expect(warmupExitCode({ ...allOk, searxng: 'failed' })).toBe(1);
    expect(warmupExitCode({ ...allOk, reranker: 'failed' })).toBe(1);
    expect(warmupExitCode({ ...allOk, firefox: 'failed' })).toBe(1);
    expect(warmupExitCode({ ...allOk, webkit: 'failed' })).toBe(1);
    expect(warmupExitCode({ ...allOk, embeddings: 'failed' })).toBe(1);
  });

  it('is 1 when the search sidecar was requested but Python is missing', () => {
    expect(warmupExitCode({ playwright: 'ok', searxng: 'no_python' })).toBe(1);
  });

  it('is 0 for deliberate skips: components not requested, disabled reranker, core-backend fallback', () => {
    // `warmup --embeddings`: browser and sidecar were not requested.
    expect(warmupExitCode({ playwright: 'skipped', searxng: 'skipped', embeddings: 'ok' })).toBe(0);
    // `warmup --all` with the reranker disabled leaves the field unset.
    expect(warmupExitCode({ playwright: 'ok', searxng: 'skipped', embeddings: 'ok' })).toBe(0);
    // No venv module: search falls back to the built-in backend on purpose.
    expect(warmupExitCode({ playwright: 'ok', searxng: 'no_venv', searxngError: 'hint' })).toBe(0);
  });
});

describe('wigolo warmup exit code (CLI entry)', () => {
  const originalArgv = process.argv;
  let stdoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    runWarmupMock.mockReset();
    process.exitCode = undefined;
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    process.argv = originalArgv;
    process.exitCode = undefined;
    stdoutSpy.mockRestore();
  });

  async function runEntry(args: string[]): Promise<number | string | null | undefined> {
    process.argv = ['node', 'wigolo', 'warmup', ...args];
    await import('../../../src/index.js');
    await vi.waitFor(() => expect(process.exitCode).toBeDefined(), { timeout: 5000 });
    return process.exitCode;
  }

  it('exits 0 when all requested components are ok', async () => {
    runWarmupMock.mockResolvedValue({ playwright: 'ok', searxng: 'skipped', embeddings: 'ok' });
    expect(await runEntry(['--json'])).toBe(0);
    expect(runWarmupMock).toHaveBeenCalledWith(['--json']);
  });

  it('exits 1 when a requested component failed', async () => {
    runWarmupMock.mockResolvedValue({ playwright: 'failed', playwrightError: 'download failed', searxng: 'skipped' });
    expect(await runEntry(['--browser', '--json'])).toBe(1);
  });

  it('exits 0 when the only non-ok components were skipped on purpose', async () => {
    runWarmupMock.mockResolvedValue({ playwright: 'skipped', searxng: 'skipped', embeddings: 'ok' });
    expect(await runEntry(['--embeddings', '--json'])).toBe(0);
  });
});
