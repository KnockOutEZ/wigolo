# Referee run runtime-rerun-b

- Set: runtime
- Date: 2026-11-30T13:29:42.277Z
- Version: 0.3.4+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 4/4
- runtime.versionPeakRssBytes: 245137408
- runtime.fetchPeakRssBytes: 541081600
- runtime.fetchChildRssBytes: 305807360
- runtime.searchPeakRssBytes: 1592967168
- runtime.searchChildRssBytes: 714194944
- runtime.firstFetchMs: 36161
- runtime.warmFetchMs: 2017
- runtime.exitLagMs: 60036
- runtime.leftoverProcesses: 0

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| version | pass | 0 | 1313 | ok |
| first-fetch | pass | 0 | 36246 | ok |
| warm-fetch | pass | 0 | 2081 | ok |
| search | pass | 0 | 72069 | ok |

## Details

- version: main 233.8 MB, children 0.0 MB, work 1285 ms, exit lag 28 ms
- first-fetch: main 385.2 MB, children 284.5 MB, work 36161 ms, exit lag 85 ms
- warm-fetch: main 516.0 MB, children 291.6 MB, work 2017 ms, exit lag 64 ms
- search: main 1519.2 MB, children 681.1 MB, work 12033 ms, exit lag 60036 ms
