---
name: wigolo-find-similar
description: |
  Hybrid semantic discovery — fuses embeddings + keyword search + live web search via 3-way Reciprocal Rank Fusion. Run it with `wigolo find-similar <url-or-concept>`. Use when the user has a good source and wants more like it, says "find similar", "related pages", "more like this", or wants to discover content related to a known URL or concept. Works best after a crawl or several fetches have warmed the local cache. Emits `cold_start` when local signals are weak.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.1
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo find-similar

Hybrid semantic discovery: semantic embeddings + keyword search + web search, fused via Reciprocal Rank Fusion (RRF).

Run it with `wigolo find-similar <url-or-concept> [flags]` (alias `find_similar`); add `--json` for the full structured result. The MCP `find_similar` tool is off on the server unless it was turned on with `WIGOLO_TOOLS` — use the command line.

## Quick Reference

```bash
# Find pages similar to a URL
wigolo find-similar https://docs.astro.build/en/getting-started/ --json

# Find pages related to a concept (quote it: it is one argument)
wigolo find-similar "JavaScript framework server-side rendering" --json

# Scoped to specific domains
wigolo find-similar https://react.dev/reference/react/use --domains=vuejs.org,svelte.dev --json

# Cache-only (no web fallback)
wigolo find-similar https://example.com/page --no-web --json
```

## Flags

| Flag | Default | When to use |
|------|---------|-------------|
| `<url-or-concept>` | required | A URL finds pages like it; any other text is a concept |
| `--limit=N` / `--max-results=N` | 10 | Cap at 50 |
| `--domains=a,b` | none | Scope results to specific sites |
| `--exclude-domains=a,b` | none | Filter out domains |
| `--no-cache` | cache on | Skip the local cache side |
| `--no-web` | web on | Skip the live-web side |
| `--mode=VALUE` | auto | `auto`, `cache`, `web-expansion`, `crawl-rank` |
| `--threshold=N` | 0 | Hard post-filter on the raw fused score; 0 = no filtering. Filters `match_signals.fused_score`, not the normalized `relevance_score` |
| `--include-ranking-debug` | off | Attach per-result `ranking_debug` with the raw ranks |
| `--max-tokens-out=N` | 4000 | Token cap on evidence and result bodies |
| `--include-full-markdown` | off | Restore full body alongside evidence |
| `--citation-format=VALUE` | numbered | `numbered` / `json` / `anthropic_tags` |

## How It Works

1. Embeds the input (URL content or concept text) into a vector.
2. Searches the local cache via embedding similarity + keyword matching.
3. Falls back to web search if local hits are sparse.
4. Fuses all signals via 3-way Reciprocal Rank Fusion (RRF).
5. Returns ranked results. Each carries `match_signals` with the `fused_score`. `--include-ranking-debug` also attaches a per-result `ranking_debug` object exposing the individual source ranks (`fts5_rank`, `embedding_rank`, `web_rank`, `rrf_score`) so you can audit disagreement between the three ranking sources.

## Modes

- **`auto`** (default) — pick the strategy from available signals.
- **`cache`** — local hybrid only (keyword + semantic over the cache).
- **`web-expansion`** — derive key terms and expand via web search.
- **`crawl-rank`** — 1-hop crawl from the seed URL, embed, and cosine-rank the neighbours.

## Cold-Start Signal

When the fused score from local signals is below threshold (env `WIGOLO_FIND_SIMILAR_COLD_START_THRESHOLD`), the response includes a `cold_start` string explaining why results came from web search. Pass it verbatim to the user.

## Important: Build the Cache First

find-similar works best with a warm cache. Recommended workflow:

```bash
# Step 1: crawl to populate the cache with embeddings
wigolo crawl https://docs.framework.dev --strategy=sitemap --max-pages=20

# Step 2: now find-similar has real semantic signal
wigolo find-similar https://docs.framework.dev/getting-started --json
```

## Anti-Patterns

- DON'T use find-similar on a fresh install expecting embedding results — crawl first.
- DON'T use it when you want web-only results — use `wigolo search` instead.

## When NOT to use wigolo-find-similar

- **No local cache and no plan to build one** — fall back to `wigolo search` with `--domains`.

## See Also

- [wigolo-crawl](../wigolo-crawl/SKILL.md) — build the cache first
- [wigolo-search](../wigolo-search/SKILL.md) — when you want web results, not cache similarity
