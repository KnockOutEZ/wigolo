---
name: wigolo-diff
description: |
  Compare two versions of a page and see exactly what changed — a live URL against its cached copy, or two blocks of text. Section-level hunks, word- or line-level granularity, or a summary of counts. Run it with `wigolo diff <url>`. Use when the user says "what changed", "diff these", "compare this page to last time", "show me the changes", "did this doc update", or wants a changelog between two versions of the same content.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.0
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo diff

Structural comparison of two page versions. Point it at a URL to compare the live page with the copy wigolo cached earlier, or pass two blocks of text, and it returns a git-style patch, structured per-section hunks, or a counts-only summary.

Run it with `wigolo diff <url> [flags]` or `wigolo diff --old="…" --new="…"`; add `--json` for the full structured result. The MCP `diff` tool is off on the server unless it was turned on with `WIGOLO_TOOLS`; when it is on, it can also compare two different URLs.

## Quick Reference

```bash
# Cache the page now (diff compares against this copy later)
wigolo fetch https://docs.example.com/api

# Later: the live page vs its cached copy
wigolo diff https://docs.example.com/api --json

# Structured per-section hunks at word granularity
wigolo diff https://docs.example.com/api --output=hunks --granularity=word --json

# Counts only
wigolo diff https://docs.example.com/api --output=summary --json

# Two blocks of text, no network
wigolo diff --old="Rate limit: 100 requests per minute" --new="Rate limit: 60 requests per minute" --granularity=word --json
```

## Flags

| Flag | Default | When to use |
|------|---------|-------------|
| `<url>` | — | Compare the live page with its cached copy (fetch or crawl it first) |
| `--old=TEXT` / `--new=TEXT` | — | Compare two blocks of text instead of a URL |
| `--output=VALUE` | unified | `unified` (git-style patch), `hunks` (per-section), `summary` (counts only) |
| `--granularity=VALUE` | line | `line`, `word` (changed tokens only — tighter), `section` (walks H1/H2/H3) |

## Output Shapes

- **`unified`** — a git-style unified patch, ready to read or store.
- **`hunks`** — structured per-section change blocks. Combine with `--granularity=section` to align hunks to headings, or `--granularity=word` for tight intra-line edits.
- **`summary`** — counts only: `added_lines`, `removed_lines`, `modified_lines`, and `total_changed_chars` (sum of added + removed line chars across the edit script). Cheapest way to answer "did anything change, and how much".

## Comparing Against the Cache

The most common use is drift detection: fetch a page now and diff it against the copy wigolo cached earlier. `wigolo diff <url>` reads the cached body for the old side and fetches the page live for the new side, so the page must be in the cache first. For a scoped, multi-URL sweep, prefer `wigolo cache search <query> --check-changes`.

## Anti-Patterns

- DON'T diff a URL that was never fetched — there is no cached copy to compare against.
- DON'T use `--output=unified` when you only need counts — `summary` is cheaper.
- DON'T diff two unrelated pages expecting a meaningful changelog — diff versions of the same content.

## When NOT to use wigolo-diff

- **Bulk change detection across many cached URLs** — use `wigolo cache search … --check-changes`.
- **Ongoing scheduled monitoring** — use `wigolo watch`, which diffs on each check.

## See Also

- [wigolo-cache](../wigolo-cache/SKILL.md) — `--check-changes` for bulk drift detection
- [wigolo-watch](../wigolo-watch/SKILL.md) — scheduled change monitoring
- [wigolo-fetch](../wigolo-fetch/SKILL.md) — pull a fresh version to compare
