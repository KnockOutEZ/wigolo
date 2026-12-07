# Referee run search-qa-2026-12-07T17-47-09-314Z

- Set: search-qa
- Date: 2026-12-07T17:53:35.998Z
- Version: 0.3.5+cebcb7a
- Machine: win32 10.0.26100 x64, node v22.23.5, 4 cpus
- Passed: 92/100
- searchqa.found: 57
- searchqa.foundUpperBound: 75
- searchqa.notFound: 25
- searchqa.failed: 0
- searchqa.noResults: 8
- searchqa.engineWarnings: 97
- searchqa.medianMs: 1754
- searchqa.p95Ms: 1869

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
| q001 | pass | 0 | 3618 | not_found |
| q002 | pass | 0 | 3005 | found_page |
| q003 | pass | 0 | 3013 | found_snippet |
| q004 | pass | 0 | 3016 | found_page |
| q005 | pass | 0 | 2911 | found_page |
| q006 | pass | 0 | 3038 | found_snippet |
| q007 | pass | 0 | 3587 | found_snippet |
| q008 | pass | 0 | 2964 | not_found |
| q009 | pass | 0 | 3502 | not_found |
| q010 | pass | 0 | 2970 | found_snippet |
| q011 | pass | 0 | 3330 | found_snippet |
| q012 | FAIL | 1 | 2273 | not_found |
| q013 | pass | 0 | 2983 | found_page |
| q014 | pass | 0 | 3560 | not_found |
| q015 | pass | 0 | 3347 | found_snippet |
| q016 | pass | 0 | 2944 | found_snippet |
| q017 | pass | 0 | 2966 | found_page |
| q018 | FAIL | 1 | 2997 | not_found |
| q019 | pass | 0 | 3030 | found_page |
| q020 | pass | 0 | 2988 | found_snippet |
| q021 | pass | 0 | 2962 | found_snippet |
| q022 | pass | 0 | 3039 | found_snippet |
| q023 | pass | 0 | 3114 | found_snippet |
| q024 | pass | 0 | 3032 | found_snippet |
| q025 | pass | 0 | 3146 | found_snippet |
| q026 | pass | 0 | 3056 | found_snippet |
| q027 | pass | 0 | 3126 | found_snippet |
| q028 | pass | 0 | 2783 | found_snippet |
| q029 | pass | 0 | 3139 | found_snippet |
| q030 | pass | 0 | 2950 | not_found |
| q031 | pass | 0 | 3357 | found_snippet |
| q032 | pass | 0 | 3432 | found_page |
| q033 | pass | 0 | 3318 | found_page |
| q034 | pass | 0 | 3303 | found_snippet |
| q035 | pass | 0 | 3263 | found_snippet |
| q036 | pass | 0 | 3268 | not_found |
| q037 | pass | 0 | 3633 | found_snippet |
| q038 | pass | 0 | 3787 | found_snippet |
| q039 | FAIL | 1 | 2597 | not_found |
| q040 | pass | 0 | 3076 | found_snippet |
| q041 | pass | 0 | 2972 | found_snippet |
| q042 | pass | 0 | 3101 | found_snippet |
| q043 | FAIL | 1 | 2954 | not_found |
| q044 | pass | 0 | 3670 | found_snippet |
| q045 | pass | 0 | 3664 | not_found |
| q046 | pass | 0 | 3677 | found_snippet |
| q047 | pass | 0 | 2911 | found_snippet |
| q048 | pass | 0 | 3669 | found_snippet |
| q049 | pass | 0 | 3729 | not_found |
| q050 | pass | 0 | 3678 | found_page |
| q051 | pass | 0 | 4181 | found_page |
| q052 | pass | 0 | 3608 | found_snippet |
| q053 | FAIL | 1 | 2972 | not_found |
| q054 | FAIL | 1 | 3002 | not_found |
| q055 | pass | 0 | 3672 | found_page |
| q056 | pass | 0 | 3631 | found_snippet |
| q057 | pass | 0 | 3712 | found_snippet |
| q058 | pass | 0 | 3635 | found_page |
| q059 | pass | 0 | 4177 | found_page |
| q060 | pass | 0 | 3695 | found_page |
| q061 | pass | 0 | 3660 | found_snippet |
| q062 | pass | 0 | 3655 | found_snippet |
| q063 | pass | 0 | 3688 | not_found |
| q064 | pass | 0 | 3651 | found_snippet |
| q065 | FAIL | 1 | 2942 | not_found |
| q066 | pass | 0 | 3635 | found_page |
| q067 | pass | 0 | 3670 | found_page |
| q068 | pass | 0 | 3712 | not_found |
| q069 | pass | 0 | 3672 | found_snippet |
| q070 | pass | 0 | 3619 | found_page |
| q071 | pass | 0 | 3679 | not_found |
| q072 | pass | 0 | 3739 | not_found |
| q073 | pass | 0 | 4331 | found_snippet |
| q074 | pass | 0 | 3601 | found_snippet |
| q075 | FAIL | 1 | 2931 | not_found |
| q076 | pass | 0 | 3667 | found_snippet |
| q077 | pass | 0 | 3704 | found_snippet |
| q078 | pass | 0 | 3634 | not_found |
| q079 | pass | 0 | 3691 | found_snippet |
| q080 | pass | 0 | 3663 | found_snippet |
| q081 | pass | 0 | 3660 | found_snippet |
| q082 | pass | 0 | 3659 | found_snippet |
| q083 | pass | 0 | 3685 | not_found |
| q084 | pass | 0 | 3641 | found_snippet |
| q085 | pass | 0 | 3752 | found_snippet |
| q086 | pass | 0 | 3736 | found_snippet |
| q087 | pass | 0 | 4538 | found_snippet |
| q088 | pass | 0 | 3664 | found_snippet |
| q089 | pass | 0 | 3696 | not_found |
| q090 | pass | 0 | 3659 | found_snippet |
| q091 | pass | 0 | 3651 | not_found |
| q092 | pass | 0 | 3671 | found_snippet |
| q093 | pass | 0 | 3700 | found_snippet |
| q094 | pass | 0 | 3695 | found_snippet |
| q095 | pass | 0 | 3668 | found_snippet |
| q096 | pass | 0 | 3739 | not_found |
| q097 | pass | 0 | 3712 | found_snippet |
| q098 | pass | 0 | 3672 | found_snippet |
| q099 | pass | 0 | 3697 | found_page |
| q100 | pass | 0 | 4542 | found_snippet |

