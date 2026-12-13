# Referee run fetch-docs-news-2026-11-30T17-16-21-978Z

- Set: fetch-docs-news
- Date: 2026-11-30T17:24:33.815Z
- Version: 0.3.5+nogit
- Machine: darwin 25.6.0 arm64, node v22.23.5, 3 cpus
- Passed: 21/25
- fetch.correct: 14
- fetch.partial: 4
- fetch.honestFailure: 4
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 3
- fetch.dead: 0
- fetch.medianMs: 7022
- fetch.p95Ms: 121095

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 23707 | correct |
| docs-postgres-select | pass | 0 | 18802 | partial |
| docs-django-sessions | pass | 0 | 17794 | correct |
| docs-node-fs | FAIL | killed | 123293 | honestFailure |
| docs-react18-usestate | pass | 0 | 32660 | correct |
| docs-rust-vec | FAIL | killed | 121095 | honestFailure |
| docs-vue2-computed | pass | 0 | 9203 | wrongAsSuccess |
| news-guardian-higgs | FAIL | 1 | 2263 | honestFailure |
| news-npr-black-hole | pass | 0 | 8390 | correct |
| news-bbc-voyager | pass | 0 | 4212 | correct |
| news-ap-webb-launch | FAIL | 1 | 17021 | honestFailure |
| news-lwn-log4j | pass | 0 | 3709 | correct |
| news-sciencedaily-higgs | pass | 0 | 2556 | correct |
| code-github-node-release | pass | 0 | 2476 | partial |
| code-github-cpython-textwrap | pass | 0 | 5177 | correct |
| code-kernel-git-readme | pass | 0 | 2339 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 7022 | correct |
| code-codeberg-forgejo-readme | pass | 0 | 2286 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 3892 | correct |
| pdf-rfc9110-http | pass | 0 | 26972 | partial |
| pdf-rfc9293-tcp | pass | 0 | 14464 | partial |
| pdf-arxiv-attention | pass | 0 | 4789 | correct |
| pdf-nist-fips197-aes | pass | 0 | 17362 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 4782 | correct |
| pdf-ecma404-json | pass | 0 | 6783 | correct |
