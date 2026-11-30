# Pairing wigolo with Gated Platform APIs (Dual-MCP Setup)

> **Sponsored setup note:** [AgentAPIGate](https://wigolo.app/go/agentapigate/?ref=docs) is a sponsor of wigolo. Core `wigolo` never requires an API key or cloud account; the dual-MCP configuration below works identically with any third-party or self-hosted MCP server.

## When to Keep Work Inside `wigolo` vs. Mount a Second MCP Server

`wigolo` is built to handle open-web intelligence locally on your machine at `$0/query`:
- Technical documentation, RFCs, changelogs, and GitHub READMEs
- Engineering blogs, news articles, and marketing/pricing pages
- Local persistent caching and change-watch webhooks in `~/.wigolo`

However, residential or datacenter browsers routinely hit authentication walls, mobile-only signatures, or aggressive rate limits on **closed social, video, B2B, and commerce platforms** (such as live X/Twitter search, Reddit nested comment trees, LinkedIn company/job records, YouTube transcripts, TikTok, or Amazon product catalogs).

Rather than routing your open-web traffic through a paid proxy, keep `wigolo` as your default `$0` open-web layer and attach a dedicated gated-data MCP server alongside it.

## Dual-MCP Configuration (`AgentAPIGate` Example)

[AgentAPIGate](https://wigolo.app/go/agentapigate/?ref=docs) exposes **300+ Real-Time Web Data APIs** (X/Twitter, Reddit, LinkedIn, YouTube, TikTok, Xiaohongshu/Douyin, Amazon, SEC filings) behind a single remote MCP endpoint (`https://mcp.agentapigate.ai/mcp`):

```json
{
  "mcpServers": {
    "wigolo": {
      "command": "npx",
      "args": ["-y", "wigolo", "mcp"]
    },
    "agentapigate": {
      "type": "http",
      "url": "https://mcp.agentapigate.ai/mcp",
      "headers": {
        "Authorization": "Bearer ${AGENTAPIGATE_API_KEY}"
      }
    }
  }
}
```

- **Keyless schema browsing:** Agents can call `search_endpoints` and `get_endpoint_schema` on `https://mcp.agentapigate.ai/mcp` with zero credentials to inspect parameters and per-call pricing (`$0.001–$0.004`) before authenticating.
- **Scoped spend caps:** Create a subkey (`aag_agent_*`) with a hard daily USD ceiling so an autonomous loop cannot overspend (`wigolo` users can redeem code **`WIGOLO`** for `$5` in free starter credits).
- **Runnable walkthrough:** See [`examples/gated-social-mcp-companion/`](../examples/gated-social-mcp-companion/).

## Pairing Any Other MCP Server Instead

Any remote HTTP or local `stdio` MCP server coexists cleanly with `wigolo`:

```json
{
  "mcpServers": {
    "wigolo": {
      "command": "npx",
      "args": ["-y", "wigolo", "mcp"]
    },
    "custom-internal-api": {
      "type": "http",
      "url": "https://mcp.internal.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${INTERNAL_MCP_TOKEN}"
      }
    }
  }
}
```

Prompt your coding agent with explicit routing rules in `CLAUDE.md` or `.cursorrules` (for example: *"Always use `wigolo` first for public URLs, docs, and open-web search; only call gated API tools for X/Twitter, Reddit, LinkedIn, YouTube, TikTok, or structured commerce records"*).
