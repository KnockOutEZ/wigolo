<div align="center">

<img alt="wigolo — the go-to web for your agent" src="assets/brand/wigolo-banner.png" width="640">

# wigolo: local-first web search MCP server for AI agents

wigolo runs web search and web scraping for AI agents on your machine, with local ranking and a persistent cache.

[![npm](https://img.shields.io/npm/v/wigolo?color=cb3837&logo=npm)](https://www.npmjs.com/package/wigolo)
[![npm downloads](https://img.shields.io/npm/dm/wigolo?color=cb3837&logo=npm&label=downloads)](https://www.npmjs.com/package/wigolo)
[![GitHub stars](https://img.shields.io/github/stars/KnockOutEZ/wigolo?style=flat&logo=github&color=e3b341)](https://github.com/KnockOutEZ/wigolo/stargazers)
[![CI](https://img.shields.io/github/actions/workflow/status/KnockOutEZ/wigolo/ci.yml?branch=main&logo=github&label=CI)](https://github.com/KnockOutEZ/wigolo/actions/workflows/ci.yml)
[![node](https://img.shields.io/badge/node-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/MCP-server-7c3aed)](https://modelcontextprotocol.io)
[![license](https://img.shields.io/badge/license-AGPL--3.0-2563eb)](#license)
[![status](https://img.shields.io/badge/status-public%20beta-b7791f)](#beta--feedback)
[![follow on X](https://img.shields.io/badge/follow-%40yourtowhid-000000?logo=x&logoColor=white)](https://x.com/yourtowhid)
[![Discord](https://img.shields.io/badge/Discord-join%20the%20community-5865F2?logo=discord&logoColor=white)](https://discord.gg/BkUUgz2bNF)

<a href="https://trendshift.io/repositories/79424?utm_source=repository-badge&utm_medium=badge&utm_campaign=badge-repository-79424" target="_blank"><img src="https://trendshift.io/api/badge/repositories/79424" alt="wigolo on Trendshift" width="250" height="55"/></a>
<a href="https://trendshift.io/repositories/79424?utm_source=trendshift-badge&utm_medium=badge&utm_campaign=badge-trendshift-79424" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/79424/daily?language=TypeScript" alt="KnockOutEZ%2Fwigolo | Trendshift" width="250" height="55"/></a>

<sub>sponsored by</sub><br>
<a href="https://go.wigolo.app/testmu?ref=readme-top"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/testmu-ai-dark.svg"><img alt="TestMu AI" src="assets/sponsors/testmu-ai.svg" height="20"></picture></a>&nbsp;&nbsp;&nbsp;
<a href="https://go.wigolo.app/agentapigate?ref=readme-top"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/agentapigate-dark.svg"><img alt="AgentAPIGate" src="assets/sponsors/agentapigate.svg" height="20"></picture></a>&nbsp;&nbsp;&nbsp;
<a href="https://go.wigolo.app/byteful?ref=readme-top"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/byteful-dark.svg"><img alt="Byteful" src="assets/sponsors/byteful.svg" height="20"></picture></a>

[Quickstart](#quickstart) · [Examples](#examples-by-task) · [Benchmark](#benchmark) · [Docs](docs/README.md) · [FAQ](#faq) · [Discord](https://discord.gg/BkUUgz2bNF) · [Sponsors](#sponsors) · [Feedback](#beta--feedback)

</div>

- **Search.** Run web search without an API key across multiple engines. Filter by domain or date, read cited excerpts, and use the on-device ML reranker for deep searches.
- **Read pages.** The content extractor converts HTML to Markdown. A browser engine handles JavaScript-rendered pages. You can also read PDFs or a single section by heading.
- **Extract and crawl.** Turn tables, metadata and selected elements into JSON. Crawl documentation with page and depth limits, or list URLs without downloading every page.
- **Reuse and research.** Search cached pages by keyword or meaning, find related sources, compare page versions and gather evidence for a research question.

<!-- sponsor-banner:start (npm run readme:sponsors) -->
<!-- sponsor-banner:end -->

## Quickstart

Requires **Node ≥ 22** on macOS, Linux or Windows. Allow about 1.5 GB of disk space for a full setup.

Set up wigolo and connect Claude Code in one command:

```bash
npx wigolo init --agents=claude-code
```

Replace `claude-code` with `cursor`, `codex`, `gemini-cli`, `opencode`, `vscode`, `windsurf`, `zed` or `antigravity`. Use a comma-separated list to connect multiple clients.

`init` downloads the browser engine and local models, then checks each component. Add `--no-warmup` to defer those downloads until first use. For other MCP clients, use the [manual configuration](docs/installation.md#any-other-mcp-host).

Restart your client and ask it to search the web. You can also try wigolo directly:

```bash
npx wigolo search "CSS container queries"
```

**MCP enables four tools by default:** `search`, `fetch`, `crawl` and `extract`. To add `cache`, `find_similar`, `research`, `agent`, `diff` and `watch`, run the following and restart your client.

```bash
npx wigolo config --set WIGOLO_TOOLS=all
```

The CLI and REST API always offer all ten tools.

Prefer Docker? `ghcr.io/knockoutez/wigolo:latest-full` comes with the browser engine installed; see [Docker](docs/installation.md#docker).

[Installation options](docs/installation.md) · [Linux x64 download fix](docs/installation.md#linux-x64-failed-to-download-the-binaries-404) · [Troubleshooting](docs/troubleshooting.md)

<div align="center">

<img alt="wigolo demo — Claude Code answering a live web question through wigolo, no API keys" src="assets/wigolo-demo.gif" width="800">

</div>

## Examples by task

### Search

Limit results to the PostgreSQL website and read the top two pages for cited excerpts.

```bash
npx wigolo search "PostgreSQL logical replication" --domains=postgresql.org --read=2 --json
```

### Read a page

Get the page's Markdown, metadata and links.

```bash
npx wigolo fetch https://www.postgresql.org/docs/current/logical-replication.html --json
```

### Extract a table

Get PostgreSQL release and support dates as structured rows.

```bash
npx wigolo extract https://www.postgresql.org/support/versioning/ --mode=tables --json
```

### Crawl docs

Follow links from a documentation index, up to five pages and one level deep.

```bash
npx wigolo crawl https://docs.python.org/3/library/index.html --max-pages=5 --max-depth=1 --json
```

### Research

Gather sources and findings for a question. An optional [LLM provider](docs/configuration.md#llm-providers-optional) can write a synthesized report.

```bash
npx wigolo research "How does PostgreSQL logical replication differ from physical replication?" --depth=quick --json
```

## Benchmark

On 2026-12-13, the project's search benchmark ran five times per platform against commit `777b687a`. Each run searched for answers to 100 factual questions.

| CI platform | Answer found in a top-five snippet | Searches with no results |
|---|---:|---:|
| Ubuntu | 51–63 | 6–16 |
| macOS | 14–30 | 59–78 |
| Windows | 49–61 | 7–10 |

The benchmark checks for an exact answer string. It can miss correct paraphrases and count unrelated matches. Live search engines can also block or rate-limit requests, so results vary by network and time.

See [measurements and reproduction instructions](docs/measurements.md) for the methodology, other benchmarks and their limits.

## Documentation

| Task | Guide |
|---|---|
| Install or configure a client | [Getting started](docs/getting-started.md) · [Installation and Docker](docs/installation.md) |
| Choose tools and settings | [Tool reference](docs/tools.md) · [Configuration](docs/configuration.md) · [CLI](docs/cli.md) |
| Run a self-hosted web search API | [REST API](docs/rest-api.md) · [Self-hosting](docs/self-hosting.md) |
| Integrate with an application | [Python, TypeScript and agent frameworks](docs/sdks.md) · [Runnable examples](examples/README.md) |
| Extend wigolo | [Agent skills](docs/skills.md) · [Plugins](docs/plugins.md) |
| Diagnose problems | [Troubleshooting](docs/troubleshooting.md) · [Privacy and security](docs/privacy-security.md) |

[Full documentation](docs/README.md) · [Changelog](CHANGELOG.md)

## FAQ

### Do I need an API key?

No. The default tools work without an account or API key. Some optional search engines and cloud LLM providers require credentials.

### What leaves my machine?

Live searches send queries to search engines. Fetches contact the websites you request. The cache and local models live under `~/.wigolo/` by default. If you configure a cloud LLM, it receives the content needed for synthesis.

### Can I use wigolo offline?

You can search previously cached content. Live searches and new page downloads need a network connection.

### Does wigolo read every search result?

No. By default, search returns up to five results with titles, URLs and snippets. Set `read` to a value from 1 to 3 to request excerpts from the top pages.

### What happens when a website blocks a request?

wigolo reports the failure. A browser engine can render JavaScript, but some sites still refuse automated requests. See [blocked pages](docs/troubleshooting.md#blocked_by_challenge).

### How do I check my installation?

Run `npx wigolo doctor` to check the browser engine, models, search engines and local configuration.

## Sponsors

Thank you to the sponsors below, who help keep wigolo maintained and free for everyone to use. Their support goes straight into the work.

<div align="center">

<a href="https://go.wigolo.app/testmu?ref=readme">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/testmu-ai-dark.svg">
<img alt="TestMu AI" src="assets/sponsors/testmu-ai.svg" height="32">
</picture>
</a>

<sub>**[TestMu AI](https://go.wigolo.app/testmu?ref=readme)** (formerly LambdaTest) is the world's first full-stack agentic AI quality engineering platform, trusted by 18,000+ enterprises.</sub>

<br>

<a href="https://go.wigolo.app/agentapigate?ref=readme">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/agentapigate-dark.svg">
<img alt="AgentAPIGate" src="assets/sponsors/agentapigate.svg" height="32">
</picture>
</a>

<sub>**[AgentAPIGate](https://go.wigolo.app/agentapigate?ref=readme)** — Real-time X/Twitter, LinkedIn and TikTok data over MCP: 300+ APIs for platforms that need a login. $5 free credit with code WIGOLO.</sub>

<br>

<a href="https://go.wigolo.app/byteful?ref=readme">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/sponsors/byteful-dark.svg">
<img alt="Byteful" src="assets/sponsors/byteful.svg" height="32">
</picture>
</a>

<sub>**[Byteful](https://go.wigolo.app/byteful?ref=readme)** supplies ethical residential, mobile, ISP, and datacenter proxies, plus scraping and AI automation tools. Use code WIGOLO10: 10% off residential proxies.</sub>

</div>

**wigolo is free for everyone.** If you or your company would like to help keep it maintained, there's room for more sponsors — reach out at **[ktowhid20@gmail.com](mailto:ktowhid20@gmail.com)**, or see [what sponsorship includes](https://wigolo.app/sponsors/) and the terms in [SPONSORS.md](SPONSORS.md). A one-off via [Buy Me a Coffee](https://buymeacoffee.com/knockoutez) is welcome too.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and contribution terms. Add tests for new behavior and run `npm test` and `npm run lint` before opening a pull request.

### Beta & feedback

wigolo is in public beta. [Report a bug](https://github.com/KnockOutEZ/wigolo/issues/new?template=bug_report.yml), [request a feature](https://github.com/KnockOutEZ/wigolo/issues/new?template=feature_request.yml) or [start a discussion](https://github.com/KnockOutEZ/wigolo/discussions).

Report vulnerabilities privately through [SECURITY.md](SECURITY.md).

## License

wigolo is open source under the [GNU AGPL-3.0-only](LICENSE). A [commercial license](LICENSING.md) is available for organizations that need different terms.