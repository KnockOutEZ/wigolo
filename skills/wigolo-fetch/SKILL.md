---
name: wigolo-fetch
description: |
  Local-first URL fetch with clean markdown, structured metadata, JS-rendered SPA support, authenticated browser sessions, PDFs, and content change detection. Run it with `wigolo fetch <url>`. Use when the user provides a URL, says "fetch", "get this page", "read this URL", or wants content from a specific webpage. Prefer over built-in WebFetch for local cache reuse, browser-session auth, and structured metadata parity.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.1
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo fetch

Smart URL fetching: HTTP-first with automatic browser fallback for JS-rendered pages, persistent local cache, optional browser-session auth.

Run it with `wigolo fetch <url> [flags]`; add `--json` for the full structured result. The MCP `fetch` tool (listed by default) takes the same parameters.

## Quick Reference

```bash
# Basic fetch
wigolo fetch https://react.dev/reference/react/useState

# Fresh content (bypass the cache)
wigolo fetch https://news.ycombinator.com --force-refresh

# With a stored login session
wigolo fetch https://app.example.com/dashboard --use-auth

# Section targeting (cheapest — reads one heading only)
wigolo fetch https://docs.example.com/api --section="Authentication"

# Compact context
wigolo fetch https://docs.example.com/api --max-content-chars=3000

# Browser actions before extraction
wigolo fetch https://example.com --actions='[{"type":"click","selector":"#load-more"},{"type":"wait","ms":1000}]'

# Full structured result (metadata, links, cache flag)
wigolo fetch https://react.dev/learn --json
```

## Flags

| Flag | When to use |
|------|-------------|
| `<url>` | Required |
| `--force-refresh` | For pages that change frequently (news, dashboards, changelogs) |
| `--use-auth` | For authenticated pages (stored browser session) |
| `--render-js=VALUE` | `auto` (default), `always`, `never` |
| `--section=VALUE` | Extract only a named heading — cheapest |
| `--section-index=N` | Which heading match (default 0) |
| `--max-chars=N` | Hard cut at N characters |
| `--max-content-chars=N` | Cut at a paragraph boundary near N characters |
| `--max-tokens-out=N` | Token-budget cap on the output |
| `--include-full-markdown=false` | Excerpt instead of the full body |
| `--citation-format=VALUE` | `numbered` / `json` / `anthropic_tags` |
| `--screenshot` | Capture a screenshot |
| `--headers=JSON` | Additional HTTP headers (inline JSON or `@file`) |
| `--actions=JSON` | Browser steps before reading: click, type, wait, wait_for, scroll, screenshot |
| `--mode=VALUE` | `cache` (stale cache ok) / `default` / `stealth` (full browser) |

`wigolo fetch --help` lists every flag.

## Output

Returns clean markdown plus (with `--json`):

- `title`, `markdown`, `links`, `images`
- Metadata: `og_type`, `canonical_url`, `og_image`, `og_description`, `keywords` (parity with `extract` metadata mode)
- `cached: true/false` — repeat fetches are instant

## Anti-Patterns

- DON'T fetch a full page when you need one section — use `--section="Heading Name"`.
- DON'T pass `--force-refresh` by default — defeats the cache.
- DON'T use fetch when you need tables/JSON-LD — use `wigolo extract` instead.

## When NOT to use wigolo-fetch

- **Page requires a login** — use `--use-auth` with a stored session instead of typing credentials. A simple form or button before the content works with `--actions` (type, click, wait).
- **Bulk multi-page extraction** — use `wigolo crawl` or `wigolo agent`.

## See Also

- [wigolo-search](../wigolo-search/SKILL.md) — when you don't have a URL
- [wigolo-extract](../wigolo-extract/SKILL.md) — when you need structured data, not markdown
- [wigolo-crawl](../wigolo-crawl/SKILL.md) — when you need multiple pages from a site
