# Changelog

## Unreleased

### ⚠️ Breaking
- **The MCP server lists four tools by default: `search`, `fetch`, `crawl` and `extract`.** `cache`, `find_similar`, `research`, `agent`, `diff` and `watch` are off on MCP unless you turn them on, and a call to one of them returns an error that names the setting. To turn them back on, set `WIGOLO_TOOLS=all` in the MCP client's server entry, run `wigolo config --set WIGOLO_TOOLS=all`, or start the server with `wigolo mcp --tools all`; a comma-separated list such as `WIGOLO_TOOLS=research,cache` adds only those tools. Restart the MCP client afterwards. The CLI, the REST API and the SDKs keep all ten tools. Tool descriptions and the session instructions are shorter, and the MCP tool list leaves out a few tuning parameters, which the tools still accept. The default tool list is now just under 7 KB, against about 35 KB before. (#1037, #1038)

### Added
- **`WIGOLO_LLM_MAX_TOKENS` and `WIGOLO_LLM_TIMEOUT_MS` set how many tokens and how long a model gets for an answer.** Thinking models and slow local models could reach the fixed limits before they finished, and you got the fallback instead. The defaults are unchanged. (#1067)

### Changed
- **The agent skills are written for the `wigolo` command line.** Each skill shows the CLI command (`wigolo search …`, `wigolo cache search …`, `wigolo research …`) with its real flags, and names the MCP tool as the alternative where the server lists it by default, so a skill no longer points an agent at an MCP tool that is off. The Windsurf rules digest follows the same wording. A test runs every `wigolo` example in the skills through the CLI and fails on a command, flag or value the CLI does not accept. (#1042)
- **The rules `wigolo init` adds for your agents match the four default MCP tools.** They told agents to call `cache` first and listed six tools that are now off. They show the terminal commands for those instead. Run `wigolo init --agents=<your agents>` again to update rules from an earlier version. (#1042)
- **Installed skills follow the wigolo version that runs.** When a newer wigolo starts (the MCP server or any command), it updates the skills an earlier version installed. Files you edited, and packs you deleted, are left alone, and an older wigolo never replaces newer skills. `wigolo skills list` shows what was left. (#1042)

### Fixed
- **`wigolo diff <url>` compares the live page with the copy cached before.** It compared the page with itself, so it never reported a change. It also compares whole pages now, and says so when there is no cached copy or the site answers with a block page. (#1042)
- **`wigolo cache … --check-changes` re-fetches the cached pages.** On the CLI and in the shell, every page reported that it could not be re-fetched. (#1042)
- **The settings screen and `wigolo config` name the variables wigolo reads, and show the real defaults.** Five names had no effect as environment variables, including in the settings written to your agents: use `CACHE_TTL_SEARCH`, `CACHE_TTL_CONTENT`, `MAX_BROWSERS`, `BROWSER_IDLE_TIMEOUT` and `LOG_LEVEL`. `wigolo config --set` takes these names now, not the old ones with the `WIGOLO_` prefix; names such as `maxBrowsers` still work. The defaults shown for both cache lifetimes, the browser idle timeout and the daemon port were wrong. Values you already saved are kept.
- **`find_similar` with `include_domains` or `exclude_domains` finds semantic matches that rank behind closer pages on other sites.** It used to filter only the 20 nearest pages, so a small site in a large cache could return nothing.
- **`find_similar` uses pages stored before a restart for semantic matching.** After a restart it reported an empty index and returned keyword matches only, until another page was embedded.
- Starting several wigolo processes at once on a new or just-upgraded database no longer makes some of them fail with `database is locked` or carry on with part of the database missing.
- A watch check stays on public addresses through every redirect, also when `WIGOLO_FETCH_ALLOW_PRIVATE=1`.
- `*.localhost` addresses work on machines whose resolver does not know them.
- A name lookup that hangs no longer holds a fetch past its deadline.
- `agent` reads a local page you name, whichever way its URL is spelled, IPv6 addresses included.
- `wigolo plugin add` accepts repository URLs with an IPv6 host, and `wigolo plugin remove` removes plugins whose name starts with a dot.
- Text from pages keeps its join characters in prompts, so Persian and Indic words and combined emoji arrive intact.

## v0.4.1 — 2026-12-31

A maintenance release. Every feature that opens a connection now follows one set of address rules, on the first request and on every redirect. Upgrade as soon as you can, above all if you run `wigolo serve` for other machines.

### Changed
- **A page, redirect, sitemap or search result can no longer lead wigolo to an address on your own machine.** Ask for a local address directly and it still works, so local dev servers are unaffected. Private network addresses still need `WIGOLO_FETCH_ALLOW_PRIVATE=1`. Cloud metadata addresses are always refused.
- Without an outbound proxy, a host name that does not resolve is refused before any connection. With one, the proxy resolves the name. A name that resolves to both this machine and another address is refused too.
- Browser pages connect through a filter that wigolo runs on your machine. It uses your configured proxy, and now `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` as well. If your browser relied on a proxy set only in the operating system's settings, set `PROXY_URL` with `USE_PROXY=1` instead.
- In the WebKit engine, public pages run without WebSockets and workers. Pages from your own machine keep them.
- With a browser you attach through a CDP URL, page requests are checked in the page and pop-ups are not opened. This does not cover everything such a browser can do: WebSockets, service workers and early redirects inside a frame from another site are not checked. Attach only a browser you use for sites you trust.
- `wigolo serve` on a non-loopback address refuses loopback addresses (`localhost`, `127.0.0.1`, `::1`) on every surface: REST, MCP, redirects and background jobs. `WIGOLO_SERVE_ALLOW_LOCAL_TARGETS=1` allows them again.
- Watch webhooks and brand images must use public addresses.
- `cache` with `check_changes` re-reads a page on this machine only when its URL says so (`localhost`, `127.0.0.1`), not through a custom local name such as `myapp.test`.
- `wigolo plugin add` accepts HTTPS and SSH repository URLs only.
- The optional legacy search backend is downloaded at a pinned version and checked against a checksum.
- Text from web pages is fenced more strictly in prompts for `research`, `agent` and answers, and a page cannot add its own numbered citations.
- MCP requests over HTTP are limited to 5 MB, and a list in a tool call to 10,000 items.

### Dependencies
- Updated the MCP SDK to 1.32, undici to 7.30 and linkedom to 0.18.15.

## v0.4.0 — 2026-12-14

Search that works. A default search ranks results without a model, opens no result pages unless asked (`read: N`, at most three) and returns five results. It refuses more off-topic result sets: a set matched on one query word no longer passes, the check also runs on the ranked results a search returns, and pages found only through an automatic rewrite, or that only repeat the query, no longer carry a set. Bing and DuckDuckGo are each sent requests as one fixed browser, engine rests survive restarts, requests to an engine are paced, and a search shares one engine deadline and returns once two independent engines agree. When no direct engine gives a usable answer, Bing is searched once through an installed Edge or Chrome. An optional `objective` orders the results. The server stops cleanly on SIGINT and SIGTERM, and `wigolo doctor` exits 1 when a check fails.

### Measurements

Measured with the repository's referee (`benchmarks/referee`) against 0.3.5, on GitHub-hosted macOS, Ubuntu and Windows runners and on one Apple-silicon Mac. Live engines answer differently from hour to hour, so CI figures are the range over three runs of this release. search-qa is 100 factual questions; a question counts as found only when the exact answer is in a top-five snippet.

| | Found (of 100) | No results | Median search time | p95 search time |
| --- | --- | --- | --- | --- |
| macOS CI, 0.4.0 | 58–62 | 7–15 | 1.2–1.4 s | 3.5–7.3 s |
| macOS CI, 0.3.5 | 4 | | 7.3 s | 8.8 s |
| Ubuntu CI, 0.4.0 | 44–61 | 8–30 | 1.3 s | 4.6–6.0 s |
| Ubuntu CI, 0.3.5 | 15 | | 6.3 s | 7.9 s |
| Windows CI, 0.4.0 | 55–61 | 8–11 | 1.3–2.9 s | 4.1–9.5 s |
| Windows CI, 0.3.5 | 2 | | 6.9 s | 8.9 s |
| Mac, 0.4.0 | 58 | 9 | 5.0 s | 6.7 s |
| Mac, 0.3.5, same hour | 4 | 72 | 3.5 s | 7.0 s |

- **The target of 85 found is not met.** 0.4.0 finds 44 to 62 answers, against 2 to 15 for 0.3.5.
- **DuckDuckGo refused nearly every search in every run.** Bing then decides most results. When Bing also refuses, the browser search is what answers.
- **The Mac run was on a network where DuckDuckGo timed out on every search.** Each search waited for that timeout and then ran the browser search, so the median is 5 s there. In an earlier, less-blocked run on the same Mac, 0.4.0 found 63 with a median of 1.3 s and a p95 of 3.1 s; 0.3.5 found 8 at 3.5 s and 7.2 s.
- **The Ubuntu runners cannot start Edge**, because the runner's sandbox settings block the browser's own sandbox. The browser search never answers there, which is why Ubuntu has the most searches with no results. wigolo does not turn the browser sandbox off to get around this.
- **The Windows p95 of 9.5 s comes from the run where Bing refused most often.** In that run the browser search ran on about half of the questions. Each referee question starts a new process, so every browser search there started Edge from cold, which took 11 to 15 s on the runner.
- **Off-topic sets:** on 37 developer queries, 0.4.0 returned no off-topic set on any platform. The on-topic count was 37 on macOS CI, 36 on Windows and the Mac, and 31 on Ubuntu (the other six returned nothing). 0.3.5 on the Mac returned 5 off-topic sets, 4 on-topic and 26 with no results.
- **Pass and fail counts are not comparable with 0.3.5.** The referee's off-topic check is stricter now, and a refused set counts as a failure.
- **Response size:** the median search response is about 6 KB, against 20 to 23 KB for 0.3.5, since pages are not read by default.
- **Failed search calls:** 8 to 13 of 100 on CI and 10 on the Mac, against 5 to 86 on CI and 70 on the Mac for 0.3.5.

### ⚠️ Breaking
- **Search now uses the ML reranker only at `search_depth: "deep"`.** Default searches never download the reranker model, and load it from disk only in the single-engine case described under Fixed. To keep reranking without reading pages, set `search_depth: "deep"` and `read: 0`. The response reports `ranking_path` as `standard`, `ml` or `cache`. (#801, #802)
- **Search no longer reads result pages by default.** A search returns title, URL and snippet for each result and starts no browser. Before, every search opened the result pages and returned evidence excerpts from up to 50,000 characters of their text. Set `read: N` (1 to 3) to read the top N result pages and get `evidence[]` and `citations[]` from them. A `format: "answer"` or `"stream_answer"` search still reads the pages, since the answer is written from them, and so do `include_full_markdown: true` (it asks for the page bodies) and `search_depth: "deep"`; set `read: 0` to turn any of these off. A cache-only `ultra-fast` search that asks for page text, where the cached results hold none, returns those results with a `notice` that page text was not cached. The same default applies on the legacy search backend. On the CLI, `--no-content` is now the default. (#803)
- **Search reads at most three result pages, chosen with `read`.** Set `read: N` (0 to 3) to read the top N result pages and get `evidence[]` and `citations[]` from their text; a value above 3 is refused. Page reading stops at the search deadline, including a slow browser start: the pages read by then keep their text, and each of the top N pages not read, or failed, carries `fetch_failed`; a failed page is not replaced by a lower result. `read` also caps the pages an answer format, `include_full_markdown: true` or `search_depth: "deep"` reads, and `read: 0` turns them off. `include_content` is deprecated and is removed in the next release: `true` now reads three pages (before, every result page, up to 20) and `false` works as `read: 0`; either one adds a `notice` to the response saying so. On the MCP server, `read: null` is the same as leaving it out; the REST API still refuses it, since its schema types `read` as a number. The legacy search backend, the CLI (`--read 2`; `--no-content` is `read: 0`) and the SDKs take `read` too. `find_similar` seeds its cache from three pages. (#814)
- **The LangChain, LlamaIndex, CrewAI and Vercel AI SDK packages take `read` in place of `include_content`.** Each search tool, retriever and reader sends `read` (0 to 3, default 3; 0 returns snippets only) and never sends `include_content`. Passing `include_content` to the LangChain retriever or search tool, the LlamaIndex reader or the CrewAI `run_search` now raises an error that names `read`. The CrewAI package needs the wigolo Python SDK 0.4.0 or later. (#833, #859)
- **A search returns five results unless `max_results` says otherwise.** The docs and tool description already said five; the default backend returned every result that passed ranking, up to ten. Set `max_results` (up to 20) for more. (#803)

### Changed
- DuckDuckGo searches are sent the way its no-script search form sends them: one browser connection kept for the whole process, a visit to the form page, then the query as a form post. A challenge from DuckDuckGo is no longer retried at once with another browser name; the engine rests for ten minutes, across restarts, and search goes on with the other engines. Without the optional browser connection module the same form goes out as a plain request, and `engine_telemetry` reports the engine's transport as degraded. (#796)
- Bing searches are sent as one browser: one session with a fixed browser identity, warmed by one visit to Bing's home page, kept in memory only for up to 30 minutes and shared by every Bing search in the process. No browser name is rotated on a retry. Requests ask for English results and send a country code only for a country other than the US. Bing News has its own session with the same identity. Without the optional TLS-impersonation component, or when a configured proxy applies to the request, Bing requests go out as plain requests and `engine_telemetry` marks the engine's transport `degraded`. The component is pinned to the exact version that was tested. (#795)
- Mojeek requests use one fixed browser identity, and DuckDuckGo image search names no browser; no search engine rotates browser names any more. A Mojeek challenge page now rests the engine instead of being retried. (#811)
- At server start, the Bing and DuckDuckGo sessions are created and warmed, so the first search reuses them. Before, start-up sent plain requests to those engines that no search used. (#856)
- Engine rests are kept on disk and shared by every wigolo process (MCP server, daemon and CLI), so a restart no longer clears them. A challenge rests the engine for ten minutes; three failures in a row start a back-off of 1, 2, 4 and up to 30 minutes; a `Retry-After` from the engine sets the rest exactly, up to one day. A 429 without `Retry-After` now follows the back-off instead of a flat 5-second cooldown. A resting engine shows in `engine_telemetry` as `skipped`, with `reason` (`challenge`, `rate-limit`, `timeout` or `error`) and `cooldown_remaining_ms`. `wigolo doctor` lists resting engines and fails its `breakers` check while one rests; `doctor --fix` and `POST /admin/reset-breakers` clear the rests for every process. (#797, #812)
- Requests to one engine are spaced at least 250 ms apart in each process, plus up to 500 ms of random jitter, across a search's queries, back-to-back searches and retries, and requests to mwmbl at least 2 seconds apart. A request whose turn would come too late for the search's deadline is not sent and shows in `engine_telemetry` as `skipped` with `reason: "paced"`. (#819)
- A search stops waiting for engines once engines from two independent index families have returned on-topic sets with enough results, after a 300 ms grace for late answers. An engine it stopped waiting for shows in `engine_telemetry` as `skipped` with `reason: "not_needed"` and does not count as failed. All of a search's queries, its rewrite and its fallbacks share one 7-second engine deadline; before, waits stacked, and a site-scoped search with hung engines could take 14 seconds. (#798)
- The extra engines a search may need start inside the first dispatch, under its deadline, when the first engines are slow or failing: the broad search for a site-scoped query that came up short, and the general pool for a topic search that found only one or two results. Before, each ran as a separate wave after the first one ended. (#799, #818, #892)
- A single-query search sends the query and at most one automatic rewrite, side by side under the same deadline. The second full search that ran when the first found three results or fewer is removed, with its synonym expansions. (#813)
- The off-topic check is stricter. An engine's set of three or more results passes only when at least two of its top three results each carry half of the query's words (rounded down, at least one and at most two) in the title or URL; before, one query word in any of the top three was enough. A query word also matches common forms of it, so `migration` matches "Migrate". (#788)
- `wigolo doctor` exits 1 whenever any check fails. A browser not installed yet, an embeddings model not cached yet and a stale search engine lock are now warnings, which give `ok_with_warnings` and exit 0. `--fix` also repairs fixable warnings, and a repair that fails makes the run `degraded`. (#751)
- The installed-Chrome fetch path always starts Chrome headless, on a fresh temporary profile, and never opens a window, whatever the display or headful settings. It still runs only when the browser channel is `chrome` or `auto`. (#837)
- The search tool description and docs say when context ranking loads the embedding model: when `agent_context.text` or `agent_context.intent` is set on a fresh `balanced` or `deep` search. `fast` and cache-only searches skip it. (#976, #987)

### Added
- Search takes an optional `objective`: one sentence saying what you need. It reorders the results that `max_results` keeps by keyword order; the engines receive only the keywords, the same results come back, searches with and without it share cached results, and no model is loaded. With `read: N`, the N pages read are the top N after reordering: a page already read keeps its text, the others are read, and results outside the top N carry no page text in that reply. (#804, #980)
- When no direct engine gives a usable answer, search tries Bing once through an installed Edge or Chrome, started headless. No browser is downloaded for this. An answer from Wikipedia alone, an empty answer from a web engine, or an answer that missed the search's engine deadline does not count as usable, so a search that finds nothing anywhere makes one browser search before it returns nothing; an engine that was only paced out still counts as busy, not failed. The browser's results must number at least three and pass the off-topic check against the caller's query, and a set made only from them is not cached. They show in `engine_telemetry` as `bing_browser`, and `engine_warnings` say why the browser search failed: no installed browser, a start, connection or timeout failure, or a verification check from Bing. When direct Bing refused and the browser found too few relevant results, both reasons are given once. (#806, #795, #939, #940, #941, #942, #943, #954, #1027)
- mwmbl, an opt-in search engine with its own open index, separate from the default engines. It runs only when named in `search_engines`. (#800)

### Removed
- The `WIGOLO_BROWSER_WINDOWLESS` setting: the installed-Chrome fetch path is always headless. That path also no longer reads `WIGOLO_CHROME_PATH` or `CHROME_PATH`, and no longer tries Chrome Beta or Chromium. (#837)
- The engine wave that asked resting engines again after the first wave, and its `degraded_recovery` pool reason. (#799)

### Fixed
- A search that is classed as news or code, finds nothing there and falls back to the general engines no longer waits the full engine deadline a second time for an engine that already missed it. That engine gets 1.2 seconds on the fallback instead of 3.5, so the browser search, when needed, starts about 2.3 seconds sooner. (#1028)
- An installed browser that fails to start for the browser search is not tried again for 30 minutes, by any wigolo process on the machine. A crash during start rests it at once, and a browser that does not open its debugging port in time rests after the second time in a row. Searches then go straight to the other installed browser, or fail at once with the reason instead of waiting about 15 seconds. `wigolo doctor` lists a resting browser as a warning, and `--fix` clears it. The record keeps only the browser name, exit code, signal or error code, never a path. (#1025)
- When only one search engine answers a default (`balanced`) search, store pages that only share generic words with the question no longer take result slots from the page about the subject. If the ML reranker's model is already fully on disk, search asks it to score that pool once (at most 20 pages) and removes pages it scores as unrelated, but only pages that look like a store: a product, cart or store-search address, a store or listing site, or selling wording such as "add to cart". Forum, question-and-answer, news, review, guide and documentation pages are never removed, nor pages on a site named after a query word. The check does not run when more than one engine answered, for searches that ask for listings (jobs, homes, rentals, flights, hotels, tickets, deals), for error-code, non-English or multi-query searches, or after the model failed to load. The model is never downloaded for this. (#962, #966)
- Search refuses an off-topic set judged on the results it returns. After ranking, the score floor and `max_results`, the returned results are checked again on their title, URL and snippet; a set that fails returns no results, with `status: "failed"` and `reason: "off_query"`, and is not cached. Exact-phrase searches, cache hits and lists shorter than three are exempt, and on the hybrid backend this check does not judge fallback results. (#908)
- In a fresh search on the default backend, a page that only an automatic rewrite found is kept only when it matches one of the caller's own queries, and such pages can no longer make a refused set pass. A cache hit can still include them. (#946, #948, #949, #950)
- A search or tag page whose snippet only repeats the query, or a snippet repeated on another of the top three URLs, no longer makes an unrelated set pass the off-topic check. (#947)
- For a query written entirely in Latin script, a fresh search hides results that only Bing returned when most letters of their title and snippet are in another script. Evidence, citations and answers refer only to the results left, and a search whose results are all hidden reports `empty` with `no_results`. A cached response comes back as stored; set `force_refresh: true` to search again. (#810, #933, #934, #935, #936, #937)
- When Bing's answer is dropped as off-topic, the Bing session that gave it is discarded and the next Bing request starts a new one. The query is not retried in that search, and a search, its hybrid fallback included, renews at most once. (#809, #919, #928)
- `engine_telemetry` reports the transport each Bing request used: a plain answer still being read while another search finished on a session stays marked `degraded`. (#925)
- A search engine response larger than 5 MiB once decoded is refused and counts as that engine failing, so a compressed response can no longer grow without limit in memory. (#866, #868)
- Fetch no longer runs out of memory choosing the evidence excerpt of a very long page, such as a large API reference: the ML reranker scores passages in batches of eight. Before, a page with about a thousand passages could take several GB and be killed. (#829)
- Choosing evidence on a long page is faster: a page with more than 64 passages has them narrowed to the 64 best keyword matches before the ML reranker ranks them. (#875)
- With the installed Chrome as the browser channel, a page that still shows a bot check after Chrome's attempt is read once more on the bundled browser engine when it is installed; without it, the fetch returns `blocked_by_challenge`. Before, the installed Chrome was run a second time. (#838)
- A repeat `read: N` search is served from the cache when one of its read pages loaded with no text. Before, it searched again every time. (#842)
- The MCP server and `wigolo serve` no longer abort (SIGABRT on macOS) when stopped with SIGINT or SIGTERM after a model was loaded. They finish their shutdown and exit 0, forced after 10 seconds. (#880)
- On shutdown, the server refuses new tool calls (over MCP an error saying the server is shutting down, over REST `503 shutting_down`), cancels fetches and browser loads in flight, and starts no browser. Before, a call in flight kept running while the database closed under it, and a browser load could hold the stop until it aborted. (#883)
- A server stop no longer waits up to 10 seconds for start-up engine connections to a slow host. (#888)
- A search that reads pages is no longer answered from a cached result stored by a call with different page-text limits. `max_content_chars`, `content_max_chars` and `max_total_chars` shape the stored page text, but the cache did not tell them apart: a call with `max_content_chars` could get whole pages written by an earlier call without it, and a call without it could get pages cut for another caller. They are now part of the search cache key on the default backend. (#890)
- The LangChain retriever and the LlamaIndex search reader now put the page text of each page wigolo read into its Document; the other Documents keep the result snippet. Before, every Document held the snippet, even for pages wigolo had read. Each read page gives up to 30,000 characters at `read: 1`, 24,975 at `read: 2` and 16,641 at `read: 3`, cut on a paragraph where it can and ended with a truncation marker, so the read pages all fit wigolo's 50,000-character page-text budget (#890). Document metadata says which Documents hold page text: `content` is `"page"` or `"snippet"`, and wigolo's `fetch_failed`, `content_from_snippet` and `content_truncated` flags come through, so a read that timed out and fell back to the snippet is no longer taken for page text. `read: 0` still returns snippets only and reads no pages. The two packages also read replies larger than 64 KiB: before, a search whose page text passed that size returned no Documents. (#858)
- A fetch whose bot-protection challenge was reported as passed but landed on a block page ("Request Blocked", "Sorry, you have been blocked") now returns `blocked_by_challenge` instead of the block page as page text. Before, a block page with no challenge marker and more than a few hundred characters of text read as a pass. A page counts as a block page only when its own headline is block wording and it carries a Ray ID, a reference ID or a "blocked by mistake" line, so a short article or help page about blocking stays page text. (#853)
- The block-page check after a challenge pass has three fewer misreads. A quotation inside a quotation is dropped whole, so a quoted "Request blocked" after the inner quotation is no longer read as the page's headline. A headline split by a line break ("Request<br>Blocked") is now caught. A Ray ID or reference ID counts only as an ID value shown on the page ("Ray ID: 8f9e7d6c"), so a short help article or forum thread headed with block wording that only mentions a Ray ID stays page text. (#882)
- On the hybrid backend, when the fallback search runs, `read: N` now returns page text for at most N results: the first N merged results that were read. A result that both backends return can rank near the top though neither read its page; it carries no page text, and the reads below it are kept. Before, each backend kept text for its own top N, so the reply could carry text for up to 2N results. With an `objective`, the pages read are the top N after reordering (see Added). (#840)
- A result page that search reads and finds blocked by a bot check now carries `fetch_failed: "blocked_by_challenge"` (or the other fetch error) instead of empty page text, also when the search is served from the cache. A page that loaded with no text to extract still comes back as read, with empty text. (#845)
- A result page that search could not read because the browser engine was missing or not ready is no longer served from the cache as a finished read. The next search reads the page again, so it gets the text once the browser engine is installed. A page that failed on its own, for example behind a bot check, is still served from the cache. (#852)
- A browser engine that is installed but will not start (missing system libraries, a damaged or blocked binary) now gives `fetch_failed: "browser_engine_unavailable"`, and the next search reads the page again; before, the raw start error was cached as a finished read for a day. A fetch reports the same code. A failed start also no longer holds a browser slot: before, once a few starts had failed, every later browser fetch waited for a slot that never came free, even after the engine was fixed. (#879)
- On the legacy search backend, a cached result set now answers only a search that would have built the same set. A `mode: "cache"` search, which asks one engine, and a search limited by `search_engines` no longer answer a broader search; a list of queries no longer shares an entry with the same queries joined by ` | ` in one string; and a set built while an engine failed is not cached, so the next search tries that engine again and reports the failure if it recurs. Entries cached by earlier releases are not read and expire with their cache lifetime. (#832)
- A browser wigolo starts no longer outlives wigolo. If wigolo is killed or crashes, a small guard process it started ends that browser, helper processes included, and removes its temporary profile. Temporary browser profiles left by an earlier crash are removed the next time wigolo starts, once no process runs under the crashed wigolo's process id; a profile whose wigolo is still running is kept. Profile copies from the sign-in import path, and profiles from earlier releases, which carry no owner, are removed once they are an hour old. (#836)

## v0.3.6 — 2026-12-04

A patch on 0.3.5 with two fixes, released from the `release/0.3.x` branch. The changes under Unreleased above are not in it.

### Fixed
- On the browser path, a product page whose structured summary was short is no longer marked as full content with the page body dropped: the body is kept after the summary. (#825)
- The server no longer exits during a search when a peer closes a connection while a response body is paused, seen on Windows. Response bodies keep flowing until they are read or discarded. (#826)

## v0.3.5 — 2026-11-30

Search says when it failed: responses carry `status` and `reason`, a failed search is an error on the CLI, REST, MCP and the SDKs, and `wigolo warmup` exits 1 when a component fails. Search now refuses result sets that share almost no words with the query instead of returning them as success; sets that match the query only by chance can still come back (#788).

### ⚠️ Breaking
- **`wigolo search` exits 1 when the search fails.** Search responses carry `status` (`ok`, `partial`, `empty`, `failed`) and a `reason` code whenever the status is not `ok`. A search that returns no results is `failed` when any engine failed, and `empty` when no engine failed (including when every result was filtered out). A one-shot `wigolo search` whose status is `failed` now exits 1 instead of 0, and `--json` still prints the full body. `partial` and `empty` still exit 0. (#735)
- **A failed search is an error over REST and MCP.** `POST /v1/search` returns HTTP 502 when the search `status` is `failed`, instead of 200. The body keeps the full search response and adds the REST error fields, with `error_reason` set to the same code as `reason`. Over MCP, a `failed` search sets `isError: true` and keeps the same JSON body. `partial` and `empty` stay successful responses on both. The TypeScript and Python SDKs' `search()` now throws on a failed search; the TypeScript error carries the parsed body as `body`. (#736)
<a id="breaking-warmup-exit-code"></a>
- **`wigolo warmup` exits 1 when a component fails.** It exited 0 before, even when `--json` reported `"browserEngine": "failed"`, so scripts and install checks took a failed setup for a success. Warmup now exits 1 when any component you asked for failed, and `--json` still prints the full body. A component skipped on purpose still exits 0: one you did not ask for, a turned-off reranker, or a search engine sidecar that falls back to the built-in backend. (#777)

### Changed
- Mojeek and Marginalia are opt-in. A default search no longer calls them, including the retry rounds that run when other engines fail. Name them in `search_engines` to use them. `docs/configuration.md` lists the default and opt-in engines. (#740)
- Search drops an engine's result set that shares almost no words with the query, instead of returning it as a successful result. A set of three or more results is dropped when none of its top three results, and fewer than one in five of all its results, contain a word of the query in the title, snippet or URL. Small spelling slips in longer words count as a match. The engine is reported as failed for that call, with an `off_query` code in `engine_warnings`. When every engine's set is dropped, search returns no results with `status: failed` and `reason: off_query`. The check is lenient: a set that matches a query word only by chance still comes back (#788). A query written only in a non-Latin script drops result sets with no text in that script, so correct results in another language can be dropped for it. (#734, #766)

### Added
- `WIGOLO_MARGINALIA_API_KEY` sends your own Marginalia key instead of the shared, rate-limited `public` key. (#740)
- The repository has a set of measurement scripts, `npm run referee`, that measure a wigolo build against its own earlier versions: off-topic searches, answers in search results, fetch results on live pages, install and download size, memory and start-up time, and reply size. [`docs/measurements.md`](docs/measurements.md) explains each number, how to rerun it and its limits. The reports recorded for the published 0.3.4 are in `benchmarks/referee/reports/0.3.4/`. (#749, #750)

### Removed
<a id="removed-mojeek-probe-only"></a>
- `WIGOLO_MOJEEK_PROBE_ONLY`. Mojeek no longer runs in default searches at all, so the setting has nothing left to control. To use Mojeek, name it in `search_engines`. (#740)

### Fixed
<a id="fixed-legacy-empty-cache"></a>
- On the legacy search backend, a search that returns no results is no longer cached. Before, an `answer` search whose engines all failed was cached, and the same query run again was then answered from the cache as `empty` with no results instead of running the engines and reporting the failure. (#769)
- The README, the contributing guide, the site and the examples state Node 22 or later, which is what `package.json` requires. Several places still said Node 20. (#752)
- The README comparison table was checked again and corrected where it was out of date, and the docs no longer carry pinned old version strings or hand-written test counts. (#753)

## v0.3.4 — 2026-11-25

Search and HTTP fetches honour the configured proxy, `WIGOLO_SERVE_ALLOWED_ORIGINS` for token-gated MCP clients, steadier search on a degraded engine pool, and link fixes for `crawl`.

### Added
- `wigolo serve` accepts `WIGOLO_SERVE_ALLOWED_ORIGINS`, a comma-separated list of exact origins allowed on the MCP transport. It is for clients that send an `Origin` header without a CORS preflight, such as server-side clients, Electron main processes and proxies. Browser pages still cannot use it, because the daemon sends no CORS headers. The list applies only when an API token is set (`WIGOLO_API_TOKEN` or `WIGOLO_API_TOKEN_FILE`), and the bearer token is still required. Unlisted origins, and every origin on admin routes, keep getting 403. (fixes #392)

### Fixed
- `crawl` emits a page once when two URLs redirect to it, in both traversal and sitemap crawls. A sitemap crawl fetches at most twice `max_pages` URLs.
- Search engines and HTTP page fetches now go through the configured proxy: `PROXY_URL` with `USE_PROXY`, else `HTTP_PROXY`/`HTTPS_PROXY` with `NO_PROXY`, else `ALL_PROXY`. Only the browser tier used it before. Loopback stays direct under `PROXY_URL` and `ALL_PROXY`, and an invalid proxy setting is logged and skipped. (fixes #629)
- A browser launch no longer fails with `URIError: URI malformed` when the proxy username or password holds a `%` that is not a valid escape (for example `PROXY_URL=http://user:50%off@proxy:8080`). The credentials now reach the browser as typed. Valid escapes such as `%40` still decode as before. (fixes #695)
- `init --agents=antigravity` writes the MCP entry to `~/.gemini/config/mcp_config.json`, the global config Antigravity reads, and detects Antigravity by its `~/.gemini/antigravity` data folder or the `agy` command. It wrote `~/.antigravity/mcp.json` before, which Antigravity does not read; install and uninstall now remove a wigolo entry left there. (fixes #258)
- DuckDuckGo and Mojeek captcha pages now count as engine errors, not as a healthy engine with no results. A page that still parses to results is kept.
- On a degraded engine pool, a below-floor result with little query overlap no longer survives as the top result. The best aligned result keeps the top-1 slot instead.
- `WIGOLO_SEARCH=hybrid` also falls back when the engine pool collapsed to at most one weak result (`degraded_pool_low_lexical`).
- A linked image `[![alt](src)](href)` puts its href in `links`; the image URL stays in `images`. `crawl` with `bfs` now follows links that wrap an image. (#712)
- The Python SDK reports its installed version in `wigolo.__version__`. It said `0.1.0` on every release before. (#713)

## v0.3.3 — 2026-11-24

Single-file binaries on the release again, clean links for `crawl` with `bfs`, and an honest browser status in `/health`.

### Fixed
- Release binaries are attached again. The macOS arm64 build ran on the retired `macos-14` runner and was cancelled, so v0.3.2 shipped with none. It now builds on `macos-15`. (#707)
- `GET /health` reports `browsers: "not_installed"` when an engine that browser work needs is missing. The probe covers the configured browser types and Chromium, which the acquisition gate checks before the pool launches. The pool object is created at startup either way, so the old check reported `"ready"` on a broken install. Overall `status` is unchanged, because the engine installs on first use. (#673)
- `fetch` `links` and `images` hold only the link destination. A link title, `<…>` brackets and backslash escapes no longer end up in the URL, and relative links with parentheses (`/wiki/Foo_(bar)`) resolve correctly. So `crawl` with `strategy: "bfs"` follows the real page instead of a 404. (#708)

## v0.3.2 — 2026-11-23

Remote embeddings, readiness reporting, warmup component flags, plugin search engines in the default search, and installs on Linux x64 again.

### Added
- Remote embeddings: `WIGOLO_EMBEDDING_API_BASE` sends cache embeddings to an OpenAI-compatible `/embeddings` endpoint. `WIGOLO_EMBEDDING_API_KEY` holds an optional Bearer token. A keyless base can use plain HTTP. A key needs HTTPS unless the host is loopback. Wigolo skips the bundled model when the base exists. (fixes #674)
- `fetch` results flag block pages with an optional `blocked: { reason }` (`challenge`, `block_page` or `js_required`). A bot wall or "you've been blocked" banner that came back as content still returns its markdown, but callers no longer have to text-sniff it. (fixes #650)

### Changed
- `find_similar` scores only rows that carry the active model id, for the bundled model too. Rows written under an older model id no longer match, so an endpoint or model change hides them. (fixes #674)
- A remote embedding endpoint trims input to `WIGOLO_EMBEDDING_MAX_TEXT_LENGTH` before the send, keeps at most 4 requests in flight, and falls back to the default timeout when the value is not a positive integer. (fixes #674)
- `doctor --json` reports `ok_with_warnings` when a check reports `failed` but the run stays usable. The `status` field no longer reads `ok` in that case, so scripts that compare `status === "ok"` must accept the new value. (#673)

### Fixed
- A very large response no longer crashes the process. Response bodies are capped by `WIGOLO_MAX_RESPONSE_BYTES` (default 20 MB), including chunked bodies with no declared length. (fixes #648)
- The reranker and the embedding model unload after `WIGOLO_RERANKER_IDLE_TIMEOUT_MS` (default 300 s) and `WIGOLO_EMBEDDING_IDLE_TIMEOUT` (default 1800 s) without a call, and reload on the next one. The unload releases the model session, and shutdown waits for a reranker load in flight. (#647)
- `use_auth: true` fetches through the browser now use the stored auth state from `WIGOLO_AUTH_STATE_PATH`, in a context of their own. (fixes #526)
- A fetch that falls back to a lower tier while the browser engine is still installing now returns the install note in `warning` and flags a JS shell with `js_required`. (fixes #671)
- `WIGOLO_RERANKER_MAX_LENGTH` and `WIGOLO_EMBEDDING_MAX_TEXT_LENGTH` now apply to the bundled models. The reranker cuts each query and document pair at that many tokens when the value is below the model's own limit (512), and the bundled embedding model trims each input to that many characters before tokenizing. Both settings were read but ignored on the local path. The reranker default equals the model limit, so default reranking is unchanged. (#647)
- The MCP server no longer fails to start when the interactive prompt library is missing or damaged, for example after an interrupted `npx` install. Only `wigolo setup mcp` loads it now, and it reports the error instead of exiting at startup.
- Installing from the repository (CI, the Docker image build, contributors) no longer fails on Linux x64 when the optional GPU files for the on-device model runtime cannot be downloaded. wigolo runs its models on the CPU and now skips that download. `docs/installation.md` gives the same one-line setting for `npx` and global installs on Linux x64.
- Search engine plugins now take part in the default `search`. They were only reaching `research`, `agent` and `find_similar`, although `docs/plugins.md` said they join the dispatch pool. They join the general web pool with the same retry and circuit-breaker protection as the built-in engines.
- `wigolo warmup` component flags now select components: `--embeddings` or `--reranker` alone no longer download the browser engine first, `--browser` is honoured, `warmup --help` prints usage instead of starting a download, and unknown options are rejected. `doctor` (and `init --no-warmup`) read the bundled browser engine version instead of running `npx playwright`, which could download a different release from the registry. First-use install messages now give on-disk sizes. (#672)
- `search` no longer fails with "mapped is not iterable" when the query contains `constructor`. Lookup tables keyed by query words or page-supplied values (code-block language, JSON-LD `@type`, `og:type`) no longer match built-in object members such as `constructor` or `__proto__`. (fixes #683)
- One-shot `wigolo search` (and the other one-shot tool commands) now query the search engine instance set in `WIGOLO_SEARXNG_URL` / `SEARXNG_URL`. Before, they only used the built-in engines, so `WIGOLO_SEARCH=searxng` or `hybrid` never sent a request to it. With the backend selected but no URL set, the result now says why the instance wasn't used. (#685)
- With `SEARXNG_MODE=docker` and no `WIGOLO_SEARXNG_URL`, the MCP server now starts the search engine container on demand instead of reporting it as not installed and using the fallback engines. An explicit `docker` mode also wins over a native install when Python happens to be present. When the search engine instance errors, results now carry a warning with the reason instead of silently coming from the fallback engines. (fixes #685)

## v0.3.1 — 2026-10-24

Re-cut of v0.3.0 so the release ships its single-file binaries.

### Fixed
- Release binaries are attached again. The macOS x64 build ran on the retired `macos-13` runner, sat queued until it was cancelled, and that skipped attaching any binaries to v0.3.0; it now builds on `macos-15-intel`. (#664)

## v0.3.0 — 2026-10-21

Node 26 support, a large batch of contributor fixes, remote reranking, three keyless academic search engines, and hardened SSRF protection.

### ⚠️ Breaking
- **Node 22 or newer is required; Node 20 is no longer supported** (it is end-of-life). better-sqlite3 moves to 12.11.x, which ships Node 26 prebuilds but no Windows prebuild for Node 20. Node 22, 24 and 26 are tested in CI. (#657, fixes #237)
- **MCP `search` returns a single JSON text block.** The separate `[wigolo notice] …` block is gone, and the synthesis warning moves into the payload as a `notice` field (replacing `warning`; combined with any existing `notice`), matching `format=stream_answer`. Callers that read `content[1]` or `warning` should read `content[0]` and `notice`. The REST API is unchanged. (#658, fixes #651)

### Added
- Remote/self-hosted reranker: `WIGOLO_RERANKER=remote` with a Cohere-style `/rerank` endpoint (`WIGOLO_RERANK_API_BASE`, optional `WIGOLO_RERANK_API_KEY`; plain HTTP is allowed for loopback only). (#642, fixes #631)
- OpenAlex, DBLP and OpenReview as keyless secondary engines in the papers vertical. (#235)
- crates.io search engine (#191) and a JobPosting named schema for `extract` (#192).
- MCP tool annotations (read-only, open-world and similar hints) on all tools. (#251)
- `agent` sends MCP progress notifications for completed steps when `stream: true`. (#250, fixes #248)
- Anti-bot solve ladder with opt-in rungs (trusted-input interactive pass, AI vision solve, hosted scraping browser, human-solve fallback) and a background/windowless browser. (#260)
- `wigolo serve` prints a commercial-licensing notice when bound to a non-loopback host. (#635)
- `WIGOLO_SEARXNG_URL` is now read (it is the name every hint already used); `SEARXNG_URL` still works. Warmup skips the local SearXNG install when a URL is set or `SEARXNG_MODE=docker`. (#658, fixes #645)

### Fixed
- `serve` no longer exits on an unhandled `TimeoutError` when a challenge poll's signal is already aborted. (#658, fixes #630)
- Readable error when better-sqlite3 was built for a different Node than the one running wigolo, also reported by `doctor` (including `--json`). (#657, fixes #220 and #654)
- `doctor`: no more 80-character error truncation, a 30s timeout for cold `npx playwright`, and "installed, failed to launch" reported separately from "not installed". (#657, fixes #653)
- The `search_engines` parameter is honoured by the core search backend and included in the cache key. (#521, fixes #303)
- The GitHub code engine only runs when `WIGOLO_GITHUB_TOKEN` is set, instead of tripping its own breaker. (#658, fixes #649)
- Tracking-parameter stripping in dedup is case-insensitive. (#658, fixes #633)
- The extraction fallback uses the configured LLM model instead of always sending `gpt-4o-mini`, so `OPENAI_BASE_URL` gateways work for extraction too. (#658)
- Crawl scope follows the seed's post-redirect origin (apex → www). (#265, fixes #263)
- REST maps tool failures on the machine error code, not the prose, so they no longer all return 500. (#264, fixes #262)
- `config --set` accepts the documented `settingsPath` keys. (#277, fixes #256)
- The setup wizard derives required fields from the schema; a keychain-stored key no longer sends users back through setup. (#279, fixes #257)
- Citation claims are no longer split at decimal numbers. (#278, fixes #274)
- Better CJK ranking: bigram tokenisation keeps lexical and rare-term signals for Chinese, Japanese and Korean queries. (#232, fixes #230)
- The ARM64 Docker image includes the tokenizer binary, so vector search no longer silently degrades. (#253, fixes #231)
- Windows: concurrent skill installs no longer fail on lock-directory `EPERM`. (#658)
- Cache expiry is timezone-independent (#209); section requests keep the full-page cache (#229); token-authenticated remote MCP clients are allowed (#219); OpenCode MCP configuration is wired (#204).
- `sharp` is declared as a direct dependency (#658, fixes #652), and the skill packs carry the package version (#658, fixes #632).

### Security
- SSRF: plain-HTTP fetches pin the socket to the validated IP, which closes the DNS-rebinding window. The pin fails closed on unresolvable or mismatched hosts. The TLS and browser tiers follow in #207. (#402, #210)
- Dependency updates for disclosed advisories: ajv, ws, protobufjs, vite. (#216)
- fastembed v3, which downloads models from Hugging Face instead of the retiring Qdrant GCS bucket. (#644, fixes #643)

### Docs
- Commercial licensing terms (LICENSING.md); AGPL-3.0 is unchanged. Docker `-full` image tags corrected (#280, fixes #255).

## v0.2.0 — 2026-07-17

Zero-config onboarding, full distribution surface, and a headless-first control plane — matching and going past the ergonomics of the paid tools without shedding the local semantic brain. All ten tools (search, fetch, crawl, extract, cache, find_similar, research, agent, diff, watch) keep working throughout; everything below is additive and keyless-by-default.

### Zero-config onboarding
- The search sidecar is no longer on the default path — the direct-engine backend is default and needs no external process, no Python, no port. The embedding model and browser engine download on **first actual use**, not at boot; a fresh install is instant and idle footprint drops to ~47 MB.
- Headless-first CLI: every setup/diagnose/config action runs non-interactively with flags and `--json`; the interactive wizard is now opt-in (`--wizard`).
- `doctor --fix` auto-repairs known failures (re-download a missing model, install the browser engine, clear stale sidecar state, reset stuck engine breakers — including on a running daemon).
- Degraded states return an actionable message naming the fix; a zero-lexical-match result is never ranked top, and the anti-bot path fast-fails instead of hanging.

### Distribution channels
- Ships on npm (primary), a `curl … | sh` installer, a Homebrew formula, a Docker image, and a standalone single-file binary — no new native-dependency landmine. Each channel's install/upgrade/uninstall and the exact MCP wiring command are documented, with any CI-unverifiable target called out rather than left silent.

### HTTP/REST API + self-host
- `wigolo serve` exposes a plain-JSON REST surface (`POST /v1/{tool}` for all ten tools) alongside the MCP transport, plus `GET /openapi.json` (OpenAPI 3.1) and `GET /v1/tools`. Optional bearer auth (`WIGOLO_API_TOKEN` / `_FILE`); the server refuses a non-loopback bind without a token unless explicitly opted out. Transport-level body caps, per-route deadlines, and a concurrency limiter. An optional, flag-gated compatibility shim eases drop-in migration from a common hosted-scraper API.
- Redirect-following is SSRF-re-guarded on every fetch tier; the MCP-over-HTTP transport rejects cross-origin (DNS-rebinding) requests.

### SDKs
- Thin, typed clients live in-repo: TypeScript (`sdks/typescript`, zero runtime dependencies, edge-runnable) and Python (`sdks/python`, standard library only, sync + async). One method per tool, env-driven config, and an embedded local mode that finds or starts a local server. Both are contract-locked to the live `/openapi.json` by drift tests. (Package names pending; not yet published.)

### Agent-skills installer
- `wigolo skills add|list|remove` installs an 11-pack skill catalog into every detected coding agent (project or global scope), idempotently, with receipts so it never clobbers hand-edited files and uninstall only removes what it verifiably installed.

### Framework integrations
- Opt-in wrappers under `packages/`: LangChain (tools + retriever), CrewAI (tools), LlamaIndex (reader), and a Vercel AI SDK tool factory — each thin over the server or the SDKs. The core never depends on any framework.

### Anti-bot capability tier (keyless, with an honest ceiling)
- The fetch ladder now rotates the request identity on a bare `403`, impersonates a browser's TLS fingerprint, hardens the headless browser, waits out interstitial challenges to capture and per-domain-reuse the clearance cookie, and applies polite per-domain backoff. This clears the common JS-challenge sites with no keys.
- Honest ceiling: managed-challenge networks with IP-reputation scoring still won't issue a clearance to a datacenter or fresh residential address — for those you opt into a proxy, a challenge-solver sidecar, or a hosted reader (all off by default). When a page stays blocked, the result is a labeled `blocked_by_challenge` failure, never a challenge shell returned as content.

### Enhanced shell / REPL
- Every tool is reachable interactively and one-shot, with the **full** parameter surface derived from the tool schemas (previously only a hand-picked flag subset), tab completion for commands and flags, and unknown-flag errors with a suggestion. `--json` is available on every command (output is a single machine-readable document on stdout, logs on stderr, exit code reflects success); piping a command script to `wigolo shell --json` returns one JSON line per command with an aggregate exit code.
- New `wigolo tune` surfaces and resets what the fetch router learned per domain (preferred tier, clearance state, backoff) — never printing secret cookie values.

### Notes
- No capability regressions: all ten tools work across MCP, REST, one-shot CLI, and the REPL with a single shared implementation. Credentials never touch `config.json` (OS keychain / encrypted file only) and are stripped from child-process environments and logs.

## v0.1.22 — 2026-05-27

A batch of correctness, latency, extraction, discovery, and search-breadth improvements. Additive; no breaking API changes — existing callers continue to work; new defaults are tighter where they were previously silently wrong.

### Trust & correctness
- **Silent failures surfaced** — fetch envelopes now carry `fetch_failed` reasons (`blocked`, `timeout`, `network`, `extractor`) instead of returning empty success shapes. Block-detection added for Reddit / Amazon paths.
- **Evidence cap honored** — multi-result tools respect the per-result evidence cap end-to-end; no more silent overflow.
- **Hard filters enforced** — `include_domains` / `exclude_domains` are now strictly applied at the orchestrator boundary, not best-effort at the ranker.
- **Schema truth** — extract `mode: 'schema'` is structurally prevented from hallucinating fields not present in the page; missing fields emit `null` with a `field_missing` reason, never a fabricated value.

### Latency & router
- Smart-router escalation tightened: avoid false-positive Playwright launches for pages whose initial HTTP body already contains the target content. Perceived-latency win on docs/blogs.

### Extractor cleanup
- Wikipedia chrome (navboxes, edit-links, citation-needed markers) filtered from main-content output.
- Crawl markdown is now populated for all crawled pages (previously empty on some BFS branches).
- PDF fetch wired via `pdf-parse` v2 — `.pdf` URLs return extracted text instead of binary garbage.
- Anchor-fragment dedup: `#section-1` and `#section-2` on the same page no longer count as separate results.

### Discovery honesty
- Reddit / Amazon block-detection: bot-walls return an explicit `fetch_failed: 'blocked'` envelope instead of a misleading partial.
- `find_similar` surfaces `cold_start: true` when the local cache lacks signal — tune `WIGOLO_FIND_SIMILAR_COLD_START_THRESHOLD`.
- New opt-in `include_ranking_debug` flag on search exposes per-result rank components for debugging.

### Long-tail polish
- 14 small fixes including: word-LCS guard (`DIFF_TOKEN_CAP` + `Uint32Array` for large diffs), `engines_used` semantics aligned with `engine_telemetry`, freshness omitted when undetectable, watch shape carries both `job` (single) and `jobs[]` (batch) for back-compat.

### Core engine breadth
- **Image search on core** — `category: 'images'` now works on the core backend via DDG Image + Brave Image adapters (the image vertical no longer requires the legacy aggregator).
- Mojeek and Marginalia added to the general vertical for long-tail diversity.
- Doctor command now prints a per-engine health-check summary on cold start.

### Adapter quality
- 14-engine review pass. Lobsters User-Agent fix. GitHub Code adapter now accepts a Bearer token via `WIGOLO_GITHUB_TOKEN` (anonymous rate-limit is 10/min — set the token for 30/min). Quality-tier metadata added per engine.

### Ranking quality
- Tier-based RRF weights derived from engine quality metadata (high-quality engines weighted higher in fusion).
- Cross-engine canonical URL dedup: `utm_*`, AMP variants, mobile subdomains, protocol differences, and trailing-slash variants now collapse to a single result.
- Static-synonym low-recall query expansion when initial pass returns too few results.

### Added — env vars
- `WIGOLO_GITHUB_TOKEN` — Bearer token for github-code adapter (optional, raises rate limit).
- `BRAVE_API_KEY` — required for Brave + Brave Image adapters.

### Added — new files (for inventory)
- `src/search/engines/{ddg-image,brave-image,mojeek,marginalia}.ts`
- `src/search/core/{engine-quality,engine-health,canonical-url,query-expansion}.ts`
- `src/extraction/{schema-truth,brand-provenance}.ts`
- `src/cache/migrations/006-url-cache-http-status.sql`

### API additions (back-compat)
- `category: 'images'` on `search` (core backend).
- `include_ranking_debug` flag on `search`.
- `engine_warnings.needs_key` with env-hints on `search`.
- `truncated: true` field on `extract` table output.
- `fetch_failed: 'blocked'` envelope on `fetch`.
- Watch tool single-vs-batch shape (`job` + `jobs[]`).
- `cold_start: true` on `find_similar` when signals are weak.

## [1.2.0] - unreleased

### Changed
- **reranker:** moved to Python subprocess (`tokenizers` + `onnxruntime`). Drops `@xenova/transformers`, `onnxruntime-node`, and the `protobufjs` `overrides` pin. Install via `wigolo warmup --reranker`. No user-visible API change. xenova-compat tokenizer patching matches the previous JS path on 4/6 corpus buckets; `4_emoji_zwj` and `2_ascii_long_truncating` are accepted-mismatch (xenova bugs that don't generalize cleanly to canonical SentencePiece).
- `WIGOLO_RERANKER=flashrank` now aliases to `onnx` with a warn log (was a throw).

### Added
- `WIGOLO_RERANKER_MAX_LENGTH` (default 512).
- `WIGOLO_RERANKER_READY_TIMEOUT_MS` (default 60000).
- `WIGOLO_RERANKER_REQUEST_TIMEOUT_MS` (default 30000).
- `WIGOLO_RERANKER_IDLE_TIMEOUT_MS` (default 300000).
- `WIGOLO_RERANKER_INHERIT_PYTHON_ENV` (default off — strips `PYTHONHOME/PYTHONPATH/PYTHONSTARTUP` from the subprocess by default).
- `wigolo doctor` reports `tokenizers`/`onnxruntime` versions and flags stale venvs.

### Removed
- `@xenova/transformers`, `onnxruntime-node`, `onnxruntime-web`, `onnx-proto` dependencies.
- `protobufjs` `overrides` pin.
- `src/search/reranker/tokenizer.ts`.

## v1.0.2 — 2026-05-01

### FIX: `fetch` markdown body now bounded by default
- Single-URL `fetch` previously returned the full markdown body unbounded when
  the caller didn't set `max_tokens_out`/`max_chars`. Large documentation pages
  could exceed the host's per-tool-result size cap and get truncated by the MCP
  client. New default cap is 16000 tokens (~64KB), well under typical 25k-token
  tool-result limits but generous enough for full doc pages. Override via
  `max_tokens_out` or `max_chars` for tighter or looser caps.

## v1.0.1 — 2026-05-01

### FIX: `fetch` returns full markdown by default
- Single-URL `fetch` now defaults `include_full_markdown: true`. Previous v1.0.0
  default of `false` produced empty `markdown` for callers that didn't opt in,
  matching multi-result tools where evidence-only is the right default. `fetch`
  is single-result and should return the body. Pass `include_full_markdown: false`
  to opt out and get evidence-only.
- Multi-result tools (`search`, `research`, `find_similar`, `crawl`, `agent`)
  unchanged — still default to evidence-only.

### FIX: `mode: 'fast'` skips evidence + link validation
- Fast mode now skips `applyEvidenceDefault` (passage extraction + ONNX
  passage-rerank) and `validateLinks` (HEAD-request gauntlet). Evidence
  extraction was warming the reranker model on every fast call, costing
  multiple seconds. Fast mode is now shape-only — raw engine results, no
  post-processing. Use `balanced` or `deep` to get evidence excerpts.

## v1.0.0 — 2026-05-01

### NEW: mode parameter on search and fetch
- `mode: 'fast' | 'balanced' | 'deep'` on both `search` and `fetch` tools.
  Default `balanced` (no behavior change vs. prior release).
- **fast** — HTTP-only fetch (never spawns a browser; sets `js_required: true`
  when the HTTP body looks like a JS shell), single search engine, reranker
  skipped, cache rows up to 24h past expiry are returned with `stale: true`
  and `cached_at`. Hard 800ms HTTP timeout (`WIGOLO_FAST_TIMEOUT_MS`).
- **balanced** — current behavior: full engine fan-out, reranker on, standard
  cache freshness.
- **deep** — single string queries auto-expand to 3–5 deterministic variants;
  reranker on; the top 5 results are fetched full-body via the smart router.
- New env vars: `WIGOLO_FAST_STALE_MAX_HOURS` (default 24),
  `WIGOLO_FAST_TIMEOUT_MS` (default 800).
- Output additions: `FetchOutput.cached_at`, `.stale`, `.js_required`;
  `SearchResultItem.cached`, `.cached_at`, `.stale`. Note: `cached` and
  `cached_at` are stamped on every cache-hit result (all modes), not just
  stale fast-mode rows — strict superset of the issue acceptance criteria.

### NEW: Markdown post-processor
- Code blocks now carry language tags (e.g. ` ```ts `, ` ```py `) when the
  source HTML exposes a hint via `language-*`, `lang-*`, `hljs-*`,
  `prism-language-*`, or `highlight-source-*` class attributes. Common
  aliases collapse to short forms (`typescript→ts`, `javascript→js`,
  `python→py`, `rust→rs`, `golang→go`, `shell→sh`).
- Boilerplate stripping runs both as a DOM pre-pass (cookie banners, share
  bars, "On this page" rails, feedback widgets, related/recommended modules,
  newsletter signups) and as a post-Turndown text pass for residual markers.
- Cross-page navigation lines that repeat across ≥60% of a crawl batch are
  removed from the leading 30 / trailing 20 lines per page (kicks in at
  4+ pages so small captures stay intact).
- Anchor-only and path+fragment links resolve correctly in extracted
  markdown — fragment-only `href="#section"` resolves to the page's
  canonical URL with the fragment retained; `/path#section` becomes an
  absolute URL with the fragment retained.

### NEW: BYO cloud LLM extract fallback (opt-in)
- When the deterministic extractor leaves required schema fields empty, an
  optional cloud LLM call fills them. Set any of `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `GOOGLE_API_KEY`, or `GROQ_API_KEY` to enable; with no
  keys set, extract returns the partial result plus a warning listing each
  env var.
- Provider order: anthropic → openai → gemini → groq. Override with
  `WIGOLO_LLM_PROVIDER=<name>` (ignored when its key is missing).
- Default models: Claude Haiku 4.5, gpt-4o-mini, gemini-2.5-flash-lite,
  llama-3.3-70b-versatile.
- All calls cached in a new `llm_cache` SQLite table keyed by
  (model, prompt-hash, schema-hash). Default 7-day TTL — override via
  `WIGOLO_LLM_CACHE_TTL_DAYS`.
- Hard cap of 1 LLM call per `extract()` request; override via
  `WIGOLO_LLM_MAX_CALLS_PER_REQUEST`.
- Filled fields carry provenance `'llm'`. The orchestrator never overrides
  fields the deterministic extractor already populated.
- New `wigolo doctor` section reports configured providers and current
  budget/TTL settings.

### BREAKING: reranker rewritten to in-process ONNX
- The `WIGOLO_RERANKER=flashrank` value is retired and now throws on startup.
  Default is `onnx`. The Python `flashrank` package is no longer used and may
  be uninstalled.
- Migration: unset `WIGOLO_RERANKER` (the new default `onnx` is correct), or
  set `WIGOLO_RERANKER=onnx` explicitly. Run `wigolo warmup --reranker` to
  download the model on first run; it caches under `~/.wigolo/models/`.
- Default model: `BAAI/bge-reranker-v2-m3` (ONNX quantized) for accuracy. For
  low-RAM machines or a tighter latency budget: `WIGOLO_RERANKER_MODEL=minilm-l12`.
- Recency-aware scoring: queries containing recency tokens
  (`recent|latest|new|just released|today|this week`) or a year ≥ current year
  apply a date-boost factor (1.5× / 1.3× / 1.1× for <7d / <30d / <90d).
- Model assets are SHA-256 verified against a manifest; corrupt files are
  re-downloaded automatically.
- Removed: `src/search/flashrank.ts` and the Python `flashrank` subprocess
  code path.

### BREAKING: search.format renamed
- Removed: `format: 'full' | 'context' | 'highlights'`. Default output is now the evidence shape.
- Retained: `format: 'answer' | 'stream_answer'` (LLM-synthesis modes).
- Migration:
  ```diff
  - search({ query, format: 'highlights' })
  + search({ query })  // returns evidence by default
  - search({ query, format: 'full' })
  + search({ query, include_full_markdown: true })
  ```

### NEW: max_tokens_out
- Token-budget cap on total output. cl100k-base BPE; non-OpenAI counts may drift ~5-15%.
- When both `max_tokens_out` and `max_chars` are set, `max_tokens_out` wins.

### NEW: include_full_markdown
- Multi-result tools default to evidence-only (no full markdown body) — set `include_full_markdown: true` to restore.

### NEW: citation_format
- `'numbered'` (default) | `'json'` | `'anthropic_tags'`.
