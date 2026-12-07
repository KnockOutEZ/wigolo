# Referee reports: wigolo source at b0b6e718, stricter off-topic check

`off-topic` and `search-qa` reports from wigolo built from source at commit `b0b6e718` (branch
`cq/788-strict-offtopic`, PR #905, with `main` merged in up to #918), recorded on the CI machines on 2026-12-07
(UTC). It is not a published version. These are reports scored with the stricter off-topic check from
[#788](https://github.com/KnockOutEZ/wigolo/issues/788), and they are the baseline for `offtopic.*` and for the
`search-qa` tasks passed, failed and `noResults` from that change on. The maintainer approved the stricter check as
the new rule, and this re-baseline, on 2026-12-07.

They replace the reports from `cebcb7a4`, the same branch one commit earlier. That commit's check refused correct
sets that word the query another way ("Migrate" for "migration") and three-word queries whose pages reword two of the
words. `b0b6e718` matches word forms and lowers the bar for three-word queries; see below. The `cebcb7a4` runs are
listed under "Earlier runs".

## What changed in the rule

Search drops an engine's whole result set when the set does not carry the query, and the `off-topic` scorer judges
the returned set with the same check. Before #788 a set passed when any one of its top three results touched any one
query word in its title, snippet or URL. Now a set of three or more results is on-topic only when at least two of its
top three results carry, in their title or URL, half of the query's terms (rounded down, at least one, never more
than two), or the whole name the question is about when the query has no digit. A term also matches another form of
the same word ("Migrate" for "migration", "Configure" for "configuration") when the two are the same once one common
ending is cut and five or more letters are left. "Off-topic searches" in
[`docs/measurements.md`](../../../../docs/measurements.md#off-topic-searches) states the full rule.

So a set matched on one word of a query with four or more counted words, such as dictionary pages for "error"
against a database error message, is now refused unless that word is the question's whole subject name. A query of
three counted words needs one of them on each of two pages. When every engine's set is refused, the search returns
no results and fails with reason `off_query`. The referee counts that search as a failed task and as `noResults`.
Under the old rule those searches returned the set the check now refuses, and counted as passed and on-topic. **Tasks
passed are lower than the old rule would give for the same searches, because refused sets now count as failures**
(against 0.3.5, other search changes move them too; see below). The traces do not keep what a refused set held.
These reports are not comparable with the 0.3.4 or 0.3.5 reports for `offtopic.*` or for tasks passed, failed and
`noResults`.

## Folders

| Folder | Machine | How the reports were produced |
| --- | --- | --- |
| `ci-ubuntu-x64/` | CI, `ubuntu-latest` | The manual "Referee" workflow, inputs `set=<set>`, `version` empty (source build), `os=all`, run on branch `cq/788-strict-offtopic` at `b0b6e718`. |
| `ci-macos-arm64/` | CI, `macos-latest` | Same workflow runs as above. |
| `ci-windows-x64/` | CI, `windows-latest` | Same workflow runs as above. |

Each set was run twice, all four runs dispatched within 10 seconds of each other, as the tolerance runs of
2026-12-02 were. The committed reports are from the first run of each set, chosen by dispatch order before either
run finished. The second run's numbers are in the tables below.

| Set | Committed run | Second run |
| --- | --- | --- |
| `off-topic` | [47891224392](https://github.com/KnockOutEZ/wigolo/actions/runs/47891224392) | [47891238975](https://github.com/KnockOutEZ/wigolo/actions/runs/47891238975) |
| `search-qa` | [47891231633](https://github.com/KnockOutEZ/wigolo/actions/runs/47891231633) | [47891245680](https://github.com/KnockOutEZ/wigolo/actions/runs/47891245680) |

Every job ran all its tasks and uploaded its report. A job is marked failed when any task in it fails, so the
committed `off-topic` run, where every task passed, is the only run marked successful.

## Results

`off-topic` (30 searches):

| Machine | Run | Passed | Failed | Off-topic | On-topic | Unjudged | No results |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | committed | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-ubuntu-x64` | second | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-macos-arm64` | committed | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-macos-arm64` | second | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-windows-x64` | committed | 30 | 0 | 0 | 30 | 0 | 0 |
| `ci-windows-x64` | second | 27 | 3 | 0 | 27 | 0 | 3 |

No search failed outright (`offtopic.failed` is 0 everywhere). The three failed tasks are searches with no results.

`search-qa` (100 questions):

| Machine | Run | Passed | Failed | No results | Found | Found, upper bound | Engine warnings | Median ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ci-ubuntu-x64` | committed | 94 | 6 | 6 | 58 | 75 | 97 | 1562 | 2506 |
| `ci-ubuntu-x64` | second | 93 | 7 | 7 | 57 | 75 | 49 | 1149.5 | 2636 |
| `ci-macos-arm64` | committed | 93 | 7 | 7 | 56 | 75 | 99 | 2301 | 3091 |
| `ci-macos-arm64` | second | 87 | 13 | 13 | 58 | 75 | 98 | 2384 | 2998 |
| `ci-windows-x64` | committed | 93 | 7 | 7 | 56 | 76 | 97 | 1479 | 2031 |
| `ci-windows-x64` | second | 94 | 6 | 6 | 58 | 75 | 97 | 1703 | 2453 |

`searchqa.failed` is 0 everywhere. Every failed task is a search with no results, reason `off_query`.

## Earlier runs

The same procedure ran on `cebcb7a4`, the commit before `b0b6e718`, and before that on `86f13cfb` (the branch with
`main` merged up to #909). Both were scored with the check before word forms and the three-word bar were added. They
are kept here as data, not as the baseline.

| Commit | Set | Runs (first, second) |
| --- | --- | --- |
| `cebcb7a4` | `off-topic` | [47882678141](https://github.com/KnockOutEZ/wigolo/actions/runs/47882678141), [47882691546](https://github.com/KnockOutEZ/wigolo/actions/runs/47882691546) |
| `cebcb7a4` | `search-qa` | [47882685207](https://github.com/KnockOutEZ/wigolo/actions/runs/47882685207), [47882701169](https://github.com/KnockOutEZ/wigolo/actions/runs/47882701169) |
| `86f13cfb` | `off-topic` | [47865719081](https://github.com/KnockOutEZ/wigolo/actions/runs/47865719081), [47865732395](https://github.com/KnockOutEZ/wigolo/actions/runs/47865732395) |
| `86f13cfb` | `search-qa` | [47865726061](https://github.com/KnockOutEZ/wigolo/actions/runs/47865726061), [47865741367](https://github.com/KnockOutEZ/wigolo/actions/runs/47865741367) |

| Set | Machine | Passed, `cebcb7a4` first / second | Passed, `86f13cfb` first / second | Off-topic or found, `cebcb7a4` first / second |
| --- | --- | --- | --- | --- |
| `off-topic` | `ci-ubuntu-x64` | 29 / 17 | 17 / 16 | off-topic 2 / 1 |
| `off-topic` | `ci-macos-arm64` | 29 / 29 | 29 / 30 | off-topic 0 / 1 |
| `off-topic` | `ci-windows-x64` | 17 / 29 | 29 / 29 | off-topic 1 / 0 |
| `search-qa` | `ci-ubuntu-x64` | 91 / 49 | 1 / 91 | found 56 / 28 |
| `search-qa` | `ci-macos-arm64` | 93 / 86 | 92 / 93 | found 59 / 55 |
| `search-qa` | `ci-windows-x64` | 92 / 89 | 92 / 6 | found 57 / 54 |

From the committed `cebcb7a4` reports to the committed `b0b6e718` reports, `referee:compare` gives:

| Set | Machine | Passed | No results | Off-topic or found |
| --- | --- | --- | --- | --- |
| `off-topic` | `ci-ubuntu-x64` | 29 → 30 | 1 → 0 | off-topic 2 → 0 |
| `off-topic` | `ci-macos-arm64` | 29 → 30 | 1 → 0 | off-topic 0 → 0 |
| `off-topic` | `ci-windows-x64` | 17 → 30 | 13 → 0 | off-topic 1 → 0 |
| `search-qa` | `ci-ubuntu-x64` | 91 → 94 | 9 → 6 | found 56 → 58 |
| `search-qa` | `ci-macos-arm64` | 93 → 93 | 7 → 7 | found 59 → 56 |
| `search-qa` | `ci-windows-x64` | 92 → 93 | 8 → 7 | found 57 → 56 |

Compare exits 0 for all six. Runs at different hours differ for reasons other than the rule (see "Notes"), so these
deltas are not the rule change alone.

## Against the 0.3.5 reports

From `npm run referee:compare -- benchmarks/referee/reports/0.3.5/<machine>/<set>.report.json benchmarks/referee/reports/source-b0b6e718/<machine>/<set>.report.json`, run from the repository root. The 0.3.5
reports are the published package under the old rule, recorded on 2026-11-30 and 2026-12-01; these are `main`'s
search code a week later plus the stricter check. The change between them is not only the rule.

| Set | Machine | Number | 0.3.5 | source b0b6e718 |
| --- | --- | --- | --- | --- |
| `off-topic` | `ci-ubuntu-x64` | Passed | 26 | 30 |
| `off-topic` | `ci-ubuntu-x64` | Off-topic | 0 | 0 |
| `off-topic` | `ci-ubuntu-x64` | No results | 4 | 0 |
| `off-topic` | `ci-macos-arm64` | Passed | 28 | 30 |
| `off-topic` | `ci-macos-arm64` | Off-topic | 0 | 0 |
| `off-topic` | `ci-macos-arm64` | No results | 2 | 0 |
| `off-topic` | `ci-windows-x64` | Passed | 29 | 30 |
| `off-topic` | `ci-windows-x64` | Off-topic | 0 | 0 |
| `off-topic` | `ci-windows-x64` | No results | 1 | 0 |
| `search-qa` | `ci-ubuntu-x64` | Passed | 99 | 94 |
| `search-qa` | `ci-ubuntu-x64` | No results | 1 | 6 |
| `search-qa` | `ci-ubuntu-x64` | Found | 15 | 58 |
| `search-qa` | `ci-macos-arm64` | Passed | 94 | 93 |
| `search-qa` | `ci-macos-arm64` | No results | 6 | 7 |
| `search-qa` | `ci-macos-arm64` | Found | 4 | 56 |
| `search-qa` | `ci-windows-x64` | Passed | 97 | 93 |
| `search-qa` | `ci-windows-x64` | No results | 3 | 7 |
| `search-qa` | `ci-windows-x64` | Found | 2 | 56 |

Compare exits 0 for `off-topic` on all three machines. It exits 1 for `search-qa` on Ubuntu (passed 99 to 94) and
Windows (97 to 93), and 0 on macOS (94 to 93, within the tolerance of 3).

## Notes

- **No off-topic set in any job.** `vue 2 vs vue 3 composition api`, off-topic in four of six `cebcb7a4` jobs
  ([#908](https://github.com/KnockOutEZ/wigolo/issues/908)), was on-topic in all six jobs here. It has three counted
  words, so each page now needs one; that lower bar is the likely reason, and #908's ranking cause is not fixed. `eslint 8 vs 9 flat config
  migration`, off-topic once on `cebcb7a4` because "Migrate" did not match "migration", was on-topic in all six jobs.
- **Which sets were refused.** In every `search-qa` job but one, DuckDuckGo refused 96 to 98 of 100 searches
  (`http_403` or a challenge page), so Bing answered nearly alone; in the second run on Ubuntu it refused 39, and the
  engine-warning count there is 49. The check refused Bing's set on 6 to 13 of 100 questions per job, and DuckDuckGo's
  on 3 in the one job where it answered. In `off-topic`, Bing's set was refused on 3 of 30 searches on Windows in the
  second run and on none elsewhere. No job had the machine-wide refusals of the earlier runs (Bing refused on 24 of 30,
  53 of 100 or 99 of 100 on one machine). Whether that is the rule change or the engine answering differently that
  hour, these runs cannot tell. The traces do not keep a refused set.
- **Spread between two runs.** Here, two runs of one build on one machine differed by up to 6 `search-qa` tasks
  passed (macOS 93 and 87) and 2 found, and by 3 `off-topic` tasks passed (Windows 30 and 27). In the `cebcb7a4` and
  `86f13cfb` pairs they differed by up to 42 and 90 tasks passed. The tolerances in [`gates.ts`](../../gates.ts) (3
  for `search-qa` tasks, 1 for `off-topic` tasks, 11 for found, 0 for off-topic sets) were measured on 0.3.5 under the
  old rule and are not changed here. Re-measuring them is
  [#921](https://github.com/KnockOutEZ/wigolo/issues/921). A compare against these reports can exit 1, or exit 0,
  with no change in wigolo; read the engine warnings in the traces before calling a change a regression.
- **No developer-Mac reports.** As for 0.3.4 and 0.3.5, search sets were run on CI only.
- **Live web.** Search engines answer differently by machine, network and hour.
