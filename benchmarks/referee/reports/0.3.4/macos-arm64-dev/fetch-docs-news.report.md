# Referee run fetch-docs-news-2026-11-30T08-56-23-045Z

- Set: fetch-docs-news
- Date: 2026-11-30T09:01:08.314Z
- Version: 0.3.4+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 23/25
- fetch.correct: 15
- fetch.partial: 5
- fetch.honestFailure: 2
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 3
- fetch.dead: 0
- fetch.medianMs: 4175
- fetch.p95Ms: 44430

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 15176 | correct |
| docs-postgres-select | pass | 0 | 5508 | partial |
| docs-django-sessions | pass | 0 | 5629 | correct |
| docs-node-fs | pass | 0 | 44430 | partial |
| docs-react18-usestate | pass | 0 | 5405 | correct |
| docs-rust-vec | FAIL | killed | 120765 | honestFailure |
| docs-vue2-computed | pass | 0 | 5266 | wrongAsSuccess |
| news-guardian-higgs | FAIL | 1 | 1265 | honestFailure |
| news-npr-black-hole | pass | 0 | 2259 | correct |
| news-bbc-voyager | pass | 0 | 1984 | correct |
| news-ap-webb-launch | pass | 0 | 6833 | correct |
| news-lwn-log4j | pass | 0 | 3715 | correct |
| news-sciencedaily-higgs | pass | 0 | 1844 | correct |
| code-github-node-release | pass | 0 | 1730 | partial |
| code-github-cpython-textwrap | pass | 0 | 2448 | correct |
| code-kernel-git-readme | pass | 0 | 1524 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 6337 | correct |
| code-codeberg-forgejo-readme | pass | 0 | 2561 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 2516 | correct |
| pdf-rfc9110-http | pass | 0 | 8851 | partial |
| pdf-rfc9293-tcp | pass | 0 | 4695 | partial |
| pdf-arxiv-attention | pass | 0 | 2300 | correct |
| pdf-nist-fips197-aes | pass | 0 | 7219 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 3732 | correct |
| pdf-ecma404-json | pass | 0 | 4175 | correct |
