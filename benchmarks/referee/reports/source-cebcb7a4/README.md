# Referee reports: wigolo source at cebcb7a4, stricter off-topic check

`off-topic` and `search-qa` reports from wigolo built from source at commit `cebcb7a4` (branch
`cq/788-strict-offtopic`, PR #905, with `main` merged in up to #918), recorded on the CI machines on 2026-12-07. It is
not a published version. These are the first reports scored with the stricter off-topic check from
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

So a set matched on one word of a query with three or more counted words, such as dictionary pages for "error"
against a database error message, is now refused unless that word is the question's whole subject name. When every
engine's set is refused, the search returns no results and fails with reason `off_query`. The referee counts that
search as a failed task and as `noResults`. Under the old rule those searches returned the set the check now refuses,
and counted as passed and on-topic. **Tasks passed are lower than the old rule would give for the same searches,
because refused sets now count as failures** (against 0.3.5, other search changes move them too; see below). Most
refused sets checked by hand on #905 were one-word decoys, not all; the traces do not keep what a refused set held. These reports are not comparable with the 0.3.4 or 0.3.5 reports for `offtopic.*`
or for tasks passed, failed and `noResults`.

## Folders

| Folder | Machine | How the reports were produced |
| --- | --- | --- |
| `ci-ubuntu-x64/` | CI, `ubuntu-latest` | The manual "Referee" workflow, inputs `set=<set>`, `version` empty (source build), `os=all`, run on branch `cq/788-strict-offtopic` at `cebcb7a4`. |
| `ci-macos-arm64/` | CI, `macos-latest` | Same workflow runs as above. |
| `ci-windows-x64/` | CI, `windows-latest` | Same workflow runs as above. |

Each set was run twice, all four runs dispatched within 10 seconds of each other, as the tolerance runs of
2026-12-02 were. The committed reports are from the first run of each set, chosen by dispatch order before either
run finished. The second run's numbers are in the tables below.

| Set | Committed run | Second run |
| --- | --- | --- |
| `off-topic` | [47882678141](https://github.com/KnockOutEZ/wigolo/actions/runs/47882678141) | [47882691546](https://github.com/KnockOutEZ/wigolo/actions/runs/47882691546) |
| `search-qa` | [47882685207](https://github.com/KnockOutEZ/wigolo/actions/runs/47882685207) | [47882701169](https://github.com/KnockOutEZ/wigolo/actions/runs/47882701169) |

Every job ran all its tasks and uploaded its report. Jobs are marked failed because a set run exits 1 when any task
fails.

## Results

`off-topic` (30 searches):

| Machine | Run | Passed | Failed | Off-topic | On-topic | Unjudged | No results |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | committed | 29 | 1 | 2 | 27 | 0 | 1 |
| `ci-ubuntu-x64` | second | 17 | 13 | 1 | 15 | 1 | 13 |
| `ci-macos-arm64` | committed | 29 | 1 | 0 | 29 | 0 | 1 |
| `ci-macos-arm64` | second | 29 | 1 | 1 | 28 | 0 | 1 |
| `ci-windows-x64` | committed | 17 | 13 | 1 | 15 | 1 | 13 |
| `ci-windows-x64` | second | 29 | 1 | 0 | 29 | 0 | 1 |

No search failed outright (`offtopic.failed` is 0 everywhere). Every failed task is a search with no results.

`search-qa` (100 questions):

| Machine | Run | Passed | Failed | No results | Found | Found, upper bound | Engine warnings | Median ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | committed | 91 | 9 | 9 | 56 | 76 | 97 | 1646 | 2564 |
| `ci-ubuntu-x64` | second | 49 | 51 | 51 | 28 | 39 | 99 | 1258 | 2389 |
| `ci-macos-arm64` | committed | 93 | 7 | 7 | 59 | 75 | 98 | 1959.5 | 2616 |
| `ci-macos-arm64` | second | 86 | 14 | 14 | 55 | 72 | 99 | 1553 | 2090 |
| `ci-windows-x64` | committed | 92 | 8 | 8 | 57 | 75 | 97 | 1754 | 1869 |
| `ci-windows-x64` | second | 89 | 11 | 11 | 54 | 71 | 97 | 1893 | 2187 |

`searchqa.failed` is 0 everywhere. Every failed task is a search with no results, reason `off_query`.

## Earlier runs, before #918

The same procedure ran first on `86f13cfb`, this branch with `main` merged up to #909. While those runs were going,
`main` took #918, which renews the Bing session when its set is off-topic, so the branch was brought up to date and
the baseline run again. The first pair is kept here as a data point, not as the baseline: off-topic runs
[47865719081](https://github.com/KnockOutEZ/wigolo/actions/runs/47865719081) and
[47865732395](https://github.com/KnockOutEZ/wigolo/actions/runs/47865732395), search-qa runs
[47865726061](https://github.com/KnockOutEZ/wigolo/actions/runs/47865726061) and
[47865741367](https://github.com/KnockOutEZ/wigolo/actions/runs/47865741367).

| Set | Machine | Passed, first / second run | No results, first / second run | Off-topic or found, first / second run |
| --- | --- | --- | --- | --- |
| `off-topic` | `ci-ubuntu-x64` | 17 / 16 | 13 / 14 | off-topic 1 / 1 |
| `off-topic` | `ci-macos-arm64` | 29 / 30 | 1 / 0 | off-topic 1 / 0 |
| `off-topic` | `ci-windows-x64` | 29 / 29 | 1 / 1 | off-topic 1 / 1 |
| `search-qa` | `ci-ubuntu-x64` | 1 / 91 | 99 / 9 | found 0 / 57 |
| `search-qa` | `ci-macos-arm64` | 92 / 93 | 8 / 7 | found 59 / 58 |
| `search-qa` | `ci-windows-x64` | 92 / 6 | 8 / 94 | found 58 / 1 |

## Against the 0.3.5 reports

From `npm run referee:compare -- benchmarks/referee/reports/0.3.5/<machine>/<set>.report.json benchmarks/referee/reports/source-cebcb7a4/<machine>/<set>.report.json`, run from the repository root. The 0.3.5
reports are the published package under the old rule, recorded on 2026-11-30 and 2026-12-01; these are `main`'s
search code a week later plus the stricter check. The change between them is not only the rule.

| Set | Machine | Number | 0.3.5 | source cebcb7a4 |
| --- | --- | --- | --- | --- |
| `off-topic` | `ci-ubuntu-x64` | Passed | 26 | 29 |
| `off-topic` | `ci-ubuntu-x64` | Off-topic | 0 | 2 |
| `off-topic` | `ci-ubuntu-x64` | On-topic | 24 | 27 |
| `off-topic` | `ci-ubuntu-x64` | No results | 4 | 1 |
| `off-topic` | `ci-macos-arm64` | Passed | 28 | 29 |
| `off-topic` | `ci-macos-arm64` | Off-topic | 0 | 0 |
| `off-topic` | `ci-macos-arm64` | On-topic | 28 | 29 |
| `off-topic` | `ci-macos-arm64` | No results | 2 | 1 |
| `off-topic` | `ci-windows-x64` | Passed | 29 | 17 |
| `off-topic` | `ci-windows-x64` | Off-topic | 0 | 1 |
| `off-topic` | `ci-windows-x64` | On-topic | 29 | 15 |
| `off-topic` | `ci-windows-x64` | No results | 1 | 13 |
| `search-qa` | `ci-ubuntu-x64` | Passed | 99 | 91 |
| `search-qa` | `ci-ubuntu-x64` | No results | 1 | 9 |
| `search-qa` | `ci-ubuntu-x64` | Found | 15 | 56 |
| `search-qa` | `ci-macos-arm64` | Passed | 94 | 93 |
| `search-qa` | `ci-macos-arm64` | No results | 6 | 7 |
| `search-qa` | `ci-macos-arm64` | Found | 4 | 59 |
| `search-qa` | `ci-windows-x64` | Passed | 97 | 92 |
| `search-qa` | `ci-windows-x64` | No results | 3 | 8 |
| `search-qa` | `ci-windows-x64` | Found | 2 | 57 |

Compare exits 1 for `off-topic` on Ubuntu (`offtopic.offTopic` 0 to 2) and Windows (`offtopic.offTopic` 0 to 1, tasks
passed 29 to 17), and for `search-qa` on Ubuntu (passed 99 to 91) and Windows (97 to 92). It exits 0 for both sets on
macOS.

## Notes

- **The off-topic sets.** In four of the six `off-topic` jobs one off-topic set is `vue 2 vs vue 3 composition api`.
  The docs engine's own top three pass the check, the top three after ranking do not, and the referee judges the
  returned order ([#908](https://github.com/KnockOutEZ/wigolo/issues/908)). The second off-topic set on Ubuntu in the
  committed run is `eslint 8 vs 9 flat config migration`, answered by Bing with the right pages: `Migrate to v9.x -
  ESLint`, `ESLint 8 to 9 Migration Guide: Flat Config`, `Migrate ESLint from 8 to 9`. Only the second carries two of
  the query's terms, because "Migrate" does not match "migration", so the stricter check scores a correct set as
  off-topic. That is a miss of the new rule, not a decoy.
- **Why one machine per run got far fewer results.** In every `search-qa` job DuckDuckGo refused 96 to 98 of 100
  searches (`http_403` or a challenge page), so Bing answered nearly alone. In the second `search-qa` run the check
  refused Bing's set on 53 of 100 questions on Ubuntu, against 12 and 14 on the other machines; in the committed run
  it refused 8 to 9 on each. In `off-topic`, Bing's set was refused on 24 of 30 searches on Windows in the committed
  run and on Ubuntu in the second, against 1 to 4 elsewhere. The traces do not keep a refused set, so these reports
  cannot show whether those Bing sets were decoys; on #905, a branch that logged each refused set showed Bing
  answering one CI machine with one-word pages (`NASA`, `Name - Wikipedia`, a dictionary page) while another machine
  got the answer pages in the same minutes.
- **Spread between two runs.** Under the stricter check, two runs of one build on one machine differed by up to 42
  `search-qa` tasks passed and 28 found here (Ubuntu 91 and 49), and by up to 90 and 57 in the earlier pair (Ubuntu
  1 and 91; Windows 92 and 6). `off-topic` tasks passed differed by up to 12, and `offtopic.offTopic` by 1. The
  tolerances in [`gates.ts`](../../gates.ts) (3 for `search-qa` tasks, 1 for `off-topic` tasks, 11 for found, 0 for
  off-topic sets) were measured on 0.3.5 under the old rule and are not changed here. With this spread, a compare
  against these reports can exit 1, or exit 0, with no change in wigolo; read the engine warnings in the traces
  before calling a change a regression.
- **No developer-Mac reports.** As for 0.3.4 and 0.3.5, search sets were run on CI only.
- **Live web.** Search engines answer differently by machine, network and hour.
