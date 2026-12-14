# Referee baseline: wigolo 0.3.4

Reports from running the referee against the published `wigolo@0.3.4` from npm, recorded on 2026-11-30. Later
releases are compared against these with `npm run referee:compare -- <this report.json> <new report.json>`.

Read the Notes below before quoting a search number: on the day of the baseline, search engines were refusing or
rate-limiting most requests on every machine.

Each file is `<set>.report.md` (readable summary) and `<set>.report.json` (the same numbers, for compare). Raw
traces and page bodies are not kept.

## Folders

| Folder | Machine | How the reports were produced |
| --- | --- | --- |
| `macos-arm64-dev/` | A developer Mac (Apple silicon) | Locally, one run at a time, from this repository with 0.3.4 installed in a temp folder (see below). |
| `ci-ubuntu-x64/` | CI, `ubuntu-latest` | The manual "Referee" workflow, inputs `set=<set>`, `version=0.3.4`, `os=all`. |
| `ci-macos-arm64/` | CI, `macos-latest` | Same workflow run as above. |
| `ci-windows-x64/` | CI, `windows-latest` | Same workflow run as above. |

The `search-qa` and `surface` CI reports come from two workflow runs (one per set) started from this branch, where the job time limit
was 85 minutes instead of 30 (it is 120 now, for headroom): the `search-qa` jobs took about 32 minutes on the Ubuntu runner, 72 on Windows and 84
on macOS.

## Commands (developer Mac)

```bash
npm install --prefix /tmp/wigolo-034 wigolo@0.3.4     # with ONNXRUNTIME_NODE_INSTALL_CUDA=skip, as CI does
npm run referee -- --set fetch-docs-news  --build /tmp/wigolo-034/node_modules/wigolo/dist
npm run referee -- --set fetch-apps-shops --build /tmp/wigolo-034/node_modules/wigolo/dist
npm run referee:size -- --published 0.3.4
npm run referee:runtime -- --build /tmp/wigolo-034/node_modules/wigolo/dist
```

The `search-qa` report was recorded later; its command is in the Notes.

Every referee task runs in its own temp home and data folder, so no earlier wigolo data on the machine is used.

## Notes

- **Browser engine on CI Ubuntu.** On the CI Ubuntu image, 0.3.4 could not install its browser engine (the bundled
  version does not support that OS release). The Ubuntu fetch runs therefore
  used HTTP only, and pages that need a browser failed there. Search sets are not affected.
- **CI Ubuntu fetch-docs-news was recorded later.** On 2026-11-30 that job's runner shut down about two minutes into
  the run, on all three attempts. `ci-ubuntu-x64/fetch-docs-news.report.*` comes from a later run of the same manual
  workflow on 2026-12-13 (inputs `set=fetch-docs-news`, `version=0.3.4`, `os=ubuntu`). It passed 19 of 25, using HTTP
  only for the reason in the note above; the workflow job is marked failed because not every task passed.
- **Search reports on the developer Mac.** On 2026-11-30 most search engines were refusing that connection
  (challenge pages, rate limits, refusals), so no developer-machine search report was recorded that day.
  `macos-arm64-dev/search-qa.report.*` was added later, from one run on 2026-12-03 started at 20:25 UTC with
  `npm run referee -- --set search-qa --build /tmp/wigolo-0.3.4/node_modules/wigolo/dist`, seven minutes after a run
  of the source build in [`../source-37fa0f29/`](../source-37fa0f29/README.md) on the same Mac. It passed 97 of 100;
  the 3 failed tasks (q032, q045, q073) were killed by the referee's memory limit and have no search time. 97 of the
  100 questions carry an engine warning: DuckDuckGo timed out or errored on every search it was asked (96), Mojeek
  and Marginalia refused every search they were asked, and nearly all results came from Bing. Of its 6,846 ms
  median, the median search step took 4,626 ms (DuckDuckGo's median wait was 3,501 ms) and the median page-fetch
  step 3,103 ms. The load average during the run was not recorded.
  `macos-arm64-dev/off-topic.report.*` and `macos-arm64-dev/surface.report.*` were added on 2026-12-13, from runs
  started at 14:23 and 14:35 UTC with `npm run referee -- --set off-topic --build <0.3.4 dist>` and
  `npm run referee:surface -- --build <0.3.4 dist>`. Those runs used the referee's current off-topic reading, which is
  stricter than the one used on 2026-11-30 (#788), so the developer-machine off-topic count (25 of 30 sets off-topic)
  is not directly comparable with the CI off-topic reports in this folder. In the surface run, 95 of the 100 searches
  returned results, 55 of those with an engine warning; 5 returned no results, 3 of them also with an engine warning.
- **Search engines refused the CI runners too.** In every CI `search-qa` report, every question carries at least one
  engine warning (`searchqa.engineWarnings` is 100 of 100): most general search engines refused, rate-limited or
  timed out. According to the run traces, which are not kept here, nearly all results came from a single engine. In the `surface` reports, about two thirds of the
  searches carry engine warnings (63 to 68 of 100), and some searches returned no results (16 of 100 on CI macOS, 3 on CI Windows; 8 of the 100 `search-qa` questions on CI Windows). Read these
  search numbers as 0.3.4 under heavy refusal, not as its best case.
- **The 2026-11-30 off-topic counts use a lenient check.** In the CI off-topic reports, `offtopic.offTopic` counts result sets that share no terms with the
  query. A set that matches only one word of the query still counts as on-topic, so the true number of off-topic sets
  is higher than these reports show (#788).
- **`searchqa.found` is a strict string check.** It counts questions whose exact answer string appears in a top-five
  snippet; no model judges it. Each `search-qa` report explains the rule and its limits in its Method section.
- **Size and runtime are developer-Mac only.** The manual workflow runs the referee sets and the surface measurement;
  it does not run `referee:size` or `referee:runtime`, so there is no CI report for either.
- **The `toy` and `fetch-fixture` sets are left out on purpose.** They are offline self-checks of the referee against a
  local page server and say nothing about a wigolo version.
- **Runtime on the developer Mac.** `macos-arm64-dev/runtime.report.*` was recorded with the 1-minute load average
  at 3.4. Its search step is a refused search: most search engines were refusing that connection on the day, so the
  search memory, time and exit lag describe a search that got few or no relevant results, not a normal one.
- **The runtime search step varies a lot between runs.** Three runs of this measurement on the day gave two kinds of
  result. In two of them (this report, and an earlier one recorded under heavier load) the search step used about
  2.0 to 2.3 GB across the main and child processes and the process stayed alive for 60 s after printing its results.
  In the third, the search step's child processes peaked at 158 MB and the process exited within about 1 s. Compare
  a later release's search-step numbers with that spread in mind. The version and fetch numbers were steady.
- **Timing depends on the machine and the network.** Durations, medians and p95 values vary between runs and
  machines; compare timings only between runs on the same machine type.
- **Live web.** The fetch and search sets hit live sites, so a page that changes or blocks automated clients can
  change a result between runs without any change in wigolo.
