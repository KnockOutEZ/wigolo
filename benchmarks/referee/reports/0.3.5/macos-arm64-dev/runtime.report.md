# Referee run runtime-2026-11-30T17-04-09-470Z

- Set: runtime
- Date: 2026-11-30T17:04:09.471Z
- Version: 0.3.5+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 3/4
- runtime.versionPeakRssBytes: 255066112
- runtime.fetchPeakRssBytes: 483901440
- runtime.fetchChildRssBytes: 305807360
- runtime.firstFetchMs: 38513
- runtime.warmFetchMs: 2066
- runtime.leftoverProcesses: 0

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| version | pass | 0 | 745 | ok |
| first-fetch | pass | 0 | 38612 | ok |
| warm-fetch | pass | 0 | 2135 | ok |
| search | FAIL | 1 | 21076 | failed |

## Details

- version: main 243.3 MB, children 0.0 MB, work 737 ms, exit lag 8 ms
- first-fetch: main 422.5 MB, children 329.4 MB, work 38513 ms, exit lag 99 ms
- warm-fetch: main 461.5 MB, children 291.6 MB, work 2066 ms, exit lag 69 ms
- search: failed: exit 1: orchestrator dispatching engines","module":"search","data":{"vertical":"general","engineCount":3,"hasDateBound":false}}
{"ts":"2026-11-30T17:03:52.202Z","level":"warn","msg":"orchestrator returning degraded result","module":"search","data":{"vertical":"general","attempted":3,"ok":1,"resultCount":0}}
