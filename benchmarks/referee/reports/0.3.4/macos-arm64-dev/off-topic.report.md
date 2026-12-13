# Referee run dev-034-offtopic

- Set: off-topic
- Date: 2026-12-13T14:35:11.954Z
- Version: 0.3.4+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 30/30
- offtopic.offTopic: 25
- offtopic.onTopic: 4
- offtopic.unjudged: 1
- offtopic.noResults: 0
- offtopic.failed: 0

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| ot-api-react-useeffect-cleanup | pass | 0 | 67667 | off_topic |
| ot-api-tokio-spawn-blocking | pass | 0 | 6593 | off_topic |
| ot-api-asyncio-gather | pass | 0 | 10148 | on_topic |
| ot-api-go-context-timeout | pass | 0 | 3552 | off_topic |
| ot-api-java-completablefuture | pass | 0 | 6230 | off_topic |
| ot-api-ts-satisfies | pass | 0 | 6540 | off_topic |
| ot-api-sqlalchemy-scalars | pass | 0 | 8116 | off_topic |
| ot-api-git-rebase-onto | pass | 0 | 5960 | off_topic |
| ot-api-postgres-jsonb-set | pass | 0 | 66472 | off_topic |
| ot-api-pandas-merge-indicator | pass | 0 | 7273 | off_topic |
| ot-err-js-undefined-map | pass | 0 | 6718 | on_topic |
| ot-err-py-distutils | pass | 0 | 5994 | off_topic |
| ot-err-rust-e0502 | pass | 0 | 6151 | off_topic |
| ot-err-git-unrelated-histories | pass | 0 | 15763 | off_topic |
| ot-err-node-eaddrinuse | pass | 0 | 66498 | off_topic |
| ot-err-java-heap-space | pass | 0 | 5906 | off_topic |
| ot-err-postgres-schema-public | pass | 0 | 66607 | off_topic |
| ot-err-npm-eresolve | pass | 0 | 6111 | off_topic |
| ot-err-ld-lssl | pass | 0 | 5224 | off_topic |
| ot-err-go-nil-pointer | pass | 0 | 7765 | off_topic |
| ot-rel-postgres-17 | pass | 0 | 66919 | unjudged |
| ot-rel-node-22 | pass | 0 | 7779 | on_topic |
| ot-rel-typescript-5-5 | pass | 0 | 66480 | off_topic |
| ot-rel-django-5-0 | pass | 0 | 6002 | off_topic |
| ot-rel-go-1-22 | pass | 0 | 6091 | off_topic |
| ot-ver-python-3-12-3-13 | pass | 0 | 6029 | off_topic |
| ot-ver-react-18-19 | pass | 0 | 67449 | off_topic |
| ot-ver-java-17-21 | pass | 0 | 6772 | off_topic |
| ot-ver-vue-2-3 | pass | 0 | 5049 | on_topic |
| ot-ver-eslint-8-9 | pass | 0 | 68573 | off_topic |

## Details

- ot-api-react-useeffect-cleanup: "react useEffect cleanup function" (engines: bing)
- ot-api-tokio-spawn-blocking: "rust tokio spawn_blocking vs spawn" (engines: bing)
- ot-api-go-context-timeout: "go context.WithTimeout cancel function" (engines: bing)
- ot-api-java-completablefuture: "java CompletableFuture thenCompose vs thenApply" (engines: bing)
- ot-api-ts-satisfies: "typescript satisfies operator example" (engines: bing)
- ot-api-sqlalchemy-scalars: "sqlalchemy 2.0 session.execute select scalars" (engines: bing)
- ot-api-git-rebase-onto: "git rebase --onto example" (engines: bing)
- ot-api-postgres-jsonb-set: "postgres jsonb_set nested key" (engines: bing)
- ot-api-pandas-merge-indicator: "pandas merge indicator parameter" (engines: bing)
- ot-err-py-distutils: "ModuleNotFoundError: No module named 'distutils'" (engines: bing)
- ot-err-rust-e0502: "error[E0502]: cannot borrow `self` as mutable because it is also borrowed as immutable" (engines: bing, wikipedia)
- ot-err-git-unrelated-histories: ""fatal: refusing to merge unrelated histories"" (engines: bing)
- ot-err-node-eaddrinuse: "Error: listen EADDRINUSE: address already in use :::3000" (engines: bing, wikipedia)
- ot-err-java-heap-space: ""java.lang.OutOfMemoryError: Java heap space" gradle" (engines: bing)
- ot-err-postgres-schema-public: "ERROR: permission denied for schema public" (engines: bing)
- ot-err-npm-eresolve: "npm ERR! code ERESOLVE unable to resolve dependency tree" (engines: bing, wikipedia)
- ot-err-ld-lssl: "/usr/bin/ld: cannot find -lssl" (engines: bing)
- ot-err-go-nil-pointer: "panic: runtime error: invalid memory address or nil pointer dereference" (engines: bing)
- ot-rel-typescript-5-5: "typescript 5.5 release notes" (engines: bing)
- ot-rel-django-5-0: "django 5.0 release notes" (engines: bing)
- ot-rel-go-1-22: "go 1.22 release notes loop variable" (engines: bing)
- ot-ver-python-3-12-3-13: "python 3.12 vs 3.13 performance" (engines: bing)
- ot-ver-react-18-19: "react 18 vs 19 breaking changes" (engines: bing_news)
- ot-ver-java-17-21: "java 17 vs 21 virtual threads" (engines: bing)
- ot-ver-eslint-8-9: "eslint 8 vs 9 flat config migration" (engines: bing)
