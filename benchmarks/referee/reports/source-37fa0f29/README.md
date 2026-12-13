# Referee report: wigolo source at 37fa0f29

One `search-qa` report from wigolo built from source at commit `37fa0f29` (branch `cq/807-latency-gate`, PR #902),
recorded on a developer Mac on 2026-12-03. That commit's search code is the same as `main`'s at the time. It is not a
published version. The report exists to show that the search time limits (`npm run referee:limits`, see "Search time
limits" in [`docs/measurements.md`](../../../../docs/measurements.md)) pass on a recent build on a developer machine;
the same check fails on the 0.3.4 report from the same Mac, recorded seven minutes later
([`../0.3.4/macos-arm64-dev/`](../0.3.4/README.md)).

## Folders

| Folder | Machine | How the report was produced |
| --- | --- | --- |
| `macos-arm64-dev/` | A developer Mac (Apple silicon) | Locally, one run, from this repository after `npm run build`. |

## Command

```bash
npm run build
npm run referee -- --set search-qa
npm run referee:limits -- benchmarks/referee/runs/<run id>
```

The run started at 20:18 UTC and took 266 s. The report's `build` field was an absolute path to `dist/` on that Mac;
it is shortened to `./dist` here. Nothing else in the report was changed.

## Result

```
limits for set "search-qa" (0.3.5+37fa0f29 on darwin 27.2.0 arm64)
metric                     value  limit  mark
summary.searchqa.medianMs  1560   3000   ok
summary.searchqa.p95Ms     2015   8000   ok
```

## Notes

- **What the time was made of.** All 100 searches answered. 21 carry an engine warning: DuckDuckGo errored on 13,
  Lobsters on 8, Bing News was off-query on 7, and four academic engines failed once each. DuckDuckGo (median
  1,207 ms) and Bing (median 944 ms) answered nearly every question. One search waited on an engine's deadline
  (q014: arXiv timed out, total 4,028 ms). The median search step was 1,559 ms, and no search fetched pages.
- **One run.** This is a single run on one Mac on one evening. Two runs of the same build on CI Ubuntu differed by up
  to 1,102 ms in median; expect a similar spread here. The load average during the run was not recorded.
- **Live web.** Search engines answer differently by machine, network and hour, so a later run of the same build can
  be slower or faster with no change in wigolo.
