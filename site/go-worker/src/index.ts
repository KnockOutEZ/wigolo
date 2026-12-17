/**
 * go.wigolo.app — sponsor links in one hop.
 *
 * A sponsor link answers with a single 302 straight to the sponsor, tagged with
 * its placement. The click is recorded server-side after the response is sent,
 * so the visitor never waits on analytics and an ad blocker cannot hide the
 * click from the sponsor's report.
 *
 * Deployed with `npx wrangler deploy` from this folder (see wrangler.toml).
 */
import { getSponsor, normalizePlacement, sponsorTargetUrl } from "../../src/lib/sponsors";

export interface Env {
  /** Umami website id. Unset: links still redirect, nothing is counted. */
  UMAMI_WEBSITE_ID?: string;
  UMAMI_ENDPOINT?: string;
}

interface Context {
  waitUntil(promise: Promise<unknown>): void;
}

const FALLBACK = "https://wigolo.app/sponsors/";
const DEFAULT_ENDPOINT = "https://cloud.umami.is/api/send";

const redirect = (location: string): Response =>
  new Response(null, {
    status: 302,
    headers: { location, "cache-control": "no-store", "x-robots-tag": "noindex" },
  });

// Same event, hostname and path as the site's /go/<slug>/ page, so the
// dashboard and sponsor reports carry on from the old hop without a break.
const recordClick = async (
  request: Request,
  env: Env,
  sponsor: string,
  placement: string,
): Promise<void> => {
  const userAgent = request.headers.get("user-agent");
  if (!env.UMAMI_WEBSITE_ID || !userAgent || request.method !== "GET") return;
  if (request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1") return;
  const language = (request.headers.get("accept-language") ?? "").split(/[,;]/)[0].trim();
  try {
    await fetch(env.UMAMI_ENDPOINT || DEFAULT_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": userAgent },
      body: JSON.stringify({
        type: "event",
        payload: {
          website: env.UMAMI_WEBSITE_ID,
          hostname: "wigolo.app",
          url: `/go/${sponsor}/`,
          referrer: request.headers.get("referer") ?? "",
          language,
          name: "sponsor_click",
          data: { sponsor, placement },
        },
      }),
    });
  } catch {
    // Counting is best-effort; the visitor already has their redirect.
  }
};

export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /\n", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const slug = url.pathname.replace(/^\/+|\/+$/g, "");
    const sponsor = getSponsor(slug);
    if (!sponsor) return redirect(FALLBACK);

    const placement = normalizePlacement(url.searchParams.get("ref"));
    ctx.waitUntil(recordClick(request, env, sponsor.slug, placement));
    return redirect(sponsorTargetUrl(sponsor, placement));
  },
};
