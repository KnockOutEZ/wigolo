---
name: wigolo-agent
description: |
  Autonomous data gathering across sources — plans search queries and URLs from a natural-language prompt, executes in parallel within a time budget, optionally extracts structured fields via JSON Schema, and synthesizes results with full step transparency. Run it with `wigolo agent <prompt>`. Use when the user needs data collected from the web with a specific shape, says "gather data", "find pricing for", "collect information about", "extract from multiple sites", or provides a JSON schema for web data.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.1
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo agent

Natural-language data gathering with optional JSON Schema output. Local-first: every fetched page lands in the cache for later reuse.

Run it with `wigolo agent <prompt> [flags]`; add `--json` for the full structured result. The MCP `agent` tool is off on the server unless it was turned on with `WIGOLO_TOOLS` — use the command line.

## Quick Reference

```bash
# Natural-language data gathering
wigolo agent "Find pricing tiers for the top 5 headless CMS platforms" --json

# With a structured output schema
wigolo agent "Find pricing for Contentful, Sanity, and Strapi" --schema='{"type":"object","properties":{"name":{"type":"string"},"free_tier":{"type":"string"},"pro_price":{"type":"string"},"enterprise":{"type":"string"}}}' --json

# With starting URLs and a page budget
wigolo agent "Compare features across these CMS platforms" --urls=https://contentful.com/pricing,https://sanity.io/pricing --max-pages=6 --json

# With a time budget
wigolo agent "Collect the latest stable versions of Node.js, Deno and Bun" --max-pages=10 --max-time=60000 --json
```

## Flags

| Flag | Default | When to use |
|------|---------|-------------|
| `<prompt>` | required | Natural-language task description |
| `--urls=a,b` | none | Seed URLs to include |
| `--schema=JSON` | none | JSON Schema for structured extraction per page (inline JSON or `@file`) |
| `--max-pages=N` | 10 | Hard cap on pages fetched (max 100) |
| `--max-time=MS` | 60000 | Time budget in ms (max 600000; same as `--max-time-ms`) |
| `--max-tokens-out=N` | 4000 for evidence and source bodies | Token cap. Set it to also cap the written result |
| `--include-full-markdown` | off | Pages return evidence excerpts by default |
| `--citation-format=VALUE` | numbered | `numbered` / `json` / `anthropic_tags` |

## How It Works

1. **Plans** — interprets the prompt, generates search queries and URLs.
2. **Executes** — searches and fetches in parallel within budget.
3. **Extracts** — if a schema is provided, extracts fields from each page and merges.
4. **Synthesizes** — produces a natural-language result or structured data.
5. **Reports** — `steps` array shows every action with timings.

Synthesis follows a fallback ladder: host sampling → optional local language model → deterministic extraction.

## Output Transparency

Every `--json` response includes a `steps` array:

```json
[
  { "action": "plan", "detail": "Generated 3 search queries", "time_ms": 200 },
  { "action": "search", "detail": "Found 8 results", "time_ms": 5000 },
  { "action": "fetch", "detail": "Fetched 5 pages", "time_ms": 8000 },
  { "action": "extract", "detail": "Extracted schema from 5 sources", "time_ms": 3000 }
]
```

Use `steps` to debug weak results — if extraction is poor, check which pages were fetched.

## Anti-Patterns

- DON'T use for reports/analysis — use `wigolo research` instead.
- DON'T use for single-page extraction — use `wigolo extract` instead.
- DON'T set `--max-pages` high without a time budget — set `--max-time` too.

## When NOT to use wigolo-agent

- **Per-page interactive flow needed (login, multi-step wizard, click-through pagination)** — handle authentication or interaction externally, then chain with `wigolo extract`.

## See Also

- [wigolo-extract](../wigolo-extract/SKILL.md) — for single-page extraction
- [wigolo-research](../wigolo-research/SKILL.md) — for reports and analysis (not data gathering)
