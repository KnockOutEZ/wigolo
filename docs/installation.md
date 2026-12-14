# Installation

wigolo runs anywhere Node.js 22+ runs. npm is the primary channel; Docker images are published for container setups, and single-file binaries (no Node.js needed) are attached to each GitHub Release. Homebrew and a hosted install script are packaged in the repo and publish with an upcoming release — they're listed at the bottom so you don't chase an artifact that isn't live yet.

## npm / npx (primary)

No install needed — `npx` resolves the published package:

```bash
npx wigolo init
```

Or install globally:

```bash
npm install -g wigolo
wigolo init
```

`init` performs a complete setup by default (on-device models + verification, with a per-component report). Pages that need a browser use your installed Chrome or Edge; `wigolo warmup --browser` downloads the browser engine when you have neither. Pass `--no-warmup` to defer downloads to first use. See [getting started](./getting-started.md) for the init walkthrough.

### Linux x64: `Failed to download the binaries: 404`

On Linux x64 the on-device model runtime tries to download optional GPU files during install. Their download location currently returns 404, which stops `npx` and `npm install -g`. wigolo runs its models on the CPU and does not need those files. Skip the download once per machine, then install as above:

```bash
echo "onnxruntime-node-install-cuda=skip" >> ~/.npmrc
```

To skip it for a single command instead, prefix it with `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`, for example `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install -g wigolo`.

## Single-file binary

Each [GitHub Release](https://github.com/KnockOutEZ/wigolo/releases/latest) attaches a self-contained executable per platform — no Node.js install required:

| Platform | Asset |
|----------|-------|
| macOS (Apple silicon) | `wigolo-macos-arm64` |
| macOS (Intel) | `wigolo-macos-x64` |
| Linux x64 | `wigolo-linux-x64` |
| Linux arm64 | `wigolo-linux-arm64` |
| Windows x64 | `wigolo-win-x64.exe` |

Every asset has a matching `.sha256` file, and `SHA256SUMS.txt` lists them all. Download, verify, and run (macOS Apple silicon shown):

```bash
curl -LO https://github.com/KnockOutEZ/wigolo/releases/latest/download/wigolo-macos-arm64
curl -LO https://github.com/KnockOutEZ/wigolo/releases/latest/download/wigolo-macos-arm64.sha256
shasum -a 256 -c wigolo-macos-arm64.sha256
chmod +x wigolo-macos-arm64
./wigolo-macos-arm64 init
```

On Linux use `sha256sum -c` instead of `shasum -a 256 -c`. The binary takes the same subcommands as the npm package; with no arguments it starts the MCP server on stdio, so point your MCP client at the binary's path.

The binaries are not yet code-signed. If you download one in a browser, macOS may block it on first run (allow it under System Settings → Privacy & Security, or run `xattr -d com.apple.quarantine wigolo-macos-arm64`), and Windows SmartScreen may warn before running it.

## Docker

The published image is `ghcr.io/knockoutez/wigolo`. It's the slim variant: on-device models download on first use into the `/data` volume, keeping the image small and the downloads persistent. It has no browser, so a page that needs one returns a note naming `wigolo warmup --browser`; run that once in the container to download the browser engine into `/data`, or use the `-full` image, which includes it.

MCP over stdio (one local client):

```bash
docker run -i --rm -v wigolo-data:/data ghcr.io/knockoutez/wigolo
```

Wire it into an MCP host, e.g.:

```bash
claude mcp add wigolo -- docker run -i --rm -v wigolo-data:/data ghcr.io/knockoutez/wigolo
```

HTTP daemon (remote MCP + REST, `/health` endpoint, multi-client) — use the compose file at [`packaging/compose.serve.yml`](../packaging/compose.serve.yml):

```bash
docker compose -f packaging/compose.serve.yml up
```

The compose file binds `0.0.0.0` inside the container, which is a non-loopback bind: the daemon **fails closed** and refuses to start until you set `WIGOLO_API_TOKEN` (uncomment the line in the file) or explicitly opt into open access. Details in [self-hosting](./self-hosting.md).

The published browser-preloaded image is `ghcr.io/knockoutez/wigolo:latest-full`; versioned releases use the same `-full` suffix (for example, `0.4.0-full`). It is useful for `--rm`/no-volume runs where first-use browser downloads would repeat:

```bash
docker run -i --rm ghcr.io/knockoutez/wigolo:latest-full
```

For local builds, the repo's `Dockerfile` exposes the corresponding `full` build target:

```bash
docker build --target full -t wigolo:full .
```

The named volume persists the local cache, on-device models, the browser engine binary, and encrypted keys across restarts.

## MCP bundle (.mcpb)

The repo ships an MCP bundle manifest under [`mcpb/`](../mcpb/) for desktop hosts that support one-click MCP bundle installs. Prebuilt `.mcpb` artifacts publish with an upcoming release; until then, npm is the recommended path for desktop hosts too.

## MCP registries

wigolo carries registry manifests at the repo root — `smithery.yaml`, `glama.json`, and `mcp.json` (a plain MCP server config you can copy) — and is listed on MCP directories including [Glama](https://glama.ai/mcp/servers/KnockOutEZ/wigolo) and [mcp.so](https://mcp.so/server/wigolo/KnockOutEZ).

## Agent auto-wire

`wigolo init --agents=<csv>` (or `wigolo setup mcp`) writes the MCP server entry — and, where the host supports them, instructions and skills — for these targets:

| Agent | id |
| --- | --- |
| Claude Code | `claude-code` |
| Cursor | `cursor` |
| VS Code | `vscode` |
| Gemini CLI | `gemini-cli` |
| Zed | `zed` |
| Windsurf | `windsurf` |
| Codex | `codex` |
| OpenCode | `opencode` |
| Antigravity | `antigravity` |

```bash
npx wigolo init --agents=claude-code,cursor
```

If your agent prompts for permission on every wigolo tool call after wiring, see [troubleshooting](./troubleshooting.md#your-agent-keeps-asking-permission).

For OpenCode, wigolo writes the global `~/.config/opencode/opencode.json` entry in OpenCode's local MCP format:

```json
{
  "mcp": {
    "wigolo": {
      "type": "local",
      "command": ["npx", "-y", "wigolo"],
      "enabled": true
    }
  }
}
```

Cline isn't an `--agents` target — wire its MCP entry by hand (next section) and it still gets the full [skill packs](./skills.md) via `wigolo skills add`.

### Any other MCP host

Point it at the stdio server with this config block (this is exactly what ships in `mcp.json`):

```json
{
  "mcpServers": {
    "wigolo": {
      "command": "npx",
      "args": ["-y", "wigolo"]
    }
  }
}
```

For hosts that speak HTTP instead of stdio, run `wigolo serve` and use `http://127.0.0.1:3333/mcp` — see the [REST API](./rest-api.md).

## Uninstall

```bash
npx wigolo uninstall
```

Removes all agent integrations: the MCP server config, the global instructions block, installed skills, and the slash command. It deliberately does **not** remove `~/.wigolo` (cache, models, keys). Full cleanup:

```bash
rm -rf ~/.wigolo
```

## Coming with a future release

These channels exist as source in [`packaging/`](../packaging/) but their published artifacts are not live yet — the install commands below will not work until they are:

- **Install script** — `packaging/install.sh`, a POSIX bootstrap that installs under `~/.wigolo` with a pinned, checksum-verified runtime (no root, no system packages).
- **Homebrew** — a formula at `packaging/homebrew/wigolo.rb`; the public tap is not yet published.

[← Docs index](./README.md) · [Next: Configuration](./configuration.md)
