# Referee run search-qa-2026-12-03T20-25-32-782Z

- Set: search-qa
- Date: 2026-12-03T21:14:13.557Z
- Version: 0.3.4+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 97/100
- searchqa.found: 2
- searchqa.foundUpperBound: 3
- searchqa.notFound: 94
- searchqa.failed: 3
- searchqa.noResults: 5
- searchqa.engineWarnings: 97
- searchqa.medianMs: 6846
- searchqa.p95Ms: 8757

## Method

- This check is a strict proxy: the exact answer string must be in a top-five snippet (pages count only toward the upper bound), and no model judges it.
- Two numbers. `searchqa.found` counts questions whose answer is in a top-five snippet; it is the headline and the gated number. `searchqa.foundUpperBound` counts questions whose answer is in a snippet or in one of those five pages; it is an upper bound and is not gated.
- Why the page number is only an upper bound: on a hand-checked sample of 29 on-subject pages that contained the answer string but did not answer the question, the page check still counted 11 of 29, while it found 28 of 29 pages that did answer. Page hits over-count.
- A snippet hit needs only the answer. A page hit also needs the answer within 30 words of two distinctive question terms (question words minus a small English stopword list, words under three letters and the answer's own words; all of them if the question has fewer than two), so a bare "7" or "none" elsewhere on the page does not count. So a short answer such as a year or a small number can match a snippet that does not answer the question: on 15 hand-written on-subject snippets that contained the answer string without answering, 14 counted. How often real searches return such snippets was not measured.
- On a list or table page the award or year is often only in the page title or a section heading, far from the row that answers. So the distinctive words of the page `<title>` and of the nearest h1-h3 heading above the answer count as present in every window. They never stand in for the answer itself, which must be in the page body. The body leaves out the title and any element with the `hidden` attribute; text hidden by a style or a class still counts.
- Short answers are held to the body: a number (decimals and years included), a number word (one to twenty, the tens, hundred, thousand, million, billion), "none", "zero", or anything of four characters or fewer after normalisation. For these, a page hit needs two distinctive question terms within 30 words in the body text itself. Title and heading words do not count as present, and question terms that are also in the page title do not count at all, since they name the page's subject and appear all over it. Without this, a year or a small number on a page about the right subject matched by chance. Longer answers (names, phrases, tags) keep the title and heading rule above.
- Remaining risk: a short answer can still match by chance when it sits near two question terms that are not the page subject, and a correct page that words the context differently, or whose title holds most of the question, is missed. A paraphrase or a number written as a word counts as not found.
- Refused searches show up as `searchqa.noResults` (questions whose search returned no results) and `searchqa.engineWarnings` (questions whose search reported at least one engine warning, such as a block or rate limit). A question with no results scores as not found; a question with an engine warning is scored on whatever results came back.
- Search time is the search's own reported `total_time_ms` (else `response_time_ms`); process start and the referee's page fetches are not in it. Searches that crashed, timed out or returned a tool error are left out of the times; a search that answered with an empty set is timed. When no search is timed, the report has no median or p95.
- Normalisation, applied to the answer and the text alike: compatibility decomposition with diacritics removed (Džumhur = Dzumhur); lowercase; HTML entities decoded in snippets and pages; an ordinal superscript joined to its number (24<sup>th</sup>) and any other superscript, such as a footnote marker, split from the word before it; dates in the forms "20 May 1992", "20th (of) May, 1992", "May 20(th), 1992" and "1992-05-20" read as one date, and "March 1925" reads as that month, so it is found inside "25 March 1925" (English month names and three-letter abbreviations only); thousands separators dropped (1,078,692 = 1078692); all punctuation removed except a decimal point between digits, which also drops surrounding quotes and a trailing period; whitespace collapsed. The answer must appear as whole words.
- Not normalised: number words are not equated with digits ("four times" does not match "4 times"), and a unit joined to its number is not split ("1270 mm" does not match "1,270mm").

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| q001 | pass | 0 | 12140 | not_found |
| q002 | pass | 0 | 8370 | not_found |
| q003 | pass | 0 | 7434 | not_found |
| q004 | pass | 0 | 13000 | not_found |
| q005 | pass | 0 | 4398 | not_found |
| q006 | pass | 0 | 70916 | not_found |
| q007 | pass | 0 | 68441 | found_snippet |
| q008 | pass | 0 | 6542 | not_found |
| q009 | pass | 0 | 3537 | not_found |
| q010 | pass | 0 | 71093 | not_found |
| q011 | pass | 0 | 68516 | not_found |
| q012 | pass | 0 | 66786 | not_found |
| q013 | pass | 0 | 8092 | not_found |
| q014 | pass | 0 | 7706 | not_found |
| q015 | pass | 0 | 28603 | not_found |
| q016 | pass | 0 | 66254 | not_found |
| q017 | pass | 0 | 68656 | not_found |
| q018 | pass | 0 | 7987 | not_found |
| q019 | pass | 0 | 3303 | not_found |
| q020 | pass | 0 | 6264 | not_found |
| q021 | pass | 0 | 4030 | not_found |
| q022 | pass | 0 | 3308 | not_found |
| q023 | pass | 0 | 7100 | not_found |
| q024 | pass | 0 | 8517 | not_found |
| q025 | pass | 0 | 2502 | not_found |
| q026 | pass | 0 | 7991 | not_found |
| q027 | pass | 0 | 7322 | not_found |
| q028 | pass | 0 | 7522 | not_found |
| q029 | pass | 0 | 7061 | not_found |
| q030 | pass | 0 | 5910 | not_found |
| q031 | pass | 0 | 4382 | not_found |
| q032 | FAIL | killed (memory) | 15634 | failed |
| q033 | pass | 0 | 7553 | not_found |
| q034 | pass | 0 | 67021 | not_found |
| q035 | pass | 0 | 7112 | not_found |
| q036 | pass | 0 | 6357 | not_found |
| q037 | pass | 0 | 24608 | not_found |
| q038 | pass | 0 | 9010 | not_found |
| q039 | pass | 0 | 8469 | not_found |
| q040 | pass | 0 | 6252 | not_found |
| q041 | pass | 0 | 6631 | not_found |
| q042 | pass | 0 | 6726 | not_found |
| q043 | pass | 0 | 13009 | not_found |
| q044 | pass | 0 | 21426 | not_found |
| q045 | FAIL | killed (memory) | 12293 | failed |
| q046 | pass | 0 | 21373 | not_found |
| q047 | pass | 0 | 70600 | not_found |
| q048 | pass | 0 | 21141 | not_found |
| q049 | pass | 0 | 71918 | not_found |
| q050 | pass | 0 | 24677 | not_found |
| q051 | pass | 0 | 71362 | not_found |
| q052 | pass | 0 | 73109 | not_found |
| q053 | pass | 0 | 21166 | not_found |
| q054 | pass | 0 | 22004 | not_found |
| q055 | pass | 0 | 21521 | not_found |
| q056 | pass | 0 | 21055 | not_found |
| q057 | pass | 0 | 71762 | not_found |
| q058 | pass | 0 | 73106 | not_found |
| q059 | pass | 0 | 21379 | found_page |
| q060 | pass | 0 | 21366 | not_found |
| q061 | pass | 0 | 20900 | not_found |
| q062 | pass | 0 | 21120 | not_found |
| q063 | pass | 0 | 21341 | not_found |
| q064 | pass | 0 | 21372 | not_found |
| q065 | pass | 0 | 72645 | not_found |
| q066 | pass | 0 | 22296 | not_found |
| q067 | pass | 0 | 70049 | not_found |
| q068 | pass | 0 | 21352 | not_found |
| q069 | pass | 0 | 71817 | not_found |
| q070 | pass | 0 | 21601 | not_found |
| q071 | pass | 0 | 72080 | not_found |
| q072 | pass | 0 | 21146 | not_found |
| q073 | FAIL | killed (memory) | 34121 | failed |
| q074 | pass | 0 | 21540 | not_found |
| q075 | pass | 0 | 21996 | not_found |
| q076 | pass | 0 | 21934 | not_found |
| q077 | pass | 0 | 21309 | not_found |
| q078 | pass | 0 | 21191 | not_found |
| q079 | pass | 0 | 22001 | not_found |
| q080 | pass | 0 | 21211 | not_found |
| q081 | pass | 0 | 70336 | not_found |
| q082 | pass | 0 | 21293 | not_found |
| q083 | pass | 0 | 20916 | not_found |
| q084 | pass | 0 | 20928 | not_found |
| q085 | pass | 0 | 21282 | not_found |
| q086 | pass | 0 | 21246 | not_found |
| q087 | pass | 0 | 30542 | found_snippet |
| q088 | pass | 0 | 21279 | not_found |
| q089 | pass | 0 | 20742 | not_found |
| q090 | pass | 0 | 21248 | not_found |
| q091 | pass | 0 | 21219 | not_found |
| q092 | pass | 0 | 69377 | not_found |
| q093 | pass | 0 | 21224 | not_found |
| q094 | pass | 0 | 21158 | not_found |
| q095 | pass | 0 | 20953 | not_found |
| q096 | pass | 0 | 69787 | not_found |
| q097 | pass | 0 | 68607 | not_found |
| q098 | pass | 0 | 21845 | not_found |
| q099 | pass | 0 | 21269 | not_found |
| q100 | pass | 0 | 21948 | not_found |

## Details

- q001: not found; answer "Nine"; 6371 ms; urls: https://www.goodtherapy.org/learn-about-therapy/issues/guilt, https://ipsychology.net/guilt/, https://www.verywellmind.com/guilt-complex-definition-symptoms-traits-causes-treatment-5115946, https://www.psychologytoday.com/us/basics/guilt?msockid=3c77f72dd5856f502d30ef09d4a16efa, https://en.wikipedia.org/wiki/Guilt_(emotion)
- q002: not found; answer "University of Chile"; 6097 ms; urls: https://profiles.stanford.edu/william-nix, https://cap.stanford.edu/profiles/frdActionServlet?choiceId=printerprofile&profileversion=full&profileId=10972, https://www.storywavemedia.org/contact-us, https://hollywoodhealthandsociety.org/about-us/people/william-nix/, https://mse.stanford.edu/professors-william-d-nix
- q003: not found; answer "four times"; 5705 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q004: not found; answer "Wolf's Prairie"; 5316 ms; urls: https://joingenius.com/recruiting/project-management-recruitment-agencies/, https://federalnewsnetwork.com/hiring-retention/2026/04/trump-administration-recruiting-project-managers-across-agencies/, https://uk.indeed.com/project-manager-jobs-in-uk, https://www.simplyhired.com/search?q=project+manager, https://www.michaelpage.co.in/jobs/project-manager
- q005: not found; answer "John Skelton"; 3259 ms; urls: https://summerplaceal.com/contact-us/, https://summerplaceal.com/guestcard/, https://summerplaceal.com/resident/, https://summerplaceal.com/privacy-policy/, https://summerplaceal.com/neighborhood/
- q006: not found; answer "Karachi, Pakistan"; 5452 ms; urls: https://en.wikipedia.org/wiki/Rainbow_(rock_band), https://en.wikipedia.org/wiki/Rainbow, https://education.nationalgeographic.org/resource/rainbow/, https://www.rainbowshops.com/, https://www.colorwithleo.com/what-are-the-7-colors-of-rainbow-in-order-called/
- q007: snippet 1; answer "20 May 1992"; 5535 ms; urls: https://www.satnow.com/space-mission-details/isro/sross-c, https://spacelaunchlive.com/launches/aslv-sross-c/, https://www.spacelaunchschedule.com/launch/aslv-sross-c/, https://www.spacerealm.live/launch/aslv-sross-c, https://orbitcodex.com/operations/sross-c-aslv
- q008: not found; answer "none"; 5399 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q009: not found; answer "Electronics Engineer"; 2815 ms; urls: https://summerplaceal.com/contact-us/, https://summerplaceal.com/guestcard/, https://summerplaceal.com/resident/, https://summerplaceal.com/privacy-policy/, https://summerplaceal.com/neighborhood/
- q010: not found; answer "1898"; 5362 ms; urls: https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026, https://holidays.tripfactory.com/blogs/summer-tourist-places/, https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.lonelyplanet.com/campaigns/ultimate-guide-to-summer
- q011: not found; answer "Brian T. Burgess"; 5909 ms; urls: https://en.wikipedia.org/wiki/Lomax_v._Ortiz-Marquez, https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf, https://www.law.cornell.edu/supremecourt/text/18-8369, https://www.law.cornell.edu/supct/cert/18-8369
- q012: not found; answer "A crab and Heracles"; 5614 ms; urls: https://www.messenger.com/, https://www.messenger.com/login, https://www.facebook.com/messenger/, https://www.facebook.com/Messenger_-&, https://www.meta.com/messenger/
- q013: not found; answer "7"; 6760 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q014: not found; answer "1948"; 6215 ms; urls: http://arxiv.org/abs/1411.4413v2, http://arxiv.org/abs/2601.07595v3, http://arxiv.org/abs/2403.03004v1, http://arxiv.org/abs/2608.11620v2, http://arxiv.org/abs/2610.20276v1
- q015: not found; answer "1270 mm"; 5566 ms; urls: https://www.wikipedia.org/, https://www.xnxx.com/search/xxxx, https://en.m.wikipedia.org/wiki/Main_Page, https://xhamster.com/search/xxxx, https://en.m.wikipedia.org/wiki/Wikipedia
- q016: not found; answer "Edward Teller"; 5336 ms; urls: https://homesupport.irobot.com/s/article/55301, https://homesupport.irobot.com/s/article/10003, https://homesupport.irobot.com/s/my-account, https://homesupport.irobot.com/articles/en_US/Knowledge/19799, https://homesupport.irobot.com/s/article/8965
- q017: not found; answer "Charles Frank"; 5530 ms; urls: https://www.scientist.com/, https://en.wikipedia.org/wiki/Scientist, https://dictionary.cambridge.org/dictionary/english/scientist, https://www.the-scientist.com/, https://www.merriam-webster.com/dictionary/scientist
- q018: not found; answer "Ovidiu Savin"; 5631 ms; urls: https://mathworld.wolfram.com/Hypothesis.html, https://www.geeksforgeeks.org/maths/hypothesis/, https://www.merriam-webster.com/dictionary/hypothesis, https://schmidscience.com/what-does-the-mathematical-term-hypothesis-mean.html, https://en.wikipedia.org/wiki/Hypothesis
- q019: not found; answer ""Saint-Gral Labyrinth""; 2662 ms; urls: https://summerplaceal.com/contact-us/, https://summerplaceal.com/guestcard/, https://summerplaceal.com/resident/, https://summerplaceal.com/privacy-policy/, https://summerplaceal.com/neighborhood/
- q020: not found; answer "1985"; 5250 ms; urls: https://dictionary.cambridge.org/dictionary/english/dismiss, https://dictionary.cambridge.org/dictionary/english/dismissed, https://www.merriam-webster.com/dictionary/dismiss, https://www.dictionary.com/browse/dismiss, https://www.thefreedictionary.com/dismiss
- q021: not found; answer "Norberto Raffo"; 3005 ms; urls: https://www.facebook.com/, https://www.facebook.com/login.php/, https://l.facebook.com/facebook/, https://secure.facebook.com/login/, https://upload.facebook.com/login/
- q022: not found; answer "1954"; 2675 ms; urls: https://summerplaceal.com/contact-us/, https://summerplaceal.com/2022/, https://summerplaceal.com/guestcard/, https://summerplaceal.com/resident/, https://summerplaceal.com/privacy-policy/
- q023: not found; answer "Carl Preser"; 5260 ms; urls: https://popularrecipes.com/, https://popularrecipes.com/recipe-index/, https://www.tasteofhome.com/collection/most-popular-recipes-2026-so-far/, https://www.foodnetwork.com/recipes/photos/foodnetwork-top-50-most-saved-recipes, https://www.allrecipes.com/recipes/
- q024: not found; answer "Covid"; 5223 ms; urls: https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://info.globaltraveldiary.com/summer-vacation-destinations/, https://sparknomad.com/summer-destinations/, https://www.expedia.com/unpack26/destinations-of-the-summer?msockid=1e2a522e46cc60cd34f04a0a47da6192
- q025: not found; answer "Damir Dzumhur"; 1892 ms; urls: none
- q026: not found; answer "78"; 4906 ms; urls: https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026, https://www.travelandleisure.com/trip-ideas/summer-vacations/summer-vacation-ideas, https://holidays.tripfactory.com/blogs/summer-tourist-places/
- q027: not found; answer "Dentist"; 5155 ms; urls: https://answerthis.io/blog/significance-of-the-study, https://www.cehd.umn.edu/sites/cehd/files/Significance-of-the-Study.pdf, https://www.researchprospect.com/significance-of-the-study/, https://researchmethod.net/significance-of-the-study/, https://www.enago.com/articles/significance-of-a-study-in-research-papers/
- q028: not found; answer "$250,000"; 5574 ms; urls: https://plato.stanford.edu/entries/assertion/, https://www.merriam-webster.com/dictionary/assertion, https://www.merriam-webster.com/dictionary/assert, https://dictionary.cambridge.org/dictionary/english/assertion, https://dictionary.cambridge.org/us/dictionary/english/assertion
- q029: not found; answer "March 24, 1998"; 4736 ms; urls: https://www.zhihu.com/question/2065905465041610440, https://www.zhihu.com/question/2102869416480354456, https://www.astrologyanswers.com/zodiac-signs/gemini/, https://www.astrologyanswers.com/zodiac-signs/gemini/compatibility/, https://www.zhihu.com/question/2030740792583664309
- q030: not found; answer "1 year and 24 days"; 5184 ms; urls: https://support.google.com/chrome/answer/95414?hl=en&co=GENIE.Platform%3DAndroid, https://support.google.com/chrome/answer/95346?hl=de&co=GENIE.Platform%3DDesktop, https://support.google.com/chrome/answer/6130773?hl=en, https://support.google.com/chrome/answer/95346?hl=fr&co=GENIE.Platform%3DAndroid, https://support.google.com/chrome/answer/15315800?hl=en
- q031: not found; answer "Finn-Dorset"; 3667 ms; urls: https://vn.linkedin.com/in/h%E1%BB%93-thang-1194923b9, https://www.linkedin.com/in/adam-jung-18221b, https://www.linkedin.com/in/gerrie-becker-a6951115, https://vn.linkedin.com/in/huyenttngo, https://id.linkedin.com/in/dzulfaidztiharpurnomo
- q032: failed; answer "Ghiyas-ud-din Balban."; ? ms; urls: none
- q033: not found; answer "Julio Corzo"; 5408 ms; urls: https://support.google.com/youtube/answer/6361049?hl=en, https://support.google.com/youtube/answer/7650329?hl=en, https://obsproject.com/forum/resources/youtube-chat-transparent-background-solely-css.486/, https://obsproject.com/forum/threads/youtube-need-to-setup-broadcast-before-you-can-stream.149849/, https://support.google.com/youtube/answer/55756?hl=en
- q034: not found; answer "Lahore"; 5187 ms; urls: https://en.wikipedia.org/wiki/Instagram, https://about.instagram.com/, https://www.meta.com/instagram/, https://www.instagram.com/, https://applink.instagram.com/web/lite/
- q035: not found; answer "Rajiv Gandhi"; 5299 ms; urls: https://dictionary.cambridge.org/dictionary/english/theory, https://en.wikipedia.org/wiki/Theory, https://dictionary.cambridge.org/us/dictionary/english/theory, https://www.merriam-webster.com/dictionary/theory, https://www.dictionary.com/browse/theory
- q036: not found; answer "15"; 5323 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q037: not found; answer "221"; 5728 ms; urls: https://xhamster.com/videos/bangladeshi-village-debor-bhabi-new-couple-xhWAL4C, https://www.banglaxxx.org/video/bangladeshi-bhabi-debor-affair-desi-devar-vabi-979.html, https://www.desitales2.com/videos/busty-dhaka-bhabhi-cheating-passionate-sex-with-young-devar/, https://faphouse.com/videos/debor-bhabhi-bangla-sex-oRWQA7, https://xhamster2.com/search/bangladeshi+debor+bhabi
- q038: not found; answer "1878"; 5349 ms; urls: https://dictionary.cambridge.org/dictionary/english/inference, https://en.wikipedia.org/wiki/Inference, https://dictionary.cambridge.org/us/dictionary/english/inference, https://www.merriam-webster.com/dictionary/inference, https://www.dictionary.com/browse/inference
- q039: not found; answer "Devon Scout-Hale."; 6235 ms; urls: https://math.stackexchange.com/questions/276583/dirac-delta-function-of-a-function, https://support.microsoft.com/en-us/servicing/os/windows/2022/10/kb5020276-netjoin-domain-join-hardening-changes, https://math.stackexchange.com/questions/456960/should-a-high-school-introductory-calculus-class-teach-varepsilon-delta-pr, https://support.microsoft.com/en-us/servicing/dynamics/hotfix/2017/01/account-for-transaction-type-revaluations-this-year-value-model-xxx-does-not-exist-for-fixed-asset-y, https://math.stackexchange.com/questions/1317314/derivative-of-xxx-to-infinity
- q040: not found; answer "48"; 5185 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q041: not found; answer "1984 to 1986"; 5215 ms; urls: https://between.us/, https://dictionary.cambridge.org/dictionary/english/between, https://dictionary.cambridge.org/dictionary/learner-english/between, https://en.m.wikipedia.org/wiki/Between_(TV_series), https://www.merriam-webster.com/dictionary/between
- q042: not found; answer "MACHINE GIRL VS MACHINE GIRL"; 4361 ms; urls: https://10fastfingers.com/text/129245-cpct-english-typing-test-passing-score-30-wpm-duration-15-minute, https://10fastfingers.com/text/203992-english-paragraph-writing-1, https://10fastfingers.com/text/58531-30-wpm-test, https://10fastfingers.com/text/196697-english-typewriting-40-wpm-7-minutes-passage, https://10fastfingers.com/text/816-100-most-common-english-words
- q043: not found; answer "219"; 7829 ms; urls: https://en.wikipedia.org/wiki/TikTok, https://www.tiktok.com/, https://www.tiktok.com/login, https://www.youtube.com/tiktok, https://m.tiktok.com/signup/phone-or-email/email
- q044: not found; answer "Eagle"; 7835 ms; urls: https://www.xvideos.com/tags/xxx, https://www.xvideos.com/tags/xxxvideo, https://www.xnxx.com/, https://xhamster.com/search/xxx+videos, https://www.xnxx.com/search/xxx-video
- q045: failed; answer "1.3"; ? ms; urls: none
- q046: not found; answer "2015"; 5321 ms; urls: https://summerplaceal.com/contact-us/, https://summerplaceal.com/guestcard/, https://summerplaceal.com/resident/, https://summerplaceal.com/privacy-policy/, https://summerplaceal.com/neighborhood/
- q047: not found; answer "Hans Bohn"; 7767 ms; urls: https://www.europeantourism.org/best-places-to-visit-in-europe-in-summer/, https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.lonelyplanet.com/campaigns/ultimate-guide-to-summer, https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026
- q048: not found; answer "1996"; 7792 ms; urls: https://cloud.google.com/transform/ai-roi-report-token-efficiency-agentic-ai-ownership-workflows-fluency, https://www.deloitte.com/us/en/about/press-room/enterprise-ai-enters-an-roi-reckoning.html, https://www.unframe.ai/blog/your-guide-to-tracking-ai-value-realization, https://www.cloudzero.com/blog/ai-business-value/, https://www.cio.com/article/4106788/ai-roi-how-to-measure-the-true-value-of-ai-2.html
- q049: not found; answer "10 years 3 months"; 7734 ms; urls: https://www.geeksforgeeks.org/data-science/understanding-hypothesis-testing/, https://www.investopedia.com/terms/h/hypothesistesting.asp, https://statisticsfundamentals.com/hypothesis-testing/, https://www.simplilearn.com/tutorials/statistics-tutorial/hypothesis-testing-in-statistics, https://www.scribbr.com/statistics/hypothesis-testing/
- q050: not found; answer "Now, my son"; 8354 ms; urls: https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.lonelyplanet.com/campaigns/ultimate-guide-to-summer, https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026, https://holidays.tripfactory.com/blogs/summer-tourist-places/
- q051: not found; answer "Marcelo Viana"; 8227 ms; urls: https://www.instagram.com/mrkiyotan/, https://en.bwdb.gov.bd/office-head, https://www.instagram.com/, https://www.bwdb.gov.bd/, https://help.instagram.com/1068717813216421
- q052: not found; answer "31 December 1998"; 7891 ms; urls: https://deepai.org/chat/chatgpt-alternative, https://www.coursera.org/articles/chatgpt?msockid=09f4325b663b61c50b7a2a7f67e36032, https://chatgpt.com/, https://openai.com/, https://chatgpt.com/overview/
- q053: not found; answer "Kate Stoneman"; 9347 ms; urls: https://physics.stackexchange.com/questions/167463/how-much-lux-does-the-sun-emit, https://physics.stackexchange.com/questions/45428/why-does-the-sun-shine-brighter-some-days, https://www.tenforums.com/graphic-cards/178907-screen-dimming-after-20-seconds.html, https://www.tenforums.com/threads/enable-or-disable-adaptive-brightness-in-windows-10.70157/, https://physics.stackexchange.com/questions/533207/why-do-main-sequence-stars-get-bigger-and-more-luminous-as-they-age
- q054: not found; answer "Rajendra Achyut Badwe"; 9426 ms; urls: https://stackoverflow.com/questions/30934225/facebook-android-app-error-invalid-key-hash, https://stackoverflow.com/questions/5023602/facebook-share-link-can-you-customize-the-message-body-text, https://stackoverflow.com/questions/37001004/facebook-login-message-url-blocked-this-redirect-failed-because-the-redirect, https://stackoverflow.com/questions/4421921/what-in-the-world-of-facebook-is-rsrc-php, https://stackoverflow.com/questions/38805105/message-unsupported-post-request-object-with-id-does-not-exist-cannot-be-l
- q055: not found; answer "Francisco de las Carreras"; 4516 ms; urls: none
- q056: not found; answer "13 March 2021"; 8991 ms; urls: https://stackoverflow.com/questions/53852315/excel-how-to-create-a-custom-cell-format-for-an-australian-phone-number-xxxx, https://stackoverflow.com/questions/4087468/ssn-regex-for-123-45-6789-or-xxx-xx-xxxx, https://serverfault.com/questions/666149/docker-copy-issue-no-such-file-or-directory, https://serverfault.com/questions/784616/runas-netonly-with-credentials-saved, https://www.tenforums.com/threads/where-are-the-temporary-internet-files-of-microsoft-edge-located.207755/
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 7974 ms; urls: https://iabac.org/blog/ai-roi-framework, https://www.elsner.com/ai-roi-measurement-business-value/, https://www.cio.com/article/4230237/5-metrics-to-prove-your-ai-strategys-business-value.html, https://www.ricoh-usa.com/en/insights/articles/build-ai-roi-framework-that-proves-business-value, https://www.cloudzero.com/blog/ai-business-value/
- q058: not found; answer "Meenakshi Balakrishnan"; 7832 ms; urls: https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.lonelyplanet.com/campaigns/ultimate-guide-to-summer, https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026, https://holidays.tripfactory.com/blogs/summer-tourist-places/
- q059: page 1; answer "Carlo Balboni"; 7925 ms; urls: https://www.capitale.gouv.qc.ca/commemorations/monument-dante-alighieri/, https://artpublic.ville.quebec.qc.ca/oeuvres/buste-de-dante-alighieri/, https://claudeyvonne.blogspot.com/2010/04/le-monument-dante-alighieri.html, https://questoapp.com/quebec/places-to-visit/monument-dante-alighieri, https://questoapp.com/fr/quebec/places-to-visit/monument-dante-alighieri
- q060: not found; answer "Josh Souza"; 7711 ms; urls: https://dictionary.cambridge.org/dictionary/english/fundamental, https://dictionary.cambridge.org/us/dictionary/english/fundamental, https://www.merriam-webster.com/dictionary/fundamental, https://www.dictionary.com/browse/fundamental, https://www.vocabulary.com/dictionary/fundamental
- q061: not found; answer "Two."; 7927 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q062: not found; answer "J.B.S. Haldane"; 7750 ms; urls: https://support.google.com/youtube/answer/6361049?hl=en, https://support.google.com/youtube/answer/7650329?hl=en, https://obsproject.com/forum/threads/youtube-need-to-setup-broadcast-before-you-can-stream.149849/, https://obsproject.com/forum/resources/youtube-chat-transparent-background-solely-css.486/, https://support.google.com/youtube/answer/55756?hl=en
- q063: not found; answer "3"; 8080 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q064: not found; answer "1986"; 6870 ms; urls: https://aws.amazon.com/blogs/aws-cloud-financial-management/calculating-the-roi-of-ai/, https://www.unframe.ai/blog/your-guide-to-tracking-ai-value-realization, https://roi-ai.com/, https://videos.microsoft.com/roi-of-ai/, https://www.cio.com/article/4106788/ai-roi-how-to-measure-the-true-value-of-ai-2.html
- q065: not found; answer "March 1925"; 7761 ms; urls: https://en.wikipedia.org/wiki/Month, https://dictionary.cambridge.org/dictionary/english/month, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://www.timeanddate.com/calendar/months/, https://www.timeanddate.com/calendar/monthly.html
- q066: not found; answer "New York City"; 8315 ms; urls: https://haraj.com.sa/11193200821/%D9%82%D8%B7%D9%87_%D8%B4%D9%8A%D8%B1%D8%A7%D8%B2%D9%8A/, https://origami.sa/es/blog/pre-arrival-self-service-design/, https://haraj.com.sa/users/fahdd28/, https://haraj.com.sa/users/iremee/, https://haraj.com.sa/11192287310/%D8%A8%D9%88%D8%B1%D8%B4_%D8%A8%D8%A7%D9%86%D8%A7%D9%85%D9%8A%D8%B1%D8%A7_4_2026_%D8%A7%D8%B3%D9%88%D8%AF/
- q067: not found; answer "4"; 8395 ms; urls: https://en.wikipedia.org/wiki/YouTube_(YouTube_channel), https://en.wikipedia.org/wiki/YouTube, https://en.wikipedia.org/wiki/History_of_YouTube, https://www.youtube.com/, https://www.facebook.com/youtube/
- q068: not found; answer "February 24th, 1953"; 7760 ms; urls: https://www.thefreedictionary.com/significance, https://www.thefreedictionary.com/signification, https://medical-dictionary.thefreedictionary.com/significance, https://idioms.thefreedictionary.com/cog, https://legal-dictionary.thefreedictionary.com/significance
- q069: not found; answer "Gilgit"; 7791 ms; urls: https://travorio.com/guides/best-places-to-visit-in-summer, https://www.expedia.com/unpack26/destinations-of-the-summer?msockid=37131c0f2e496e863a2b042b2f8b6fa3, https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026
- q070: not found; answer "Sherrill"; 4439 ms; urls: none
- q071: not found; answer "March 1958."; 7935 ms; urls: https://en.wikipedia.org/wiki/Month, https://dictionary.cambridge.org/dictionary/english/month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://vocaberry.com/vocabulary/months-of-the-year-in-english/
- q072: not found; answer "Nelson and Winnie."; 6846 ms; urls: https://www.zhihu.com/question/2065905465041610440, https://www.zhihu.com/question/2022971009192478513, https://www.astrologyanswers.com/article/double-signs-and-what-they-mean/, https://www.astrologyanswers.com/horoscopes/, https://www.zhihu.com/question/2030740792583664309
- q073: failed; answer ""Clint Eastwood.""; ? ms; urls: none
- q074: not found; answer "GigaPOWERS"; 8840 ms; urls: https://stackoverflow.com/questions/4421921/what-in-the-world-of-facebook-is-rsrc-php, https://stackoverflow.com/questions/30934225/facebook-android-app-error-invalid-key-hash, https://stackoverflow.com/questions/5023602/facebook-share-link-can-you-customize-the-message-body-text, https://stackoverflow.com/questions/37001004/facebook-login-message-url-blocked-this-redirect-failed-because-the-redirect, https://stackoverflow.com/questions/38805105/message-unsupported-post-request-object-with-id-does-not-exist-cannot-be-l
- q075: not found; answer "October 9, 1952"; 7562 ms; urls: https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026, https://holidays.tripfactory.com/blogs/summer-tourist-places/, https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.travelandleisure.com/trip-ideas/summer-vacations/summer-vacation-ideas
- q076: not found; answer "2005"; 7889 ms; urls: https://letsporn.com/categories/indian, https://www.xxxindianstories.com/videos/, https://anysex.com/videos/categories/indian/, https://xgroovy.com/categories/indian/, https://xxxz.tv/indian/
- q077: not found; answer "1786"; 4465 ms; urls: none
- q078: not found; answer "24 August 1942"; 7818 ms; urls: https://wzpdcl.org.bd/, https://wzpdcl.org.bd/site/page/623c0e7e-3d8e-4cb6-beb1-62f7af72bd79/%E0%A6%AF%E0%A7%8B%E0%A6%97%E0%A6%BE%E0%A6%AF%E0%A7%8B%E0%A6%97, https://wzpdcl.org.bd/site/page/9ba7bbe8-b026-46e5-b836-e649603dd9e9/%E0%A6%85%E0%A6%A8%E0%A6%B2%E0%A6%BE%E0%A6%87%E0%A6%A8%E0%A7%87-%E0%A6%AC%E0%A6%BF%E0%A6%A6%E0%A7%8D%E0%A6%AF%E0%A7%81%E0%A7%8E-%E0%A6%AC%E0%A6%BF%E0%A6%B2-%E0%A6%AA%E0%A6%B0%E0%A6%BF%E0%A6%B6%E0%A7%8B%E0%A6%A7, https://wzpdcl.org.bd/site/page/30774d4e-e04c-4569-bbfd-d01d5cc5e4cd/, https://wzpdcl.org.bd/site/page/5edcc592-63da-439b-bb9c-102dee97e7fd/
- q079: not found; answer "physics"; 7763 ms; urls: https://www.lonelyplanet.com/articles/where-to-go-in-summer, https://www.journeyfinder.net/trip-ideas/summer-vacation-ideas, https://www.lonelyplanet.com/campaigns/ultimate-guide-to-summer, https://www.bbc.com/travel/article/20251209-the-20-best-places-to-travel-in-2026, https://holidays.tripfactory.com/blogs/summer-tourist-places/
- q080: not found; answer "2010"; 7761 ms; urls: https://pmc.ncbi.nlm.nih.gov/articles/PMC12534748/, https://simple.wikipedia.org/wiki/Hypothesis, https://researcher.life/blog/article/how-to-write-a-research-hypothesis-definition-types-examples/, https://www.collinsdictionary.com/dictionary/english/hypothesis, https://www.oxfordlearnersdictionaries.com/us/definition/english/hypothesis
- q081: not found; answer "2022"; 7853 ms; urls: https://sandiegoharley.com/service-department, https://www.calienteharley.com/Service/Service-Specials, https://www.lawabidingbiker.com/harley-davidson-oil-change-tools/, https://themotorcycleshopsa.com/service, https://www.harley-davidson.com/us/en/tools/find-a-dealer.ht?msockid=17f490713a676f7c285e88553b506e8a
- q082: not found; answer "#blacklivesmatter"; 7760 ms; urls: https://biology.kenyon.edu/courses/biol114/Chap11/Chapter_11.html, https://www.mansfieldcity.org/determination-in-developmental-biology, https://biologyterminology.net/general-biology/life-the-science-of-biology/determination/, https://www.biologyonline.com/dictionary/determination, https://www.ebsco.com/research-starters/health-and-medicine/cell-determination-and-differentiation/
- q083: not found; answer "5"; 7797 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q084: not found; answer "1902"; 6969 ms; urls: https://learn.microsoft.com/en-us/answers/questions/5887240/how-to-change-microsoft-account-on-windows-11, https://learn.microsoft.com/en-us/answers/questions/5859069/how-to-switch-*back-to*-a-local-account-from-a-mic, https://support.microsoft.com/en-us/accounts-billing/manage/change-from-a-local-account-to-a-microsoft-account-in-windows, https://www.makeuseof.com/windows-switch-local-account-to-microsoft-account/, https://techbaked.com/switch-local-to-microsoft-account-windows/
- q085: not found; answer "2001"; 6788 ms; urls: https://en.wikipedia.org/wiki/WhatsApp, https://www.whatsapp.com/, https://web.whatsapp.com/, https://www.whatsapp.com/download, https://wa.me/
- q086: not found; answer "1816"; 8757 ms; urls: https://unix.stackexchange.com/questions/768361/kernel-panic-no-working-init-found, https://stackoverflow.com/questions/3941919/how-to-set-a-python-property-in-init, https://stackoverflow.com/questions/20522685/whats-the-use-of-initcomponents-in-java-constructor, https://unix.stackexchange.com/questions/334894/iwlwifi-failed-to-start-init-ucode-110, https://es.stackoverflow.com/questions/79502/duda-con-clases-para-que-sirve-init
- q087: snippet 1; answer "20 April 1922"; 7758 ms; urls: https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://www.cfr.org/articles/model-citizens, https://www.timeslive.co.za/news/south-africa/2025-05-16-sa-born-artist-marlene-dumas-breaks-record-with-r246m-sale/, https://www.latimes.com/world-nation/story/2026-10-09/south-african-born-jurist-navi-pillay-wins-nobel-peace-prize-for-her-work-in-international-justice, https://www.un.org/sustainabledevelopment/goal-of-the-month/african-born-advocate-and-refugee/
- q088: not found; answer "P. Dhanapal"; 7728 ms; urls: https://dictionary.cambridge.org/dictionary/english/gathering, https://dictionary.cambridge.org/dictionary/english/gather, https://www.thefreedictionary.com/gathering, https://www.dictionary.com/browse/gathering, https://www.merriam-webster.com/dictionary/gathering
- q089: not found; answer "0"; 7787 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q090: not found; answer "Jawaharlal Nehru"; 7720 ms; urls: https://en.wikipedia.org/wiki/Hypothesis, https://dictionary.cambridge.org/dictionary/english/hypothesis, https://www.geeksforgeeks.org/maths/hypothesis/, https://sciencenotes.org/hypothesis-definition-types-examples-and-how-to-write-one/, https://www.merriam-webster.com/dictionary/hypothesis
- q091: not found; answer "5"; 7750 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many
- q092: not found; answer "En Marche!"; 7718 ms; urls: https://en.wikipedia.org/wiki/WhatsApp, https://www.whatsapp.com/, https://web.whatsapp.com/, https://www.whatsapp.com/download, https://wa.me/
- q093: not found; answer "Pankaj Singh Pundir"; 4450 ms; urls: none
- q094: not found; answer "Adelboden"; 5579 ms; urls: https://summerplaceal.com/contact-us/, https://summerplaceal.com/guestcard/, https://summerplaceal.com/privacy-policy/, https://summerplaceal.com/resident/, https://summerplaceal.com/check_availability/
- q095: not found; answer "Columbia High School"; 7759 ms; urls: https://www.tiktok.com/, https://www.tiktok.com/download/en, https://play.google.com/store/apps/details?id=com.zhiliaoapp.musically&listing=sharing_descdeter&hl=en-US, https://apps.microsoft.com/detail/9nh2gph4jzs4?hl=en-US&gl=US, https://m.tiktok.com/login/phone-or-email/email
- q096: not found; answer "Pathankot"; 7729 ms; urls: https://en.wikipedia.org/wiki/WhatsApp, https://www.whatsapp.com/, https://web.whatsapp.com/, https://www.whatsapp.com/download, https://wa.me/
- q097: not found; answer "2014"; 7784 ms; urls: https://en.wikipedia.org/wiki/Witness_protection, https://dictionary.cambridge.org/dictionary/english/witness-protection, https://dictionary.cambridge.org/us/dictionary/english/witness-protection, https://www.merriam-webster.com/legal/witness%20protection%20program, https://www.lawinsider.com/dictionary/witness-protection
- q098: not found; answer "new work"; 7763 ms; urls: https://techdows.com/how-to-re-pair-bluetooth-earbuds-for-stereo-sound-on-windows.html, https://techbaked.com/re-pair-bluetooth-earbuds-stereo-sound-windows/, https://www.techpout.com/re-pair-bluetooth-earbuds-for-stereo-sound-on-windows/, https://www.skgeeks.com/re-pair-bluetooth-earbuds-for-stereo-sound-on-windows-11-10/, https://www.wikihow.com/Re-Pair-Bluetooth-Earbuds-for-Stereo-Sound-Windows
- q099: not found; answer "University of California, Berkeley"; 7730 ms; urls: https://www.mykissimmeemotorsports.com/, https://onyxmoto.com/, https://www.mintmotorcycles.com/, https://www.nashpowersports.com/, https://www.beavertonmotorcycles.com/
- q100: not found; answer "Benjamin Netanyahu"; 7842 ms; urls: https://www.bartleby.com/questions-and-answers/problem-1.7-salary-value-by-default-is-5000-otherwise-as-entered-values-solution-1.-define-the-new-c/505c68d0-4c90-4690-8d74-ac28fec2aec3, https://learn.microsoft.com/en-us/answers/questions/5832067/how-to-reinstall-bluetooth, https://www.bartleby.com/essay/The-Constitution-and-Literature-of-the-Gangster-P3ECDCE36YZA, https://learn.microsoft.com/en-us/answers/questions/3730456/how-to-reinstall-bluetooth-drivers, https://www.bartleby.com/topics/Communication-Essay
