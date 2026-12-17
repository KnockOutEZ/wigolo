import { describe, it, expect, vi, afterEach } from 'vitest';
// The go.wigolo.app Worker: sponsor links answer with one server redirect
// straight to the sponsor, and the click is counted on the server so a
// visitor's ad blocker cannot hide it from the sponsor's report.
import worker, { type Env } from '../../site/go-worker/src/index';
import { getSponsor, sponsorTargetUrl } from '../../site/src/lib/sponsors';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const ENV: Env = { UMAMI_WEBSITE_ID: 'site-id', UMAMI_ENDPOINT: 'https://umami.test/api/send' };

const run = async (
  path: string,
  { method = 'GET', headers = { 'user-agent': UA } as Record<string, string>, env = ENV } = {},
) => {
  const pending: Promise<unknown>[] = [];
  const res = await worker.fetch(new Request(`https://go.wigolo.app${path}`, { method, headers }), env, {
    waitUntil: (p) => pending.push(p),
  });
  await Promise.allSettled(pending);
  return { res, pending };
};

const sentEvents = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    headers: new Headers((init as RequestInit).headers),
    body: JSON.parse(String((init as RequestInit).body)),
  }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sponsor redirect', () => {
  it('sends the visitor straight to the sponsor in one response', async () => {
    // The whole point: no interstitial page, no second page load. A 302 with
    // the tagged destination is the only thing the browser sees.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)));
    const { res } = await run('/byteful?ref=readme');
    const byteful = getSponsor('byteful')!;
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(sponsorTargetUrl(byteful, 'readme'));
  });

  it('accepts the trailing-slash form of a link', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)));
    const { res } = await run('/testmu/?ref=readme-top');
    expect(res.headers.get('location')).toBe(sponsorTargetUrl(getSponsor('testmu')!, 'readme-top'));
  });

  it('is never cached, so every click reaches the counter', async () => {
    // A cached 302 would be replayed by the browser or an edge without
    // touching the Worker, and those clicks would go uncounted.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)));
    const { res } = await run('/byteful?ref=readme');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('refuses to reflect an unpublished ref into the sponsor URL', async () => {
    // ref is attacker-controlled; it must not forge a placement or inject
    // query params into the sponsor's attribution.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)));
    const { res } = await run('/testmu?ref=readme%26utm_medium%3Dhijacked');
    const location = new URL(res.headers.get('location')!);
    expect(location.searchParams.get('utm_content')).toBe('unknown');
    expect(location.searchParams.get('utm_medium')).toBe('opensourcecollab');
  });

  it('sends an unknown sponsor or a bare visit to the sponsors page, uncounted', async () => {
    // An expired sponsor's old link should land somewhere useful, never on an
    // arbitrary URL, and must not inflate anyone's numbers.
    const fetchMock = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    for (const path of ['/', '/no-such-sponsor?ref=readme', '/https:%2F%2Fevil.example']) {
      const { res } = await run(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get('location'), path).toBe('https://wigolo.app/sponsors/');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the subdomain out of search indexes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)));
    const { res } = await run('/robots.txt');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Disallow: /');
  });
});

describe('click counting', () => {
  it('records the click under the same event, sponsor and placement as the old hop', async () => {
    // Same event name and path as the /go/<slug>/ page, so the dashboard and
    // the sponsor reports continue without a break.
    const fetchMock = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    await run('/agentapigate?ref=readme-top', {
      headers: { 'user-agent': UA, referer: 'https://github.com/', 'accept-language': 'en-GB,en;q=0.9' },
    });
    const [event] = sentEvents(fetchMock);
    expect(event.url).toBe('https://umami.test/api/send');
    expect(event.headers.get('user-agent')).toBe(UA);
    expect(event.body).toEqual({
      type: 'event',
      payload: {
        website: 'site-id',
        hostname: 'wigolo.app',
        url: '/go/agentapigate/',
        referrer: 'https://github.com/',
        language: 'en-GB',
        name: 'sponsor_click',
        data: { sponsor: 'agentapigate', placement: 'readme-top' },
      },
    });
  });

  it('does not hold the visitor while the click is recorded', async () => {
    // A slow or down analytics service must never delay the redirect.
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    const pending: Promise<unknown>[] = [];
    const res = await worker.fetch(new Request('https://go.wigolo.app/byteful?ref=readme', { headers: { 'user-agent': UA } }), ENV, {
      waitUntil: (p) => pending.push(p),
    });
    expect(res.status).toBe(302);
    expect(pending).toHaveLength(1);
  });

  it('still redirects when the analytics service fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const { res } = await run('/byteful?ref=readme');
    expect(res.status).toBe(302);
  });

  it('skips counting when there is no visitor to attribute', async () => {
    // HEAD requests are link checkers and previews; a request with no user
    // agent is a script. Neither is a person clicking a sponsor.
    const fetchMock = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    await run('/byteful?ref=readme', { method: 'HEAD' });
    await run('/byteful?ref=readme', { headers: {} });
    await run('/byteful?ref=readme', { env: {} });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('honours Do Not Track and Global Privacy Control', async () => {
    // SPONSORS.md promises the site honours Do Not Track; moving the count to
    // the server must not quietly break that promise. The visitor still gets
    // the redirect.
    const fetchMock = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    const { res } = await run('/byteful?ref=readme', { headers: { 'user-agent': UA, dnt: '1' } });
    await run('/byteful?ref=readme', { headers: { 'user-agent': UA, 'sec-gpc': '1' } });
    expect(res.status).toBe(302);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
