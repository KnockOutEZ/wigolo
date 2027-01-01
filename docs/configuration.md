# Configuration

wigolo works with zero configuration. Everything below is optional tuning: search backends, LLM providers for synthesis, fetch behavior, cache lifetimes, and daemon policy.

## Resolution order

Every setting resolves the same way:

```text
environment variable  >  ~/.wigolo/config.json  >  built-in default
```

Env vars win per-field, so you can persist a baseline in `config.json` and override one knob per process. `WIGOLO_CONFIG_PATH` relocates the config file itself.

## The config command

```bash
wigolo config              # interactive settings shell (TUI)
wigolo config --plain      # print current settings and exit
wigolo config --plain --json
wigolo config --set searchBackend=hybrid   # headless single-setting update
wigolo config --storage    # storage usage map
wigolo config --cache-stats
wigolo config --export settings.json       # secrets excluded
wigolo config --import settings.json
wigolo config --cleanup cache              # cache|embeddings|models|browser|searxng
```

`wigolo dashboard` is an alias of `wigolo config`. Secrets (LLM keys, proxy credentials) never go into `config.json` — they live in the OS keychain (see [privacy & security](./privacy-security.md#credentials)).

## Paths and data

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_DATA_DIR` | `~/.wigolo` | Root for the cache database, models, keys, plugins, shell history. |
| `WIGOLO_CONFIG_PATH` | `~/.wigolo/config.json` | Location of the persisted config file. |
| `WIGOLO_PLUGINS_DIR` | `~/.wigolo/plugins` | Where [plugins](./plugins.md) are loaded from. |

## MCP tools

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_TOOLS` | `default` | Tools the MCP server lists. `default` lists `search`, `fetch`, `crawl` and `extract`; `all` lists all ten; a comma-separated list of tool names (e.g. `research,cache`) adds those to the default four. `wigolo mcp --tools <value>` sets it for one server. `wigolo config --set WIGOLO_TOOLS=…` also writes it into the `env` of the wigolo entry in each MCP client config it finds. REST and the CLI always have every tool. |

## Search backend

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_SEARCH` | `core` | Backend selector: `core`, `searxng`, or `hybrid`. |
| `BRAVE_API_KEY` | unset | Enables the optional Brave engines (general + images). |
| `WIGOLO_MARGINALIA_API_KEY` | unset | Your own Marginalia API key, sent instead of the shared `public` key when you select the opt-in `marginalia` engine. |
| `WIGOLO_GITHUB_TOKEN` | unset | Authenticates the GitHub code-search engine (higher rate limit, private-org hydration). |
| `WIGOLO_RSS_FEEDS` | unset | Comma-separated feed URLs mixed into news-category results. |
| `WIGOLO_MULTI_QUERY_MAX` | `10` | Cap on query variants accepted in one array-query search. |
| `WIGOLO_MULTI_QUERY_CONCURRENCY` | `5` | How many variants dispatch in parallel. |

What the backends mean:

- **`core`** (default) — direct search-engine adapters queried in parallel, ranked by reciprocal-rank fusion and lexical matching. No sidecar process, no keys.
- **`searxng`** — the optional/legacy aggregator sidecar only. Higher long-tail recall on some queries, slower cold start; wigolo manages the sidecar process for you.
- **`hybrid`** — runs `core` first and falls back to the aggregator (merging results) only when a quality signal fires; the merged response names the signal in `fallback_signal`.

### Default and opt-in engines

A default `core` search, including its retry rounds when engines fail, uses only the default engines. Opt-in engines run only when you name them in the search tool's `search_engines` parameter.

| Category | Default engines | Opt-in engines |
| --- | --- | --- |
| `general` | `bing`, `duckduckgo`, `wikipedia`, plus `brave` when `BRAVE_API_KEY` is set | `mojeek`, `marginalia`, `mwmbl` |
| `news` | `hn-algolia`, `lobsters`, `bing_news`, `duckduckgo`, plus RSS feeds from `WIGOLO_RSS_FEEDS` | `mojeek` |

Mojeek usually answers keyless callers with a challenge page. Marginalia's shared `public` key is rate-limited for everyone; set `WIGOLO_MARGINALIA_API_KEY` to use your own. mwmbl runs its own open index, separate from the default engines; it often returns only one or two results for narrow technical queries, and each wigolo process spaces its requests to it at least 2 seconds apart. Example: `search_engines: ["bing", "marginalia"]` runs exactly those two.

The legacy sidecar has its own knobs when you opt in: `WIGOLO_SEARXNG_URL` (use an external instance; the legacy `SEARXNG_URL` is still accepted as a fallback), `SEARXNG_MODE` (`native` or `docker`; with `docker` the container starts on demand whenever a docker-compatible CLI is on PATH, even if Python is installed — the only option on Windows), `SEARXNG_PORT` (default `8888`).

Native search engine setup downloads a fixed commit archive and verifies its SHA-256 before saving or extracting the archive or installing dependencies.

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_SEARXNG_REF` | Bundled source commit | Override the source with a full 40-character hexadecimal commit. Requires `WIGOLO_SEARXNG_SHA256` alongside it. Branch names and tags are rejected. |
| `WIGOLO_SEARXNG_SHA256` | Bundled archive digest | Expected 64-character hexadecimal SHA-256 of the downloaded `.tar.gz` bytes. A missing, malformed or mismatched digest stops setup. |

## Fetch and browser engine

| Env var | Default | What it does |
| --- | --- | --- |
| `FETCH_TIMEOUT_MS` | `10000` | Per-request HTTP timeout. |
| `FETCH_MAX_RETRIES` | `2` | HTTP retry budget. |
| `MAX_REDIRECTS` | `5` | Redirect ceiling. |
| `WIGOLO_MAX_RESPONSE_BYTES` | `20971520` (20 MB) | Largest response body the HTTP and TLS fetch tiers will buffer. Bigger responses fail with `response_too_large` instead of exhausting memory. `0` disables the cap. Browser-rendered pages, the Reddit API and escape-hatch fetchers, and redirect-body drains aren't covered by this cap. |
| `MAX_BROWSERS` | `3` | Browser-engine pool size for JS-rendered pages. |
| `WIGOLO_BROWSER_TYPES` | `chromium` | Comma list of browser families to pool. |
| `BROWSER_IDLE_TIMEOUT` | `60000` | Idle ms before a pooled browser is released. |
| `USER_AGENT` | unset | Override the outgoing user agent. |
| `RESPECT_ROBOTS_TXT` | `true` | Honor robots.txt on crawls (on by default; be a good citizen). |
| `CRAWL_CONCURRENCY` | `2` | Parallel fetches per crawl. |
| `CRAWL_DELAY_MS` | `500` | Politeness delay between same-site requests. |
| `WIGOLO_FETCH_ALLOW_PRIVATE` | `false` | Allow fetching private LAN addresses. Local dev servers on this machine already work when requested directly. Metadata addresses stay blocked; watch and webhook targets must be public. |
| `USE_PROXY` / `PROXY_URL` | off | Route fetches through an HTTP(S) proxy. Credentials in the URL are moved to the OS keychain; only the credential-free URL is persisted. |
| `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` / `ALL_PROXY` | unset | Standard proxy variables for search engines and the HTTP fetch tier, used when `USE_PROXY` with `PROXY_URL` is not active. `HTTP(S)_PROXY` with `NO_PROXY` apply per host, the same way Node's own proxy agent reads them; `ALL_PROXY` alone sends every request through the proxy. The browser tier uses only `USE_PROXY` with `PROXY_URL`, and the TLS-impersonation tier connects directly. A search engine request that a proxy applies to goes out as a plain request through the proxy, and its transport is reported as `degraded`. A local SearXNG process inherits these variables but not `PROXY_URL`; the Docker SearXNG container gets neither. Loopback hosts stay direct under `PROXY_URL` and `ALL_PROXY`. A proxied request is not pinned to the address wigolo validated, because the proxy resolves the name; direct requests keep that pin. An invalid proxy URL is logged and ignored. |
| `WIGOLO_TLS_TIER` | `off` | TLS-impersonation fetch tier: `off`, `auto` (only on an anti-bot signal), `on` (try first for cold domains). Improves reliability on sites that reject generic HTTP clients. This setting covers page fetches only: the Bing search engines use the same component whenever it is installed, with one fixed browser identity. |
| `WIGOLO_STEALTH` | `auto` | Browser-tier fingerprint hardening: `off`, `auto` (only on challenge escalations), `on` (every browser fetch). |
| `WIGOLO_TLS_BROWSER` | `chrome_142` | Browser profile the TLS tier presents. Allowlisted to `chrome\|firefox\|safari\|edge\|opera` + version; invalid values fall back safely. |
| `WIGOLO_TLS_SUCCESS_THRESHOLD` | `3` | Successes before a domain is auto-promoted to TLS-first routing. |
| `WIGOLO_TLS_DOMAINS` | unset | Comma list of extra domains that should try the TLS tier first. |
| `WIGOLO_CHALLENGE_COMPLETION_MS` | `15000` | How long the browser tier polls a challenge page before fast-failing with a labeled `blocked_by_challenge` result. |

Reliability framing matters here: these tiers make wigolo read pages the way a real browser does, and it learns per-domain which tier works (inspect with [`wigolo tune`](./cli.md#tune)). When a challenge doesn't clear, the failure is labeled honestly instead of returning junk. Crawling stays polite throughout — robots.txt respected by default, per-domain rate limits, and page budgets sized for research, not bulk harvesting.

For fetching pages behind a login with your own browser session: `WIGOLO_CDP_URL` (attach to a running browser's debug port), `WIGOLO_CHROME_PROFILE_PATH` (use a profile), `WIGOLO_AUTH_STATE_PATH` (a saved storage-state file). Then pass `use_auth: true` on `fetch`/`crawl`. `wigolo auth discover` lists attachable sessions. A storage-state file is loaded into a fresh context for each fetch; a browser attached over CDP is driven through its existing context, which keeps that browser's own cookies.

Local dev servers can be fetched by default when you ask for their URL directly. A page cannot redirect or link to this machine unless the original request also targeted this machine. Private LAN ranges need `WIGOLO_FETCH_ALLOW_PRIVATE=1`. Metadata addresses are always refused. Watch pages, webhook destinations and page images must use public addresses. A non-loopback serve bind refuses loopback addresses on every surface, including MCP, unless `WIGOLO_SERVE_ALLOW_LOCAL_TARGETS=1`.

## On-device models

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_RERANKER` | `onnx` | ML reranker for `search_depth: "deep"` searches and other tools that use it: `onnx` (local model), `remote` (self-hosted endpoint), `none` (disabled), or reserved `custom`. |
| `WIGOLO_RERANKER_MODEL` | `bge-reranker-v2-m3` | Model name sent to the remote endpoint; the local model runs on device. |
| `WIGOLO_RERANK_API_BASE` | unset | Remote service base URL; Wigolo sends `POST <base>/rerank`. Required for `remote`. |
| `WIGOLO_RERANK_API_KEY` | unset | Optional Bearer token for the remote endpoint. Requires HTTPS unless the endpoint is on loopback (`localhost`, `127.x`, `[::1]`). Read from env or keychain; never persisted in `config.json`. |
| `WIGOLO_RERANKER_REQUEST_TIMEOUT_MS` | `30000` | Remote request timeout in milliseconds. |
| `WIGOLO_EMBEDDING_MODEL` | `BAAI/bge-small-en-v1.5` | Embedding model for the semantic cache index and `find_similar`. Also the model name sent to a remote endpoint. |
| `WIGOLO_EMBEDDING_API_BASE` | unset | OpenAI-compatible base URL. Wigolo sends `POST <base>/embeddings`. When unset, the bundled embedding model runs in-process. |
| `WIGOLO_EMBEDDING_API_KEY` | unset | Optional Bearer token for the remote endpoint. Requires HTTPS unless the endpoint is on loopback (`localhost`, `127.x`, `[::1]`). Read from env or keychain. Never persisted in `config.json`. |
| `WIGOLO_EMBEDDING_REQUEST_TIMEOUT_MS` | `30000` | Remote embedding request timeout in milliseconds. A bad value falls back to the default. |
| `WIGOLO_RELEVANCE_THRESHOLD` | `0` | Drop search results below this reranker score (0 = keep all). |

Selecting a backend does not enable the ML reranker at default search depth. A deep search downloads the local model on first use unless setup or warmup already cached it. To use a remote endpoint instead, set the following variables.

```bash
export WIGOLO_RERANKER=remote
export WIGOLO_RERANK_API_BASE=http://127.0.0.1:8082/v1
export WIGOLO_RERANKER_MODEL=bge-reranker-v2-m3
# WIGOLO_RERANK_API_KEY works over plain HTTP only on loopback; use HTTPS for any other host.
```

Wigolo sends `{ "model": "...", "query": "...", "documents": ["..."], "top_n": 2 }` to `/rerank`. The response must contain `results` with at least `top_n` entries shaped `{ "index": 0, "relevance_score": 0.9 }` (or `score`); if the service scores every document, Wigolo keeps the best `top_n`. Indexes refer to the original document order. This is a Cohere-style contract; OpenAI does not define a universal rerank API. Queries and candidate text are sent to the configured endpoint. Remote mode does not download the local model. `warmup` and `doctor` check configuration without contacting the endpoint; the first rerank request verifies service availability. Search falls back to its existing ordering if the endpoint fails.

## Remote embeddings

To use a local or self-hosted embedding service, set `WIGOLO_EMBEDDING_API_BASE` to an OpenAI-compatible base URL. Wigolo sends `{ "model": "...", "input": ["..."] }` to `/embeddings`. The response must hold one vector per input in `data[].embedding`.

Each vector must have 384 values. The vector index uses that size. Wigolo rejects a wrong-size vector with a clear error. Remote mode does not download the bundled embedding model.

Wigolo trims input to `WIGOLO_EMBEDDING_MAX_TEXT_LENGTH` before the send. The default is 8000 characters. Set the server-side limit above that value if the server also truncates. A server that rejects over-length input now receives trimmed text instead.

```bash
export WIGOLO_EMBEDDING_API_BASE=http://127.0.0.1:8080/v1
export WIGOLO_EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
# WIGOLO_EMBEDDING_API_KEY works over plain HTTP only on loopback; use HTTPS for any other host.
```

`warmup` sends one short probe request. Cache writes and `find_similar` use the remote endpoint from then on.

### Changing the endpoint or the model

The vector store tags each row with a model id. That id combines the model name with the endpoint host and path. `find_similar` scores only rows that carry the active model id.

A change to `WIGOLO_EMBEDDING_API_BASE` or `WIGOLO_EMBEDDING_MODEL` therefore hides every row from the old provider. `wigolo backfill` selects only URLs with no vector row, so it does not repair them. The CLI has no command that re-embeds one URL. Use the MCP `fetch` tool with `force_refresh: true` instead. A plain fetch returns from cache before the embed step runs.

The model id does not change when the weights behind the same endpoint and model name change. Rows from the old weights stay in the index. To re-embed them, call the MCP `fetch` tool with `force_refresh: true` for each URL. To drop every vector, run `wigolo config --cleanup cache`. That command also deletes the cached pages.

## LLM providers (optional)

Core tools never need an LLM. Configuring one adds answer synthesis (`format: "answer"` on search), essay-grade research briefs, and a structured-extraction fallback.

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_LLM_PROVIDER` | unset | `anthropic`, `openai`, `gemini`, `groq`, or `ollama` (any local OpenAI-compatible server). |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` / `GROQ_API_KEY` | unset | Per-provider keys, read from env. |
| `WIGOLO_LLM_API_KEY` | unset | Generic key slot (used by `init --provider=...`; stored in the OS keychain, never passed as a flag). |
| `WIGOLO_LLM_MODEL` | provider default | Override the model name. |
| `WIGOLO_LLM_BASE_URL` | `http://localhost:11434` | Custom base URL for the `ollama` provider — point it at any keyless OpenAI-compatible server (Ollama, vLLM, LM Studio). |
| `OPENAI_BASE_URL` | OpenAI | With `WIGOLO_LLM_PROVIDER=openai`, send requests to another OpenAI-compatible service that takes an API key. |
| `WIGOLO_LLM_CACHE_TTL_DAYS` | `7` | Cache lifetime for LLM outputs. |
| `WIGOLO_LLM_MAX_CALLS_PER_REQUEST` | `1` | Hard cap on LLM calls per tool request. |
| `WIGOLO_LLM_MAX_TOKENS` | `3000` research, `2000` agent, `1500` search answers | Most tokens the model may use to write an answer. One value for all three. Raise it for a thinking model, which can use up the default before it starts the answer. |
| `WIGOLO_LLM_TIMEOUT_MS` | `60000`, or `30000` for schema extraction with the local tier | Time limit for a model request, in milliseconds. Raise it for a slow local model. Schema extraction with a cloud provider has no limit from wigolo until you set this. Gemini requests, and cloud schema extraction, stop at 5 minutes even with a higher value. |

Both can also go in `config.json` under `settings`, as `llmMaxTokens` and `llmTimeoutMs`. They do not apply when your MCP client's own model writes the answer. Your MCP client has its own time limit for a tool call, so raise that too if a slow model needs longer.

### Using an OpenAI-compatible provider

Any service that speaks the OpenAI API works through the `openai` provider: set its base URL, its key, and one of its model names.

```bash
export WIGOLO_LLM_PROVIDER=openai
export OPENAI_BASE_URL=https://api.example.com/v1   # the service's OpenAI-compatible endpoint
export OPENAI_API_KEY=sk-...                        # your key for that service
export WIGOLO_LLM_MODEL=model-name                  # one of its model ids
```

### Keyless local ladder

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_LOCAL_LLM` | `off` | `off` (never probe), `auto` (probe the default local endpoint and use it when reachable), or an explicit `http(s)://` endpoint to probe. |
| `WIGOLO_LOCAL_LLM_MODEL` | auto-pick | Preferred model name for the local tier. |

With `WIGOLO_LOCAL_LLM=auto` and a local model server running, you get synthesis with zero API keys and zero cloud round-trips.

## Cache lifetimes

| Env var | Default | What it does |
| --- | --- | --- |
| `CACHE_TTL_SEARCH` | `86400` (1 day) | Seconds a cached search result is served without re-querying. |
| `CACHE_TTL_CONTENT` | `604800` (7 days) | Seconds a cached page is served without refetching. |

Per-call `force_refresh: true` skips both and goes to the network. `wigolo cache clear` and `wigolo config --cleanup cache` manage the store; see [tools → cache](./tools.md#cache).

## Serve / daemon

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_DAEMON_PORT` | `3333` | Default port for `wigolo serve`. |
| `WIGOLO_DAEMON_HOST` | `127.0.0.1` | Default bind host. |
| `WIGOLO_API_TOKEN` | unset | Bearer token required on the REST + MCP surface. **Required** for non-loopback binds. |
| `WIGOLO_API_TOKEN_FILE` | unset | Read the token from a file (Docker/systemd secret pattern). |
| `WIGOLO_SERVE_ALLOW_UNAUTHENTICATED` | unset | `1` opts into open remote access (same as `--allow-unauthenticated`). |
| `WIGOLO_SERVE_ALLOWED_ORIGINS` | unset | Comma-separated exact origins (no wildcards) allowed on the MCP transport (`/mcp`, `/sse`, `/messages`). For clients that send an `Origin` header without a CORS preflight (server-side clients, Electron main processes, proxies); browser pages are not supported, as the daemon sends no CORS headers. Honoured only when an API token is set (`WIGOLO_API_TOKEN` or `WIGOLO_API_TOKEN_FILE`), and the bearer token is still required. Admin routes refuse any `Origin` regardless. |
| `WIGOLO_SERVE_ALLOW_LOCAL_TARGETS` | unset | `1` lets a daemon on a non-loopback bind fetch loopback addresses. Otherwise they are blocked on every surface, including MCP, redirects and background jobs. |
| `WIGOLO_SERVE_MAX_BODY_BYTES` | `1 MiB` (5 MiB for diff/extract) | Request-body cap. |
| `WIGOLO_SERVE_MAX_CONCURRENCY` | `16` | In-flight request cap on `/v1`. |
| `WIGOLO_SERVE_TIMEOUT_SCALE` | `1` | Multiplier on per-route response deadlines. |
| `WIGOLO_SERVE_REQUEST_TIMEOUT_MS` | `120000` | Whole-request timeout (slow-client guard). |
| `WIGOLO_SERVE_HEADERS_TIMEOUT_MS` | `60000` | Header-receipt timeout. |

Full endpoint + auth semantics — including the opt-in [compat shim](./rest-api.md#compat-shim) — in [REST API](./rest-api.md) and [self-hosting](./self-hosting.md).

## Telemetry

Off by default, and stays off unless you opt in.

| Env var | Default | What it does |
| --- | --- | --- |
| `WIGOLO_TELEMETRY` | unset | `1` enables event logging to a local file: `~/.wigolo/telemetry/events-YYYYMMDD.ndjson`. Nothing is transmitted. |
| `WIGOLO_TELEMETRY_ENDPOINT` | unset | Only if you set this does wigolo additionally POST events to that URL (yours). |

## Logging

| Env var | Default | What it does |
| --- | --- | --- |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |
| `LOG_FORMAT` | `json` | `json` or `text`. |

All logs go to **stderr** — stdout is reserved for MCP protocol traffic and `--json` tool output, so logs never corrupt either.

[← Docs index](./README.md) · [Next: Tools](./tools.md)
