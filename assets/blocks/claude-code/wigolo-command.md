---
description: Quick reference for wigolo web intelligence tools (search, fetch, crawl, cache, extract, find_similar, research, agent).
---

# wigolo

Quick reference for wigolo web intelligence tools. Local-first web access over MCP and the command line.

## Tool Selection

| Need | Tool | Key params |
|------|------|------------|
| Search | `search` | `query` (array!), `include_domains`, `category`, `time_range`, `exact_match`, `search_depth`, `format: "answer"` |
| Fetch page | `fetch` | `url`, `section`, `force_refresh` |
| Crawl site | `crawl` | `url`, `strategy: "sitemap"`, `max_pages`, `include_patterns` |
| Extract data | `extract` | `url`, `mode: "structured"` |

The MCP server lists these four tools by default. Run the others from the terminal (`--json` for full output, `--help` for flags). If the shell cannot find `wigolo`, use `npx -y wigolo` in its place. As MCP tools they need `WIGOLO_TOOLS=all` on the server.

```bash
wigolo cache search "oauth2 pkce" --json          # pages already read: instant, free
wigolo find-similar https://react.dev/learn       # related pages, best after a crawl
wigolo research "deno vs node" --depth=standard   # multi-source report with citations
wigolo agent "pricing of three CI providers"      # gather data from several sites
wigolo diff https://example.com                   # a page against its cached copy
wigolo watch add https://example.com --interval=3600   # check a page for changes, at most hourly
```

## Common Patterns

```json
// Multi-query search (breadth) with direct-answer synthesis
search({ "query": ["react hooks 2026", "useEffect patterns", "react state management"], "format": "answer" })

// Sub-second cache-only search
search({ "query": "react hooks", "search_depth": "ultra-fast" })

// Phrase-exact error lookup
search({ "query": "Cannot read properties of undefined", "exact_match": true, "category": "code" })

// Targeted doc fetch
fetch({ "url": "https://react.dev/reference/react/useState", "section": "Parameters" })

// Site indexing
crawl({ "url": "https://docs.example.com", "strategy": "sitemap", "max_pages": 30 })

// Structured extraction
extract({ "url": "https://example.com/pricing", "mode": "structured" })
```

## Docs

Full docs in `~/.claude/skills/wigolo/SKILL.md` and per-tool skills.
