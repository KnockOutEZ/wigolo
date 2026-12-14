# Referee reports: wigolo 0.4.0

Reports from running the referee against the published `wigolo@0.4.0` from npm, recorded on 2026-12-14, the day it was published. They sit beside the [0.3.5 reports](../0.3.5/README.md) and are compared with them below using `npm run referee:compare -- <0.3.5 report.json> <0.4.0 report.json>`.

Search engines answer differently from hour to hour, and DuckDuckGo refused nearly every search on every machine. Read the Notes before quoting a search number.

Each file is `<set>.report.md` (readable summary) and `<set>.report.json` (the same numbers, for compare). Raw traces and page bodies are not kept.

## Folders

| Folder | Machine | How the reports were produced |
| --- | --- | --- |
| `macos-arm64-dev/` | A developer Mac (Apple silicon) | Locally, one run at a time, from this repository with 0.4.0 installed in a temp folder (see below). |
| `ci-ubuntu-x64/` | CI, `ubuntu-latest` | The manual "Referee" workflow, inputs `set=<set>`, `version=0.4.0`, `os=all`, one workflow run per set. |
| `ci-macos-arm64/` | CI, `macos-latest` | Same workflow runs as above. |
| `ci-windows-x64/` | CI, `windows-latest` | Same workflow runs as above. |

Workflow runs, all started from `main` at the 0.4.0 release merge:

| Set | Run |
| --- | --- |
| `search-qa` | 49201593779 |
| `off-topic` | 49201597483 |
| `surface` | 49201601169 |
| `fetch-docs-news` | 49203359350 |
| `fetch-apps-shops` | 49203362826 |

A job marked failed in these runs still uploaded its report: a set run exits 1 when any task fails, and live sets usually have some.

## Commands (developer Mac)

```bash
npm install --prefix /tmp/wigolo-0.4.0 wigolo@0.4.0
npm run referee -- --set search-qa        --build /tmp/wigolo-0.4.0/node_modules/wigolo/dist
npm run referee -- --set off-topic        --build /tmp/wigolo-0.4.0/node_modules/wigolo/dist
npm run referee:surface -- --build /tmp/wigolo-0.4.0/node_modules/wigolo/dist
npm run referee -- --set fetch-docs-news  --build /tmp/wigolo-0.4.0/node_modules/wigolo/dist
npm run referee -- --set fetch-apps-shops --build /tmp/wigolo-0.4.0/node_modules/wigolo/dist
npm run referee:size -- --published 0.4.0
npm run referee:runtime -- --build /tmp/wigolo-0.4.0/node_modules/wigolo/dist
```

The fetch, size and runtime commands ran with `WIGOLO_DATA_DIR` set to a new empty temp folder; the search sets give each task its own data folder. The 1-minute load average was 6.6 to 7.5 when each of the last four started, above the limit of 4 used for 0.3.5, so their timings and memory are less comparable than their counts.

## 0.3.5 against 0.4.0

Numbers copied from the reports. Timings vary with the machine, its load and the network; compare them only within one machine.

