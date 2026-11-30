# wigolo plus a second MCP server for sites that need a login

> **Sponsored setup example.** [AgentAPIGate](https://wigolo.app/go/agentapigate/?ref=docs) sponsors wigolo. Core wigolo stays local, free and keyless, and the same setup works with any other MCP server; see [the last section](#using-any-other-mcp-server-instead).

AgentAPIGate is a third-party cloud service. Calls to it leave your machine and are billed by AgentAPIGate. The wigolo project does not operate or audit it. Core wigolo needs no key and sends nothing to AgentAPIGate.

wigolo searches, fetches, crawls and researches the open web locally, with no API key and no per-query cost. It has site-specific readers for public Reddit threads, YouTube pages and Amazon product pages, and SEC filings are public pages it can fetch.

Add a remote MCP server next to it when a platform needs a login, or when wigolo reports that the fetch was blocked. AgentAPIGate covers platforms such as X/Twitter, Reddit, LinkedIn, YouTube, TikTok and Xiaohongshu/Douyin.

## Which server for what

| Data | MCP server | Where it runs |
|---|---|---|
| Docs, blogs, news, company sites, changelogs, public pages | **wigolo** (`search`, `fetch`, `research`) | local, no API key, no per-query cost |
| Platforms that need a login, or pages wigolo reports as blocked | **agentapigate** (`search_endpoints`, then `call_endpoint`) | AgentAPIGate's cloud, billed per call by them; `$5` free credit with code `WIGOLO` |

AgentAPIGate says it offers 300+ APIs.

## Setup

1. Wire wigolo as usual:

```bash
npx wigolo init --agents=claude-code
```

2. Add AgentAPIGate as a remote HTTP MCP server. In Claude Code:

```bash
claude mcp add --transport http agentapigate https://mcp.agentapigate.ai/mcp
```

You can sign in through the browser or use a subkey; AgentAPIGate says a subkey can carry a daily spending limit. wigolo users can redeem code **`WIGOLO`** at [agentapigate.ai](https://wigolo.app/go/agentapigate/?ref=docs) for `$5` of free credit.

[`mcp.json`](./mcp.json) uses the `mcpServers` shape. Clients differ in how they add a remote HTTP server and in how they read an environment variable such as `${AGENTAPIGATE_API_KEY}`, so check your client's own docs. For wiring wigolo itself, see [installation](../../docs/installation.md#agent-auto-wire).

`search_endpoints` and `get_endpoint_schema` work without a key, so an agent can look up what an endpoint takes before you add one.

## Agent rule

> Use wigolo for the open web. Call the AgentAPIGate tools only when a page needs a login or wigolo reports the fetch as blocked.

## Check both servers from a terminal

[`run-hybrid-research.sh`](./run-hybrid-research.sh) runs one wigolo search locally, then asks AgentAPIGate's public endpoint (no key) which of its endpoints match a few platform names, and prints the start of each response.

```bash
./run-hybrid-research.sh
```

## Using any other MCP server instead

wigolo runs over standard MCP (stdio, or `wigolo serve` for HTTP), so you are not tied to one companion. Replace the `agentapigate` block in [`mcp.json`](./mcp.json) with any other remote or self-hosted MCP server, such as your own internal API bridge or the setup in [`../n8n-remote-mcp/`](../n8n-remote-mcp/).
