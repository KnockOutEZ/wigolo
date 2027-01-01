import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  cdpDirectFetch,
  _setCriForTests,
  _setCdpDirectFetchDepsForTests,
  type CdpDirectFetchDeps,
  type CdpTransport,
  type CdpSend,
} from '../../../src/fetch/cdp-direct.js';
import type { LaunchOptions, LaunchResult } from '../../../src/fetch/installed-chrome.js';
import { resetConfig } from '../../../src/config.js';
import type { LookupAll } from '../../../src/watch/ssrf.js';

// A lookup that resolves the host to a fixed set of addresses (drives the
// pre-navigation resolved-host SSRF re-check deterministically).
function lookupTo(addresses: Array<{ address: string; family: number }>): LookupAll {
  return ((_hostname, _options, callback) => {
    callback(null, addresses);
  }) as LookupAll;
}

// Resolves any host to a public IP — keeps the pre-navigation SSRF guard happy
// (and off the real network) for the non-SSRF tests.
const PUBLIC_LOOKUP: LookupAll = lookupTo([{ address: '93.184.216.34', family: 4 }]);

// A recording CDP transport: captures every send so the leak-free invariant is
// asserted end-to-end through cdpDirectFetch (not just cdpDirectConnect).
// Default mock body is a REALISTIC page (title + real paragraph text) so the
// block-detection classifier reads it as `none`; a pathologically tiny body
// (e.g. "<body>hardcore</body>") trips the near-empty-skeleton heuristic and is
// correctly treated as a challenge shell.
function makeRecordingTransport(
  html = '<html><head><title>hardcore</title></head><body><h1>hardcore</h1>' +
    ('<p>hardcore content paragraph with real words describing an ordinary web article at ordinary length. </p>'.repeat(10)) +
    '</body></html>',
): {
  transport: CdpTransport;
  calls: string[];
  closed: () => boolean;
} {
  const calls: string[] = [];
  let closedFlag = false;
  const send: CdpSend = async (method) => {
    calls.push(method);
    switch (method) {
      case 'Page.createIsolatedWorld':
        return { executionContextId: 99 };
      case 'Runtime.evaluate':
        return { result: { type: 'string', value: html } };
      case 'Page.navigate':
        return { frameId: 'frame-x' };
      case 'Browser.getVersion':
        return { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.8127.91 Safari/537.36' };
      default:
        return {};
    }
  };
  return {
    transport: { send, close: async () => { closedFlag = true; } },
    calls,
    closed: () => closedFlag,
  };
}

interface Harness {
  launch: ReturnType<typeof vi.fn>;
  launchedWith: LaunchOptions[];
  closeChrome: ReturnType<typeof vi.fn>;
  transport: CdpTransport;
  calls: string[];
  transportClosed: () => boolean;
  deps: CdpDirectFetchDeps;
}

// Stands in for the shared launcher: records what the rung asked for and hands
// back a Chrome whose close() is observable. The launcher's own behaviour
// (headless, profile, teardown) is covered in installed-chrome.test.ts.
function makeHarness(overrides?: {
  launchResult?: LaunchResult;
  transport?: CdpTransport | null;
}): Harness {
  const launchedWith: LaunchOptions[] = [];
  const closeChrome = vi.fn(async () => {});
  const launch = vi.fn(async (opts: LaunchOptions): Promise<LaunchResult> => {
    launchedWith.push(opts);
    return (
      overrides?.launchResult ?? {
        ok: true,
        chrome: {
          pid: 4242,
          cdpUrl: 'http://127.0.0.1:45123',
          wsEndpoint: 'ws://127.0.0.1:45123/devtools/browser/fake',
          profileDir: '/tmp/wigolo-installed-chrome-fake',
          close: closeChrome,
        },
      }
    );
  });
  const rec = makeRecordingTransport();
  const transport = overrides?.transport === undefined ? rec.transport : overrides.transport;

  const deps: CdpDirectFetchDeps = {
    launch,
    // The transport seam: when non-null, cdpDirectConnect uses it directly and
    // never touches CRI or a real WS.
    connectTransport: transport ? async () => transport : async () => null,
  };

  return {
    launch,
    launchedWith,
    closeChrome,
    transport: transport as CdpTransport,
    calls: rec.calls,
    transportClosed: rec.closed,
    deps,
  };
}

describe('cdpDirectFetch — start the installed Chrome + orchestrate the raw-CDP content rung', () => {
  beforeEach(() => {
    process.env.WIGOLO_BROWSER_CHANNEL = 'chrome';
    resetConfig();
    _setCriForTests(undefined);
    _setCdpDirectFetchDepsForTests(undefined);
  });
  afterEach(() => {
    delete process.env.WIGOLO_BROWSER_CHANNEL;
    resetConfig();
    _setCriForTests(undefined);
    _setCdpDirectFetchDepsForTests(undefined);
    vi.restoreAllMocks();
  });

  it('returns null when Chrome is not installed (→ caller falls back)', async () => {
    const h = makeHarness({ launchResult: { ok: false, reason: 'not-installed', detail: 'none' } });
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', {});
    expect(result).toBeNull();
    expect(h.launch).toHaveBeenCalledTimes(1);
  });

  it('returns null when Chrome fails to start (→ caller falls back)', async () => {
    const h = makeHarness({ launchResult: { ok: false, reason: 'launch-failed', detail: 'timed out' } });
    _setCdpDirectFetchDepsForTests(h.deps);
    await expect(cdpDirectFetch('https://example.com', {})).resolves.toBeNull();
  });

  // The default channel means the bundled engine: the installed Chrome is
  // only started when the user chose it.
  it('never starts the installed Chrome when the browser channel is chromium', async () => {
    process.env.WIGOLO_BROWSER_CHANNEL = 'chromium';
    resetConfig();
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP });
    expect(result).toBeNull();
    expect(h.launch).not.toHaveBeenCalled();
  });

  it('returns null when the optional CDP dep / transport is absent, and still closes Chrome', async () => {
    const h = makeHarness({ transport: null });
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', {});
    expect(result).toBeNull();
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.closeChrome).toHaveBeenCalledTimes(1);
  });

  it('happy path: starts Chrome, navigates, extracts HTML, returns a browser RawFetchResult', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP });
    expect(result).not.toBeNull();
    expect(result!.method).toBe('browser');
    expect(result!.html).toContain('hardcore');
    expect(result!.url).toBe('https://example.com');
    expect(result!.statusCode).toBe(200);
    expect(h.launch).toHaveBeenCalledTimes(1);
  });

  // The launcher owns the profile, the debugging port and the safety switches,
  // and refuses a caller switch that would undo one; the rung only adds its
  // fingerprint switches.
  it('asks the launcher only for its own fingerprint switches, never profile, port or headless ones', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP });
    const args = h.launchedWith[0].args ?? [];
    expect(args).toContain('--accept-lang=en-US,en;q=0.9');
    expect(args).toContain('--disable-blink-features=AutomationControlled');
    for (const a of args) {
      expect(a).not.toMatch(/^--(user-data-dir|remote-debugging-port|headless|start-minimized|window-position)/);
    }
    expect(args).not.toContain('about:blank');
  });

  it('bounds the launch by the rung budget and passes the abort signal', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    const controller = new AbortController();
    await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP, timeoutMs: 500, signal: controller.signal });
    expect(h.launchedWith[0].timeoutMs).toBe(500);
    expect(h.launchedWith[0].signal).toBe(controller.signal);
  });

  it('preserves the leak-free invariant end-to-end (NO Runtime.enable / Target.setAutoAttach)', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP });
    expect(h.calls).not.toContain('Runtime.enable');
    expect(h.calls).not.toContain('Target.setAutoAttach');
    expect(h.calls).toContain('Page.createIsolatedWorld');
  });

  // Headless Chrome says "HeadlessChrome" in its user agent; the rung presents
  // the same binary's headful identity on every launch now that it is always
  // headless.
  it('always presents the headful identity of the launched binary', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP });
    expect(h.calls).toContain('Browser.getVersion');
    expect(h.calls).toContain('Network.setUserAgentOverride');
  });

  it('never moves or resizes a browser window', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP });
    expect(h.calls).not.toContain('Browser.setWindowBounds');
    expect(h.calls).not.toContain('Browser.getWindowForTarget');
  });

  it('teardown ALWAYS on success: closes the transport and Chrome', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP });
    expect(h.closeChrome).toHaveBeenCalledTimes(1);
    expect(h.transportClosed()).toBe(true);
  });

  it('honors an already-aborted signal: returns null without starting Chrome', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    const controller = new AbortController();
    controller.abort();
    const result = await cdpDirectFetch('https://example.com', { signal: controller.signal });
    expect(result).toBeNull();
    expect(h.launch).not.toHaveBeenCalled();
  });

  it('honors an abort raised while Chrome starts: returns null + closes Chrome', async () => {
    const controller = new AbortController();
    const h = makeHarness();
    const inner = h.deps.launch;
    h.deps.launch = async (opts) => {
      const res = await inner(opts);
      controller.abort();
      return res;
    };
    const connect = vi.fn(h.deps.connectTransport);
    h.deps.connectTransport = connect;
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', { signal: controller.signal });
    expect(result).toBeNull();
    // A cancelled fetch stops before it opens a debugging connection.
    expect(connect).not.toHaveBeenCalled();
    expect(h.closeChrome).toHaveBeenCalledTimes(1);
    expect(h.calls).not.toContain('Page.navigate');
  });

  it('never throws to the caller — a launcher that throws resolves to null', async () => {
    const h = makeHarness();
    h.deps.launch = async () => { throw new Error('installed-chrome: argument not allowed'); };
    _setCdpDirectFetchDepsForTests(h.deps);
    await expect(cdpDirectFetch('https://example.com', {})).resolves.toBeNull();
  });

  it('SSRF: a DNS-rebind to metadata IP must NOT egress — returns null, NEVER navigates or starts a browser', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    // Public hostname whose DNS record points at the cloud-metadata IP — the
    // upstream literal guard cannot catch this; the resolved-host guard must.
    const rebind = lookupTo([{ address: '169.254.169.254', family: 4 }]);
    const result = await cdpDirectFetch('https://internal.evil.example', { lookup: rebind });
    expect(result).toBeNull();
    // The core invariant: NO egress. Page.navigate is never sent.
    expect(h.calls).not.toContain('Page.navigate');
    // Refused before a browser is started, so there is none to tear down.
    expect(h.launch).not.toHaveBeenCalled();
  });

  it('SSRF: a DNS-rebind to an RFC-1918 IP is also refused (no egress)', async () => {
    const h = makeHarness();
    _setCdpDirectFetchDepsForTests(h.deps);
    const rebind = lookupTo([{ address: '10.1.2.3', family: 4 }]);
    const result = await cdpDirectFetch('https://looks-public.example', { lookup: rebind });
    expect(result).toBeNull();
    expect(h.calls).not.toContain('Page.navigate');
    expect(h.launch).not.toHaveBeenCalled();
  });

  it('empty-content null path: a transport yielding "" returns null AND tears down', async () => {
    const calls: string[] = [];
    let closedFlag = false;
    const emptyTransport: CdpTransport = {
      send: (async (method: string) => {
        calls.push(method);
        switch (method) {
          case 'Page.createIsolatedWorld':
            return { executionContextId: 7 };
          case 'Runtime.evaluate':
            return { result: { type: 'string', value: '' } };
          case 'Page.navigate':
            return { frameId: 'f1' };
          default:
            return {};
        }
      }) as CdpSend,
      close: async () => { closedFlag = true; },
    };
    const h = makeHarness({ transport: emptyTransport });
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP, timeoutMs: 1500 });
    expect(result).toBeNull();
    expect(calls).toContain('Page.navigate');
    expect(closedFlag).toBe(true);
    expect(h.closeChrome).toHaveBeenCalledTimes(1);
  });

  it('block-detection: a challenge/block body (served at 200) is reported as a challenge, never as content, + tears down', async () => {
    // WHY: cdp-direct navigates + reads the DOM; it has no real HTTP status, so
    // a bot wall serving its denial/challenge page at 200 would otherwise be
    // returned as successful content. It must classify the body and fall back.
    // (Live-found 2026-07-28: cdp-direct served "Access to this page has been
    // denied" as a 200.)
    const challengeHtml =
      '<html><head><title>Just a moment...</title>' +
      '<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script></head>' +
      '<body><div class="cf-browser-verification"></div></body></html>';
    const rec = makeRecordingTransport(challengeHtml);
    const h = makeHarness({ transport: rec.transport });
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP, timeoutMs: 1500 });
    // Block detected → do NOT serve the wall. Say it was a challenge (not a
    // launch or connect failure), so the caller can retry on the bundled
    // browser or report the read as blocked.
    expect(result).toEqual({ challenged: true, challengeClass: expect.any(String) });
    expect(result && 'challengeClass' in result ? result.challengeClass : 'none').not.toBe('none');
    expect(rec.calls).toContain('Page.navigate'); // it did fetch, then rejected the body
    expect(h.closeChrome).toHaveBeenCalledTimes(1);
  });

  it('empty-content null path: a non-string Runtime.evaluate result also returns null + tears down', async () => {
    const nonStringTransport: CdpTransport = {
      send: (async (method: string) => {
        switch (method) {
          case 'Page.createIsolatedWorld':
            return { executionContextId: 7 };
          case 'Runtime.evaluate':
            return { result: { type: 'undefined', value: undefined } };
          case 'Page.navigate':
            return { frameId: 'f1' };
          default:
            return {};
        }
      }) as CdpSend,
      close: async () => {},
    };
    const h = makeHarness({ transport: nonStringTransport });
    _setCdpDirectFetchDepsForTests(h.deps);
    const result = await cdpDirectFetch('https://example.com', { lookup: PUBLIC_LOOKUP, timeoutMs: 1500 });
    expect(result).toBeNull();
    expect(h.closeChrome).toHaveBeenCalledTimes(1);
  });
});
