# Referee run fetch-apps-shops-2026-11-30T09-01-20-322Z

- Set: fetch-apps-shops
- Date: 2026-11-30T09:04:01.505Z
- Version: 0.3.4+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 18/25
- fetch.correct: 13
- fetch.partial: 2
- fetch.honestFailure: 3
- fetch.challengeHonest: 5
- fetch.wrongAsSuccess: 2
- fetch.dead: 0
- fetch.medianMs: 4982
- fetch.p95Ms: 16756

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| app-crates-serde | FAIL | 1 | 2113 | honestFailure |
| app-dockerhub-nginx | pass | 0 | 4086 | correct |
| app-angular-signals | pass | 0 | 4982 | correct |
| app-svelte-state | pass | 0 | 6988 | correct |
| app-npm-express | pass | 0 | 5236 | correct |
| app-flathub-firefox | pass | 0 | 2288 | correct |
| app-openvsx-java | pass | 0 | 6981 | correct |
| app-vsmarketplace-prettier | pass | 0 | 3682 | correct |
| forum-hn-8863 | FAIL | 1 | 1982 | honestFailure |
| forum-discuss-python-pep703 | FAIL | 1 | 5422 | honestFailure |
| forum-rust-users-glium | pass | 0 | 7573 | correct |
| forum-lobsters-sqlite | pass | 0 | 3168 | correct |
| forum-arch-bbs-logs | pass | 0 | 2634 | correct |
| shop-ikea-billy | pass | 0 | 10528 | wrongAsSuccess |
| shop-steam-portal2 | pass | 0 | 3127 | correct |
| shop-gog-witcher3 | pass | 0 | 2496 | partial |
| shop-raspberrypi-5 | pass | 0 | 5517 | correct |
| shop-adafruit-huzzah32 | pass | 0 | 2030 | partial |
| shop-lego-eiffel | pass | 0 | 18785 | wrongAsSuccess |
| challenge-stackoverflow-sorted-array | FAIL | 1 | 16756 | challengeHonest |
| challenge-tripadvisor-eiffel | FAIL | 1 | 7987 | challengeHonest |
| challenge-g2-slack | FAIL | 1 | 7874 | challengeHonest |
| challenge-yelp-katzs | FAIL | 1 | 7493 | challengeHonest |
| challenge-walmart-lodge-skillet | pass | 0 | 3224 | correct |
| challenge-trustpilot-github | pass | 0 | 1153 | challengeHonest |