| Set | Machine | Number | 0.3.5 | 0.4.0 |
| --- | --- | --- | --- | --- |
| `search-qa` | `macos-arm64-dev` | Found (top-five snippet) | no report | 62 |
| `search-qa` | `macos-arm64-dev` | Found, upper bound | no report | 80 |
| `search-qa` | `macos-arm64-dev` | Searches with no results | no report | 6 |
| `search-qa` | `macos-arm64-dev` | Median search ms | no report | 1368.5 |
| `search-qa` | `macos-arm64-dev` | p95 search ms | no report | 3516 |
| `off-topic` | `macos-arm64-dev` | Off-topic sets | no report | 0 |
| `off-topic` | `macos-arm64-dev` | On-topic sets | no report | 37 |
| `off-topic` | `macos-arm64-dev` | Searches with no results | no report | 0 |
| `fetch-docs-news` | `macos-arm64-dev` | Correct | 15 | 15 |
| `fetch-docs-news` | `macos-arm64-dev` | Wrong as success | 3 | 3 |
| `fetch-apps-shops` | `macos-arm64-dev` | Correct | 15 | 16 |
| `fetch-apps-shops` | `macos-arm64-dev` | Wrong as success | 2 | 2 |
| `surface` | `macos-arm64-dev` | Tool list bytes | no report | 34723 |
| `surface` | `macos-arm64-dev` | Search reply median bytes | no report | 6511 |
| `surface` | `macos-arm64-dev` | Failed or refused searches | no report | 9 |
| `size` | `macos-arm64-dev` | Install bytes | 754806244 | 748462666 |
| `runtime` | `macos-arm64-dev` | `--version` peak memory, bytes | 255066112 | 248299520 |
| `runtime` | `macos-arm64-dev` | First fetch ms | 38513 | 31967 |
| `runtime` | `macos-arm64-dev` | Leftover processes | 0 | 0 |
| `search-qa` | `ci-ubuntu-x64` | Found (top-five snippet) | 15 | 58 |
| `search-qa` | `ci-ubuntu-x64` | Found, upper bound | 20 | 77 |
| `search-qa` | `ci-ubuntu-x64` | Searches with no results | 1 | 10 |
| `search-qa` | `ci-ubuntu-x64` | Median search ms | 6340.5 | 1276.5 |
| `search-qa` | `ci-ubuntu-x64` | p95 search ms | 7854 | 5410 |
| `off-topic` | `ci-ubuntu-x64` | Off-topic sets | 0 | 0 |
| `off-topic` | `ci-ubuntu-x64` | On-topic sets | 24 | 23 |
| `off-topic` | `ci-ubuntu-x64` | Searches with no results | 4 | 14 |
| `fetch-docs-news` | `ci-ubuntu-x64` | Correct | no report | 11 |
| `fetch-docs-news` | `ci-ubuntu-x64` | Wrong as success | no report | 2 |
| `fetch-apps-shops` | `ci-ubuntu-x64` | Correct | 6 | 9 |
| `fetch-apps-shops` | `ci-ubuntu-x64` | Wrong as success | 0 | 0 |
| `surface` | `ci-ubuntu-x64` | Tool list bytes | 34903 | 34723 |
| `surface` | `ci-ubuntu-x64` | Search reply median bytes | 21718 | 6215 |
| `surface` | `ci-ubuntu-x64` | Failed or refused searches | 5 | 9 |
| `search-qa` | `ci-macos-arm64` | Found (top-five snippet) | 4 | 55 |
| `search-qa` | `ci-macos-arm64` | Found, upper bound | 7 | 74 |
| `search-qa` | `ci-macos-arm64` | Searches with no results | 6 | 9 |
| `search-qa` | `ci-macos-arm64` | Median search ms | 7301 | 1491.5 |
| `search-qa` | `ci-macos-arm64` | p95 search ms | 8826 | 5987 |
| `off-topic` | `ci-macos-arm64` | Off-topic sets | 0 | 0 |
| `off-topic` | `ci-macos-arm64` | On-topic sets | 28 | 37 |
| `off-topic` | `ci-macos-arm64` | Searches with no results | 2 | 0 |
| `fetch-docs-news` | `ci-macos-arm64` | Correct | 14 | 13 |
| `fetch-docs-news` | `ci-macos-arm64` | Wrong as success | 3 | 3 |
| `fetch-apps-shops` | `ci-macos-arm64` | Correct | 13 | 14 |
| `fetch-apps-shops` | `ci-macos-arm64` | Wrong as success | 2 | 1 |
| `surface` | `ci-macos-arm64` | Tool list bytes | 34903 | 34723 |
| `surface` | `ci-macos-arm64` | Search reply median bytes | 22556.5 | 6327 |
| `surface` | `ci-macos-arm64` | Failed or refused searches | 18 | 9 |
| `search-qa` | `ci-windows-x64` | Found (top-five snippet) | 2 | 60 |
| `search-qa` | `ci-windows-x64` | Found, upper bound | 2 | 79 |
| `search-qa` | `ci-windows-x64` | Searches with no results | 3 | 9 |
| `search-qa` | `ci-windows-x64` | Median search ms | 6884 | 1276.5 |
| `search-qa` | `ci-windows-x64` | p95 search ms | 8882 | 7065 |
| `off-topic` | `ci-windows-x64` | Off-topic sets | 0 | 0 |
| `off-topic` | `ci-windows-x64` | On-topic sets | 29 | 36 |
| `off-topic` | `ci-windows-x64` | Searches with no results | 1 | 1 |
| `fetch-docs-news` | `ci-windows-x64` | Correct | 13 | 13 |
| `fetch-docs-news` | `ci-windows-x64` | Wrong as success | 3 | 3 |
| `fetch-apps-shops` | `ci-windows-x64` | Correct | 13 | 15 |
| `fetch-apps-shops` | `ci-windows-x64` | Wrong as success | 2 | 1 |
| `surface` | `ci-windows-x64` | Tool list bytes | 34903 | 34723 |
| `surface` | `ci-windows-x64` | Search reply median bytes | 21718 | 6144.5 |
| `surface` | `ci-windows-x64` | Failed or refused searches | 86 | 52 |

