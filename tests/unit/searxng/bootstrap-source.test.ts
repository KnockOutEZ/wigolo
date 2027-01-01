import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { spawnSync } from 'node:child_process';
import { resetConfig } from '../../../src/config.js';
import { __resetResolvedPythonExe } from '../../../src/python-env.js';
import { BootstrapError, bootstrapNativeSearxng, getBootstrapState } from '../../../src/searxng/bootstrap.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn(), execSync: vi.fn() }));

const ref = 'a1'.repeat(20);
const archive = Buffer.from('local source archive');
const digest = createHash('sha256').update(archive).digest('hex');

describe('native search engine source archive', () => {
  const originalEnv = process.env;
  const originalDispatcher = getGlobalDispatcher();
  const originalPlatform = process.platform;
  let dataDir: string;
  let server: Server;
  let agent: Agent;
  let paths: string[];
  let responseBody: Buffer;
  let responseStatus: number;

  beforeEach(async () => {
    process.env = { ...originalEnv, WIGOLO_SEARXNG_REF: ref, WIGOLO_SEARXNG_SHA256: digest };
    // The native install is refused on Windows, which has its own test.
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    resetConfig();
    __resetResolvedPythonExe();
    vi.mocked(spawnSync).mockReset();
    vi.mocked(spawnSync).mockReturnValue({
      status: 0, stdout: '', stderr: '', signal: null, pid: 1, output: [],
    } as ReturnType<typeof spawnSync>);
    dataDir = mkdtempSync(join(process.cwd(), '.bootstrap-source-'));
    paths = [];
    responseBody = archive;
    responseStatus = 200;
    server = createServer((req, res) => {
      paths.push(req.url ?? '');
      res.writeHead(responseStatus);
      res.end(responseBody);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('local server has no port');
    agent = new Agent({
      connect: (_options, callback) => {
        const socket = connect({ host: '127.0.0.1', port: address.port });
        socket.once('connect', () => callback(null, socket));
        socket.once('error', (err) => callback(err, null));
      },
    });
    setGlobalDispatcher(agent);
  });

  afterEach(async () => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    setGlobalDispatcher(originalDispatcher);
    await agent.close();
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    rmSync(dataDir, { recursive: true, force: true });
    process.env = originalEnv;
    resetConfig();
    __resetResolvedPythonExe();
  });

  function installCommands(): string[] {
    return vi.mocked(spawnSync).mock.calls
      .map(([cmd, args]) => `${cmd} ${(args ?? []).join(' ')}`)
      .filter(command => command.startsWith('tar ') || command.includes(' install '));
  }

  it('downloads a commit archive and installs matching bytes', async () => {
    await bootstrapNativeSearxng(dataDir);

    expect(paths).toEqual([`/searxng/searxng/archive/${ref}.tar.gz`]);
    expect(readFileSync(join(dataDir, 'searxng', 'searxng.tar.gz'))).toEqual(archive);
    expect(installCommands()).toHaveLength(4);
    expect(getBootstrapState(dataDir)?.status).toBe('ready');
    expect(existsSync(join(dataDir, 'bootstrap.lock'))).toBe(false);
  });

  it('records a digest mismatch without writing or installing the archive', async () => {
    responseBody = Buffer.from('different source bytes');

    await expect(bootstrapNativeSearxng(dataDir)).rejects.toBeInstanceOf(BootstrapError);

    expect(existsSync(join(dataDir, 'searxng', 'searxng.tar.gz'))).toBe(false);
    expect(installCommands()).toEqual([]);
    expect(getBootstrapState(dataDir)).toMatchObject({
      status: 'failed', attempts: 1,
      lastError: { command: 'verify search engine source archive', stderr: expect.stringMatching(/SHA-256/i) },
    });
    expect(existsSync(join(dataDir, 'bootstrap.lock'))).toBe(false);
  });

  it.each([
    { WIGOLO_SEARXNG_REF: 'master', WIGOLO_SEARXNG_SHA256: digest },
    { WIGOLO_SEARXNG_REF: ref, WIGOLO_SEARXNG_SHA256: undefined },
    { WIGOLO_SEARXNG_REF: ref, WIGOLO_SEARXNG_SHA256: 'invalid' },
  ])('rejects invalid pin configuration before downloading: %j', async (env) => {
    delete process.env.WIGOLO_SEARXNG_SHA256;
    Object.assign(process.env, Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)));

    await expect(bootstrapNativeSearxng(dataDir)).rejects.toBeInstanceOf(BootstrapError);

    expect(paths).toEqual([]);
    expect(installCommands()).toEqual([]);
    expect(getBootstrapState(dataDir)?.status).toBe('failed');
    expect(existsSync(join(dataDir, 'bootstrap.lock'))).toBe(false);
  });

  it('records an HTTP failure without writing or installing an archive', async () => {
    responseStatus = 503;

    await expect(bootstrapNativeSearxng(dataDir)).rejects.toBeInstanceOf(BootstrapError);

    expect(existsSync(join(dataDir, 'searxng', 'searxng.tar.gz'))).toBe(false);
    expect(installCommands()).toEqual([]);
    expect(getBootstrapState(dataDir)).toMatchObject({ status: 'failed', lastError: { exitCode: 503 } });
  });
});
