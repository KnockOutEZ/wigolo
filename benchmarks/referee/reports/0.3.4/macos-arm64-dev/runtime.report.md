# Referee run runtime-2026-11-30T10-25-51-839Z

- Set: runtime
- Date: 2026-11-30T10:25:51.840Z
- Version: 0.3.4+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 4/4
- runtime.versionPeakRssBytes: 246693888
- runtime.fetchPeakRssBytes: 511328256
- runtime.fetchChildRssBytes: 305741824
- runtime.searchPeakRssBytes: 738263040
- runtime.searchChildRssBytes: 1232322560
- runtime.firstFetchMs: 34329
- runtime.warmFetchMs: 2309
- runtime.exitLagMs: 60045
- runtime.leftoverProcesses: 0

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| version | pass | 0 | 817 | ok |
| first-fetch | pass | 0 | 34434 | ok |
| warm-fetch | pass | 0 | 2380 | ok |
| search | pass | 0 | 66954 | ok |

## Details

- version: main 235.3 MB, children 0.0 MB, work 790 ms, exit lag 27 ms
- first-fetch: main 447.4 MB, children 327.1 MB, work 34329 ms, exit lag 105 ms
- warm-fetch: main 487.6 MB, children 291.6 MB, work 2309 ms, exit lag 71 ms
- search: main 704.1 MB, children 1175.2 MB, work 6909 ms, exit lag 60045 ms
