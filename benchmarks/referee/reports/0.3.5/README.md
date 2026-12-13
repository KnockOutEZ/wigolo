# Referee reports: wigolo 0.3.5

Reports from running the referee against the published `wigolo@0.3.5` from npm, recorded on 2026-11-30, the day it
was published (the CI macOS `search-qa` report is from a rerun on 2026-12-01). They sit beside the [0.3.4 baseline](../0.3.4/README.md), recorded earlier the same day, and are compared
with it below using `npm run referee:compare -- <0.3.4 report.json> <0.3.5 report.json>`.

Read the Notes below before quoting a search number: search engines were still refusing or rate-limiting many
requests on every machine.

Each file is `<set>.report.md` (readable summary) and `<set>.report.json` (the same numbers, for compare). Raw
traces and page bodies are not kept.

## Folders

| Folder | Machine | How the reports were produced |
| --- | --- | --- |
| `macos-arm64-dev/` | A developer Mac (Apple silicon) | Locally, one run at a time, from this repository with 0.3.5 installed in a temp folder (see below). |
| `ci-ubuntu-x64/` | CI, `ubuntu-latest` | The manual "Referee" workflow, inputs `set=<set>`, `version=0.3.5`, `os=all`, one workflow run per set. |
| `ci-macos-arm64/` | CI, `macos-latest` | Same workflow runs as above. |
| `ci-windows-x64/` | CI, `windows-latest` | Same workflow runs as above. |

Workflow runs, all started from `main` at the 0.3.5 release merge:

| Set | Run |
| --- | --- |
| `off-topic` | 46465670782 |
| `search-qa` | 46465689347 (Ubuntu and Windows from attempt 1, macOS from attempt 2, see Notes) |
| `surface` | 46465705280 |
| `fetch-docs-news` | 46465721780 |
| `fetch-apps-shops` | 46465738993 |

A job marked failed in these runs still uploaded its report: a set run exits 1 when any task fails, and live sets
usually have some.

## Commands (developer Mac)

```bash
npm install --prefix /tmp/wigolo-0.3.5 wigolo@0.3.5     # with ONNXRUNTIME_NODE_INSTALL_CUDA=skip, as CI does
npm run referee -- --set fetch-docs-news  --build /tmp/wigolo-0.3.5/node_modules/wigolo/dist
npm run referee -- --set fetch-apps-shops --build /tmp/wigolo-0.3.5/node_modules/wigolo/dist
npm run referee:size -- --published 0.3.5
npm run referee:runtime -- --build /tmp/wigolo-0.3.5/node_modules/wigolo/dist
```

Each command ran with `WIGOLO_DATA_DIR` set to a new empty temp folder, and was started only when the 1-minute load
average was under 4 and no other referee or test run was going. The load at the start of each:
`fetch-docs-news` 3.83, `fetch-apps-shops` 3.65, `size` 3.62, `runtime` 2.73.

## 0.3.4 against 0.3.5

Numbers copied from `npm run referee:compare` for every set and machine where both versions have a report.
Timings vary with the machine, its load and the network; compare them only within one row's machine.

