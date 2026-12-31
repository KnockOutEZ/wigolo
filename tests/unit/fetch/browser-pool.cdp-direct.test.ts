import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';

// Shared mock state: how many local launches happened + how the cdp-direct rung
// was invoked, so a test can assert WHICH path a fetch took (rung vs fall-through).
interface State {
  launchCalls: number;
  cdpDirectCalls: Array<{ url: string }>;
  // When set, the mocked cdpDirectFetch returns null (rung absent/failed) →
  // the pool must fall back to the local browser tier.
  cdpDirectReturnsNull: boolean;
  // When set, the mocked rung reports that the installed Chrome was served a
  // challenge it could not clear.
  cdpDirectChallenged: boolean;
  // Whether the bundled browser engine is on disk.
  bundledPresent: boolean;
  bundledEngines: string[] | null;
  launchOpts: Array<Record<string, unknown>>;
}

const state: State = {
  launchCalls: 0,
  cdpDirectCalls: [],
  cdpDirectReturnsNull: false,
  cdpDirectChallenged: false,
  bundledPresent: true,
  bundledEngines: null,
  launchOpts: [],
};

function makePage() {
  return {
    goto: vi.fn().mockResolvedValue({
      status: () => 200,
      url: () => 'https://example.com',
      headers: () => ({ 'content-type': 'text/html' }),
    }),
    waitForLoadState: vi.fn().mockResolvedValue(undefined),
    waitForFunction: vi.fn().mockResolvedValue(undefined),
    evaluate: vi.fn().mockImplementation((src: string) =>
      typeof src === 'string' && src.includes('hasContent')
        ? Promise.resolve({ hasContent: true, hasSpaRoot: false, nearEmpty: false })
        : Promise.resolve({ textLen: 1000, nodes: 8 })),
    content: vi.fn().mockResolvedValue('<html><body>local-tier</body></html>'),
    screenshot: vi.fn().mockResolvedValue(Buffer.from('x')),
    context: () => ({ newCDPSession: async () => ({ on: vi.fn(), send: vi.fn().mockResolvedValue({}) }) }),
    route: vi.fn().mockResolvedValue(undefined),
    addInitScript: vi.fn().mockResolvedValue(undefined),
    setExtraHTTPHeaders: vi.fn().mockResolvedValue(undefined),
    on: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

function makeContext() {
  return {
    addInitScript: vi.fn().mockResolvedValue(undefined),
    addCookies: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    newPage: vi.fn().mockResolvedValue(makePage()),
    cookies: vi.fn().mockResolvedValue([]),
  };
}

function makeBrowser() {
  return {
    version: vi.fn().mockReturnValue('142.0.7444.0'),
    contexts: vi.fn().mockReturnValue([]),
    newContext: vi.fn().mockResolvedValue(makeContext()),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

vi.mock('node:dns', () => import('../../helpers/public-dns.js'));
vi.mock('playwright', () => {
  const engine = (name: string) => ({
    launch: vi.fn().mockImplementation((opts: Record<string, unknown> = {}) => {
      state.launchCalls += 1;
      state.launchOpts.push({ ...opts, engine: name });
      return Promise.resolve(makeBrowser());
    }),
    connectOverCDP: vi.fn().mockImplementation(() => Promise.resolve(makeBrowser())),
  });
  return { chromium: engine('chromium'), firefox: engine('firefox'), webkit: engine('webkit') };
});

vi.mock('../../../src/fetch/cdp-direct.js', () => ({
  cdpDirectFetch: vi.fn().mockImplementation((url: string) => {
    state.cdpDirectCalls.push({ url });
    if (state.cdpDirectReturnsNull) return Promise.resolve(null);
    if (state.cdpDirectChallenged) return Promise.resolve({ challenged: true, challengeClass: 'behavioral' });
    return Promise.resolve({
      url,
      finalUrl: url,
      html: '<html><body>cdp-direct-rung</body></html>',
      contentType: 'text/html',
      statusCode: 200,
      method: 'browser',
      headers: {},
    });
  }),
}));

vi.mock('../../../src/fetch/browser-acquire.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/fetch/browser-acquire.js')>()),
  // `bundledPresent` answers for every engine unless `bundledEngines` names the
  // engines actually on disk.
  browserInstalledOnDisk: vi.fn((types: string[] = ['chromium']) =>
    state.bundledEngines ? types.every((t) => state.bundledEngines!.includes(t)) : state.bundledPresent),
}));

import { MultiBrowserPool, ChallengeBlockedError } from '../../../src/fetch/browser-pool.js';

