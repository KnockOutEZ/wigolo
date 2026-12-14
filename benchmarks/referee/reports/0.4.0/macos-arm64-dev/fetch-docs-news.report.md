# Referee run rel040-fetch-docs-news

- Set: fetch-docs-news
- Date: 2026-12-14T03:11:38.190Z
- Version: 0.4.0+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 24/25
- fetch.correct: 15
- fetch.partial: 6
- fetch.honestFailure: 1
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 3
- fetch.dead: 0
- fetch.medianMs: 2826
- fetch.p95Ms: 6517

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 9585 | correct |
| docs-postgres-select | pass | 0 | 2826 | partial |
| docs-django-sessions | pass | 0 | 2314 | correct |
| docs-node-fs | pass | 0 | 3167 | partial |
| docs-react18-usestate | pass | 0 | 4184 | correct |
| docs-rust-vec | pass | 0 | 6177 | partial |
| docs-vue2-computed | pass | 0 | 4307 | wrongAsSuccess |
| news-guardian-higgs | FAIL | 1 | 1054 | honestFailure |
| news-npr-black-hole | pass | 0 | 1980 | correct |
| news-bbc-voyager | pass | 0 | 1439 | correct |
| news-ap-webb-launch | pass | 0 | 6517 | correct |
| news-lwn-log4j | pass | 0 | 2876 | correct |
| news-sciencedaily-higgs | pass | 0 | 2454 | correct |
| code-github-node-release | pass | 0 | 1348 | partial |
| code-github-cpython-textwrap | pass | 0 | 4471 | correct |
| code-kernel-git-readme | pass | 0 | 1534 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 5764 | correct |
| code-codeberg-forgejo-readme | pass | 0 | 1887 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 2034 | correct |
| pdf-rfc9110-http | pass | 0 | 3986 | partial |
| pdf-rfc9293-tcp | pass | 0 | 2856 | partial |
| pdf-arxiv-attention | pass | 0 | 1734 | correct |
| pdf-nist-fips197-aes | pass | 0 | 4977 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 1892 | correct |
| pdf-ecma404-json | pass | 0 | 2807 | correct |
