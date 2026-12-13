# Referee run fetch-docs-news-2026-11-30T08-40-04-879Z

- Set: fetch-docs-news
- Date: 2026-11-30T08:49:04.648Z
- Version: 0.3.4+nogit
- Machine: darwin 25.6.0 arm64, node v22.23.5, 3 cpus
- Passed: 20/25
- fetch.correct: 13
- fetch.partial: 4
- fetch.honestFailure: 5
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 3
- fetch.dead: 0
- fetch.medianMs: 10918
- fetch.p95Ms: 122083

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 25181 | correct |
| docs-postgres-select | pass | 0 | 16791 | partial |
| docs-django-sessions | pass | 0 | 16536 | correct |
| docs-node-fs | FAIL | killed | 122083 | honestFailure |
| docs-react18-usestate | pass | 0 | 29378 | correct |
| docs-rust-vec | FAIL | killed | 123042 | honestFailure |
| docs-vue2-computed | pass | 0 | 17586 | wrongAsSuccess |
| news-guardian-higgs | FAIL | 1 | 3168 | honestFailure |
| news-npr-black-hole | pass | 0 | 10918 | correct |
| news-bbc-voyager | pass | 0 | 6360 | correct |
| news-ap-webb-launch | FAIL | 1 | 18230 | honestFailure |
| news-lwn-log4j | pass | 0 | 4328 | correct |
| news-sciencedaily-higgs | pass | 0 | 3153 | correct |
| code-github-node-release | pass | 0 | 3550 | partial |
| code-github-cpython-textwrap | FAIL | 1 | 4267 | honestFailure |
| code-kernel-git-readme | pass | 0 | 2878 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 9151 | correct |
| code-codeberg-forgejo-readme | pass | 0 | 14059 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 4716 | correct |
| pdf-rfc9110-http | pass | 0 | 34548 | partial |
| pdf-rfc9293-tcp | pass | 0 | 15779 | partial |
| pdf-arxiv-attention | pass | 0 | 5748 | correct |
| pdf-nist-fips197-aes | pass | 0 | 18679 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 4880 | correct |
| pdf-ecma404-json | pass | 0 | 7355 | correct |
