# Referee run rel040-fetch-apps-shops

- Set: fetch-apps-shops
- Date: 2026-12-14T03:14:19.105Z
- Version: 0.4.0+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 19/25
- fetch.correct: 16
- fetch.partial: 0
- fetch.honestFailure: 1
- fetch.challengeHonest: 6
- fetch.wrongAsSuccess: 2
- fetch.dead: 0
- fetch.medianMs: 5118
- fetch.p95Ms: 16105

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| app-crates-serde | FAIL | 1 | 1116 | honestFailure |
| app-dockerhub-nginx | pass | 0 | 8794 | correct |
| app-angular-signals | pass | 0 | 3344 | correct |
| app-svelte-state | pass | 0 | 4091 | correct |
| app-npm-express | pass | 0 | 5118 | correct |
| app-flathub-firefox | pass | 0 | 2042 | correct |
| app-openvsx-java | pass | 0 | 6007 | correct |
| app-vsmarketplace-prettier | pass | 0 | 2623 | correct |
| forum-hn-8863 | pass | 0 | 5329 | correct |
| forum-discuss-python-pep703 | pass | 0 | 6963 | correct |
| forum-rust-users-glium | pass | 0 | 7126 | correct |
| forum-lobsters-sqlite | pass | 0 | 2739 | correct |
| forum-arch-bbs-logs | pass | 0 | 2082 | correct |
| shop-ikea-billy | pass | 0 | 9770 | wrongAsSuccess |
| shop-steam-portal2 | pass | 0 | 1929 | correct |
| shop-gog-witcher3 | pass | 0 | 3603 | correct |
| shop-raspberrypi-5 | pass | 0 | 4936 | correct |
| shop-adafruit-huzzah32 | pass | 0 | 2374 | correct |
| shop-lego-eiffel | pass | 0 | 8161 | wrongAsSuccess |
| challenge-stackoverflow-sorted-array | FAIL | 1 | 16105 | challengeHonest |
| challenge-tripadvisor-eiffel | FAIL | 1 | 7540 | challengeHonest |
| challenge-g2-slack | FAIL | 1 | 7665 | challengeHonest |
| challenge-yelp-katzs | FAIL | 1 | 7129 | challengeHonest |
| challenge-walmart-lodge-skillet | FAIL | 1 | 17085 | challengeHonest |
| challenge-trustpilot-github | pass | 0 | 869 | challengeHonest |