## Details

- q001: not found; answer "Nine"; 1767 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9, https://www.cnn.com/2020/09/22/us/nasa-woman-artemis-moon-scn-trnd
- q002: page 2; answer "University of Chile"; 1124 ms; urls: https://es.wikipedia.org/wiki/Ana_Figueroa, https://grokipedia.com/page/ana_figuero, https://www.encyclopedia.com/humanities/encyclopedias-almanacs-transcripts-and-maps/figueroa-gajardo-ana-1907-1970, https://www.encyclopedia.com/women/encyclopedias-almanacs-transcripts-and-maps/figueroa-ana-1907-1970, https://alchetron.com/Ana-Figuero
- q003: snippet 1; answer "four times"; 1148 ms; urls: https://notablepeopleproject.org/bil_keane, https://www.wikiwand.com/en/Bil_Keane, https://www.liquisearch.com/bil_keane/awards, https://en-academic.com/dic.nsf/enwiki/442164, https://military-history.fandom.com/wiki/Bil_Keane
- q004: page 3; answer "Wolf's Prairie"; 1150 ms; urls: https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB, https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234, https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan, https://www.infomi.com/city/berriensprings/, https://grokipedia.com/page/Berrien_Springs,_Michigan
- q005: page 1; answer "John Skelton"; 1070 ms; urls: https://www.findagrave.com/memorial/90917390/edward_william_frank-james, https://www.hmdb.org/m.asp?m=146985, https://eltiempodelaltiplano.com/estado/edward-frank-willis-james-la-historia-del-artista-que-se-enamoro-de-slp/, https://de.wikipedia.org/wiki/Edward_James, https://reference.org/facts/Edward_James/YRoI4zQo
- q006: snippet 1; answer "Karachi, Pakistan"; 1185 ms; urls: https://reference.org/facts/Yasir_Naqvi/fCeluNEV, https://fr.wikipedia.org/wiki/Yasir_Naqvi, https://en.wikipedia.org/wiki/Yasir_Naqvi, https://www.bornglorious.com/person/?pi=8049806, https://kids.kiddle.co/Yasir_Naqvi
- q007: snippet 1; answer "20 May 1992"; 1685 ms; urls: https://www.satnow.com/space-mission-details/isro/sross-c, https://spacelaunchlive.com/launches/aslv-sross-c/, https://www.isro.gov.in/SROSS_C.html?timeline=timeline, https://grokipedia.com/page/sross_c2, https://orbitalradar.com/launch/1992-05-20-aslv-sross-c
- q008: not found; answer "none"; 1123 ms; urls: https://poidata.io/report/lake/puerto-rico, https://welcome.topuertorico.org/reference/hydro.shtml, https://welcome.topuertorico.org/reference/lakes.shtml, https://en.enciclopediapr.org/content/reservoirs-in-puerto-rico/, https://puertoricolandscapes.com/blogs/my-experiences-in-puerto-rico/29-lakes-of-puerto-rico
- q009: not found; answer "Electronics Engineer"; 1635 ms; urls: https://indianexpress.com/article/entertainment/web-series/money-heist-5-berlin-has-a-son-meet-rafael-the-new-cast-member-watch-video-7462952/, https://www.gmanetwork.com/news/lifestyle/hobbiesandactivities/800107/here-the-new-characters-you-ll-meet-in-money-heist-part-5-including-tokyo-s-supposedly-dea/story/, https://www.youtube.com/watch?v=P-EdapS8VX4, https://tvshowpilot.com/fun-posts/money-heist-questions-answered/, https://www.cheatsheet.com/news/money-heist-fans-surprised-to-learn-berlin-has-a-son.html/
- q010: snippet 3; answer "1898"; 1124 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Venecia, https://fr.wikipedia.org/wiki/Venecia_(Antioquia), https://aroundus.com/p/5042386-venecia, https://grokipedia.com/page/venecia_antioquia, https://www.scribd.com/document/944756574/VENICE-ARTICLE
- q011: snippet 4; answer "Brian T. Burgess"; 1461 ms; urls: https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf, https://www.law.cornell.edu/supremecourt/text/18-8369, https://www.oyez.org/cases/2019/18-8369, https://caselaw.findlaw.com/court/us-supreme-court/18-8369.html
- q012: not found; answer "A crab and Heracles"; 675 ms; urls: none
- q013: page 2; answer "7"; 1147 ms; urls: https://en.wikipedia.org/wiki/Severance_%28TV_series%29, https://discover.oreateai.com/discover/exactly-how-many-years-burt-goodman-worked-at-lumon-industries, https://severance-tv.fandom.com/wiki/Burt_Goodman, https://www.elle.com/uk/life-and-culture/culture/g64120753/severance-cast-characters/, https://theory-atlas.com/shows/severance/s2/e6/theories/burt-was-inside-lumon-before-severance-existed
- q014: not found; answer "1948"; 1641 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: snippet 1; answer "1270 mm"; 1450 ms; urls: https://www.aliexpress.com/s/wiki-ssr/article/wheelbase-of-honda-cl125-in-millimeter, https://www.aliexpress.com/s/wiki-ssr/article/what-is-the-wheelbase-of-the-honda-cl125-in-millimeters_33009941904, https://www.aliexpress.com/s/wiki-ssr/article/how-many-millimeter-is-the-wheelbase-on-a-honda-cl125_1005007117938842, https://handwiki.org/wiki/Engineering:Honda_CL125, https://grokipedia.com/page/Honda_CL125
- q016: snippet 1; answer "Edward Teller"; 1088 ms; urls: https://en.wikipedia.org/wiki/List_of_Ig_Nobel_Prize_winners, https://www.nobeledge.org/prize/en/1991/peace, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.nobelprize.org/prizes/peace/1991/summary/?mod=article_inline, http://www.nobelprizes.com/nobel/peace/1991a.html
- q017: page 2; answer "Charles Frank"; 1081 ms; urls: https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient, https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize, https://commons.wikimedia.org/wiki/Category:Recipients_of_the_Gregori_Aminoff_Prize, https://en.wikipedia.org/wiki/Gregori_Aminoff, https://de.wikipedia.org/wiki/Gregori-Aminoff-Preis
- q018: not found; answer "Ovidiu Savin"; 1342 ms; urls: none
- q019: page 2; answer ""Saint-Gral Labyrinth""; 1115 ms; urls: https://kiseki.fandom.com/wiki/Sen_no_Kiseki_IV_-The_End_of_Saga-_Original_Soundtrack, http://falcomcdcatalog.jeremyevans.net/album/304, https://www.discogs.com/sell/release/28340392, https://archive.org/details/the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack-nw10103470_202409, https://www.amazon.com/Legend-Heroes-Kiseki-Original-Soundtrack/dp/B07KSSSQDT
- q020: snippet 1; answer "1985"; 1093 ms; urls: https://www.bbc.co.uk/news/uk-wales-52495668, https://www.bbc.co.uk/cymrufyw/54992271, https://notablepeopleproject.org/teleri_bevan, https://www.linkedin.com/jobs/teleri-bevan-moved-from-deputy-head-of-programs-to-head-of-programs-bbc-wales-year-jobs, https://everything.explained.today/Teleri_Bevan/
- q021: snippet 1; answer "Norberto Raffo"; 1076 ms; urls: https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://en.wikipedia.org/wiki/List_of_Copa_Libertadores_top_scorers, https://www.facebook.com/fb-answers/racing-top-scorer-copa-libertadores-1967/, https://www.facebook.com/fb-answers/racing-copa-libertadores-1967-top-scorer/, https://alchetron.com/1967-Copa-Libertadores
- q022: snippet 1; answer "1954"; 1180 ms; urls: https://findingaids.syr.edu/catalog/keane_b, https://en.wikipedia.org/wiki/Channel_Chuckles, https://pabook.libraries.psu.edu/literary-cultural-heritage-map-pa/bios/keane__bil, https://www.messingermortuary.com/obituaries/Bil-Keane?obId=27125309, https://www.lambiek.net/artists/k/keane_bil.htm
- q023: snippet 1; answer "Carl Preser"; 1289 ms; urls: https://lyricstranslate.com/en/german-state-anthems-das-hessenlied-lyrics.html, https://lyricstranslate.com/en/das-hessenlied-song-hesse.html, https://www.wikiwand.com/en/Hessenlied, https://anthems.fandom.com/wiki/Hessenlied, https://www.bing.com/ck/a?!&&p=d941dd75be2f18113c58e4ed632e52fe7ec15381a8a23c97d0f70bae1f92626aJmltdHM9MTc5NjY2NTcwMA&ptn=3&fclid=638e04e0-f266-11f1-967f-4ec088260b0b&ntb=1&u=a1L3ZpZGVvcy9yaXZlcnZpZXcvcmVsYXRlZHZpZGVvP3E9V2hvK3dyb3RlK3RoZStseXJpY3MrZm9yK3RoZStvZmZpY2lhbCthbnRoZW0rb2YrdGhlK3N0YXRlK29mK0hlc3NlJTJjK0dlcm1hbnklM2Ymc2V0bGFuZz1lbiZydT0lMmZzZWFyY2glM2ZxJTNkV2hvJTJid3JvdGUlMmJ0aGUlMmJseXJpY3MlMmJmb3IlMmJ0aGUlMmJvZmZpY2lhbCUyYmFudGhlbSUyYm9mJTJidGhlJTJic3RhdGUlMmJvZiUyYkhlc3NlJTI1MkMlMmJHZXJtYW55JTI1M0YlMjZzZXRsYW5nJTNkZW4lMjZmb3JtJTNkUUJSRSZtbXNjbj12d3JjJm1pZD0zMEIzQzEzNjc5MUYyQ0I5QjlBQzMwQjNDMTM2NzkxRjJDQjlCOUFDJkZPUk09V1JWT1JDJm50Yj0xJm1zb2NraWQ9NjM4ZTA0ZTBmMjY2MTFmMTk2N2Y0ZWMwODgyNjBiMGI
- q024: snippet 1; answer "Covid"; 1126 ms; urls: https://americandialect.org/2020-word-of-the-year-is-covid/, https://americandialect.org/wp-content/uploads/2020-Word-of-the-Year-PRESS-RELEASE.pdf, https://en.wikipedia.org/wiki/Word_of_the_year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year
- q025: snippet 1; answer "Damir Dzumhur"; 1242 ms; urls: https://www.tennis.com/news/articles/umpire-directly-influenced-the-match-dzumhur-on-acapulco-default, https://sandiegolocaldirectory.org/sports/damir-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court/, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-041250934.html, https://www.cnn.com/2021/03/17/tennis/damir-dzumhur-tennis-spt-intl, https://www.thestar.com.my/sport/tennis/2021/03/17/dzumhur-faces-disciplinary-probe-fined-for-walking-off-court
- q026: snippet 2; answer "78"; 1171 ms; urls: https://sabr.org/bioproj/person/dick-drago/, https://nypost.com/2023/11/06/sports/red-sox-world-series-pitcher-dick-drago-dead/, https://www.mlbtraderumors.com/2023/11/dick-drago-passes-away.html, https://www.dailymail.com/sport/mlb/article-12716657/Dick-Drago-Red-Sox-1975-World-Series-Hank-Aaron-dies.html, https://www.foxnews.com/sports/ex-mlb-pitcher-dick-drago-dead?msockid=02db7e0584c76131179c662d85d560dc
- q027: snippet 1; answer "Dentist"; 1233 ms; urls: https://aaregistry.org/story/james-zwerg-minister-and-activist-born/, https://www.factsnippet.com/site/facts-about-james-zwerg.html, https://tangietwoods.blog/2024/01/16/james-zwerg-civil-rights-activist/, https://albertearljr.com/james-zwerg/, https://everything.explained.today/James_Zwerg/
- q028: snippet 1; answer "$250,000"; 932 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/, https://alchetron.com/Benny-Hinn, https://bijog.com/biography/benny-hinn/page-1
- q029: snippet 1; answer "March 24, 1998"; 1278 ms; urls: https://reference.org/facts/black_star_square/Pq2INJNz, https://en.wikipedia.org/wiki/Black_Star_Square, https://www.facebook.com/100051717494776/posts/-did-you-know-ghanas-independence-square-or-blackstars-square-is-the-largest-cit/1121471692920070/, https://everything.explained.today/Black_Star_Square/, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 1049 ms; urls: https://en.bharatpedia.org/wiki/Mirza_Hameedullah_Beg, https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://www.wikiwand.com/en/Mirza_Hameedullah_Beg, https://www.barelaw.in/mirza-hameedullah-beg-the-influential-tenure/, https://www.lawgratis.com/blog-detail/meet-justice-m-hameedullah-beg-and-his-notable-judicial-decisions
- q031: snippet 3; answer "Finn-Dorset"; 1503 ms; urls: https://en.wikipedia.org/wiki/Dolly_(sheep), https://sco.wikipedia.org/wiki/Dolly_(sheep), https://www.britannica.com/biography/Which-breed-of-sheep-was-Dolly-genetically-related-to, https://www.wikiwand.com/en/Dolly_(sheep), https://www.britannica.com/topic/Dolly-cloned-sheep
- q032: page 2; answer "Ghiyas-ud-din Balban."; 1412 ms; urls: https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://www.gktoday.in/question/balban-got-which-title-on-defeating-mongols, https://www.gktoday.in/question/before-ascending-the-throne-balban-was-awarded-the-prestigious-title-of-ulugh-khan-great-khan-f-00615, https://alchetron.com/Ulugh-Khan
- q033: page 2; answer "Julio Corzo"; 1343 ms; urls: https://www.scribd.com/document/891233703/Carlos-Menem-Biography-Facts-Britannica, https://en-academic.com/dic.nsf/enwiki/31939, https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://en.wikipedia.org/wiki/Carlos_Menem, https://en.wikipedia.org/wiki/Presidency_of_Carlos_Menem
- q034: snippet 3; answer "Lahore"; 1233 ms; urls: https://en.wikipedia.org/wiki/Bahria_Town_Rawalpindi, https://en.wikipedia.org/wiki/Portal:Pakistan/Selected_article/34, https://bahriatowncompany.wixsite.com/bahritown/post/bahria-town-private-limited-real-estate-development-company-in-karachi, https://everything.explained.today/Bahria_Town_Group/, https://www.wikiwand.com/en/Bahria_Town
- q035: snippet 1; answer "Rajiv Gandhi"; 1311 ms; urls: https://www.researchgate.net/publication/355481810_A_Briefly_Description_About_Indira_Gandhi_National_Open_University, https://gallery.ignou.ac.in/index.php?/category/15, https://www.ignou.ac.in/viewFile/pdd/books/IGNOUPhotoBook_Part5.pdf, https://www.casemine.com/search/in/Who%2Bwas%2Bthe%2Bchief%2Bguest%2Bof%2Bthe%2Bfirst%2Bconvocation%2Bof%2BIndira%2BGandhi%2BNational%2BOpen%2BUniversity%2C%2BNew%2BDelhi%2C%2Bheld%2Bin%2B1989, https://www.casemine.com/search/in/who%2Bwas%2Bthe%2Bchief%2Bguest%2Bat%2Bthe%2Bfirst%2Bconvocation%2Bof%2BIndira%2BGandhi%2BNational%2BOpen%2BUniversity%2Bin%2B1989
- q036: not found; answer "15"; 1214 ms; urls: https://www.iplt20.com/videos/s-final-mi-vs-csk-dwayne-bravo-wicket-dcnu8e, https://www.cricinfo.com/series/ipl-2019-1165643/chennai-super-kings-vs-mumbai-indians-final-1181768/ball-by-ball-commentary, https://iplt20stats.com/ipl-2019/chennai-super-kings/player/dwayne-bravo, https://www.cricinfo.com/series/ipl-2019-1165643/chennai-super-kings-vs-mumbai-indians-final-1181768/full-scorecard, https://cricketxi.com/indian-premier-league-2019/players/dwayne-bravo-158/
- q037: snippet 1; answer "221"; 1256 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://www.nedir.org/arama.php?ne=K%C4%B1z%C4%B1la%C4%9Fa%C3%A7-Ka%C5%9F-2022-mahalle-population-census, https://mapcarta.com/12945700
- q038: snippet 1; answer "1878"; 1329 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3, https://corregimientos.antioquia.gov.co/chigorodo/, https://en.wikipedia.org/wiki/Chigorod%C3%B3, https://elliberal.com.co/municipios/chigorodo, https://www.wikiwand.com/en/Chigorod%C3%B3
- q039: not found; answer "Devon Scout-Hale."; 792 ms; urls: none
- q040: snippet 2; answer "48"; 1135 ms; urls: https://elvitarot.com/blog/moonology-oracle-card-meanings/, https://www.spiritualityinhand.co.uk/product/moonology-messages-oracle-card-deck, https://rockandrealm.com/products/moonology-messages-oracle, https://www.tarot.nl/en/product/moonology-messages-oracle, /rebates/welcome?url=https%3a%2f%2fwww.abebooks.com%2fMoonology%25C3%25A2%25C2%25A2-Messages-Oracle-48-Card-Deck-Guidebook%2f32499634298%2fbd&murl=https%3a%2f%2faffiliates.abebooks.com%2fc%2f2003851%2f76887%2f2029%3fsharedid%3dbing%26u%3dhttps%253a%252f%252fwww.abebooks.com%252fMoonology%2525C3%2525A2%2525C2%2525A2-Messages-Oracle-48-Card-Deck-Guidebook%252f32499634298%252fbd%26subId1%3d&id=abebooks&name=abebooks&ra=2%&hash=963b2641b2aa197e3106d1b946d1174cea19c2d22eb58d0f5326c6a9777bacd2&network=ImpactRadius&pid=bingweb&exp=ERROR&expe=NOREWARDSCOOKIE&pig=32978596E7EA49E4B215673FAE61A845
- q041: snippet 1; answer "1984 to 1986"; 1112 ms; urls: https://en.wikipedia.org/wiki/Valery_Panov, https://everything.explained.today/Valery_Panov/, https://www.pressreader.com/uk/the-daily-telegraph/20250708/282381225556779, https://en.wikipedia.org/wiki/Royal_Ballet_of_Flanders, https://nanna.lib.umanitoba.ca/valery-panov-fonds
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 1268 ms; urls: https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://www.discogs.com/release/8834681-Machine-Girl-WLFGRL, https://rateyourmusic.com/release/ep/machine-girl/machine-girl-vs-machine-girl/, https://grokipedia.com/page/machine_girl
- q043: not found; answer "219"; 1296 ms; urls: none
- q044: snippet 1; answer "Eagle"; 1818 ms; urls: https://www.scotsconnection.com/clan_crests/agnew.htm, https://www.geni.com/projects/Agnew-Clan/16316, https://tartanshop.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://www.scotclans.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://scotstee.com/blogs/clan-agnew-tartans-crest-and-the-story-behind
- q045: not found; answer "1.3"; 1754 ms; urls: https://minecraftversionhistory.fandom.com/wiki/Beta_1.3, https://en.wikipedia.org/wiki/Development_of_Minecraft:_Java_Edition, https://minecraft.wiki/w/Java_Edition_Beta, https://minecraft.fandom.com/wiki/Java_Edition_version_history, https://feedback.minecraft.net/hc/en-us/articles/50854070328845-Minecraft-Beta-Preview-27-0-20
- q046: snippet 1; answer "2015"; 1769 ms; urls: https://brickranker.com/rankings/pieces/23714/ant, https://www.bricklink.com/v2/catalog/catalogitem.page?G=23714, https://www.toysperiod.com/lego-set-reference/parts/animal-kingdom/creeping-and-crawling/23714_ant/, https://bricker.info/parts/23714, https://brickatlas.net/years
- q047: snippet 1; answer "Hans Bohn"; 1067 ms; urls: https://en.wikipedia.org/wiki/Allegro_(typeface), https://letterlibrary.org/typeface/allegro-llt831-r831/, https://en-academic.com/dic.nsf/enwiki/2051330/, https://prabook.com/web/hans.bohn/2329264, https://alchetron.com/Allegro-%28typeface%29
- q048: snippet 1; answer "1996"; 1786 ms; urls: https://www.facebook.com/fb-answers/thunder-road-dollywood-opening-year/, https://everything.explained.today/%5C/Dollywood/, https://www.facebook.com/fb-answers/dollywood-thunder-road/, https://www.tiktok.com/@nathansmalls22/video/7672863487634181406, https://bgtsafari.com/2026/09/27/did-you-know-the-dreamsong-theater-at-dollywood-used-to-house-a-motion-simulator-ride/
- q049: not found; answer "10 years 3 months"; 1823 ms; urls: https://hawaiitennis.org/what-is-the-duration-of-coco-gauff-s-tennis-career.html, https://tennis-infinity.com/coco-gauff, https://www.forbes.com/sites/justinbirnbaum/2025/12/16/how-coco-gauff-wins-big-on-and-off-the-court/, https://wikibio.in/cori-gauff/, https://coco-gauff.com/
- q050: page 5; answer "Now, my son"; 1824 ms; urls: https://outlast.fandom.com/wiki/The_Passion_of_Father_Martin, https://www.imdb.com/title/tt2984660/characters/nm0032001, https://www.imdb.com/title/tt2984660/quotes/?item=qt4849343, https://outlast.fandom.com/wiki/Martin_Archimbaud, https://steamcommunity.com/sharedfiles/filedetails/?id=2397300568
- q051: page 3; answer "Marcelo Viana"; 2309 ms; urls: https://en.wikipedia.org/wiki/Carolina_Araujo_(mathematician), https://www.scribd.com/document/501419028/Resume, https://en.wikipedia.org/wiki/International_Mathematical_Union, https://lead.hku.hk/en/article/2026/07/hku-chair-professor-xuhua-he-elected-vice-president-of-the-international-mathematical-union/, https://www.mathunion.org/organization/imu-leadership-2023-2026
- q052: snippet 1; answer "31 December 1998"; 1772 ms; urls: https://en.wikipedia.org/wiki/Erling_Norvik, https://reference.org/facts/Erling_Norvik/LjWTqMbe, https://nn.wikipedia.org/wiki/Erling_Norvik, https://de.wikipedia.org/wiki/Erling_Norvik, https://prabook.com/web/erling.norvik/2423428
- q053: not found; answer "Kate Stoneman"; 1348 ms; urls: none
- q054: not found; answer "Rajendra Achyut Badwe"; 1358 ms; urls: none
- q055: page 4; answer "Francisco de las Carreras"; 1782 ms; urls: https://reference.org/facts/Supreme_Court_of_Argentina/p09LDIo2, https://www.wordplays.com/crossword-solver/first-president-of-the-Supreme-Court-of-Argentina, https://en-academic.com/dic.nsf/enwiki/1316588, https://grokipedia.com/page/Supreme_Court_of_Argentina, https://www.wikiwand.com/en/articles/Argentine_Supreme_Court
- q056: snippet 1; answer "13 March 2021"; 1782 ms; urls: https://www.lawyersclubindia.com/news/justice-indu-malhotra-journey-till-retirement-18447.asp, https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://www.scobserver.in/journal/j-indu-malhotras-9-most-significant-judgments/, https://www.scribd.com/document/631130919/Judgements-by-Justice-Indu-Malhotra, https://airiefvision.wordpress.com/2021/03/13/retirement-justice-indu-malhotra-retires-from-supreme-court-the-first-woman-lawyer-to-be-elevated-directly-to-the-bench/
- q057: snippet 2; answer "Liverpool 2 - 1 Leicester"; 1809 ms; urls: https://www.transfermarkt.com/liverpool-fc_leicester-city/index/spielbericht/3838265, https://www.theguardian.com/football/live/2022/dec/30/liverpool-v-leicester-city-premier-league-live-score-updates, https://www.statmuse.com/fc/match/12-30-2022-liv-vs-lei-12185, https://www.lfchistory.net/games/5900, https://www.espn.com/soccer/match/_/gameId/637995/leicester-city-liverpool
- q058: page 3; answer "Meenakshi Balakrishnan"; 1775 ms; urls: https://awards.acm.org/lawler/award-recipients, https://www.bitsaa.org/news/18254, https://en.wikipedia.org/wiki/ACM_Eugene_L._Lawler_Award, https://awards.acm.org/about/2018-service-awards, https://www.youtube.com/watch?v=05VHKvlt6tU&ntb=1&msockid=a8cff8f1f26611f1bef5db9c859fba05
- q059: page 1; answer "Carlo Balboni"; 2326 ms; urls: https://www.capitale.gouv.qc.ca/commemorations/monument-dante-alighieri/, https://questoapp.com/quebec/places-to-visit/monument-dante-alighieri, https://questoapp.com/fr/quebec/places-to-visit/monument-dante-alighieri, https://claudeyvonne.blogspot.com/2010/04/le-monument-dante-alighieri.html, https://artpublic.ville.quebec.qc.ca/oeuvres/buste-de-dante-alighieri/
- q060: page 1; answer "Josh Souza"; 1816 ms; urls: https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://big-brother-fan.fandom.com/wiki/The_Saboteur, https://www.wikiwand.com/en/Big_Brother_1_(American_season), https://grokipedia.com/page/Big_Brother_1_(American_season)
- q061: snippet 1; answer "Two."; 1809 ms; urls: https://academia-lab.com/encyclopedia/jose-figueres-ferrer/, https://www.bhamwiki.com/w/Henrietta_Boggs-MacGuire, https://www.alabamapioneers.com/a-lady-from-birmingham-became-a-first-lady-of-costa-rica-and-is-now-living-in-montgomery-alabama-2/, https://www.thoughtco.com/biography-of-jose-pepe-figueres-2136347, https://ticotimes.net/2006/09/29/ticos-remember-father-of-modern-democracy
- q062: snippet 1; answer "J.B.S. Haldane"; 1754 ms; urls: https://wellcomecollection.org/works/zdcptznd, https://www.jstor.org/stable/82622, https://www.nndb.com/honors/028/000111692/, https://www.nature.com/articles/170946a0.pdf, https://catalogues.royalsociety.org/calmview/Record.aspx?src=CalmView.Catalog&id=MDA%2FD%2F2%2F3
- q063: not found; answer "3"; 1824 ms; urls: https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7, https://www.usnwcarchives.org/repositories/2/resources/212, https://ancestors.familysearch.org/en/M711-M16/adm.-charles-phillip-snyder-1879-1964, https://everything.explained.today/Charles_P._Snyder_(admiral)/, https://alchetron.com/Charles-P-Snyder-(admiral)
- q064: snippet 1; answer "1986"; 1795 ms; urls: https://gender.stanford.edu/news/remembering-deborah-rhode, https://gender.stanford.edu/people/deborah-l-rhode, https://historicalsociety.stanford.edu/deborah-rhode, https://www.encyclopedia.com/arts/educational-magazines/rhode-deborah-l-1952, https://exhibits.stanford.edu/feminist/feature/clayman-institute-timeline
- q065: not found; answer "March 1925"; 1313 ms; urls: none
- q066: page 1; answer "New York City"; 1789 ms; urls: https://archive.org/details/unveilingshirinn00fran, https://everything.explained.today/Shirin_Neshat/, https://www.richardsaltoun.com/artists/937-shirin-neshat/bibliography/, https://franklinfurnace.hemi.press/chapter/shirin-neshat/, https://dirimart.com/usr/library/documents/main/shirin-neshat_cv_en.pdf
- q067: page 1; answer "4"; 1811 ms; urls: https://demonssouls.wikidot.com/grass-farming, https://www.demonssouls.com/Grass_Farming, https://demonssouls.wiki.fextralife.com/Half_Moon_Grass, https://www.demonssouls.com/Half_Moon_Grass, https://demonssouls.wikidot.com/half-moon-grass
- q068: not found; answer "February 24th, 1953"; 1828 ms; urls: https://corregimientos.antioquia.gov.co/taraza/, https://www.fotw.info/flags/co-anttz.html, https://en.wikipedia.org/wiki/Taraz%C3%A1, https://www.wikidata.org/wiki/Q2075499, https://mapy.com/en/?source=osm&id=13197658
- q069: snippet 1; answer "Gilgit"; 1793 ms; urls: https://testpointpk.com/v2.testpoint.pk/public/mcqs/63897/gashoo-lake-is-located-in, https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in-, https://www.dawn.com/news/1701628, https://mcqsplanet.com/2024/01/30/gashoo-lake-is-located-in___/, https://www.collegesidekick.com/study-docs/24333180
- q070: page 1; answer "Sherrill"; 1750 ms; urls: https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal, https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html, https://cen.acs.org/articles/96/i2/Francis-P-Garvan-John-M.html, https://cen.acs.org/articles/95/i1/Francis-P-Garvan-John-M.html, https://www.wikidata.org/wiki/Q11203265
- q071: not found; answer "March 1958."; 1793 ms; urls: https://www.nepm.org/jazz-world/2017-11-27/george-avakian-legendary-record-producer-1919-2017, https://www.discogs.com/artist/255753-George-Avakian, https://www.jazztimes.com/features/tributes-and-obituaries/george-avakian-dies/?v=a672068055fa, https://jazzblues.eu/2017/11/23/george-avakian-dies-at-98-video-interview/, https://www.nytimes.com/2017/11/22/obituaries/george-avakian-dead-record-producer-and-talent-scout.html
- q072: not found; answer "Nelson and Winnie."; 1834 ms; urls: https://fm.miwatch.org/meet-the-unforgettable-twins-from-the-cosby-show.html, https://qa.answers.com/entertainment/Who_was_the_twins_on_the_Cosby_show, https://www.imdb.com/title/tt0086687/trivia/?item=tr0778413, https://thecosbyshoww.fandom.com/wiki/Characters, https://www.facebook.com/hero90s/posts/what-happened-to-the-baby-twins-on-the-cosby-showeverett-and-ronald-wilson-twin-/612095311955992/
- q073: snippet 1; answer ""Clint Eastwood.""; 2425 ms; urls: https://www.kerrytaylorauctions.com/auction/lot/lot-243---a-rare-vivienne-westwood-dress-clint-eastwood-collection-autumn-winter-1984-85/?lot=34555&sd=1, https://en.wikipedia.org/wiki/Vivienne_Westwood, https://artsandculture.google.com/exhibit/vivienne-westwood-fashion-and-activism-british-fashion-council/wQKC0Y4apC2qIg?hl=en, https://www.viviennewestwood.com/collections/autumn-winter-2026-27/, https://www.viviennewestwood.com/collections/autumn-winter-2024-25/
- q074: snippet 5; answer "GigaPOWERS"; 1753 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://oilandgasnewsonline.com/Article/33779/GigaPowers_delves_deep_into_reservoirs
- q075: not found; answer "October 9, 1952"; 1311 ms; urls: none
- q076: snippet 4; answer "2005"; 1801 ms; urls: https://pubs.geoscienceworld.org/gsl/jgs/article-abstract/162/4/577/94393/Society-Awards-for-2005, https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://pt.wikipedia.org/wiki/Edward_A._Irving, https://kids.kiddle.co/Edward_A._Irving, https://www.scribd.com/document/430569775/IRVING
- q077: snippet 1; answer "1786"; 1819 ms; urls: https://corregimientos.antioquia.gov.co/san-carlos/, https://www.emis.com/php/company-profile/CO/Municipality_of_San_Carlos_-_Antioquia_en_3046299.html, https://alchetron.com/San-Carlos%2C-Antioquia, https://en-academic.com/dic.nsf/enwiki/1192541, https://es.scribd.com/document/554313811/San-Carlos
- q078: not found; answer "24 August 1942"; 1765 ms; urls: https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://grokipedia.com/page/Otto_Georg_Thierack, https://en-academic.com/dic.nsf/enwiki/1983630
- q079: snippet 2; answer "physics"; 1819 ms; urls: https://handwiki.org/wiki/Biography:Kiyoshi_Oka, http://988.com/detail/scientists/oka_kiyoshi.html, https://grokipedia.com/page/kiyoshi_oka, https://en-academic.com/dic.nsf/enwiki/219047, https://www.nara-wu.ac.jp/aic/gdb/nwugdb/oka/shoukai/bio_eng.html
- q080: snippet 1; answer "2010"; 1809 ms; urls: https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aGUiLCJmZWxsb3dzaGlwIl0=, https://cockrell.utexas.edu/news/englands-royal-society-elects-john-goodenough-to-membership/, https://en.wikipedia.org/wiki/List_of_Fellows_of_the_Royal_Society_elected_in_2010, https://sigarra.up.pt/feup/en/FUNC_GERAL.FORMVIEW?P_CODIGO=615375, https://www.hellenicaworld.com/USA/Person/en/JohnBGoodenough.html
- q081: snippet 1; answer "2022"; 1791 ms; urls: https://www.sipa.columbia.edu/communities-connections/faculty/rt-hon-dame-jacinda-ardern, https://www.mindfood.com/article/jacinda-ardern-taking-up-new-role-at-harvard-university/, https://indiannewslink.co.nz/harvard-to-honour-ardern-with-honorary-degree/, https://www.harvardmagazine.com/2022/05/harvard-commencement-honorands-2022, https://www.masslive.com/galleries/ORQLUKIFJFECJD6VYV3Q2444ZM/
- q082: snippet 1; answer "#blacklivesmatter"; 1797 ms; urls: https://americandialect.org/2014-word-of-the-year-is-blacklivesmatter/, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://americandialect.org/woty/all-of-the-words-of-the-year-1990-to-present/, https://www.essence.com/news/blacklivesmatter-2014-word-year-american-dialect-society/
- q083: not found; answer "5"; 1780 ms; urls: https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0370113, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0371615, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0374755, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0357764, https://www.metopera.org/about/press-releases/the-mets-new-production-of-wagners--tristan-und-isolde-premieres-march-9/
- q084: snippet 1; answer "1902"; 1789 ms; urls: https://en.wikipedia.org/wiki/Hod_Stuart, https://reference.org/facts/Hod_Stuart/Vl1XbzXc, https://nb.findagrave.com/memorial/21347992/william_hodgson-stuart, https://alchetron.com/Hod-Stuart, https://grokipedia.com/page/hod_stuart
- q085: snippet 1; answer "2001"; 1845 ms; urls: https://www.sourcewatch.org/index.php/Tim_Griffin, https://leadershipataglance.org/list/view.html?tid=272, https://www.justice.gov/archive/usao/are/news/2006/december/12152006.pdf, https://arkansasag.gov/meet-tim/, https://www.wsj.com/public/resources/documents/DOJ_tgriffin2.pdf?msockid=2c9ee6c8717765ba370bfee070aa64f4
- q086: snippet 3; answer "1816"; 1869 ms; urls: https://reference.org/facts/Motavita/AAk3ge9b, https://it.wikipedia.org/wiki/Motavita, https://elliberal.com.co/municipios/motavita, https://situr.boyaca.gov.co/centro/municipio-de-motavita/, https://everything.explained.today/%5C/Motavita/
- q087: snippet 1; answer "20 April 1922"; 2689 ms; urls: https://wiki2.org/en/Chanie_Rosenberg, https://everything.explained.today/Chanie_Rosenberg/, https://peek-01.livejournal.com/1525.html, https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://www.marxists.org/history/etol/writers/rosenberg/biog/gluckstein.html
- q088: snippet 2; answer "P. Dhanapal"; 1798 ms; urls: https://www.newindianexpress.com/states/tamil-nadu/2012/oct/29/jayaraman-elected-tn-assembly-deputy-speaker-419935.html, https://indianexpress.com/article/news-archive/web/tamil-nadu-assembly-speaker-resigns/, https://www.livechennai.com/detailnews.asp?newsid=3392, https://en.wikipedia.org/wiki/List_of_Speakers_of_the_Tamil_Nadu_Legislative_Assembly, https://www.newindianexpress.com/states/tamil-nadu/2012/sep/29/tn-assembly-speaker-resigns-410806.html
- q089: not found; answer "0"; 1771 ms; urls: https://academyofcheese.org/search/How+many+people+won+the+Arab+Creativity+Oscar+before+Mishary+Alafasy%3F/, https://knom.org/search/How%20many%20people%20won%20the%20Arab%20Creativity%20Oscar%20before%20Mishary%20Alafasy, https://www.wordplays.com/crossword-solver/How-many-people-won-the-Arab-Creativity-Oscar-before-Mishary-Alafasy%3F, https://arabthought.org/en/arab-award-platform/award?id=144&urlTitle=arab-creativity-award, https://www.wordplays.com/crossword-solver/Arab-Creativity-Oscar-previous-winners-before-Mishary-Alafasy-and-year-Mishary-Alafasy-won
- q090: snippet 1; answer "Jawaharlal Nehru"; 1815 ms; urls: https://grokipedia.com/page/Government_Medical_College,_Srinagar, https://everything.explained.today/Government_Medical_College%2C_Srinagar/, https://future-mbbs.com/india/gmc-srinagar/, https://scientiaeducare.com/government-medical-college-srinagar/, https://kashmirnetwork.com/justju/?p=620
- q091: not found; answer "5"; 1784 ms; urls: https://www.showstudio.com/contributors/junya_watanabe, https://www.showstudio.com/contributors/junya-watanabe-man, https://www.top-fashion-designers.info/junya-watanabe.html, https://thefashiondb.com/people/junya-watanabe, https://www.fmdb.com/brands/junya-watanabe/
- q092: snippet 2; answer "En Marche!"; 1824 ms; urls: https://grokipedia.com/page/Renaissance_(French_political_party), https://www.politico.eu/article/emmanuel-macron-party-change-name-renaissance/, https://modeldiplomat.com/learn/glossary/emmanuel-macron, https://www.lemonde.fr/en/politics/article/2022/09/17/renaissance-emmanuel-macron-s-smaller-than-expected-new-party_5997317_5.html, https://www.brusselstimes.com/291752/french-president-macrons-party-now-called-renaissance
- q093: snippet 1; answer "Pankaj Singh Pundir"; 1832 ms; urls: https://en.bharatpedia.org/wiki/Sher_Singh_Rana, https://wiki2.org/en/Sher_Singh_Rana, https://en.wikipedia.org/wiki/Sher_Singh_Rana, https://www.famousfix.com/topic/sher-singh-rana, https://everything.explained.today/Sher_Singh_Rana/
- q094: snippet 1; answer "Adelboden"; 1844 ms; urls: https://de.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://www.wikidata.org/wiki/Q2163905, https://en.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://prabook.com/web/rolf.zurbrugg/1928030, https://www.wikiwand.com/en/Rolf_Zurbr%C3%BCgg
- q095: snippet 1; answer "Columbia High School"; 1771 ms; urls: https://www.hamptons20centurymodern.org/richard-meier, https://innovatives.blog/richard-meier-architect-high-school, https://ponderworthy.com/richard-meier-architect-high-school-attended-the-real-story-2vo, https://prabook.com/web/richard.meier/675104, https://everything.explained.today/%5C/Richard_Meier/
- q096: not found; answer "Pathankot"; 1827 ms; urls: https://docslib.org/doc/3564831/historical-narrative-of-jamaat-e-islami-hind-volume-1-first, https://archive.org/download/proceeding-of-jamaat-e-islami-vol-4/Proceeding%20of%20Jamaat%20e%20Islami%20-%20Vol%204.pdf, https://jamaateislamihind.org/eng/history-new/, https://jamaateislamihind.org/eng/history-timeline/, https://books.google.com/books/about/Proceeding_of_Jamaat_e_Islami.html?id=5RyErgEACAAJ
- q097: snippet 2; answer "2014"; 1842 ms; urls: https://handwiki.org/wiki/Biography:Peter_Scholze, https://www.geni.com/people/Peter-Scholze/6000000127162090015, https://www.factsnippet.com/site/facts-about-peter-scholze.html, https://www.scribd.com/document/809793558/Peter-Scholze, https://www.scribd.com/document/802792048/Peter-Scholze
- q098: snippet 1; answer "new work"; 1767 ms; urls: https://www.mutualart.com/Exhibition/Helmut-Lang/8423EE73FC52CC10, https://purple.fr/diary/helmut-lang-new-work-exhibition-sperone-westwater-gallery-new-york/, https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://www.speronewestwater.com/exhibitions/helmut-lang4, https://artdaily.cc/news/94836/Sperone-Westwater-exhibits-new-work-by-Helmut-Lang
- q099: page 2; answer "University of California, Berkeley"; 1851 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html, https://handwiki.org/wiki/Biography:Allene_Jeanes, https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors-hall-of-fame/
- q100: snippet 1; answer "Benjamin Netanyahu"; 2658 ms; urls: https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://israelpedia.org/article/prime-ministers-of-israel, https://theisrael.foundation/prime-ministers, https://reference.org/facts/list_of_prime_ministers_of_israel/vKseoHpV, https://www.msn.com/en-in/news/other/netanyahu-israel-s-longest-serving-pm-looks-at-back-seat/ar-AA2j2oW1