| Set | Machine | Number | 0.3.4 | 0.3.5 |
| --- | --- | --- | --- | --- |
| `fetch-docs-news` | `macos-arm64-dev` | Correct | 15 | 15 |
| `fetch-docs-news` | `macos-arm64-dev` | Wrong as success | 3 | 3 |
| `fetch-apps-shops` | `macos-arm64-dev` | Correct | 13 | 15 |
| `fetch-apps-shops` | `macos-arm64-dev` | Wrong as success | 2 | 2 |
| `size` | `macos-arm64-dev` | Install bytes | 754755493 | 754806244 |
| `size` | `macos-arm64-dev` | First-use download bytes | 717390970 | 717390970 |
| `runtime` | `macos-arm64-dev` | `--version` peak memory, bytes | 245137408 | 255066112 |
| `runtime` | `macos-arm64-dev` | Fetch peak memory, main, bytes | 541081600 | 483901440 |
| `runtime` | `macos-arm64-dev` | Fetch peak memory, children, bytes | 305807360 | 305807360 |
| `runtime` | `macos-arm64-dev` | Search peak memory, main, bytes | 1592967168 | missing |
| `runtime` | `macos-arm64-dev` | Search peak memory, children, bytes | 714194944 | missing |
| `runtime` | `macos-arm64-dev` | First fetch ms | 36161 | 38513 |
| `runtime` | `macos-arm64-dev` | Second fetch ms | 2017 | 2066 |
| `runtime` | `macos-arm64-dev` | Longest exit lag ms | 60036 | missing |
| `runtime` | `macos-arm64-dev` | Leftover processes | 0 | 0 |
| `off-topic` | `ci-ubuntu-x64` | Off-topic sets | 1 | 0 |
| `off-topic` | `ci-ubuntu-x64` | Searches with no results | 0 | 4 |
| `fetch-apps-shops` | `ci-ubuntu-x64` | Correct | 6 | 6 |
| `fetch-apps-shops` | `ci-ubuntu-x64` | Wrong as success | 0 | 0 |
| `surface` | `ci-ubuntu-x64` | Tool list bytes | 34903 | 34903 |
| `surface` | `ci-ubuntu-x64` | Search reply median bytes | 22112 | 21718 |
| `surface` | `ci-ubuntu-x64` | Failed searches | 0 | 5 |
| `off-topic` | `ci-macos-arm64` | Off-topic sets | 3 | 0 |
| `off-topic` | `ci-macos-arm64` | Searches with no results | 0 | 2 |
| `fetch-docs-news` | `ci-macos-arm64` | Correct | 13 | 14 |
| `fetch-docs-news` | `ci-macos-arm64` | Wrong as success | 3 | 3 |
| `fetch-apps-shops` | `ci-macos-arm64` | Correct | 11 | 13 |
| `fetch-apps-shops` | `ci-macos-arm64` | Wrong as success | 1 | 2 |
| `surface` | `ci-macos-arm64` | Tool list bytes | 34903 | 34903 |
| `surface` | `ci-macos-arm64` | Search reply median bytes | 23088.5 | 22556.5 |
| `surface` | `ci-macos-arm64` | Failed searches | 0 | 18 |
| `off-topic` | `ci-windows-x64` | Off-topic sets | 1 | 0 |
| `off-topic` | `ci-windows-x64` | Searches with no results | 0 | 1 |
| `fetch-docs-news` | `ci-windows-x64` | Correct | 13 | 13 |
| `fetch-docs-news` | `ci-windows-x64` | Wrong as success | 3 | 3 |
| `fetch-apps-shops` | `ci-windows-x64` | Correct | 12 | 13 |
| `fetch-apps-shops` | `ci-windows-x64` | Wrong as success | 1 | 2 |
| `surface` | `ci-windows-x64` | Tool list bytes | 34903 | 34903 |
| `surface` | `ci-windows-x64` | Search reply median bytes | 22863 | 21718 |
| `surface` | `ci-windows-x64` | Failed searches | 0 | 86 |
| `search-qa` | `ci-ubuntu-x64` | Found (top-five snippet) | 10 | 15 |
| `search-qa` | `ci-ubuntu-x64` | Found, upper bound | 17 | 20 |
| `search-qa` | `ci-ubuntu-x64` | Searches with no results | 0 | 1 |
| `search-qa` | `ci-ubuntu-x64` | Tasks passed | 100 | 99 |
| `search-qa` | `ci-ubuntu-x64` | Median search ms | 6769.5 | 6340.5 |
| `search-qa` | `ci-macos-arm64` | Found (top-five snippet) | 2 | 4 |
| `search-qa` | `ci-macos-arm64` | Found, upper bound | 5 | 7 |
| `search-qa` | `ci-macos-arm64` | Searches with no results | 0 | 6 |
| `search-qa` | `ci-macos-arm64` | Tasks passed | 100 | 94 |
| `search-qa` | `ci-macos-arm64` | Median search ms | 11233.5 | 7301 |
| `search-qa` | `ci-windows-x64` | Found (top-five snippet) | 9 | 2 |
| `search-qa` | `ci-windows-x64` | Found, upper bound | 13 | 2 |
| `search-qa` | `ci-windows-x64` | Searches with no results | 8 | 3 |
| `search-qa` | `ci-windows-x64` | Tasks passed | 100 | 97 |
| `search-qa` | `ci-windows-x64` | Median search ms | 7517 | 6884 |

Where compare marks a gated number as worse:

- `size`, `macos-arm64-dev`: `size.installBytes` went from 754,755,493 to 754,806,244 bytes (+50,751). The size gate is byte-exact.
- `runtime`, `macos-arm64-dev`: tasks passed went from 4 to 3. The failed task is the search step, which returned no results and exited 1 (see Notes).
- `off-topic`: tasks passed went from 30 to 26 on CI Ubuntu, 28 on CI macOS and 29 on CI Windows. The failed tasks are the searches that returned no results (4, 2 and 1).
- `fetch-apps-shops`, CI macOS and CI Windows: `fetch.wrongAsSuccess` went from 1 to 2. The added page is `shop-lego-eiffel`, an honest failure there on 0.3.4; on 0.3.5 it returned a short product summary without the expected body strings. On the developer Mac that page was `wrongAsSuccess` on both versions.
- `search-qa`: tasks passed went from 100 to 99 on CI Ubuntu, 94 on CI macOS and 97 on CI Windows. The failed tasks are searches that returned no results (1, 6 and 3; each failed task is one with no results). `searchqa.found` on CI Windows went from 9 to 2, a gated number that got worse; it rose from 10 to 15 on CI Ubuntu and from 2 to 4 on CI macOS.
- `surface`: tasks passed went from 101 to 96 on CI Ubuntu, 85 to 83 on CI macOS, and 98 to 15 on CI Windows (see Notes).

## Missing reports

