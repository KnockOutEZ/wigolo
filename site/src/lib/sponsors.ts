/**
 * Sponsor registry and the tracked-link layer.
 *
 * Every sponsor link in the README, the site, and the docs points at
 * go.wigolo.app (site/go-worker), which counts the click server-side and
 * answers with one redirect to the sponsor's canonical URL, plus a
 * `utm_content` tag naming the placement it came from — so a click is
 * attributable to the README vs the landing page in both our numbers and the
 * sponsor's. The old `/go/<slug>/` pages stay only so existing links work.
 *
 * Framework-free on purpose: this module is imported by the root vitest suite
 * (tests/unit/sponsors-links.test.ts), so it must not pull in React or Next.
 */

/** Where a sponsor link was rendered. A closed set — see `normalizePlacement`. */
export const PLACEMENTS = [
  "readme",
  "readme-top",
  "readme-banner",
  "site-home",
  "site-strip",
  "site-footer",
  "sponsors-page",
  "docs",
  "launch-post",
  "release",
  "discord",
  "x",
] as const;

export type Placement = (typeof PLACEMENTS)[number];

/** Used when a `?ref=` value is missing or not one we published. */
export const UNKNOWN_PLACEMENT = "unknown";

/**
 * What a sponsor's package can include. A surface shows only the sponsors whose
 * package lists it; see `sponsorsOn`.
 */
export const SPONSOR_SURFACES = [
  "readme-header",
  "readme-section",
  "readme-banner",
  "website",
  "sponsors-page",
  "release",
] as const;

export type SponsorSurface = (typeof SPONSOR_SURFACES)[number];

/** README banners shown at once. */
export const MAX_README_BANNERS = 2;

export interface Sponsor {
  /** URL-safe id; also the `/go/<slug>/` path segment and the counter path. */
  slug: string;
  name: string;
  /** One line, supplied by the sponsor. Rendered verbatim. */
  description: string;
  /** The sponsor's canonical destination, with their own UTMs left intact. */
  url: string;
  /**
   * Logo paths relative to the site's /public and the repo's /assets, plus the
   * file's intrinsic size — logos differ in shape, and the pages reserve space
   * from it so nothing shifts while they load.
   */
  logo: { light: string; dark: string; width: number; height: number };
  /** Human label for how long they've supported the project. */
  since: string;
  /** Where this sponsor is shown. */
  surfaces: readonly SponsorSurface[];
  /**
   * Last day the placements run, as `YYYY-MM-DD` (UTC). Leave it out for no end.
   * The entry stays in the registry afterwards so published links keep working.
   */
  ends?: string;
  /** Artwork for the README banner; needed only with the `readme-banner` surface. */
  banner?: { light: string; dark: string; width: number; height: number };
}

const STANDARD_SURFACES: readonly SponsorSurface[] = [
  "readme-header",
  "readme-section",
  "website",
  "sponsors-page",
  "release",
];

export const SPONSORS: readonly Sponsor[] = [
  {
    slug: "testmu",
    name: "TestMu AI",
    description:
      "TestMu AI (formerly LambdaTest) is the world's first full-stack agentic AI quality engineering platform, trusted by 18,000+ enterprises.",
    url: "https://www.testmuai.com/?utm_source=wigolo&utm_medium=opensourcecollab",
    logo: {
      light: "/sponsors/testmu-ai.svg",
      dark: "/sponsors/testmu-ai-dark.svg",
      width: 513,
      height: 80,
    },
    since: "2026",
    surfaces: STANDARD_SURFACES,
  },
  {
    slug: "agentapigate",
    name: "AgentAPIGate",
    description:
      "Real-time X/Twitter, LinkedIn and TikTok data over MCP: 300+ APIs for platforms that need a login. $5 free credit with code WIGOLO.",
    url: "https://agentapigate.ai/?utm_source=wigolo&utm_medium=sponsor&utm_campaign=strat029",
    logo: {
      light: "/sponsors/agentapigate.svg",
      dark: "/sponsors/agentapigate-dark.svg",
      width: 212,
      height: 38,
    },
    since: "2026",
    surfaces: STANDARD_SURFACES,
  },
  {
    slug: "byteful",
    name: "Byteful",
    description:
      "Byteful supplies ethical residential, mobile, ISP, and datacenter proxies, plus scraping and AI automation tools. Use code WIGOLO10: 10% off residential proxies.",
    url: "https://byteful.com/?utm_source=github&utm_medium=github-sponsor&utm_campaign=wigolo_github_sponsorship",
    logo: {
      light: "/sponsors/byteful.svg",
      dark: "/sponsors/byteful-dark.svg",
      width: 712,
      height: 172,
    },
    since: "2026",
    surfaces: STANDARD_SURFACES,
  },
];

export const getSponsor = (slug: string): Sponsor | undefined =>
  SPONSORS.find((s) => s.slug === slug);

