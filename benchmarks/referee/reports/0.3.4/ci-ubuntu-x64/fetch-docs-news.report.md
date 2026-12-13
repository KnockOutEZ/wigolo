# Referee run fetch-docs-news-2026-12-13T14-23-29-763Z

- Set: fetch-docs-news
- Date: 2026-12-13T14:25:14.242Z
- Version: 0.3.4+nogit
- Machine: linux 7.0.0-1020-azure x64, node v22.23.5, 4 cpus
- Passed: 19/25
- fetch.correct: 11
- fetch.partial: 4
- fetch.honestFailure: 8
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 2
- fetch.dead: 0
- fetch.medianMs: 2675
- fetch.p95Ms: 9550

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 9550 | correct |
| docs-postgres-select | pass | 0 | 6409 | partial |
| docs-django-sessions | pass | 0 | 6766 | correct |
| docs-node-fs | FAIL | killed (memory) | 6055 | honestFailure |
| docs-react18-usestate | FAIL | 1 | 2045 | honestFailure |
| docs-rust-vec | FAIL | killed (memory) | 7633 | honestFailure |
| docs-vue2-computed | FAIL | 1 | 2011 | honestFailure |
| news-guardian-higgs | FAIL | 1 | 1116 | honestFailure |
| news-npr-black-hole | pass | 0 | 1726 | honestFailure |
| news-bbc-voyager | pass | 0 | 2409 | correct |
| news-ap-webb-launch | FAIL | 1 | 1979 | honestFailure |
| news-lwn-log4j | pass | 0 | 2628 | correct |
| news-sciencedaily-higgs | pass | 0 | 2042 | correct |
| code-github-node-release | pass | 0 | 1828 | partial |
| code-github-cpython-textwrap | pass | 0 | 2675 | correct |
| code-kernel-git-readme | pass | 0 | 1703 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 3249 | honestFailure |
| code-codeberg-forgejo-readme | pass | 0 | 2072 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 2805 | correct |
| pdf-rfc9110-http | pass | 0 | 10607 | partial |
| pdf-rfc9293-tcp | pass | 0 | 5995 | partial |
| pdf-arxiv-attention | pass | 0 | 2744 | correct |
| pdf-nist-fips197-aes | pass | 0 | 4563 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 2575 | correct |
| pdf-ecma404-json | pass | 0 | 3881 | correct |
