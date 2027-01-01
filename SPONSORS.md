# Sponsors

**wigolo is free for everyone.**

There is no paid tier, no metered plan, and no feature held back for people who
pay. The core tools need no API keys and send nothing to a third party. That is
the whole point of the project, and sponsorship is what makes it sustainable to
keep it that way.

## Thank you

### TestMu AI

<a href="https://go.wigolo.app/testmu?ref=sponsors-page">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/testmu-ai-dark.svg">
<img alt="TestMu AI" src="assets/sponsors/testmu-ai.svg" height="40">
</picture>
</a>

[TestMu AI](https://go.wigolo.app/testmu?ref=sponsors-page)
(formerly LambdaTest) is the world's first full-stack agentic AI quality
engineering platform, trusted by 18,000+ enterprises.

TestMu AI is wigolo's first sponsor. Thanks for the support.

### AgentAPIGate

<a href="https://go.wigolo.app/agentapigate?ref=sponsors-page">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/agentapigate-dark.svg">
<img alt="AgentAPIGate" src="assets/sponsors/agentapigate.svg" height="40">
</picture>
</a>

[AgentAPIGate](https://go.wigolo.app/agentapigate?ref=sponsors-page) — Real-time
X/Twitter, LinkedIn and TikTok data over MCP: 300+ APIs for platforms that need a
login. $5 free credit with code WIGOLO.

### Byteful

<a href="https://go.wigolo.app/byteful?ref=sponsors-page">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/byteful-dark.svg">
<img alt="Byteful" src="assets/sponsors/byteful.svg" height="40">
</picture>
</a>

[Byteful](https://go.wigolo.app/byteful?ref=sponsors-page) supplies ethical
residential, mobile, ISP, and datacenter proxies, plus scraping and AI automation
tools. Use code WIGOLO10: 10% off residential proxies.


## Want to sponsor wigolo?

There is room for more companies and individuals alongside the sponsors above.
If keeping a free, keyless, local-first web layer maintained is worth something
to you or your team, I'd love to hear from you.

**Get in touch: [ktowhid20@gmail.com](mailto:ktowhid20@gmail.com)** — it goes
directly to the developer who writes the code, not a sales inbox.

A one-off contribution is just as welcome as a sponsorship, via
[Buy Me a Coffee](https://buymeacoffee.com/knockoutez).

Companies are invoiced directly and can pay by card or bank transfer, so there's
no platform account to set up on your side. Whatever billing details your finance
team needs on the invoice, just say and I'll put them on it.

### What sponsorship funds

Sponsorship goes into the work itself: maintenance and releases across macOS,
Linux, and Windows; search and extraction quality; CI and benchmarking; and the
time to answer issues from people running wigolo in production.

### What a sponsor gets

Placements depend on the package. A package is made up from these:

- **README header** — a logo above the fold on the repository page.
- **README sponsors section** — a logo and a one-line description near the end.
- **Website and sponsors page** — a "sponsored by" line near the top of the
  [homepage](https://wigolo.app/), a card in its sponsors section, and a card on
  the [sponsor page](https://wigolo.app/sponsors/) and on this page.
- **Release credit** — a line at the top of the GitHub release notes while the
  sponsorship runs.
- **Sponsored setup page** — a page in the docs that shows how to use the
  sponsor's product with wigolo, for instance as the model provider or the
  proxy. It is always labeled as sponsored and always shows how to use any other
  provider instead.
- **README banner** — a banner image in the README.
- **Launch post** — a post that announces the sponsorship.

With every package:

- Each placement links through a measured link. Figures are available on request;
  see [Measurement](#measurement) below.
- Annual sponsors get a commercial license included; see
  [LICENSING.md](LICENSING.md).

What a sponsor gets, and for how long, is written down when we agree the package.
A change to this list never takes anything away from a sponsorship already
running.

### How sponsorship and the project stay separate

Sponsors support the work without steering it. That protects them as much as it
protects users: nobody has to wonder whether a ranking, a benchmark, or a doc
was shaped by who paid, and a sponsor is never on the hook for what the project
ships. These are the standing terms for every sponsor, so they're the same
conversation each time.

- **The roadmap and the code stay independent.** Nothing is built, ranked,
  prioritised, or benchmarked differently because of sponsorship, and a
  sponsor's own service gets no special standing in search results, adapters,
  defaults, or recommendations. A sponsor may appear in a setup example in the
  docs; that example is labeled as sponsored and shows how to swap in any
  other provider, and nothing is ever marked as the recommended choice.
- **Non-exclusive.** Other sponsors are welcome, including ones in the same
  market.
- **The sponsors section stays the project's to run** — its placements, tiers,
  and who appears in it.
- **No claim over the project.** No CLA, no copyright assignment, and no limit
  on how wigolo is licensed or commercialised, now or later.
- **No endorsement implied in either direction.** A logo here is a thank-you,
  not a technical endorsement of wigolo by the sponsor, or of the sponsor by
  wigolo.

The package, amount and duration are worked out per conversation — reach out and
we'll find something that fits.

## Measurement

Sponsor placements are measured, so there are real figures behind them rather
than a vague claim of exposure. The method is public here; the numbers are
shared on request.

Every sponsor link on every surface points at a **`go.wigolo.app/<slug>`
link** rather than straight at the sponsor. It answers with a single redirect
to the sponsor's own URL, with a `utm_content` tag naming the placement it came
from, so each placement can be told apart. The visitor goes straight to the
sponsor's site; the click is counted on the server after the redirect is sent.

What is measured:

- **Clicks, by placement, over time** — each redirect records a
  `sponsor_click` event (sponsor and placement) in the site's analytics.
  `HEAD` requests, requests with no user agent, and visitors who send Do Not
  Track or Global Privacy Control are not counted. A link checker that sends a
  normal `GET` with a user agent is counted. The visitor's IP address is not
  passed on to analytics, so visitor and session figures for sponsor clicks are
  approximate; click counts are not affected.
- **Reach, as a proxy for impressions** — repository traffic, the site's
  pageviews, and Google Search Console impressions for the site's pages. README
  impressions can't be counted accurately, because GitHub proxies and caches
  images; repo views are the stand-in, and they're described as exactly that.
- **What is collected** — anonymous page views and events, grouped into
  sessions without cookies or local storage, with URL query strings left out.
  The site uses Umami and honours Do Not Track, and its traffic is public:
  [live site stats](https://cloud.umami.is/share/PPqf7cwX1Qzh3n2D). The wigolo
  tool itself sends nothing to the site; this covers the website only.

The implementation is in [`site/src/lib/sponsors.ts`](site/src/lib/sponsors.ts)
and the redirect in [`site/go-worker/`](site/go-worker/) — read it if you'd
like to know exactly what is recorded. The older `wigolo.app/go/<slug>/` pages
stay up so existing links keep working.

## Notes for contributors

- Sponsors live in one place: the `SPONSORS` array in
  [`site/src/lib/sponsors.ts`](site/src/lib/sponsors.ts). Adding one there
  gives it a `go.wigolo.app/<slug>` link; redeploy the redirect
  (`npx wrangler deploy` in `site/go-worker/`) so the link works.
- `surfaces` lists where the sponsor is shown and `ends` is the last day. When a
  sponsorship ends, set `ends` and keep the entry, so links in old release notes
  still work. The website drops ended sponsors the next time it is built; remove
  them from `README.md` and this file by hand.
- The README banner slot is filled with `npm run readme:sponsors`.
- Logos go in `assets/sponsors/` (for the README) and `site/public/sponsors/`
  (for the site), with a **light and a dark variant** — a single-theme logo goes
  invisible on one of GitHub's two themes.
- Sponsor links must always go through `go.wigolo.app/<slug>?ref=<placement>`,
  never directly to the sponsor, or the click goes uncounted and the placement
  becomes unreportable.
- The tracked-link contract is covered by
  [`tests/unit/sponsors-links.test.ts`](tests/unit/sponsors-links.test.ts).
