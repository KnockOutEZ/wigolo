# Pairing wigolo with Gated Social & Market APIs over MCP

> **Sponsored setup example:** [AgentAPIGate](https://wigolo.app/go/agentapigate/?ref=examples) sponsors wigolo. Core `wigolo` remains 100% local, free, and keyless; you can apply the same dual-MCP pattern below with any remote or self-hosted MCP server.

`wigolo` handles open-web search, fetch, crawl, and research locally on your machine for `$0/query` with zero API keys — ideal for documentation, engineering blogs, changelogs, company websites, and public HTML.

When the same agent task also needs **structured real-time records from gated platforms that block local browsers or require platform-specific parsers** — such as live **X/Twitter** timelines, **Reddit** comment trees, **LinkedIn** profiles & jobs, **YouTube** transcripts, **TikTok / Xiaohongshu / Douyin** trends, **Amazon** product listings, or **SEC EDGAR** filings — mount a remote data MCP server alongside `wigolo`.

## Division of Labor (Zero Overlap)

| Data Source | MCP Server | Cost & Execution |
|---|---|---|
| Docs, blogs, news, company sites, changelogs, public HTML | **`wigolo`** (`search`, `fetch`, `research`) | **`$0` — 100% local on your machine, no API key** |
| Real-time X/Twitter, Reddit, LinkedIn, YouTube, TikTok, Xiaohongshu/Douyin, Amazon, SEC | **`agentapigate`** (`search_endpoints` -> `call_endpoint`) | **Pay-per-call (`$0.001–$0.004`, `$0` on empty/error; `$5` free credit code `WIGOLO`)** |

## 1-Minute Dual-MCP Setup (Claude Code / Cursor / Zed)

1. Wire `wigolo` locally as usual:

```bash
npx wigolo init --agents=claude-code
```

2. Mount `agentapigate` (`https://mcp.agentapigate.ai/mcp`) as a companion remote HTTP MCP server (supports browser OAuth 2.1 or a scoped `aag_agent_*` subkey with per-day USD spend caps; `wigolo` users can redeem code **`WIGOLO`** at [agentapigate.ai](https://wigolo.app/go/agentapigate/?ref=examples) for `$5.00` in free credits):

```bash
claude mcp add --transport http agentapigate https://mcp.agentapigate.ai/mcp
```

Or drop [`mcp.json`](./mcp.json) into Cursor / Windsurf / Zed.

> **Keyless schema discovery:** `search_endpoints` and `get_endpoint_schema` work without authentication, so your agent can inspect all 300+ gated API schemas before you ever attach a key.

## Verify Both Servers from Terminal

Run [`./run-hybrid-research.sh`](./run-hybrid-research.sh) to see `wigolo` fetch open-web release notes locally (`$0`) while querying `mcp.agentapigate.ai/mcp` for live X/Twitter & Reddit endpoints:

```bash
chmod +x ./run-hybrid-research.sh
./run-hybrid-research.sh
```

### Sample Captured Output

```json
{
  "local_open_web_wigolo": {
    "tool": "wigolo search",
    "cost_usd": 0,
    "status": "ok"
  },
  "gated_social_mcp_discovery": {
    "jsonrpc": "2.0",
    "matches": [
      "twitter.tweets.search",
      "reddit.subreddit.posts",
      "linkedin.company.profile",
      "youtube.video.transcript",
      "tiktok.videos.search"
    ]
  }
}
```

## Using Any Other MCP Provider Instead

Because `wigolo` runs over standard MCP (`stdio` or `wigolo serve`), you are never locked into a single companion provider. Replace the `agentapigate` block in [`mcp.json`](./mcp.json) with your own internal REST-to-MCP bridge, an official first-party API MCP server (e.g., GitHub or Slack MCP), or a self-hosted n8n MCP endpoint (`see ../n8n-remote-mcp/`).