const hasEnded = (sponsor: Sponsor, now: Date): boolean => {
  if (sponsor.ends === undefined) return false;
  const lastDay = new Date(`${sponsor.ends}T00:00:00Z`);
  // The round trip also rejects dates that roll over, such as February 31.
  if (Number.isNaN(lastDay.getTime()) || lastDay.toISOString().slice(0, 10) !== sponsor.ends) {
    throw new Error(`${sponsor.slug}: end date must be YYYY-MM-DD, got "${sponsor.ends}"`);
  }
  return now.toISOString().slice(0, 10) > sponsor.ends;
};

/** The sponsors to show on a surface, in registry order. */
export const sponsorsOn = (
  surface: SponsorSurface,
  now: Date = new Date(),
  sponsors: readonly Sponsor[] = SPONSORS,
): readonly Sponsor[] =>
  sponsors.filter((s) => !hasEnded(s, now) && s.surfaces.includes(surface));

/**
 * Coerce an untrusted `?ref=` value to a published placement.
 *
 * The value arrives from the query string, so anyone can put anything there.
 * It ends up in an outbound `utm_content` and in our analytics path, so it is
 * matched against the closed set instead of being reflected as-is.
 */
export const normalizePlacement = (
  ref: string | null | undefined,
): Placement | typeof UNKNOWN_PLACEMENT =>
  (PLACEMENTS as readonly string[]).includes(ref ?? "")
    ? (ref as Placement)
    : UNKNOWN_PLACEMENT;

/**
 * The sponsor's destination, tagged with the placement.
 *
 * Their `utm_source` / `utm_medium` are preserved exactly as delivered; we only
 * add `utm_content`, and only when it isn't already set on their URL.
 */
export const sponsorTargetUrl = (
  sponsor: Sponsor,
  placement: Placement | typeof UNKNOWN_PLACEMENT,
): string => {
  const url = new URL(sponsor.url);
  if (!url.searchParams.has("utm_content")) {
    url.searchParams.set("utm_content", placement);
  }
  return url.toString();
};

/**
 * The tracked link for a sponsor, e.g. `https://go.wigolo.app/testmu?ref=readme`.
 * Absolute, so it works in the README and anything else GitHub serves.
 */
export const sponsorLink = (
  slug: string,
  placement: Placement | typeof UNKNOWN_PLACEMENT,
): string => `https://go.wigolo.app/${slug}?ref=${placement}`;

/**
 * Inline script for the old `wigolo.app/go/<slug>/` page: forward at once to
 * the one-hop redirect, query string and all. go.wigolo.app validates `ref` and
 * counts the click, so this page neither waits on analytics nor trusts input.
 */
export const legacyHopScript = (slug: string): string =>
  `location.replace(${JSON.stringify(`https://go.wigolo.app/${slug}`)}+location.search)`;

/**
 * One markdown line thanking every sponsor, prepended to each GitHub Release's
 * generated notes (see .github/workflows/release.yml). Empty with no sponsors.
 */
export const sponsorReleaseLine = (
  now: Date = new Date(),
  sponsors: readonly Sponsor[] = SPONSORS,
): string => {
  const credited = sponsorsOn("release", now, sponsors);
  return credited.length === 0
    ? ""
    : `**Sponsored by** ${credited.map(
        (s) => `[${s.name}](${sponsorLink(s.slug, "release")})`,
      ).join(" · ")} — thank you for keeping wigolo free for everyone.`;
};

export const README_BANNER_START = "<!-- sponsor-banner:start (npm run readme:sponsors) -->";
export const README_BANNER_END = "<!-- sponsor-banner:end -->";

const escapeAttribute = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Markup for the README's banner slot. Empty when no package includes a banner. */
export const readmeBannerBlock = (
  now: Date = new Date(),
  sponsors: readonly Sponsor[] = SPONSORS,
): string => {
  const shown = sponsorsOn("readme-banner", now, sponsors);
  if (shown.length === 0) return "";
  if (shown.length > MAX_README_BANNERS) {
    throw new Error(`The README has room for at most ${MAX_README_BANNERS} banners, got ${shown.length}`);
  }
  const banners = shown.map((s) => {
    if (!s.banner) throw new Error(`${s.slug} has a README banner placement but no banner artwork`);
    return `<a href="${sponsorLink(s.slug, "readme-banner")}"><picture><source media="(prefers-color-scheme: dark)" srcset="assets${s.banner.dark}"><img alt="${escapeAttribute(s.name)}" src="assets${s.banner.light}" width="800"></picture></a>`;
  });
  return `<div align="center">\n\n<sub>sponsored</sub><br>\n${banners.join("<br><br>\n")}\n\n</div>`;
};

/** Every sponsor logo renders at the same height; kept as a helper so call sites stay uniform. */
export const logoHeight = (_sponsor: Sponsor, base: number): number => base;

/** Matching width for `logoHeight`, from the logo's intrinsic aspect ratio. */
export const logoWidth = (sponsor: Sponsor, base: number): number =>
  Math.round((logoHeight(sponsor, base) * sponsor.logo.width) / sponsor.logo.height);
