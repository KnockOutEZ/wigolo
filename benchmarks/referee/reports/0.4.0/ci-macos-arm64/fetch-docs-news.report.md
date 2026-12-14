# Referee run fetch-docs-news-2026-12-14T03-10-46-641Z

- Set: fetch-docs-news
- Date: 2026-12-14T03:13:46.681Z
- Version: 0.4.0+nogit
- Machine: darwin 25.6.0 arm64, node v22.23.5, 3 cpus
- Passed: 23/25
- fetch.correct: 13
- fetch.partial: 6
- fetch.honestFailure: 3
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 3
- fetch.dead: 0
- fetch.medianMs: 4791
- fetch.p95Ms: 17075

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 10420 | correct |
| docs-postgres-select | pass | 0 | 8517 | partial |
| docs-django-sessions | pass | 0 | 8920 | correct |
| docs-node-fs | pass | 0 | 12555 | partial |
| docs-react18-usestate | pass | 0 | 20027 | correct |
| docs-rust-vec | pass | 0 | 12789 | partial |
| docs-vue2-computed | pass | 0 | 4306 | wrongAsSuccess |
| news-guardian-higgs | FAIL | 1 | 1224 | honestFailure |
| news-npr-black-hole | pass | 0 | 2649 | honestFailure |
| news-bbc-voyager | pass | 0 | 3516 | correct |
| news-ap-webb-launch | FAIL | 1 | 17075 | honestFailure |
| news-lwn-log4j | pass | 0 | 3669 | correct |
| news-sciencedaily-higgs | pass | 0 | 3162 | correct |
| code-github-node-release | pass | 0 | 2671 | partial |
| code-github-cpython-textwrap | pass | 0 | 4756 | correct |
| code-kernel-git-readme | pass | 0 | 2096 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 6763 | correct |
| code-codeberg-forgejo-readme | pass | 0 | 2608 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 4791 | correct |
| pdf-rfc9110-http | pass | 0 | 9567 | partial |
| pdf-rfc9293-tcp | pass | 0 | 7964 | partial |
| pdf-arxiv-attention | pass | 0 | 4382 | correct |
| pdf-nist-fips197-aes | pass | 0 | 9278 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 4096 | correct |
| pdf-ecma404-json | pass | 0 | 5968 | correct |