| Report | Why |
| --- | --- |
| `ci-ubuntu-x64/fetch-docs-news` | The runner shut down about two minutes into the job, as it did on all three 0.3.4 attempts ([#791](https://github.com/KnockOutEZ/wigolo/issues/791)). Not rerun. |
| `macos-arm64-dev/off-topic`, `search-qa`, `surface` | Deferred, as for 0.3.4: search engines refuse the developer Mac's connection ([#790](https://github.com/KnockOutEZ/wigolo/issues/790)). An off-topic run on the developer Mac exists from the release commit's source, not the published package, so it is left out. |

## Notes

- **`search-qa` runs.** All three reports come from run 46465689347. Ubuntu and Windows are from attempt 1 (2026-11-30).
  The macOS job was cancelled in attempt 1 because no macOS runner picked it up; it was rerun on 2026-12-01 (attempt 2)
  and its report is from that rerun. All three ran all 100 questions. Every failed task in them is a search that
  returned no results (CI Ubuntu q070; CI macOS q015, q042, q043, q047, q065, q079; CI Windows q020, q042, q047), and
  every question carried an engine warning (`searchqa.engineWarnings` is 100 on every machine, as on 0.3.4). The
  `found` numbers are strict string matches. On every machine only one search engine answered each question, so this
  run cannot separate a ranking change from refusal behind the CI Windows 9 to 2 drop; CI Ubuntu, under the same
  conditions, rose from 10 to 15.
- **The CI Windows `search-qa` run did not hit the server exit of [#820](https://github.com/KnockOutEZ/wigolo/issues/820).**
  That exit shows in the CI Windows `surface` run (below). The `search-qa` job on Windows completed its 100 questions
  with no `server exited` failure.
- **Rerun for CI macOS capacity.** In the `fetch-docs-news` run, the macOS job was cancelled at first because no
  macOS runner picked it up. Only that job was rerun, once, in the same workflow run (attempt 2); the Windows report in
  that run comes from attempt 1.
- **Browser engine on CI Ubuntu.** As with 0.3.4, the browser engine was not ready during the Ubuntu fetch run: every
  fetch that needed it logged that it was still installing and fell back to HTTP, or failed. The Ubuntu fetch numbers
  are HTTP only, and pages that need a browser failed there. Search sets are not affected.
- **Search engines still refused many requests.** In the `surface` reports, 13 (CI Ubuntu), 14 (CI macOS)
  and 5 (CI Windows) of the searches that returned results carry engine warnings. The `off-topic` runs had searches
  with no results (4, 2 and 1). Read the search numbers as 0.3.5 under refusal, not as its best case.
- **CI Windows surface run.** The stdio server process exited during question 15 (`q015: failed: server exited`), and
  the 86 searches from there on failed without a reply. The report and the job log do not say why. This is
  tracked in [#820](https://github.com/KnockOutEZ/wigolo/issues/820) and was reproduced in run 46472148409. Its median and p95
  reply sizes cover the 14 searches that returned results before that. The tool list numbers are from before the exit.
- **Failed searches in the other surface runs.** On CI Ubuntu (5) and CI macOS (18), a failed search is one whose reply
  was an error of 1,844 to 2,755 bytes; all but one of the 23 carry engine warnings.
- **The off-topic count is a lenient check.** `offtopic.offTopic` counts result sets that share no terms with the
  query. A set that matches only one word of the query still counts as on-topic, so the true number of off-topic sets
  is higher than these reports show (#788). A search with no results is counted apart and is not off-topic.
- **`searchqa.found` is a strict string check.** It counts questions whose exact answer string appears in a top-five
  snippet; no model judges it. Each `search-qa` report explains the rule and its limits in its Method section.
- **Size and runtime are developer-Mac only.** The manual workflow runs the referee sets and the surface measurement;
  it does not run `referee:size` or `referee:runtime`, so there is no CI report for either.
- **The size gate is byte-exact.** Two installs of the same 0.3.4 on the same Mac differed by 1,157 bytes. The
  0.3.5 package tarball is 16,187 bytes larger than 0.3.4's; the first-use downloads are the same size.
- **The `toy` and `fetch-fixture` sets are left out on purpose.** They are offline self-checks of the referee against a
  local page server and say nothing about a wigolo version.
- **Runtime on the developer Mac.** `macos-arm64-dev/runtime.report.*` was recorded with the 1-minute load average
  at 2.73. Its search step got no results: of the 3 search engines tried, 1 answered, and it returned nothing. wigolo
  exited 1, so that step failed and the report has no search memory, search time or exit lag. The 0.3.4 search step
  varied a lot between runs (see the 0.3.4 README), so one failed run says little about 0.3.5's search memory. The
  version and fetch numbers are complete.
- **Timing depends on the machine and the network.** Durations, medians and p95 values vary between runs and
  machines; compare timings only between runs on the same machine type.
- **Live web.** The fetch and search sets hit live sites, so a page that changes or blocks automated clients can
  change a result between runs without any change in wigolo.