function resetState() {
  state.launchCalls = 0;
  state.cdpDirectCalls = [];
  state.cdpDirectReturnsNull = false;
  state.cdpDirectChallenged = false;
  state.bundledPresent = true;
  state.bundledEngines = null;
  state.launchOpts = [];
}

describe('cdp-direct escalation rung wiring (OFF by default)', () => {
  beforeEach(() => {
    resetState();
    delete process.env.WIGOLO_CDP_DIRECT;
    resetConfig();
  });
  afterEach(() => {
    delete process.env.WIGOLO_CDP_DIRECT;
    resetConfig();
  });

  it('OFF by default: the rung is NEVER attempted; the normal path is byte-unchanged', async () => {
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://plain.example', { stealth: true });
    // Local tier served it.
    expect(result.html).toContain('local-tier');
    expect(state.cdpDirectCalls.length).toBe(0);
    expect(state.launchCalls).toBe(1);
    await pool.shutdown();
  });

  it('auto + escalation (stealth:true): tries the rung FIRST; on success returns it (no local launch)', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'auto';
    resetConfig();
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://blocked.example', { stealth: true });
    expect(result.html).toContain('cdp-direct-rung');
    expect(state.cdpDirectCalls.length).toBe(1);
    // The rung served content — no local browser launched.
    expect(state.launchCalls).toBe(0);
    await pool.shutdown();
  });

  it('auto WITHOUT escalation (no stealth): the rung is NOT attempted (benign fetch stays on the pool)', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'auto';
    resetConfig();
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://plain.example', {});
    expect(result.html).toContain('local-tier');
    expect(state.cdpDirectCalls.length).toBe(0);
    expect(state.launchCalls).toBe(1);
    await pool.shutdown();
  });

  it('on: the rung is attempted for a plain content fetch even without stealth', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'on';
    resetConfig();
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://plain.example', {});
    expect(result.html).toContain('cdp-direct-rung');
    expect(state.cdpDirectCalls.length).toBe(1);
    expect(state.launchCalls).toBe(0);
    await pool.shutdown();
  });

  it('graceful fallback: rung returns null → falls back to the local browser tier (never hard-fails)', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'on';
    resetConfig();
    state.cdpDirectReturnsNull = true;
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://blocked.example', {});
    expect(result.html).toContain('local-tier');
    expect(state.cdpDirectCalls.length).toBe(1);
    // Fell back to a local launch.
    expect(state.launchCalls).toBe(1);
    await pool.shutdown();
  });

  it('content-fetch-only: a fetch with actions SKIPS the rung and uses the normal tier', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'on';
    resetConfig();
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://plain.example', {
      actions: [{ type: 'click', selector: '#x' }],
    });
    expect(state.cdpDirectCalls.length).toBe(0);
    expect(state.launchCalls).toBe(1);
    await pool.shutdown();
  });

  it('content-fetch-only: a fetch with use_auth (storageStatePath) SKIPS the rung', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'on';
    resetConfig();
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://plain.example', {
      storageStatePath: '/tmp/state.json',
    });
    expect(state.cdpDirectCalls.length).toBe(0);
    expect(state.launchCalls).toBe(1);
    await pool.shutdown();
  });

  it('content-fetch-only: a screenshot fetch SKIPS the rung (needs a real tab)', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'on';
    resetConfig();
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://plain.example', { screenshot: true });
    expect(state.cdpDirectCalls.length).toBe(0);
    expect(state.launchCalls).toBe(1);
    await pool.shutdown();
  });

  it('content-fetch-only: a pinned cdpUrl SKIPS the rung (external browser owns the channel)', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'on';
    resetConfig();
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://plain.example', {
      cdpUrl: 'ws://127.0.0.1:9222/devtools/browser/abc',
    });
    expect(state.cdpDirectCalls.length).toBe(0);
    await pool.shutdown();
  });
});

