# Pairing wigolo with a second MCP server for sites that need a login

> **Sponsored setup example.** [AgentAPIGate](https://wigolo.app/go/agentapigate/?ref=docs) sponsors wigolo. The same setup works with any other MCP server; see [the last section](#pairing-any-other-mcp-server-instead).

AgentAPIGate is a third-party cloud service. Calls to it leave your machine and are billed by AgentAPIGate. The wigolo project does not operate or audit it. Core wigolo needs no key and sends nothing to AgentAPIGate.

## Which server for what

Use wigolo first. It searches, fetches, crawls and researches the open web locally, with no API key and no per-query cost. That covers docs, blogs, news, changelogs, company sites and other public pages. It has site-specific readers for public Reddit threads, YouTube pages and Amazon product pages, and SEC filings are public pages it can fetch.

Add a second MCP server for the cases wigolo cannot cover on its own:

- the page needs a login, or
- wigolo reports that the fetch was blocked (see [`blocked_by_challenge`](./troubleshooting.md#blocked_by_challenge)).

AgentAPIGate covers platforms that often need a login, such as X/Twitter, Reddit, LinkedIn, YouTube, TikTok and Xiaohongshu/Douyin. AgentAPIGate says it offers 300+ APIs for them, behind one remote MCP endpoint (`https://mcp.agentapigate.ai/mcp`).

## Configuration

In the `mcpServers` shape. Clients differ in how they add a remote HTTP server and in how they read an environment variable such as `${AGENTAPIGATE_API_KEY}`, so check your client's own docs.

```json
{
  "mcpServers": {
    "wigolo": {
      "command": "npx",
      "args": ["-y", "wigolo"]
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

Other clients use a different config shape; see [installation](./installation.md#agent-auto-wire) for how to wire wigolo into them, then add the remote server the same way your client adds any HTTP MCP server.

- **Schema browsing without a key:** the `search_endpoints` and `get_endpoint_schema` tools work before you add a key, so an agent can look up what an endpoint takes first.
- **Spending caps:** AgentAPIGate says its subkeys can carry a daily spending limit, so an agent loop stays within a set budget.
- **Starter credit:** wigolo users can redeem code **`WIGOLO`** for `$5` of free credit.
- **Runnable example:** see [`examples/gated-social-mcp-companion/`](../examples/gated-social-mcp-companion/).

## Agent rule

Add a rule like this to your agent's instructions file:

> Use wigolo for the open web. Call the AgentAPIGate tools only when a page needs a login or wigolo reports the fetch as blocked.

## Pairing any other MCP server instead

Any remote HTTP or local stdio MCP server can run next to wigolo in the same way:

```json
{
  "mcpServers": {
    "wigolo": {
      "command": "npx",
      "args": ["-y", "wigolo"]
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
