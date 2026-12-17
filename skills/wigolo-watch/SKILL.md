---
name: wigolo-watch
description: |
  Monitor a page for changes over time. Create watch jobs on one or many URLs, list them, and check for changes on demand — with optional SSRF-guarded webhook delivery when a change is detected. Run it with `wigolo watch add <url>`. Use when the user says "monitor this page", "watch this URL for changes", "tell me when this updates", "track this changelog", "notify me if this changes", or wants recurring change detection on web content.
license: AGPL-3.0-only
metadata:
  author: KnockOutEZ
  version: 0.4.0
  homepage: https://github.com/KnockOutEZ/wigolo
  repository: https://github.com/KnockOutEZ/wigolo
---

# wigolo watch

Track a page over time. Register a watch job on a URL (or many), then check it to see whether the content changed since the last snapshot. Optionally deliver a webhook when a change fires.

Run it with `wigolo watch <add|list|run|pause|resume|rm> [flags]`; add `--json` for the full structured result. The MCP `watch` tool is off on the server unless it was turned on with `WIGOLO_TOOLS` — use the command line.

**When checks run** — `wigolo watch run <job_id>` checks a job now. Scheduled checks run only while `wigolo serve` (or an MCP session) is active; a one-shot command registers the job but cannot schedule it. Set a realistic `--interval` (seconds, minimum 60).

## Quick Reference

```bash
# Create a single-URL watch (checks no more than once every 6 hours)
wigolo watch add https://nodejs.org/en/blog --interval=21600 --json

# Batch create across several URLs
wigolo watch add --urls=https://a.example.com,https://b.example.com --interval=3600 --json

# Scope the diff to a subtree
wigolo watch add https://example.com/pricing --interval=86400 --selector="#pricing-table" --json

# Deliver a webhook on change (SSRF-guarded)
wigolo watch add https://example.com/status --interval=300 --notify=https://hooks.example.com/wigolo --json

# List all jobs
wigolo watch list --json

# Check one job now
wigolo watch run job_abc123 --json

# Pause / resume / delete
wigolo watch pause job_abc123
wigolo watch resume job_abc123
wigolo watch rm job_abc123
```

## Subcommands and Flags

| Form | What it does |
|------|--------------|
| `wigolo watch add <url>` | Register a job and take a baseline snapshot |
| `wigolo watch list` | List all jobs |
| `wigolo watch run <job_id>` | Check a job now |
| `wigolo watch pause <job_id>` / `resume <job_id>` | Stop or restart scheduled checks |
| `wigolo watch rm <job_id>` | Delete a job |
| `--interval=SECONDS` | Required for `add`. Minimum check interval (min 60) |
| `--urls=a,b` | Batch `add` instead of one URL. Response carries `jobs[]` only |
| `--selector=CSS` | `add` only: scope the diff to a subtree |
| `--notify=VALUE` | `inline` (default: return on next check) or a webhook URL |

Single-URL add returns `job` (singular) plus `jobs: [job]` (legacy). Batch add returns `jobs[]` only.

## How It Works

1. **add** — registers the job and takes a baseline snapshot of the page (or the `--selector` subtree).
2. **run** — re-fetches, diffs against the last snapshot, and reports changed/unchanged. On change it advances the snapshot and, if a webhook is configured, delivers it.
3. **list / pause / resume / rm** — manage the job set.

Webhook delivery is SSRF-guarded: the destination is validated before posting, so a job cannot be pointed at internal or loopback addresses.

## Anti-Patterns

- DON'T set `--interval` below 60 — the minimum is enforced.
- DON'T expect checks to fire on their own from a one-shot command — run `wigolo watch run <job_id>`, or keep `wigolo serve` running.
- DON'T pass both a URL and `--urls` — they are mutually exclusive.

## When NOT to use wigolo-watch

- **One-off comparison of two versions** — use `wigolo diff` instead.
- **Bulk change detection across the whole cache on demand** — use `wigolo cache search … --check-changes`.

## See Also

- [wigolo-diff](../wigolo-diff/SKILL.md) — one-shot version comparison
- [wigolo-cache](../wigolo-cache/SKILL.md) — on-demand bulk change detection
- [wigolo-fetch](../wigolo-fetch/SKILL.md) — the fetch each check runs under the hood