// A site can challenge the installed Chrome on every try while the bundled
// browser reads it (seen on a package-registry page in the #805 spike). A
// challenge on the installed Chrome must not end the read when the bundled
// browser could still read it, and must not re-run the same installed Chrome.
describe('cdp-direct challenge: retry once on the bundled browser', () => {
  beforeEach(() => {
    resetState();
    process.env.WIGOLO_CDP_DIRECT = 'auto';
    process.env.WIGOLO_BROWSER_CHANNEL = 'chrome';
    resetConfig();
  });
  afterEach(() => {
    delete process.env.WIGOLO_CDP_DIRECT;
    delete process.env.WIGOLO_BROWSER_CHANNEL;
    resetConfig();
  });

  it('bundled present: the read retries once on the bundled browser, not the installed Chrome', async () => {
    state.cdpDirectChallenged = true;
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://challenged.example', { stealth: true });
    expect(result.html).toContain('local-tier');
    expect(state.cdpDirectCalls.length).toBe(1);
    expect(state.launchCalls).toBe(1);
    // No channel: the bundled engine, even though the installed Chrome is the
    // configured channel for stealth launches.
    expect(state.launchOpts[0].channel).toBeUndefined();
    await pool.shutdown();
  });

  it('bundled present: a pooled (non-stealth) read also retries once on the bundled browser', async () => {
    process.env.WIGOLO_CDP_DIRECT = 'on';
    resetConfig();
    state.cdpDirectChallenged = true;
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://challenged.example', {});
    expect(result.html).toContain('local-tier');
    expect(state.cdpDirectCalls.length).toBe(1);
    expect(state.launchCalls).toBe(1);
    expect(state.launchOpts[0].channel).toBeUndefined();
    await pool.shutdown();
  });

  it('bundled absent: reports blocked and makes no second attempt', async () => {
    state.cdpDirectChallenged = true;
    state.bundledPresent = false;
    const pool = new MultiBrowserPool();
    const err = await pool.fetchWithBrowser('https://challenged.example', { stealth: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChallengeBlockedError);
    expect((err as ChallengeBlockedError).code).toBe('blocked_by_challenge');
    expect((err as ChallengeBlockedError).challengeClass).toBe('behavioral');
    expect((err as ChallengeBlockedError).solveMethod).toBeNull();
    expect(state.cdpDirectCalls.length).toBe(1);
    expect(state.launchCalls).toBe(0);
    await pool.shutdown();
  });

  // The probe must ask about the engine the retry will launch, not always
  // Chromium: a Firefox-only pool with Firefox on disk can still retry, and a
  // Chromium install must not admit a retry on a missing Firefox.
  it('probes the engine the retry will run on: Firefox pool with only Firefox on disk retries', async () => {
    state.cdpDirectChallenged = true;
    state.bundledEngines = ['firefox'];
    const pool = new MultiBrowserPool({ browserTypes: ['firefox'] });
    try {
      const result = await pool.fetchWithBrowser('https://challenged.example', { stealth: true });
      expect(result.html).toContain('local-tier');
      expect(state.launchCalls).toBe(1);
    } finally {
      await pool.shutdown();
    }
  });

  it('probes the engine the retry will run on: Firefox pool with only Chromium on disk reports blocked', async () => {
    state.cdpDirectChallenged = true;
    state.bundledEngines = ['chromium'];
    const pool = new MultiBrowserPool({ browserTypes: ['firefox'] });
    try {
      const err = await pool.fetchWithBrowser('https://challenged.example', { stealth: true }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ChallengeBlockedError);
      expect(state.launchCalls).toBe(0);
    } finally {
      await pool.shutdown();
    }
  });

  it('the retry launches on the same engine the presence probe checked', async () => {
    state.cdpDirectChallenged = true;
    state.bundledEngines = ['firefox'];
    // Round-robin: resolving the engine twice would probe one engine and
    // launch the other.
    const pool = new MultiBrowserPool({ browserTypes: ['firefox', 'chromium'] });
    try {
      await pool.fetchWithBrowser('https://challenged.example', { stealth: true });
      expect(state.launchOpts.map((o) => o.engine)).toEqual(['firefox']);
    } finally {
      await pool.shutdown();
    }
  });

  it('bundled absent: a rung failure that is not a challenge still falls back as before', async () => {
    state.cdpDirectReturnsNull = true;
    state.bundledPresent = false;
    const pool = new MultiBrowserPool();
    const result = await pool.fetchWithBrowser('https://plain.example', { stealth: true });
    expect(result.html).toContain('local-tier');
    expect(state.launchCalls).toBe(1);
    await pool.shutdown();
  });

  it('the bundled retry does not change which browser later stealth reads use', async () => {
    state.cdpDirectChallenged = true;
    const pool = new MultiBrowserPool();
    await pool.fetchWithBrowser('https://challenged.example', { stealth: true });
    state.cdpDirectChallenged = false;
    state.cdpDirectReturnsNull = true;
    await pool.fetchWithBrowser('https://plain.example', { stealth: true });
    expect(state.launchOpts.map((o) => o.channel)).toEqual([undefined, 'chrome']);
    await pool.shutdown();
  });
});
