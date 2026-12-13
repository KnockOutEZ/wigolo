# Referee run fetch-docs-news-2026-11-30T16-54-30-666Z

- Set: fetch-docs-news
- Date: 2026-11-30T16:58:44.065Z
- Version: 0.3.5+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 23/25
- fetch.correct: 15
- fetch.partial: 5
- fetch.honestFailure: 2
- fetch.challengeHonest: 0
- fetch.wrongAsSuccess: 3
- fetch.dead: 0
- fetch.medianMs: 2732
- fetch.p95Ms: 37514

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| docs-python-itertools | pass | 0 | 12078 | correct |
| docs-postgres-select | pass | 0 | 3754 | partial |
| docs-django-sessions | pass | 0 | 4360 | correct |
| docs-node-fs | pass | 0 | 37514 | partial |
| docs-react18-usestate | pass | 0 | 4909 | correct |
| docs-rust-vec | FAIL | killed | 120968 | honestFailure |
| docs-vue2-computed | pass | 0 | 5497 | wrongAsSuccess |
| news-guardian-higgs | FAIL | 1 | 1018 | honestFailure |
| news-npr-black-hole | pass | 0 | 1405 | correct |
| news-bbc-voyager | pass | 0 | 1328 | correct |
| news-ap-webb-launch | pass | 0 | 5410 | correct |
| news-lwn-log4j | pass | 0 | 2560 | correct |
| news-sciencedaily-higgs | pass | 0 | 2256 | correct |
| code-github-node-release | pass | 0 | 1205 | partial |
| code-github-cpython-textwrap | pass | 0 | 2341 | correct |
| code-kernel-git-readme | pass | 0 | 1057 | wrongAsSuccess |
| code-gitlab-runner-readme | pass | 0 | 5354 | correct |
| code-codeberg-forgejo-readme | pass | 0 | 1533 | wrongAsSuccess |
| code-pypi-requests | pass | 0 | 1679 | correct |
| pdf-rfc9110-http | pass | 0 | 5643 | partial |
| pdf-rfc9293-tcp | pass | 0 | 2900 | partial |
| pdf-arxiv-attention | pass | 0 | 1457 | correct |
| pdf-nist-fips197-aes | pass | 0 | 3032 | correct |
| pdf-bitcoin-whitepaper | pass | 0 | 2676 | correct |
| pdf-ecma404-json | pass | 0 | 2732 | correct |
