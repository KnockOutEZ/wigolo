# Referee run fetch-docs-news-2026-12-14T03-10-23-520Z

- Set: fetch-docs-news
- Date: 2026-12-14T03:11:38.097Z
- Version: 0.4.0+nogit
- Machine: linux 7.0.0-1020-azure x64, node v22.23.5, 4 cpus
- Passed: 21/25
- fetch.correct: 11
- fetch.partial: 6
- fetch.honestFailure: 6
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 2
- fetch.dead: 0
- fetch.medianMs: 2339
- fetch.p95Ms: 4750

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 3484 | correct |
| docs-postgres-select | pass | 0 | 2893 | partial |
| docs-django-sessions | pass | 0 | 3084 | correct |
| docs-node-fs | pass | 0 | 4750 | partial |
| docs-react18-usestate | FAIL | 1 | 2003 | honestFailure |
| docs-rust-vec | pass | 0 | 6575 | partial |
| docs-vue2-computed | FAIL | 1 | 1963 | honestFailure |
| news-guardian-higgs | FAIL | 1 | 1089 | honestFailure |
| news-npr-black-hole | pass | 0 | 1774 | honestFailure |
| news-bbc-voyager | pass | 0 | 2294 | correct |
| news-ap-webb-launch | FAIL | 1 | 2013 | honestFailure |
| news-lwn-log4j | pass | 0 | 1938 | correct |
| news-sciencedaily-higgs | pass | 0 | 1808 | correct |
| code-github-node-release | pass | 0 | 1848 | partial |
| code-github-cpython-textwrap | pass | 0 | 2339 | correct |
| code-kernel-git-readme | pass | 0 | 1683 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 2943 | honestFailure |
| code-codeberg-forgejo-readme | pass | 0 | 1839 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 2771 | correct |
| pdf-rfc9110-http | pass | 0 | 4116 | partial |
| pdf-rfc9293-tcp | pass | 0 | 3494 | partial |
| pdf-arxiv-attention | pass | 0 | 2388 | correct |
| pdf-nist-fips197-aes | pass | 0 | 4492 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 2114 | correct |
| pdf-ecma404-json | pass | 0 | 3258 | correct |
