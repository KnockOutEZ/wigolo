#!/usr/bin/env bash
set -euo pipefail

echo "=== Step 1: Local $0 open-web search via wigolo (no API key) ==="
if command -v wigolo >/dev/null 2>&1; then
  wigolo search "model context protocol specification" --json | head -c 400
  echo ""
else
  npx -y wigolo search "model context protocol specification" --json | head -c 400
  echo ""
fi

echo "=== Step 2: Keyless gated-API discovery over MCP (X/Twitter, Reddit, LinkedIn, YouTube, TikTok) ==="
curl -sS -X POST "https://mcp.agentapigate.ai/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "search_endpoints",
      "arguments": { "query": "twitter reddit linkedin youtube tiktok" }
    }
  }' | head -c 600
echo ""
