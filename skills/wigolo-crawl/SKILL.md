---
name: wigolo-crawl
description: |
  Local-first multi-page crawl with sitemap, BFS, DFS, and URL-map strategies, anchor-fragment dedup, rate limiting, robots.txt respect, and automatic local cache population. Run it with `wigolo crawl <url>`. Use when the user wants to index documentation, crawl a docs site, extract all pages under a path, or says "crawl", "index this site", "get all the docs", "bulk extract". Prefer when crawled pages should land in a reusable local cache for later cache / find-similar queries.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.1
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo crawl

Crawl sites with configurable strategy, depth, and rate limiting. All pages enter the local cache with embeddings.

Run it with `wigolo crawl <url> [flags]`; add `--json` for the full structured result. The MCP `crawl` tool (listed by default) takes the same parameters.

## Quick Reference

```bash
# Crawl docs via sitemap (fastest, recommended for doc sites)
wigolo crawl https://docs.example.com --strategy=sitemap --max-pages=30

# BFS crawl with a scope filter
wigolo crawl https://example.com --strategy=bfs --max-depth=3 --max-pages=50 --include-patterns='^https://example\.com/docs'

# URL discovery only (no content fetched — fastest for scoping)
wigolo crawl https://example.com --strategy=map --json

# Authenticated crawl
wigolo crawl https://app.example.com/docs --strategy=bfs --use-auth --max-pages=20
```

## Flags

| Flag | Default | When to use |
|------|---------|-------------|
| `<url>` | required | Seed URL |
| `--strategy=VALUE` | bfs | `sitemap` for doc sites, `map` for URL discovery only, `dfs` |
| `--max-depth=N` / `--depth=N` | 2 | How many link levels to follow |
| `--max-pages=N` | 20 | Hard cap on pages fetched |
| `--include-patterns=a,b` | none | URL regexes to follow — ALWAYS add to stay in scope |
| `--exclude-patterns=a,b` | none | URL regexes to skip |
| `--use-auth` | off | For authenticated sites |
| `--extract-links` | off | Return the inter-page link graph |
| `--max-total-chars=N` | 100000 | Total char budget |
| `--max-tokens-out=N` | 2000 per page, 4000 to 60000 in total | Token cap on evidence and page bodies. Raise it when pages come back cut short |
| `--include-full-markdown=false` | true | Excerpts instead of full pages |
| `--citation-format=VALUE` | numbered | `numbered` / `json` / `anthropic_tags` |

Pages are deduplicated by canonical URL (anchor-fragment aware: `/intro` and `/intro#install` collapse to one entry).

## After Crawling

All crawled pages enter the local cache with embeddings. This means:

- `wigolo cache search "<keywords>"` finds content instantly (no network).
- `wigolo find-similar <url>` discovers related pages from cached content.
- Future searches that hit cached URLs return instantly.

**Crawl first, then use cache and find-similar for subsequent lookups.**

## Anti-Patterns

- DON'T crawl `--max-pages=100` without `--include-patterns` — fetches nav/footer/sitemap noise.
- DON'T use BFS on large doc sites — `--strategy=sitemap` is faster and more complete.
- DON'T crawl when you need one page — use `wigolo fetch`.

## When NOT to use wigolo-crawl

- **Login-required crawl beyond what `--use-auth` covers** — handle authentication externally first, then crawl.

## See Also

- [wigolo-fetch](../wigolo-fetch/SKILL.md) — for single pages
- [wigolo-find-similar](../wigolo-find-similar/SKILL.md) — discover related content after crawling
- [wigolo-cache](../wigolo-cache/SKILL.md) — query the pages a crawl populated
