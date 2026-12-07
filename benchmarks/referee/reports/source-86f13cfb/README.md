# Referee reports: wigolo source at 86f13cfb, stricter off-topic check

`off-topic` and `search-qa` reports from wigolo built from source at commit `86f13cfb` (branch
`cq/788-strict-offtopic`, PR #905), recorded on the CI machines on 2026-12-07. It is not a published version. These
are the first reports scored with the stricter off-topic check from
[#788](https://github.com/KnockOutEZ/wigolo/issues/788), and they are the baseline for `offtopic.*` and for the
`search-qa` tasks passed, failed and `noResults` from that change on. The maintainer approved the stricter check as
the new rule, and this re-baseline, on 2026-12-07.

## What changed in the rule

Search drops an engine's whole result set when the set does not carry the query, and the `off-topic` scorer judges
the returned set with the same check. Before #788 a set passed when any one of its top three results touched any one
query word in its title, snippet or URL. Now a set of three or more results is on-topic only when at least two of its
top three results carry, in their title or URL, half of the query's terms (rounded up, never more than two), or the
whole name the question is about when the query has no digit. "Off-topic searches" in
[`docs/measurements.md`](../../../../docs/measurements.md#off-topic-searches) states the full rule.

So a set matched on one query word, such as dictionary pages for "error" against a database error message, is now
refused. When every engine's set is refused, the search returns no results and fails with reason `off_query`. The
referee counts that search as a failed task and as `noResults`. Under the old rule most of those searches returned
the decoy set and counted as passed and on-topic. **Tasks passed are lower than in earlier reports because refused
decoy sets now count as failures.** These reports are not comparable with the 0.3.4 or 0.3.5 reports for `offtopic.*`
or for tasks passed, failed and `noResults`.

## Folders

| Folder | Machine | How the reports were produced |
| --- | --- | --- |
| `ci-ubuntu-x64/` | CI, `ubuntu-latest` | The manual "Referee" workflow, inputs `set=<set>`, `version` empty (source build), `os=all`, run on branch `cq/788-strict-offtopic` at `86f13cfb`. |
| `ci-macos-arm64/` | CI, `macos-latest` | Same workflow runs as above. |
| `ci-windows-x64/` | CI, `windows-latest` | Same workflow runs as above. |

Each set was run twice, all four runs dispatched within 10 seconds of each other, as the tolerance runs of
2026-12-02 were. The committed reports are from the first run of each set, chosen by dispatch order before either
run finished. The second run's numbers are in the tables below.

| Set | Committed run | Second run |
| --- | --- | --- |
| `off-topic` | [47865719081](https://github.com/KnockOutEZ/wigolo/actions/runs/47865719081) | [47865732395](https://github.com/KnockOutEZ/wigolo/actions/runs/47865732395) |
| `search-qa` | [47865726061](https://github.com/KnockOutEZ/wigolo/actions/runs/47865726061) | [47865741367](https://github.com/KnockOutEZ/wigolo/actions/runs/47865741367) |

Every job ran all its tasks and uploaded its report. Jobs are marked failed because a set run exits 1 when any task
fails. One of the twelve jobs (second `off-topic` run, macOS) had no failed task and passed.

## Results

`off-topic` (30 searches):

| Machine | Run | Passed | Failed | Off-topic | On-topic | Unjudged | No results |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | committed | 17 | 13 | 1 | 15 | 1 | 13 |
| `ci-ubuntu-x64` | second | 16 | 14 | 1 | 14 | 1 | 14 |
| `ci-macos-arm64` | committed | 29 | 1 | 1 | 28 | 0 | 1 |
| `ci-macos-arm64` | second | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-windows-x64` | committed | 29 | 1 | 1 | 28 | 0 | 1 |
| `ci-windows-x64` | second | 29 | 1 | 1 | 28 | 0 | 1 |

No search failed outright (`offtopic.failed` is 0 everywhere). Every failed task is a search with no results.

`search-qa` (100 questions):

| Machine | Run | Passed | Failed | No results | Found | Found, upper bound | Engine warnings | Median ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | committed | 1 | 99 | 99 | 0 | 0 | 100 | 1424 | 2672 |
| `ci-ubuntu-x64` | second | 91 | 9 | 9 | 57 | 73 | 98 | 1652 | 2890 |
| `ci-macos-arm64` | committed | 92 | 8 | 8 | 59 | 76 | 97 | 2017.5 | 3199 |
| `ci-macos-arm64` | second | 93 | 7 | 7 | 58 | 75 | 97 | 2070 | 3088 |
| `ci-windows-x64` | committed | 92 | 8 | 8 | 58 | 75 | 97 | 1491 | 1972 |
| `ci-windows-x64` | second | 6 | 94 | 94 | 1 | 1 | 100 | 1260 | 2434 |

`searchqa.failed` is 0 everywhere. Every failed task is a search with no results, reason `off_query`.

## Against the 0.3.5 reports

From `npm run referee:compare -- ../0.3.5/<machine>/<set>.report.json <machine>/<set>.report.json`. The 0.3.5
reports are the published package under the old rule, recorded on 2026-11-30 and 2026-12-01; these are `main`'s
search code a week later plus the stricter check. The change between them is not only the rule.

| Set | Machine | Number | 0.3.5 | source 86f13cfb |
| --- | --- | --- | --- | --- |
| `off-topic` | `ci-ubuntu-x64` | Passed | 26 | 17 |
| `off-topic` | `ci-ubuntu-x64` | Off-topic | 0 | 1 |
| `off-topic` | `ci-ubuntu-x64` | On-topic | 24 | 15 |
| `off-topic` | `ci-ubuntu-x64` | No results | 4 | 13 |
| `off-topic` | `ci-macos-arm64` | Passed | 28 | 29 |
| `off-topic` | `ci-macos-arm64` | Off-topic | 0 | 1 |
| `off-topic` | `ci-macos-arm64` | On-topic | 28 | 28 |
| `off-topic` | `ci-macos-arm64` | No results | 2 | 1 |
| `off-topic` | `ci-windows-x64` | Passed | 29 | 29 |
| `off-topic` | `ci-windows-x64` | Off-topic | 0 | 1 |
| `off-topic` | `ci-windows-x64` | On-topic | 29 | 28 |
| `off-topic` | `ci-windows-x64` | No results | 1 | 1 |
| `search-qa` | `ci-ubuntu-x64` | Passed | 99 | 1 |
| `search-qa` | `ci-ubuntu-x64` | No results | 1 | 99 |
| `search-qa` | `ci-ubuntu-x64` | Found | 15 | 0 |
| `search-qa` | `ci-macos-arm64` | Passed | 94 | 92 |
| `search-qa` | `ci-macos-arm64` | No results | 6 | 8 |
| `search-qa` | `ci-macos-arm64` | Found | 4 | 59 |
| `search-qa` | `ci-windows-x64` | Passed | 97 | 92 |
| `search-qa` | `ci-windows-x64` | No results | 3 | 8 |
| `search-qa` | `ci-windows-x64` | Found | 2 | 58 |

Compare exits 1 for `off-topic` on all three machines (`offtopic.offTopic` 0 to 1, and on Ubuntu tasks passed 26 to
17), for `search-qa` on Ubuntu and Windows, and exits 0 for `search-qa` on macOS (passed 94 to 92, within the
tolerance of 3).

## Notes

- **The one off-topic set.** In five of the six `off-topic` jobs the one off-topic set is
  `vue 2 vs vue 3 composition api`. The docs engine's own top three pass the check, the top three after ranking do
  not, and the referee judges the returned order. Follow-up:
  [#908](https://github.com/KnockOutEZ/wigolo/issues/908). In the second macOS run the same search came back
  on-topic.
- **Why one machine per `search-qa` run got almost nothing.** In every job DuckDuckGo refused nearly every search
  (`http_403` or a challenge page, 96 to 98 of 100), so Bing answered alone. In the committed run's Ubuntu job and the
  second run's Windows job, the check refused Bing's set on 99 and 94 of 100 questions, and those searches returned
  no results. On the other two machines in the same run, dispatched at the same moment, Bing's set was refused on 8 to
  10. The traces do not keep a refused set, so these reports cannot show whether those Bing sets were decoys; on
  #905, a branch that logged each refused set showed Bing answering one CI machine with one-word pages (`NASA`,
  `Name - Wikipedia`, a dictionary page) while another machine got the answer pages in the same minutes.
- **The same pattern, smaller, in `off-topic`.** On Ubuntu, Bing's set was refused on 24 and 26 of 30 searches
  across the two runs, against 1 to 3 on macOS and Windows.
- **Spread between two runs.** Tasks passed moved by up to 90 between the two `search-qa` runs on one machine (Ubuntu
  1 and 91, Windows 92 and 6), and `searchqa.found` by up to 57. The tolerances in
  [`gates.ts`](../../gates.ts) (3 for `search-qa` tasks, 1 for `off-topic` tasks, 11 for found) were measured on
  0.3.5 under the old rule and are not changed here. With this spread, a compare against these reports can exit 1, or
  exit 0, with no change in wigolo; read the engine warnings in the traces before calling a change a regression.
- **No developer-Mac reports.** As for 0.3.4 and 0.3.5, search sets were run on CI only.
- **Live web.** Search engines answer differently by machine, network and hour.
