---
name: wigolo-cache
description: |
  Local-first knowledge cache — full-text and hybrid semantic search over every page wigolo has already fetched, crawled, or searched. Run it with `wigolo cache search <query>`. Use before any web request: cached hits return instantly and free. Triggers when the user says "check the cache", "have we seen this", "what's on disk", "search what I've already fetched", "cache stats", or "what changed since I last looked". Also clears matching entries and re-checks cached URLs for changes.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.0
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo cache

The local knowledge store. Every page wigolo fetches, crawls, or searches lands here with clean markdown and embeddings, so the second read is instant and free. **Check the cache before any search or fetch.**

Run it with `wigolo cache <stats|search|clear> [flags]`; add `--json` for the full structured result. The MCP `cache` tool is off on the server unless it was turned on with `WIGOLO_TOOLS` — use the command line.

## Quick Reference

```bash
# Keyword search over cached content
wigolo cache search "oauth2 pkce" --json

# Scope to a URL glob
wigolo cache search pkce --url-pattern="*auth0.com*" --json

# Higher-recall hybrid (keyword + semantic) lookup
wigolo cache search "token refresh rotation" --mode=hybrid --json

# Only entries cached after a date
wigolo cache search "release notes" --since=2026-06-01 --json

# Cache statistics
wigolo cache stats --json

# Re-fetch matching cached URLs and report what changed
wigolo cache search docs --url-pattern="*docs.example.com*" --check-changes --json

# Clear matching entries (needs at least one filter)
wigolo cache clear --url-pattern="*staging.example.com*"
```

## Subcommands and Flags

| Form | What it does |
|------|--------------|
| `wigolo cache search <query>` | Full-text keyword search over cached bodies |
| `wigolo cache stats` | Total URLs, on-disk size, and cached date range |
| `wigolo cache clear` | Delete matching entries (needs `--query`, `--url-pattern` or `--since`) |
| `--url-pattern=GLOB` | URL glob filter, e.g. `"*example.com*"` |
| `--since=DATE` | ISO date — only entries cached after this date |
| `--query=Q` | Keyword filter for `clear` |
| `--check-changes` | Re-fetch matching URLs, report changed/unchanged + diff summary |
| `--mode=VALUE` | `fts` (keyword, default) or `hybrid` (keyword + semantic, fused) |
| `--limit=N` | Max results to return (default 20) |
| `--max-tokens-out=N` | Token-budget cap on returned bodies |

## The Cache-First Workflow

Cached content is instant (no network), free (no engine query), and already extracted (clean markdown). A miss costs nothing; a redundant fetch wastes 5-15 seconds. So the first move is always:

```bash
# Step 1 — probe the cache
wigolo cache search "server islands hydration" --url-pattern="*docs.astro.build*" --json

# Step 2 — miss? fall through to search or fetch
wigolo search "astro server islands" --domains=docs.astro.build --json
```

## Modes

- **`fts`** (default) — keyword ranking over the local full-text index. Fast, exact-term.
- **`hybrid`** — additionally runs semantic vector search and fuses both rankings for higher recall. Falls back to keyword search when the embedding index is empty or unavailable.

## Stats and Change Detection

`wigolo cache stats` reports total URLs, on-disk size, and the cached date range — useful to gauge whether find-similar has enough local signal yet.

`--check-changes` re-fetches the matching cached URLs and reports which ones changed, with a per-URL diff summary. Scope it with a query or `--url-pattern` so you only re-check what matters.

## Anti-Patterns

- DON'T search or fetch before probing the cache — you may already have it.
- DON'T run `wigolo cache clear` without a filter — an unscoped wipe is refused.
- DON'T expect `--mode=hybrid` to help on a cold cache — warm it with `wigolo crawl` first.

## When NOT to use wigolo-cache

- **Content you have never fetched** — the cache only holds what wigolo has already read; use `wigolo search` or `wigolo fetch` to bring it in first.

## See Also

- [wigolo-search](../wigolo-search/SKILL.md) — when the cache misses
- [wigolo-crawl](../wigolo-crawl/SKILL.md) — warm the cache in bulk
- [wigolo-diff](../wigolo-diff/SKILL.md) — compare a live page against its cached copy
- [wigolo-find-similar](../wigolo-find-similar/SKILL.md) — discover related cached pages
- [wigolo/rules/cache-first.md](../wigolo/rules/cache-first.md) — the cache-first rule
