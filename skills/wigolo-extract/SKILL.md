---
name: wigolo-extract
description: |
  Local-first structured extraction from any webpage — tables, definition lists, key-value pairs, JSON-LD, microdata, chart hints (SVG titles / aria-labels / figcaptions), brand assets, and metadata. Run it with `wigolo extract <url>`. Use when the user wants structured data, pricing tables, feature comparisons, or says "extract the table", "get structured data", "pull the pricing", "extract as JSON". For autonomous navigation across many pages, use `wigolo agent` instead.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.1
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo extract

Structured data extraction beyond simple markdown.

Run it with `wigolo extract <url> [flags]`; add `--json` for the full structured result. The MCP `extract` tool (listed by default) takes the same parameters, and also accepts raw `html` instead of a URL.

## Quick Reference

```bash
# Full structured extraction (ALWAYS prefer this)
wigolo extract https://bun.sh --mode=structured --json

# JSON Schema extraction — heuristic field matching
wigolo extract https://example.com/pricing --mode=schema --schema='{"type":"object","properties":{"name":{"type":"string"},"price":{"type":"string"},"sku":{"type":"string"}}}' --json

# CSS selector extraction
wigolo extract https://example.com --mode=selector --selector=".product-card" --multiple --json

# Metadata only (matches fetch metadata shape)
wigolo extract https://example.com --mode=metadata --json

# Built-in schema, no language model needed
wigolo extract https://blog.example.com/post --named-schema=Article --json
```

## Modes (`--mode=`)

| Mode | What it extracts | When to use |
|------|-----------------|-------------|
| `structured` | Tables + definition lists + JSON-LD + chart hints + key-value pairs | **Default choice — use this** |
| `tables` | HTML tables only | When you specifically need only tables |
| `schema` | Fields matching a JSON Schema (text, number and boolean fields filled by a language model are checked against the page) | When you know the exact fields you want |
| `brand` | Logo, favicon, colors, fonts, social_links (with provenance; favicons never promote to logo_url) | Brand kit / identity extraction |
| `metadata` | OpenGraph, meta tags, JSON-LD, canonical_url, og_image | For page metadata only |
| `selector` | CSS selector matches (`--selector=CSS`, `--multiple` for all) | When you know the exact CSS selector |

**Always use `--mode=structured` instead of `--mode=tables`.** Structured captures everything tables does, plus definitions, key-value pairs, JSON-LD, and chart descriptions.

## Chart Hints

When a page has visual charts (SVG, Canvas), `chart_hints` contains text descriptions extracted from aria-labels, SVG `<title>`, and figcaptions. Use these to describe visual data even when the underlying data is JavaScript-rendered.

## Schema Mode

`--mode=schema` matches your JSON Schema field names against page content via CSS classes, ARIA labels, microdata, and JSON-LD. When a language model is available it fills missing fields, and **each text, number or boolean value that is not on the page is returned as `null`**. Lists and nested objects it fills are not checked, so confirm those yourself. Pass `--schema='{"properties":{"field":{"type":"string"}}}'` inline, or `--schema=@schema.json` from a file.

## Named Schemas

Instead of hand-writing a schema, pass `--named-schema=<Name>` for a strict, heuristic-only extraction (no language model required) into a known shape.

Available: `Article`, `Recipe`, `Product`, `CodeSnippet`, `Paper`, `EventListing`, `JobPosting`. Mutually exclusive with `--schema`.

## Brand Mode

`--mode=brand` pulls a page's identity assets — `logo`, `favicon`, `colors`, `fonts`, and `social_links` — each with provenance. Favicons never get promoted to `logo_url`.

## Token Budget

`--max-tokens-out=N` caps extracted output; trailing table rows or heavy keys are dropped first to fit.

## Anti-Patterns

- DON'T use `--mode=tables` — use `--mode=structured` instead.
- DON'T pass a schema without a `properties` key — it is rejected.
- DON'T extract a whole page when you need markdown — use `wigolo fetch` instead.

## When NOT to use wigolo-extract

- **Multi-page autonomous structured extraction** — use `wigolo agent` instead.
- **Page requires a login or click before the data appears** — extract cannot run that flow; read it with `wigolo fetch <url> --use-auth` or `--actions` instead.

## See Also

- [wigolo-fetch](../wigolo-fetch/SKILL.md) — for markdown content
- [wigolo-agent](../wigolo-agent/SKILL.md) — for multi-page schema-driven gathering
