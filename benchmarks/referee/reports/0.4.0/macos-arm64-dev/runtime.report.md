# Referee run runtime-2026-12-14T03-16-28-764Z

- Set: runtime
- Date: 2026-12-14T03:16:28.765Z
- Version: 0.4.0+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 4/4
- runtime.versionPeakRssBytes: 248299520
- runtime.fetchPeakRssBytes: 540491776
- runtime.fetchChildRssBytes: 305381376
- runtime.searchPeakRssBytes: 290209792
- runtime.searchChildRssBytes: 0
- runtime.firstFetchMs: 31967
- runtime.warmFetchMs: 2148
- runtime.exitLagMs: 3973
- runtime.leftoverProcesses: 0

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| version | pass | 0 | 763 | ok |
| first-fetch | pass | 0 | 35940 | ok |
| warm-fetch | pass | 0 | 2233 | ok |
| search | pass | 0 | 2103 | ok |

## Details

- version: main 236.8 MB, children 0.0 MB, work 754 ms, exit lag 9 ms
- first-fetch: main 539.7 MB, children 334.3 MB, work 31967 ms, exit lag 3973 ms
- warm-fetch: main 515.5 MB, children 291.2 MB, work 2148 ms, exit lag 85 ms
- search: main 276.8 MB, children 0.0 MB, work 2096 ms, exit lag 7 ms
