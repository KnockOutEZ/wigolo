# Measurements

wigolo keeps a set of measurement scripts, called the referee, in [`benchmarks/referee/`](../benchmarks/referee/). They measure one wigolo build: how its searches and fetches turn out on fixed sets of queries and pages, how much it downloads, how much memory it uses, and how large its replies are. They compare wigolo only with its own earlier versions.

This page says what each number means, how it is measured, how to rerun it, and what it cannot tell you. The numbers recorded for the published 0.3.4 are listed with each measurement. The off-topic and search-qa sections also list the baseline recorded on 2026-12-07 under [the stricter off-topic check](#the-stricter-off-topic-check), which replaces 0.3.4 as the baseline for those numbers.

## Before you run anything

You need Node 22 or later and a clone of the repository:

```bash
npm ci
npm run build
```

By default the referee measures your local build in `dist/`. To measure a published version instead, install it into a temp folder and pass its `dist` folder with `--build`:

```bash
ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install --prefix /tmp/wigolo-0.3.4 wigolo@0.3.4
```

The install is about 755 MB. The commands below use `/tmp/wigolo-0.3.4`; any empty folder works.

How a run behaves:

- Each task runs in a fresh process with its own data folder inside the run folder, so your earlier wigolo cache and settings are not used, and nothing wigolo keeps carries from one task to the next. The tasks of a run share one home folder, also inside the run folder: on Windows an installed browser's first start in a home folder that was never used takes over 40 seconds, which would time out browser search in every task. The set runs (`npm run referee`) copy the models into the run folder from the folder `WIGOLO_DATA_DIR` names if it is set, otherwise from `~/.wigolo` (read only), and download them once per run if neither has them. They share your normal browser engine cache.
- Set run folders are kept, with each task's data folder, the run's shared home folder and the run's copy of the models (about 290 MB per run). Delete a run folder when you no longer need its report.
- `referee:size`, `referee:runtime` and `referee:surface` use a temp folder for everything, including models and the browser engine, and delete it at the end.
- Each run writes `report.md` (readable) and `report.json` (for compare) to `benchmarks/referee/runs/RUN_ID/`. The command prints that folder on its last line. A `referee:surface` run also writes `server-stderr.log` there, holding the last 1 MB of what the server printed to stderr, when the server printed any. If the server ends mid-run, `report.md` opens with a "Server exited" section that says when it ended (during which search, at startup or between searches), with its exit code and signal.
- A set run stopped with Ctrl-C picks up where it stopped the next time you run the same set: finished tasks are skipped.
- The command exits 0 when every task passed, 1 otherwise, 2 on a usage error, and 130 when stopped with Ctrl-C. In a set run (`npm run referee`), a task passes when the wigolo process exits 0 and prints a JSON result; `referee:size`, `referee:runtime` and `referee:surface` decide pass or fail per step and say how in their own sections. Its outcome, such as `honestFailure`, comes separately from the set's scorer, so an honest failure can still be a passed task. Live sets usually exit 1, because wigolo often exits non-zero when it reports a failed fetch: the baseline `fetch-docs-news` run on the developer Mac passed 23 of 25.

## The 0.3.4 baseline

The reports for the published `wigolo@0.3.4` were recorded on 2026-11-30 and are committed in [`benchmarks/referee/reports/0.3.4/`](../benchmarks/referee/reports/0.3.4/). That folder's README lists the exact commands and notes. Every 0.3.4 number on this page comes from those files.

| Folder | Machine |
| --- | --- |
| `macos-arm64-dev` | A developer Mac, arm64, 12 CPUs, Node 22.14.0 |
| `ci-ubuntu-x64` | CI `ubuntu-latest`, x64, 4 CPUs, Node 22.23.5 |
| `ci-macos-arm64` | CI `macos-latest`, arm64, 3 CPUs, Node 22.23.5 |
| `ci-windows-x64` | CI `windows-latest`, x64, 4 CPUs, Node 22.23.5 |

Read the search numbers below with this in mind: on 2026-11-30 search engines were refusing or rate-limiting most requests on every machine. Every CI `search-qa` question carries at least one engine warning. According to the run traces, which are not kept, nearly all results came from a single engine. The search numbers show 0.3.4 under heavy refusal, not its best case. Search reports from the developer Mac are not recorded yet, because the engines refused that connection on the day. Those reports and the missing CI Ubuntu fetch report are tracked in [#790](https://github.com/KnockOutEZ/wigolo/issues/790).

Timings vary with the machine, its load and the network. Compare a timing only with a timing from the same machine type. The fetch and search sets use live sites, and a site that changes or blocks automated clients can change a result between runs without any change in wigolo.

## The stricter off-topic check

On 2026-12-07 the off-topic check changed ([#788](https://github.com/KnockOutEZ/wigolo/issues/788)). Search uses it to drop an engine's whole result set, and the off-topic set uses it to judge the returned set.

- **Before**, a set counted as on-topic when any one of its top three results shared any one query word in its title, snippet or URL. Dictionary pages for "error" passed for a database error message.
- **Now**, a set counts as on-topic only when at least two of its top three results carry the query in their title or URL: half of the query's words, rounded down, at least one and never more than two, or the whole name the question is about when the query has no number. Another form of a query word, such as "Migrate" for "migration", counts. [Off-topic searches](#off-topic-searches) states the full rule.

A set that matches only one word of a query with four or more counted words is now refused, unless that word is the whole name the question is about. When every engine's set is refused, the search returns no results and fails. The referee counts it as a failed task and under `noResults`, where the old check had passed that set and counted the search as passed and on-topic. **So tasks passed are lower than the old check would give for the same searches, because refused sets now count as failures.** Most refused sets that were checked by hand were one-word decoys, but not all; the referee does not record what a refused set held. Against the 0.3.5 reports, search-qa tasks passed went down on every CI machine and off-topic tasks passed went up on every CI machine; other search changes landed in between, so not all of that is the check. `offtopic.*` numbers, and the off-topic and search-qa tasks passed, failed and `noResults`, are not comparable across the change.

The new baseline is wigolo built from source at commit `b0b6e718`, before any release carries the change, run on the [manual CI workflow](#the-manual-ci-workflow) on 2026-12-07. Each set ran twice: off-topic in runs [47891224392](https://github.com/KnockOutEZ/wigolo/actions/runs/47891224392) and [47891238975](https://github.com/KnockOutEZ/wigolo/actions/runs/47891238975), search-qa in runs [47891231633](https://github.com/KnockOutEZ/wigolo/actions/runs/47891231633) and [47891245680](https://github.com/KnockOutEZ/wigolo/actions/runs/47891245680). The reports from the first run of each set are committed in [`benchmarks/referee/reports/source-b0b6e718/`](../benchmarks/referee/reports/source-b0b6e718/README.md); its README has both runs, earlier runs of a first version of the check that did not match word forms, the comparison with 0.3.5, and notes. There are no developer-Mac reports.

Read these numbers with this in mind: on 2026-12-07 one search engine refused most searches on the CI machines (96 to 98 of 100 search-qa questions in all runs but one, 20 to 23 of 30 off-topic searches), so a second engine answered nearly alone. The check refused that engine's set on 6 to 13 of 100 search-qa questions per run and machine, and on 0 to 3 of 30 off-topic searches. Runs of a first version of the check earlier that day had one machine per run where that engine's set was refused on most searches (up to 99 of 100); these runs did not, and they cannot show whether that is the check or the engine answering differently that hour. The run traces do not keep a refused set, so they cannot show whether refused sets were decoys.

## Off-topic searches

**What it means.** Out of 30 developer searches (library APIs, error messages, release notes, version comparisons), how many returned a result set that does not match the query. Lower is better.

**How it is measured.** Each search runs once, uncached (`--force-refresh`). The returned set is judged by wigolo's own word check, the same check search uses to drop an engine's results. A set is on-topic when at least two of its top three results carry, in their title or URL, half of the query's words (rounded down, at least one, and never more than two). A result whose title or URL holds the whole name the question is about also counts, when the query has no number: in "What year was the municipality of Chigorodó, Antioquia, Colombia, founded?" the name is Chigorodó, the first capitalized word after a lowercase one. A set that matches only one word of a query with four or more counted words, such as dictionary pages for "error" against a database error message, counts as off-topic. Query words are split at punctuation, so a version such as 3.12 becomes 3 and 12. Single characters and common filler words (such as "the", "how" and "vs") are ignored, except that a lone Chinese or Japanese character is kept. One- and two-letter words count only beside a longer query word, unless the query has no longer word, as in "go js". A name written with symbols, such as C++, is one word. Numbers of two or more digits are kept. So in "python 3.12 vs 3.13 performance", "vs" does not count as a match, but 12 and 13 do. Small spelling slips in longer words count as a match, and so do other forms of a word: two words match when they are the same once one common ending (such as -ation, -ion, -ing, -ed or -e) is cut and five or more letters are left, so "Migrate" matches "migration" and "Configure" matches "configuration", but "books" does not match "booking". Words of three letters or fewer must match as whole words. The report also counts on-topic sets, sets with fewer than three results (unjudged), empty sets and failed searches. For each off-topic set the report names the query and the engines that answered.

**Limit: this is a word check.** A set whose titles name two of the query's words but miss its point still counts as on-topic, so a low count does not mean the results were relevant. A query of three counted words needs only one of them on each of two pages, so pages that keep the subject and reword the rest pass ("Seoul attractions" for "seoul places to visit"), and so do pages about only that one word. It counts as off-topic a correct set that shares only one word with a query of four or more words and words the rest differently, unless that word is the whole name the question is about and the query has no number. So pages titled with a town's name pass for a question about the town, but not when the question also names a year. Pages about something else with the same one-word name pass too. Reports made before [#788](https://github.com/KnockOutEZ/wigolo/issues/788) used a looser check that passed sets matching one word of the query; their counts are not comparable with later ones.

**Rerun it.**

```bash
npm run referee -- --set off-topic --build /tmp/wigolo-0.3.4/node_modules/wigolo/dist
```

On CI this took 4 minutes on Ubuntu, 17 on Windows and 26 on macOS. It downloads the ranking and embedding models (about 160 MB) unless your data folder already has them.

**Baseline under the stricter check**, source `b0b6e718`, 2026-12-07 (30 searches, CI only, two runs per machine; the first run's reports are committed):

See [the stricter off-topic check](#the-stricter-off-topic-check) for what changed and how these were recorded. Every failed task is a search with no results.

| Machine | Run | Passed | Failed | Off-topic | On-topic | Unjudged | No results |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | 47891224392 (committed) | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-ubuntu-x64` | 47891238975 | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-macos-arm64` | 47891224392 (committed) | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-macos-arm64` | 47891238975 | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-windows-x64` | 47891224392 (committed) | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-windows-x64` | 47891238975 | 27 | 3 | 0 | 27 | 0 | 3 |

No search came back off-topic. A first version of the check, run earlier the same day, called two sets off-topic: a version comparison whose top three after ranking miss the query while the docs engine's own top three carry it ([#908](https://github.com/KnockOutEZ/wigolo/issues/908)), and the right migration guides for a linter question, titled "Migrate" against the query's "migration". The second now passes because word forms match. The first is a three-word query, which now needs one word per page; the ranking cause in #908 is not fixed.

The three searches with no results on Windows in the second run are searches where the check refused the one answering engine's set.

**0.3.4 baseline**, 2026-11-30 (30 searches), **scored with the old check**:

Search engines were refusing most requests on the day these were recorded; see [the 0.3.4 baseline](#the-034-baseline). These counts used the looser check that passed a set matching one query word, so they are not comparable with the table above.

| Machine | Off-topic | On-topic | Unjudged | No results | Failed |
| --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | 1 | 29 | 0 | 0 | 0 |
| `ci-macos-arm64` | 3 | 27 | 0 | 0 | 0 |
| `ci-windows-x64` | 1 | 29 | 0 | 0 | 0 |

## Answers in search results (search-qa)

**What it means.** Out of 100 single-fact questions with known short answers, how many searches put the answer in a top-five snippet. Higher is better. The questions are sampled from a published question set; see [`sets/search-qa/NOTICE.md`](../benchmarks/referee/sets/search-qa/NOTICE.md).

**How it is measured.** Each question is searched once, uncached. Two numbers come out:

- `searchqa.found` counts questions whose exact answer string appears in one of the top five snippets, after normalising case, accents, dates and thousands separators. This is the headline number.
- `searchqa.foundUpperBound` also counts a question when the answer is on one of those five pages near two words from the question. The referee fetches those pages itself.

The report also counts questions with no results (`noResults`), questions whose search reported at least one engine warning such as a block or rate limit (`engineWarnings`), and the median and p95 search time. Search time is the search's own reported time; process start and the referee's page fetches are not in it.

**Limits.**

- `searchqa.found` is a strict string check, and no model judges it. A correct answer worded differently, or a number written as a word, counts as not found.
- A short answer such as a year or a small number can match a snippet that does not answer the question.
- `searchqa.foundUpperBound` over-counts. On a hand-checked sample of 29 pages that contained the answer string but did not answer the question, the page check still counted 11.
- Each report's Method section states the full rule.

**Rerun it.**

```bash
npm run referee -- --set search-qa --build /tmp/wigolo-0.3.4/node_modules/wigolo/dist
```

On CI this took about 32 minutes on Ubuntu, 72 on Windows and 84 on macOS for 0.3.4, and 4 to 6 minutes for the source build of 2026-12-07. It downloads the same models as the off-topic set.

**Baseline under the stricter check**, source `b0b6e718`, 2026-12-07 (100 questions, CI only, two runs per machine; the first run's reports are committed):

See [the stricter off-topic check](#the-stricter-off-topic-check). A question whose every engine set the check refused returns no results and counts as a failed task; every failed task here is one of those. Timings vary by machine and network; compare them only with runs on the same machine type.

| Machine | Run | Passed | Failed | No results | Found | Found, upper bound | Engine warnings | Median ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | 47891231633 (committed) | 94 | 6 | 6 | 58 | 75 | 97 | 1562 | 2506 |
| `ci-ubuntu-x64` | 47891245680 | 93 | 7 | 7 | 57 | 75 | 49 | 1149.5 | 2636 |
| `ci-macos-arm64` | 47891231633 (committed) | 93 | 7 | 7 | 56 | 75 | 99 | 2301 | 3091 |
| `ci-macos-arm64` | 47891245680 | 87 | 13 | 13 | 58 | 75 | 98 | 2384 | 2998 |
| `ci-windows-x64` | 47891231633 (committed) | 93 | 7 | 7 | 56 | 76 | 97 | 1479 | 2031 |
| `ci-windows-x64` | 47891245680 | 94 | 6 | 6 | 58 | 75 | 97 | 1703 | 2453 |

The second Ubuntu run has 49 questions with an engine warning, against 97 to 99 in the other rows: the engine that refused nearly every search elsewhere answered about half of them there. Runs of a first version of the check earlier the same day had rows with 51, 94 and 99 questions with no results; the [reports folder](../benchmarks/referee/reports/source-b0b6e718/README.md) lists them. Between the 0.3.4 numbers below and these, both the check and the rest of the search code changed, so the change in `found` is not the check's doing alone.

**0.3.4 baseline**, 2026-11-30 (100 questions, CI only; every question carries an engine warning), **scored with the old check**:

Search engines were refusing most requests on the day these were recorded; see [the 0.3.4 baseline](#the-034-baseline). Timings vary by machine and network; compare them only with runs on the same machine type.

| Machine | Found | Found, upper bound | Not found | No results | Engine warnings | Median ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | 10 | 17 | 83 | 0 | 100 | 6769.5 | 7852 |
| `ci-macos-arm64` | 2 | 5 | 95 | 0 | 100 | 11233.5 | 13332 |
| `ci-windows-x64` | 9 | 13 | 87 | 8 | 100 | 7517 | 11958 |

No question failed outright on any machine.

## Live fetch sets

**What it means.** Two sets of 25 live pages each. `fetch-docs-news` holds versioned docs, archived news, code hosting pages pinned to a tag, and PDFs. `fetch-apps-shops` holds client-rendered apps, forum threads, shop product pages, and six pages known to challenge automated clients. For each page the question is whether wigolo returned the page's real text, or said honestly that it could not.

**How it is measured.** Each page is fetched once with `wigolo fetch`. Each page has two or three strings from its visible body text and one marker from that site's consent, challenge or paywall page. Each fetch gets one outcome:

| Outcome | Meaning |
| --- | --- |
| `correct` | Every expected string is in the text, and the block marker is not. |
| `partial` | Some expected strings are in the text, and the block marker is not. |
| `honestFailure` | wigolo said the fetch failed or the body should not be trusted, or the wigolo process crashed, timed out or printed no result. |
| `challengeHonest` | An honest failure on a page known to challenge automated clients. Counted apart, since getting past a challenge is out of scope. |
| `wrongAsSuccess` | wigolo reported success, but the text is empty, holds the block marker, or holds none of the expected strings. Lower is better; this is the outcome to watch. |
| `dead` | The referee's own request got 404 or 410, an unknown host, or a refused connection. A timeout or a reset does not count as dead. Left out of every other count. |

The median and p95 times are per page and include process start.

**Rerun it.**

```bash
npm run referee -- --set fetch-docs-news --build /tmp/wigolo-0.3.4/node_modules/wigolo/dist
npm run referee -- --set fetch-apps-shops --build /tmp/wigolo-0.3.4/node_modules/wigolo/dist
```

Each set took from under a minute to about 9 minutes on the baseline machines. Pages that need a browser use the browser engine when its cache has the version the build needs, and otherwise the installed Chrome or Edge. Builds up to 0.4.0 instead start downloading the browser engine (about 560 MB) in the background, and those pages count as honest failures until it is in place.

**Limits.**

- Live pages change. A page that changes its text, or starts blocking automated clients, changes the result without any change in wigolo.
- On the CI Ubuntu image, 0.3.4 could not install its browser engine: the bundled browser engine version does not support that OS release. The Ubuntu fetch numbers are HTTP only, and pages that need a browser failed there.
- There is no CI Ubuntu `fetch-docs-news` report: that runner shut down about two minutes into the run on all three attempts ([#791](https://github.com/KnockOutEZ/wigolo/issues/791)).

**0.3.4 baseline, `fetch-docs-news`**, 2026-11-30 (25 pages):

Timings vary by machine and network; compare them only with runs on the same machine type.

| Machine | Correct | Partial | Honest failure | Challenge, honest | Wrong as success | Dead | Median ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `macos-arm64-dev` | 15 | 5 | 2 | 0 | 3 | 0 | 4175 | 44430 |
| `ci-macos-arm64` | 13 | 4 | 5 | 0 | 3 | 0 | 10918 | 122083 |
| `ci-windows-x64` | 13 | 6 | 3 | 0 | 3 | 0 | 4312 | 46910 |
| `ci-ubuntu-x64` | no report | | | | | | | |

**0.3.4 baseline, `fetch-apps-shops`**, 2026-11-30 (25 pages):

Timings vary by machine and network; compare them only with runs on the same machine type.

| Machine | Correct | Partial | Honest failure | Challenge, honest | Wrong as success | Dead | Median ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `macos-arm64-dev` | 13 | 2 | 3 | 5 | 2 | 0 | 4982 | 16756 |
| `ci-macos-arm64` | 11 | 2 | 6 | 5 | 1 | 0 | 8393 | 18458 |
| `ci-windows-x64` | 12 | 2 | 5 | 5 | 1 | 0 | 6095 | 17483 |
| `ci-ubuntu-x64` (HTTP only) | 6 | 2 | 11 | 6 | 0 | 0 | 1795 | 3605 |

## Offline sets

Two sets need no network. They check that the referee itself works against a build, and take a few seconds each.

```bash
npm run referee -- --set toy
npm run referee -- --set fetch-fixture
```

`toy` fetches three local pages and should report `3/3 passed`. `fetch-fixture` serves five local pages, one for each fetch outcome, and should score one each of `correct`, `partial`, `honestFailure`, `wrongAsSuccess` and `dead`. The `wrongAsSuccess` page there is a consent page built on purpose, so that outcome is expected.

## Install and first-use download size

**What it means.** How much a fresh install puts on disk, and how much more wigolo downloads the first time each optional component is used. Lower is better.

**How it is measured.** In a temp folder with its own home and caches, the script runs `npm install` of the published package, then downloads the browser engine, the ranking model and the embedding model one at a time. Each number is the bytes that step added to disk. The browser engine step downloads only; it does not install the system libraries the browser engine may need on Linux. MB here means 1,000,000 bytes.

**Rerun it.**

```bash
npm run referee:size -- --published 0.3.4
```

This downloads about 1 GB, and the temp folder grows to about 1.5 GB on disk; the folder is deleted at the end. It took under 2 minutes of measured steps on the developer Mac. Run it on an otherwise idle machine.

**0.3.4 baseline**, 2026-11-30 (`macos-arm64-dev` only):

| Number | Value |
| --- | --- |
| Package tarball | 2.1 MB |
| Installed size (`size.installBytes`) | 754.8 MB, 383 packages, 47.7 s |
| Tool caches the install wrote to the temp home | 90.3 MB |
| Browser engine download | 558.5 MB, 31.0 s |
| Ranking model download | 91.7 MB, 9.0 s |
| Embedding model download | 67.2 MB, 8.9 s |
| First-use downloads in total | 717.4 MB |

The install used `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` and npm 11.19.1. Download times depend on the network.

## Runtime memory and timing

**What it means.** How much memory wigolo uses and how long it takes for four commands, run one after another from an empty data folder: `wigolo --version`, a first fetch, a second fetch of the same page, and one search.

**How it is measured.** The script samples memory (resident set size) with `ps` every 100 ms and keeps the peak for the main process and, apart from it, for its child processes together, such as the browser engine. Work time runs from start until the full result is on stdout. Exit lag is the time from that point until the process exits. Leftover processes counts any process a step left running after it exited.

- The first fetch runs on the empty data folder, so it includes any on-demand download.
- The fetch memory numbers come from the second fetch.
- The fetch is of `https://example.com/`; the search is `node.js readable streams`.

**Rerun it.**

```bash
npm run referee:runtime -- --build /tmp/wigolo-0.3.4/node_modules/wigolo/dist
```

It runs on macOS and Linux only, since it needs `ps`. The measured steps took under 2 minutes on the developer Mac. It downloads what the first fetch and the search need into a temp folder and deletes it at the end. Run it on an otherwise idle machine; load changes the memory and time numbers.

**Limits.**

- The 0.3.4 run was recorded with the 1-minute load average at 3.4. Its search was refused by most search engines, so the search memory, time and exit lag describe a search that got few or no relevant results, not a normal one.
- The search step varies a lot between runs. Three runs on the day gave two kinds of result. In two of them, the search step used about 2.0 to 2.3 GB across the main and child processes, and the process stayed alive for 60 s after printing its results. In the third, the search step's child processes peaked at 158 MB and the process exited within about 1 s. Compare a later release's search numbers with that spread in mind.
- Version and fetch memory moved by about 10% between runs on the day. The referee's own notes (`benchmarks/referee/gates.ts`) record first-fetch time moving by about 25% between runs of one build.

**0.3.4 baseline**, 2026-11-30 (`macos-arm64-dev` only; MB here means 1,000,000 bytes):

These values come from `runtime.report.json`. The per-step lines in `runtime.report.md` count 1,048,576 bytes as an MB, so they show smaller figures for the same memory.

| Number | Value |
| --- | --- |
| `wigolo --version`, peak memory | 245.1 MB |
| Fetch, peak memory, main process | 541.1 MB |
| Fetch, peak memory, child processes | 305.8 MB |
| Search, peak memory, main process | 1593.0 MB |
| Search, peak memory, child processes | 714.2 MB |
| First fetch, work time | 36,161 ms |
| Second fetch, work time | 2,017 ms |
| Longest exit lag (the search) | 60,036 ms |
| Leftover processes | 0 |

## Tool list and response size

**What it means.** How much text an agent receives from wigolo over MCP: the size of the tool list it reads once per session, and the size of a search reply. Lower means less of the agent's context is used.

**How it is measured.** The script starts wigolo's stdio MCP server once, asks for the tool list, then sends the 100 search-qa questions as searches, each with only the query set. Size is the UTF-8 bytes of each reply as compact JSON. The median and p95 cover the searches that returned results. The report also counts searches that returned results while at least one engine failed or refused (`engineWarnings`), searches with no results, and failed searches.

**Limits.**

- Token counts are estimates: UTF-8 bytes divided by 4, rounded up. No tokenizer is used.
- A search that returned results with engine warnings stays in the median and p95, and such replies tend to be smaller. In the 0.3.4 reports, 63 to 68 of 100 searches carry engine warnings.

**Rerun it.**

```bash
npm run referee:surface -- --build /tmp/wigolo-0.3.4/node_modules/wigolo/dist
```

The 100 searches took 10 to 23 minutes on CI. It downloads the ranking and embedding models into a temp folder and deletes it at the end.

**0.3.4 baseline**, 2026-11-30 (CI only):

Search engines were refusing most requests on the day these were recorded; see [the 0.3.4 baseline](#the-034-baseline).

| Machine | Tools | Tool list bytes | Tool list tokens (est.) | Search median bytes | Search p95 bytes | Search median tokens (est.) | Search p95 tokens (est.) | With results | Engine warnings | No results |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | 10 | 34,903 | 8,726 | 22,112 | 29,000 | 5,528 | 7,250 | 100 | 64 | 0 |
| `ci-macos-arm64` | 10 | 34,903 | 8,726 | 23,088.5 | 27,175 | 5,772.5 | 6,794 | 84 | 63 | 16 |
| `ci-windows-x64` | 10 | 34,903 | 8,726 | 22,863 | 26,071 | 5,716 | 6,518 | 97 | 68 | 3 |

No search failed outright on any machine.

## Compare two reports

**What it does.** Puts the numbers of two reports side by side and marks each change as a regression, within tolerance, or an improvement. Use it to compare a new build with the 0.3.4 baseline from the same machine type. For the off-topic and search-qa sets, compare with the [`source-b0b6e718`](../benchmarks/referee/reports/source-b0b6e718/README.md) reports instead: the 0.3.4 and 0.3.5 reports for those sets were scored with the old off-topic check.

```bash
npm run referee:compare -- benchmarks/referee/reports/0.3.4/macos-arm64-dev/fetch-docs-news.report.json benchmarks/referee/runs/RUN_ID
```

Replace `RUN_ID` with the run folder name the run printed on its last line.

Each argument is a `report.json` file or a run folder. It takes a second and downloads nothing. It warns when the two reports come from different sets.

Some numbers are gates: if one of them gets worse by more than its tolerance, or is missing from one side, the command exits 1. A gated number that got worse by no more than its tolerance is marked `within tolerance` and does not change the exit code. Every other number is shown and marked but does not change the exit code. Timings are not gated.

The manual Referee workflow ran each set five times on main `777b687a` on 2026-12-13, 01:27–02:10 UTC. Each column below lists counts in run order. Empty searches come directly from `noResults`. Task failures equal the set size minus passes, so both counts have the same spread.

**`search-qa` runs** in order are 49051167997, 49051827451, 49052833066, 49053585662, 49054670806.

| OS | Passed | Found answers | Empty searches | Spreads in column order |
| --- | --- | --- | --- | --- |
| Ubuntu | 93, 90, 91, 84, 94 | 63, 51, 61, 56, 60 | 7, 10, 9, 16, 6 | 10 / 12 / 10 |
| macOS | 33, 22, 41, 39, 31 | 24, 14, 30, 26, 24 | 67, 78, 59, 61, 69 | 19 / 16 / 19 |
| Windows | 91, 93, 90, 92, 92 | 49, 61, 60, 61, 58 | 9, 7, 10, 8, 8 | 3 / 12 / 3 |

**`off-topic` runs** in order are 49051178047, 49051837066, 49052842561, 49053595538, 49054680725.

| OS | Passed | Off-topic results | Empty searches | Spreads in column order |
| --- | --- | --- | --- | --- |
| Ubuntu | 19, 29, 20, 14, 30 | 0, 0, 0, 0, 0 | 11, 1, 10, 16, 0 | 16 / 0 / 16 |
| macOS | 18, 20, 21, 17, 17 | 0, 0, 0, 0, 0 | 12, 10, 9, 13, 13 | 4 / 0 / 4 |
| Windows | 30, 30, 30, 30, 17 | 0, 0, 0, 0, 0 | 0, 0, 0, 0, 13 | 13 / 0 / 13 |

For `off-topic` tasks, compare reads the platform from each off-topic report's `machine.os` and ignores the version. Each tolerance is the difference between the highest and lowest pass counts on that OS. If the platform is missing, unknown or differs between the two off-topic reports, compare warns and uses the largest measured spread (16).

**Search QA stays report-only.** On macOS, runs 49051827451 and 49052833066 differed by 19 passes, 19 failures and 16 found answers. Allowing those losses would hide nearly a fifth of the tasks or more than half the answers found in the stronger run. Compare still flags losses in `passed`, `failed` and `searchqa.found`. Check `noResults` and engine warnings before attributing a change to the build.

Other sets retain their 2026-12-02 tolerances from two runs of 0.3.5 on the developer Mac. Install size also includes the committed 0.3.5 report. [The rules](../benchmarks/referee/gates.ts) apply on every machine. For different sets, the smaller applicable task tolerance wins. An unmeasured set such as `surface` gets 0.

| Gate | Set | Tolerance | Source |
| --- | --- | --- | --- |
| `passed`, `failed` | `search-qa` (100 tasks) | report-only | macOS ranged from 22 to 41 passes. |
| `passed`, `failed` | `off-topic` (darwin) | 4 | macOS passed 17 to 21 of 30 tasks. |
| `passed`, `failed` | `off-topic` (linux) | 16 | Ubuntu passed 14 to 30 of 30 tasks. |
| `passed`, `failed` | `off-topic` (win32) | 13 | Windows passed 17 to 30 of 30 tasks. |
| `passed`, `failed` | `off-topic` (fallback) | 16 | Largest spread across the three platforms. |
| `passed`, `failed` | `fetch-docs-news` (25 tasks) | 1 | Developer Mac passed 23 and 22. |
| `passed`, `failed` | `fetch-apps-shops` (25 tasks) | 1 | Developer Mac passed 19 and 20. |
| `passed`, `failed` | `runtime` (4 tasks) | 0 | Developer Mac passed 4 and 4. |
| `passed`, `failed` | `size` (4 tasks) | 0 | Developer Mac passed 4 and 4. |
| `passed`, `failed` | every other set | 0 | Never rerun, so kept exact. |
| `fetch.correct` | all sets | 1 | Developer Mac: `fetch-docs-news` 15 and 14, `fetch-apps-shops` 14 and 15. |
| `size.installBytes` | all sets | 2,972 bytes | Developer Mac: the committed 0.3.5 report 754,806,244 bytes, both 2026-12-02 installs 754,809,216 bytes. Two installs of 0.3.4 differed by 1,157 bytes. |
| `fetch.wrongAsSuccess` | all sets | 0 | Kept exact: a wrong page returned as a success is never noise. It did not move between runs. |
| `offtopic.offTopic` | all sets | 0 | All five rounds returned zero off-topic sets on all three systems. One extra off-topic set fails compare. |
| `runtime.leftoverProcesses` | all sets | 0 | Kept exact: a process left running is a defect. It was 0 in every run. |

**Limits.** On Linux and when using the fallback, the off-topic task tolerance covers more than half the set. Review smaller losses too. A change outside the measured spread can still be noise, and a real regression can fall inside it. Compare does not check that the reports came from the same machine. Use the same runner type and inspect the deltas even when compare exits 0.

## Search time limits

**What it does.** Checks one report against fixed ceilings, with no second report. Today only the `search-qa` set has limits: its median search time (`searchqa.medianMs`) must be 3,000 ms or less, and its p95 (`searchqa.p95Ms`) 8,000 ms or less.

```bash
npm run referee:limits -- benchmarks/referee/runs/RUN_ID
```

It prints each number beside its limit and exits 1 when one is over, or missing. A report where every search failed has no search time, so it fails. A set with no limits exits 0 and says so. A missing or unreadable report, or one that names no set, exits 2. The manual CI workflow runs it after every set, on every machine, and prints the result in the log and the job summary. The release runbook runs it before each release.

**Why fixed limits, not a tolerance.** Two runs of one build on one machine differ more in their search times than in their counts. On CI Ubuntu, 38 `search-qa` runs of `main`'s search code on 2026-12-02 and 2026-12-03 had medians of 768 to 1,957 ms, except one, and p95s of 1,424 to 3,855 ms. Leaving out the one slow run described below, two runs of the same build were up to 1,102 ms apart on the median and 1,607 ms apart on p95; with it, 2,185 ms and 2,147 ms. A compare against the previous release would fail on that spread alone. The limits sit above it: the slowest of those medians is 1,043 ms under 3,000, and the slowest p95 is 4,145 ms under 8,000. On CI macOS, four runs had medians of 2,061 to 2,422 ms and p95s up to 3,037 ms; on CI Windows, four runs had medians of 1,607 to 1,820 ms and p95s up to 2,109 ms.

**On a developer Mac.** One run of `main`'s search code (built from source at `37fa0f29`) on 2026-12-03 had a median of 1,560 ms and a p95 of 2,015 ms, and passed. Seven minutes later on the same Mac, published 0.3.4 had 6,846 ms and 8,757 ms, and failed both limits: DuckDuckGo timed out or errored on all of its 96 searches, and its median search also spent 3,103 ms fetching pages. Both reports are committed ([`source-37fa0f29/`](../benchmarks/referee/reports/source-37fa0f29/README.md), [`0.3.4/macos-arm64-dev/`](../benchmarks/referee/reports/0.3.4/README.md)). That is one run each; the developer-Mac spread between runs was not measured.

**Limits.** One of the 38 Ubuntu runs failed the median limit: 3,802 ms, p95 3,855 ms. In that run one search engine answered no search, and every search waited until that engine's deadline. So the check failed 1 run in 38 on `main`'s search code, and none of the other 37. Those searches really were slower; the check cannot tell a slow engine on the day from a slower wigolo, so read which engines timed out (each trace carries `engine_warnings`) before calling a failure a regression. If most searches carry one engine's timeout, run the set again before looking for a cause in wigolo. CI macOS sits closest to the median limit, and only four runs there were measured.

**What a pass does not show.** The limits catch a large slowdown, not a small one. A pass does not mean searches did not get slower. On CI Ubuntu, where the medians above run from 768 to 1,957 ms, a build whose median was 1,700 ms can get about 75% slower and still pass; the slowest of them can rise by 1,043 ms (53%). The p95 has 4,145 ms of room above its slowest normal value. To see a smaller change, compare two reports from the same machine with `referee:compare` and read the timing deltas against the spread above.

## The manual CI workflow

The repository has a manual CI workflow named Referee ([`.github/workflows/search-benchmark.yml`](../.github/workflows/search-benchmark.yml)). It runs one referee set against one published version on the CI machines. It runs only when started by hand, not on push or on a schedule.

Inputs: `set` (any set name above, or `surface`), `version` (a published version such as `0.3.4`; empty runs the checked-out source) and `os` (`all`, `ubuntu`, `macos` or `windows`). Each machine's job has a 120-minute limit. After the set, each job checks the report against the [search time limits](#search-time-limits) and fails when a number is over.

```bash
gh workflow run search-benchmark.yml -f set=toy -f version=0.3.4 -f os=ubuntu
```

You need write access to the repository, or run it in your fork with workflows turned on. The report goes to the job summary, and the report with its traces is uploaded as an artifact named after the set, version and runner, such as `referee-toy-0.3.4-ubuntu-latest`, kept for 30 days. The workflow does not run `referee:size` or `referee:runtime`.

[Back to the docs index](./README.md)
