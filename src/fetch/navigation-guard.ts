import type { CDPSession, Frame, Page } from 'playwright';
import { getConfig } from '../config.js';
import { abortRejection } from '../util/abort.js';
import { canonicalHost, isLoopbackHost } from '../watch/ssrf.js';
import type { EgressProxy } from './egress-proxy.js';
import { BlockedTargetError, clearTarget, type ClearedTarget } from './guarded-request.js';

function fetchPolicy(allowLoopback: boolean | undefined): { allowPrivate: boolean; allowLoopback: boolean } {
  return { allowPrivate: getConfig().fetchAllowPrivate, allowLoopback: allowLoopback !== false };
}

/**
 * Check a URL before a browser is started for it. A name with no address passes:
 * the connection itself is refused when it is made, with the browser's own error.
 */
export function clearNavigation(url: string, allowLoopback?: boolean, signal?: AbortSignal): Promise<ClearedTarget> {
  // A slow name lookup must not outlive the caller's deadline.
  return Promise.race([
    clearTarget(url, 'target url', fetchPolicy(allowLoopback), { viaProxy: true }),
    abortRejection(signal),
  ]);
}

export interface NavigationWatch {
  /** Replace the browser's generic proxy failure with the reason the connection failed. */
  explain(err: unknown): unknown;
  /** Throw when the page now shows an address the start URL may not lead to. */
  checkLanding(): Promise<void>;
}

/** Follow where one page goes. Create it before navigating. */
export function watchNavigation(page: Page, url: string, startedOnLoopback: boolean, egress?: EgressProxy): NavigationWatch {
  let failedUrl = url;
  if (typeof page.on === 'function') {
    page.on('requestfailed', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) failedUrl = request.url();
    });
  }
  let cleared = url;
  return {
    explain(err) {
      const text = err instanceof Error ? err.message : String(err);
      if (!/ERR_(TUNNEL_CONNECTION_FAILED|EMPTY_RESPONSE|PROXY|INVALID_HTTP_RESPONSE)|NS_ERROR_(PROXY|NET)|proxy/i.test(text)) return err;
      return egress?.explain(failedUrl) ?? err;
    },
    async checkLanding() {
      const landed = typeof page.url === 'function' ? page.url() : '';
      // The proxy answers a refused plain-http page with an empty 403, which loads like any page.
      const refused = egress?.explain(landed || url);
      if (refused instanceof BlockedTargetError) throw refused;
      // `about:blank`, `blob:` and browser error pages hold nothing fetched from an address.
      if (landed === cleared || !/^https?:/i.test(landed)) return;
      await clearTarget(landed, 'redirect location', fetchPolicy(startedOnLoopback), { viaProxy: true });
      cleared = landed;
    },
  };
}

/**
 * Check every request of a page in a browser that is not behind the egress proxy.
 *
 * Two hooks are needed. Page routing sees every frame but not redirect hops. The
 * protocol's request stage sees each hop, but one session covers only the frames
 * that share the page's process, so a frame that has its own gets its own session.
 *
 * Known limits: a redirect that such a frame follows before its session is ready, a
 * pop-up's first request when the page gets past the script below, WebSockets, and
 * service workers. Only a browser started behind the egress proxy covers those.
 */
export async function guardAttachedPage(page: Page, start: ClearedTarget): Promise<void> {
  // This browser resolves names itself, so an earlier answer proves nothing about
  // the site it reaches. Only an address that names this machine opens the rest of it.
  const local = isLoopbackHost(start.url.hostname);
  const startHost = canonicalHost(start.url.hostname);
  const allowed = async (url: string): Promise<boolean> => {
    if (!/^https?:/i.test(url)) return true;
    const own = start.loopback && canonicalHost(new URL(url).hostname) === startHost;
    return clearTarget(url, 'target url', fetchPolicy(local || own), { viaProxy: true }).then(() => true, () => false);
  };
  const watch = async (session: CDPSession): Promise<void> => {
    session.on('Fetch.requestPaused', (event) => {
      const { requestId } = event;
      allowed(event.request.url)
        .then((ok) => ok
          ? session.send('Fetch.continueRequest', { requestId })
          : session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }))
        // The page may close while a request is being checked.
        .catch(() => {});
    });
    await session.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  };

  await page.route('**/*', async (route) => {
    try {
      if (await allowed(route.request().url())) await route.fallback();
      else await route.abort('blockedbyclient');
    } catch {
      // The page closed while the request was being checked.
    }
  });
  await watch(await page.context().newCDPSession(page));
  const watched = new WeakSet<Frame>();
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame() || watched.has(frame)) return;
    // Refused for a frame in the page's own process, which is covered already.
    page.context().newCDPSession(frame).then(async (session) => {
      watched.add(frame);
      session.once('close', () => watched.delete(frame));
      await watch(session);
    }).catch(() => {});
  });
  // A pop-up is a page of its own that nothing here would check. Links open in place.
  await page.addInitScript(() => {
    window.open = () => null;
    addEventListener('click', (event) => {
      const link = event.composedPath().find((n) => n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement);
      if (link) (link as HTMLAnchorElement).target = '_self';
    }, true);
  });
  page.on('popup', (popup) => { popup.close().catch(() => {}); });
}