The 0.3.5 reports have no developer-Mac `search-qa`, `off-topic` or `surface` report. 0.3.5 was run back to back with a 0.4.0 release candidate on the same Mac the same night (not kept here):

- `search-qa`: 0.3.5 found 4, returned no results for 72 questions, with a median of 3531 ms and a p95 of 7033 ms.
- `off-topic`: 0.3.5 returned 5 off-topic sets, 4 on-topic and 26 with no results.
- `surface`: 0.3.5 failed 70 of 100 searches, with a median reply of 20,320 bytes.

## Where compare marks a gated number as worse

- **`search-qa` tasks passed went down on every CI machine.** A failed task is a search that returned no results. In 0.3.5 the off-topic check let more sets through, and a search whose set is refused now returns none. `searchqa.found`, the gated quality number, rose on every machine.
- **`off-topic` on CI Ubuntu: on-topic went from 24 to 23 of a larger set (37 queries, 30 in 0.3.5), and 14 searches returned no results.** No off-topic set was returned on any machine. The Ubuntu runner cannot start Edge for the browser search (see Notes), so a search that every direct engine refused returns nothing there.
- **`surface`: failed searches went from 5 to 9 on CI Ubuntu, and were 52 on CI Windows (86 in 0.3.5).** In 0.4.0 these are searches that returned an error result with engine warnings, which is how a refused set or an all-engines refusal comes back. In 0.3.5 most such searches returned the off-topic set as a success.
- **`fetch-apps-shops` on CI macOS: tasks passed went from 18 to 16.** `fetch.correct` rose from 13 to 14 and `fetch.wrongAsSuccess` fell from 2 to 1. Of the pages that changed, `shop-lego-eiffel` went from wrong-as-success to an honest failure. `challenge-walmart-lodge-skillet` (now an honest challenge) and `shop-raspberrypi-5` (now an honest failure) were refused by the live sites in this run.

## Notes

- **The phase target of 85 found is not met.** 0.4.0 found 55 to 62 here, against 2 to 15 for 0.3.5.
- **DuckDuckGo refused nearly every search, with 403s and 202 challenges.** Bing decides most results. When Bing also refuses, a search tries the browser search through an installed Edge or Chrome.
- **On the Ubuntu runner Edge never starts.** The runner's sandbox settings block the browser's own sandbox, and wigolo does not turn the browser sandbox off.
- **On the Windows runner, a cold Edge start took 11 to 15 s in some runs.** Each `search-qa` question starts a new process, so every browser search there starts from cold. [#1031](https://github.com/KnockOutEZ/wigolo/issues/1031) tracks this.
- **Developer Mac runtime.** `--version` peak memory is 248 MB, against the Phase 2 target of 80 MB ([#1033](https://github.com/KnockOutEZ/wigolo/issues/1033)). Fetch peak memory rose from 484 MB to 540 MB under the higher load noted above. No process was left over.
