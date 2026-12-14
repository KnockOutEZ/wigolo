---
name: wigolo-cache-first
description: Always check wigolo's local cache before making web requests.
---

# Cache-First Rule

Before ANY web search or fetch, check the cache:

```bash
wigolo cache search "relevant keywords" --json
```

If it has content, use it. If not, proceed to search/fetch. (The MCP `cache` tool takes the same parameters, but it is off on the server unless it was turned on with `WIGOLO_TOOLS`.)

Why: cached content is instant (no network), free (no network search query), and already extracted (clean markdown). A cache miss costs nothing — a redundant fetch wastes 5-15 seconds.

After fetching or searching, content is automatically cached with embeddings for future find-similar queries.

## Flags

| Flag | What it does |
|------|--------------|
| `cache search <query>` | Full-text keyword search over cached bodies |
| `--url-pattern=GLOB` | URL glob filter, e.g. `"*example.com*"` |
| `--since=DATE` | ISO date — only entries cached after this date |
| `cache clear` | Delete matching entries (requires a filter) |
| `cache stats` | Return total URLs, size, and date range |
| `--check-changes` | Re-fetch matching URLs and report what changed |
| `--mode=VALUE` | `fts` (keyword, default) or `hybrid` (keyword + semantic) |
| `--limit=N` | Max results to return (default 20) |

## Example

```bash
# Step 1: check the cache
wigolo cache search "oauth2 pkce" --url-pattern="*auth0.com*" --json

# Step 2: if empty, search
wigolo search "oauth2 pkce flow" --domains=auth0.com --json
```

Exceptions: `wigolo research` and `wigolo agent` check the cache internally — no pre-probe needed.
