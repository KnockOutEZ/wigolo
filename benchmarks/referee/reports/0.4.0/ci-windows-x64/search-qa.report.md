# Referee run search-qa-2026-12-14T02-56-01-329Z

- Set: search-qa
- Date: 2026-12-14T03:03:19.936Z
- Version: 0.4.0+nogit
- Machine: win32 10.0.26100 x64, node v22.23.5, 4 cpus
- Passed: 91/100
- searchqa.found: 60
- searchqa.foundUpperBound: 79
- searchqa.notFound: 21
- searchqa.failed: 0
- searchqa.noResults: 9
- searchqa.engineWarnings: 99
- searchqa.medianMs: 1276.5
- searchqa.p95Ms: 7065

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
| q001 | pass | 0 | 2606 | found_page |
| q002 | FAIL | 1 | 17627 | not_found |
| q003 | pass | 0 | 2294 | found_snippet |
| q004 | pass | 0 | 2311 | found_page |
| q005 | pass | 0 | 2500 | found_page |
| q006 | pass | 0 | 2375 | found_snippet |
| q007 | pass | 0 | 2745 | found_snippet |
| q008 | pass | 0 | 2376 | found_page |
| q009 | pass | 0 | 2412 | not_found |
| q010 | pass | 0 | 2372 | found_snippet |
| q011 | pass | 0 | 2952 | found_snippet |
| q012 | FAIL | 1 | 8151 | not_found |
| q013 | pass | 0 | 2322 | found_page |
| q014 | pass | 0 | 3157 | not_found |
| q015 | pass | 0 | 2714 | found_snippet |
| q016 | pass | 0 | 2326 | found_snippet |
| q017 | pass | 0 | 2441 | found_page |
| q018 | pass | 0 | 2521 | found_page |
| q019 | pass | 0 | 2342 | found_page |
| q020 | pass | 0 | 2406 | found_snippet |
| q021 | pass | 0 | 8176 | found_snippet |
| q022 | pass | 0 | 2407 | found_snippet |
| q023 | pass | 0 | 2636 | found_snippet |
| q024 | pass | 0 | 2670 | found_snippet |
| q025 | pass | 0 | 2405 | found_snippet |
| q026 | pass | 0 | 2518 | found_snippet |
| q027 | pass | 0 | 2851 | found_snippet |
| q028 | pass | 0 | 8714 | found_snippet |
| q029 | pass | 0 | 2622 | found_snippet |
| q030 | pass | 0 | 7942 | not_found |
| q031 | pass | 0 | 2536 | found_snippet |
| q032 | pass | 0 | 2818 | found_page |
| q033 | pass | 0 | 2293 | found_page |
| q034 | pass | 0 | 2468 | found_snippet |
| q035 | pass | 0 | 2361 | found_snippet |
| q036 | pass | 0 | 2409 | found_page |
| q037 | pass | 0 | 2837 | found_snippet |
| q038 | pass | 0 | 2306 | found_snippet |
| q039 | FAIL | 1 | 11372 | not_found |
| q040 | pass | 0 | 3234 | found_snippet |
| q041 | pass | 0 | 3204 | found_snippet |
| q042 | pass | 0 | 3222 | found_snippet |
| q043 | FAIL | 1 | 8513 | not_found |
| q044 | pass | 0 | 3224 | found_snippet |
| q045 | pass | 0 | 3223 | not_found |
| q046 | pass | 0 | 3228 | found_snippet |
| q047 | pass | 0 | 2313 | found_snippet |
| q048 | pass | 0 | 3227 | found_snippet |
| q049 | pass | 0 | 3236 | not_found |
| q050 | pass | 0 | 3289 | not_found |
| q051 | pass | 0 | 16042 | not_found |
| q052 | pass | 0 | 3253 | found_snippet |
| q053 | FAIL | 1 | 8728 | not_found |
| q054 | FAIL | 1 | 9211 | not_found |
| q055 | pass | 0 | 3224 | found_snippet |
| q056 | pass | 0 | 3210 | found_snippet |
| q057 | pass | 0 | 3234 | found_snippet |
| q058 | pass | 0 | 3220 | found_page |
| q059 | pass | 0 | 3721 | found_snippet |
| q060 | pass | 0 | 3218 | found_page |
| q061 | pass | 0 | 3247 | found_snippet |
| q062 | pass | 0 | 3186 | found_snippet |
| q063 | pass | 0 | 3199 | not_found |
| q064 | pass | 0 | 3255 | found_snippet |
| q065 | FAIL | 1 | 3214 | not_found |
| q066 | pass | 0 | 3269 | found_page |
| q067 | pass | 0 | 3248 | found_snippet |
| q068 | pass | 0 | 3201 | not_found |
| q069 | pass | 0 | 3185 | found_snippet |
| q070 | pass | 0 | 3177 | found_page |
| q071 | FAIL | 1 | 3197 | not_found |
| q072 | pass | 0 | 3219 | found_snippet |
| q073 | pass | 0 | 3537 | found_snippet |
| q074 | pass | 0 | 7122 | not_found |
| q075 | FAIL | 1 | 8983 | not_found |
| q076 | pass | 0 | 3216 | found_page |
| q077 | pass | 0 | 3192 | found_snippet |
| q078 | pass | 0 | 3248 | not_found |
| q079 | pass | 0 | 3256 | found_snippet |
| q080 | pass | 0 | 3225 | found_snippet |
| q081 | pass | 0 | 3247 | found_snippet |
| q082 | pass | 0 | 3232 | found_snippet |
| q083 | pass | 0 | 3249 | found_page |
| q084 | pass | 0 | 3279 | found_snippet |
| q085 | pass | 0 | 3274 | found_snippet |
| q086 | pass | 0 | 3155 | found_snippet |
| q087 | pass | 0 | 4018 | found_snippet |
| q088 | pass | 0 | 3207 | found_snippet |
| q089 | pass | 0 | 3189 | not_found |
| q090 | pass | 0 | 3206 | found_snippet |
| q091 | pass | 0 | 3228 | found_page |
| q092 | pass | 0 | 3197 | found_snippet |
| q093 | pass | 0 | 3193 | found_snippet |
| q094 | pass | 0 | 3229 | found_snippet |
| q095 | pass | 0 | 3212 | found_snippet |
| q096 | pass | 0 | 3217 | found_snippet |
| q097 | pass | 0 | 3214 | found_snippet |
| q098 | pass | 0 | 11540 | found_snippet |
| q099 | pass | 0 | 3252 | found_page |
| q100 | pass | 0 | 4320 | found_snippet |

## Details

- q001: page 2; answer "Nine"; 590 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://en.wikipedia.org/wiki/Artemis_program, https://archive.org/download/artemisplan_sept2020/artemisplan_sept2020_text.pdf, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/
- q002: not found; answer "University of Chile"; 15653 ms; urls: none
- q003: snippet 1; answer "four times"; 399 ms; urls: https://en.wikipedia.org/wiki/Bil_Keane, https://notablepeopleproject.org/bil_keane, https://www.wikiwand.com/en/Bil_Keane, https://alchetron.com/Bil-Keane, https://en-academic.com/dic.nsf/enwiki/442164
- q004: page 3; answer "Wolf's Prairie"; 391 ms; urls: https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB, https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234, https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan, https://migenweb.org/berrien/history.htm, https://grokipedia.com/page/Berrien_Springs,_Michigan
- q005: page 3; answer "John Skelton"; 554 ms; urls: https://www.hmdb.org/m.asp?m=146985, https://de.wikipedia.org/wiki/Edward_James, https://en.wikipedia.org/wiki/Edward_James, https://es.wikipedia.org/wiki/Edward_James, https://archive.org/details/edwardjamespoetp0000lowe
- q006: snippet 1; answer "Karachi, Pakistan"; 367 ms; urls: https://en.wikipedia.org/wiki/Yasir_Naqvi, https://reference.org/facts/Yasir_Naqvi/fCeluNEV, https://www.bornglorious.com/person/?pi=8049806, https://www.celebsages.com/yasir-naqvi/, https://www.famousbirthdays.com/people/yasir-naqvi.html
- q007: snippet 1; answer "20 May 1992"; 727 ms; urls: https://indiaspaceweek.org/static/document/ASLV-D3-SROSS-C_Mission.pdf, https://www.flightatlas.org/launches/8371-sross-c, https://ieeexplore.ieee.org/document/273454, https://orbitalradar.com/launch/1992-05-20-aslv-sross-c, https://newspaceeconomy.ca/on-this-day-in-space-history/event/gcat-1992-028/sross-c-launch-1992/
- q008: page 4; answer "none"; 401 ms; urls: https://welcome.topuertorico.org/reference/hydro.shtml, https://poidata.io/report/lake/puerto-rico, https://en.wikipedia.org/wiki/List_of_lakes_of_Puerto_Rico, https://en.wikipedia.org/wiki/Geography_of_Puerto_Rico, https://openearthatlas.org/en/lakes/north-america/puerto-rico
- q009: not found; answer "Electronics Engineer"; 447 ms; urls: https://tvtropes.org/pmwiki/pmwiki.php/Characters/MoneyHeistCriminals, https://thecinemaholic.com/rafael-berlin-son-money-heist/, https://www.youtube.com/watch?v=P-EdapS8VX4, https://indianexpress.com/article/entertainment/web-series/money-heist-5-berlin-has-a-son-meet-rafael-the-new-cast-member-watch-video-7462952/, https://www.gmanetwork.com/news/lifestyle/hobbiesandactivities/800107/here-the-new-characters-you-ll-meet-in-money-heist-part-5-including-tokyo-s-supposedly-dea/story/
- q010: snippet 2; answer "1898"; 388 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Venecia, https://en.wikipedia.org/wiki/Venecia,_Antioquia, https://es.wikipedia.org/wiki/Venecia_(Antioquia), https://www.scribd.com/document/944756574/VENICE-ARTICLE, https://grokipedia.com/page/venecia_antioquia
- q011: snippet 3; answer "Brian T. Burgess"; 932 ms; urls: https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf, https://www.oyez.org/cases/2019/18-8369, https://brooklynworks.brooklaw.edu/jlp/vol34/iss2/3/, https://en.wikipedia.org/wiki/Lomax_v._Ortiz-Marquez
- q012: not found; answer "A crab and Heracles"; 6247 ms; urls: none
- q013: page 2; answer "7"; 380 ms; urls: https://en.wikipedia.org/wiki/Severance_%28TV_series%29, https://discover.oreateai.com/discover/exactly-how-many-years-burt-goodman-worked-at-lumon-industries, https://screenrant.com/severance-burt-character-lumon-role-irving-relationship-explained/, https://severance-tv.fandom.com/wiki/Burt_Goodman, https://www.elle.com/uk/life-and-culture/culture/g64120753/severance-cast-characters/
- q014: not found; answer "1948"; 1264 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: snippet 3; answer "1270 mm"; 792 ms; urls: https://en.wikipedia.org/wiki/Honda_CL125, https://www.aliexpress.com/s/wiki-ssr/article/how-many-millimeter-is-the-wheelbase-on-a-honda-cl125_1005007117938842, https://www.aliexpress.com/s/wiki-ssr/article/wheelbase-of-honda-cl125-in-millimeter, https://www.aliexpress.com/s/wiki-ssr/article/what-is-the-wheelbase-of-the-honda-cl125-in-millimeters_33009941904, https://grokipedia.com/page/Honda_CL125
- q016: snippet 1; answer "Edward Teller"; 380 ms; urls: https://en.wikipedia.org/wiki/List_of_Ig_Nobel_Prize_winners, https://www.nobeledge.org/prize/en/1991/peace, https://www.nobelpeaceprize.org/laureates/1991, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.nobelprize.org/prizes/peace/1991/summary/?mod=article_inline
- q017: page 1; answer "Charles Frank"; 483 ms; urls: https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize, https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient, https://commons.wikimedia.org/wiki/Category:Recipients_of_the_Gregori_Aminoff_Prize, https://en.wikipedia.org/wiki/Gregori_Aminoff
- q018: page 1; answer "Ovidiu Savin"; 582 ms; urls: https://www.math.columbia.edu/2012/05/17/savin-award/, https://www.math.columbia.edu/2012/, https://en.wikipedia.org/wiki/Stampacchia_Medal, https://handwiki.org/wiki/Stampacchia_Medal, https://it.wikipedia.org/wiki/Medaglia_Stampacchia
- q019: page 2; answer ""Saint-Gral Labyrinth""; 396 ms; urls: https://kiseki.fandom.com/wiki/Sen_no_Kiseki_IV_-The_End_of_Saga-_Original_Soundtrack, https://archive.org/details/the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack-nw10103470_202409, https://www.discogs.com/sell/release/28340392, https://www.discogs.com/release/28340392-Falcom-Sound-Team-jdk-The-Legend-Of-Heroes-Sen-No-Kiseki-IV-The-End-Of-Saga-Original-Soundtrack-%E8%8B%B1, https://music.apple.com/us/album/the-legend-of-heroes-sen-no-kiseki-iv-the-end/1443705866
- q020: snippet 1; answer "1985"; 417 ms; urls: https://en.wikipedia.org/wiki/Teleri_Bevan, https://notablepeopleproject.org/teleri_bevan, https://cy.wikipedia.org/wiki/Teleri_Bevan, https://benchmarks.wiki/benchmarks/simpleqa/tasks/default--test--030530a2-9e10-59b6-a707-edee06870e88, https://www.linkedin.com/jobs/teleri-bevan-moved-from-deputy-head-of-programs-to-head-of-programs-bbc-wales-year-jobs
- q021: snippet 2; answer "Norberto Raffo"; 6243 ms; urls: https://es.wikipedia.org/wiki/Copa_Libertadores_1967, https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://www.worldfootball.net/competition/co24/conmebol-copa-libertadores/se4893/1967/statistics-scorers/, https://en.wikipedia.org/wiki/Norberto_Raffo, https://alchetron.com/1967-Copa-Libertadores
- q022: snippet 1; answer "1954"; 432 ms; urls: https://findingaids.syr.edu/catalog/keane_b, https://en.wikipedia.org/wiki/Bil_Keane, https://en.wikipedia.org/wiki/Channel_Chuckles, https://books.google.com/books/about/Family_Circus.html?id=5qwmjwEACAAJ, https://www.messingermortuary.com/obituaries/Bil-Keane?obId=27125309
- q023: snippet 1; answer "Carl Preser"; 542 ms; urls: https://en.wikipedia.org/wiki/Hessenlied, https://de.wikipedia.org/wiki/Hessenlied, https://lyricstranslate.com/en/german-state-anthems-das-hessenlied-lyrics.html, https://lyricstranslate.com/en/das-hessenlied-hesse-hesse-tune.html, https://www.wikiwand.com/en/Hessenlied
- q024: snippet 1; answer "Covid"; 528 ms; urls: https://americandialect.org/2020-word-of-the-year-is-covid/, https://americandialect.org/wp-content/uploads/2020-Word-of-the-Year-PRESS-RELEASE.pdf, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://docslib.org/doc/12754030/word-of-the-year-ben-zimmer-chair-of-the-new-words-committee-of-the-american-dialect-society-and-language-columnist-for-the-wall-street-journal
- q025: snippet 1; answer "Damir Dzumhur"; 403 ms; urls: https://www.tennis.com/news/articles/umpire-directly-influenced-the-match-dzumhur-on-acapulco-default, https://sandiegolocaldirectory.org/sports/damir-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court/
- q026: snippet 3; answer "78"; 394 ms; urls: https://en.wikipedia.org/wiki/Dick_Drago, https://sabr.org/bioproj/person/dick-drago/, https://www.mlbtraderumors.com/2023/11/dick-drago-passes-away.html, https://www.cleveland.com/sports/2023/11/former-mlb-pitcher-ohio-native-dies-at-78.html, https://www.breitbart.com/sports/2023/11/06/former-boston-red-sox-pitcher-dick-drago-dead-at-78/
- q027: snippet 1; answer "Dentist"; 517 ms; urls: https://aaregistry.org/story/james-zwerg-minister-and-activist-born/, https://en.wikipedia.org/wiki/James_Zwerg, https://www.factsnippet.com/site/facts-about-james-zwerg.html, https://spartacus-educational.com/USAzwerg.htm, https://everything.explained.today/James_Zwerg/
- q028: snippet 1; answer "$250,000"; 6455 ms; urls: https://sermons-online.org/benny-hinn, https://en.wikipedia.org/wiki/Benny_Hinn, https://sermons-online.org/author/1074-bennyhinn, https://alchetron.com/Benny-Hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/
- q029: snippet 1; answer "March 24, 1998"; 528 ms; urls: https://en.wikipedia.org/wiki/Black_Star_Square, https://reference.org/facts/black_star_square/Pq2INJNz, https://clintonwhitehouse5.archives.gov/Africa/photo-23.html, https://www.clintonlibrary.gov/museum/online-exhibits/president-clintons-trip-africa-1998, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 5988 ms; urls: https://en.bharatpedia.org/wiki/Mirza_Hameedullah_Beg, https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://en.wikipedia.org/wiki/Mirza_Hameedullah_Beg, https://grokipedia.com/page/Mirza_Hameedullah_Beg, https://www.wikiwand.com/en/Mirza_Hameedullah_Beg
- q031: snippet 1; answer "Finn-Dorset"; 644 ms; urls: https://en.wikipedia.org/wiki/Dolly_(sheep), https://simple.wikipedia.org/wiki/Dolly_(sheep), https://sco.wikipedia.org/wiki/Dolly_(sheep), https://pmc.ncbi.nlm.nih.gov/articles/PMC8240762/, https://fr.wikipedia.org/wiki/Dolly_(brebis)
- q032: page 3; answer "Ghiyas-ud-din Balban."; 891 ms; urls: https://en.wikipedia.org/wiki/Ulugh_Khan, https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://en.wikipedia.org/wiki/Battle_of_Kili, https://military-history.fandom.com/wiki/Ulugh_Khan
- q033: page 1; answer "Julio Corzo"; 402 ms; urls: https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://en.wikipedia.org/wiki/Carlos_Menem, https://es.wikipedia.org/wiki/Carlos_Menem, https://simple.wikipedia.org/wiki/Carlos_Menem, https://fr.wikipedia.org/wiki/Carlos_Menem
- q034: snippet 3; answer "Lahore"; 583 ms; urls: https://en.wikipedia.org/wiki/Portal:Pakistan/Selected_article/34, https://en.wikipedia.org/wiki/Bahria_Town_Karachi, https://www.wikiwand.com/en/Bahria_Town, https://everything.explained.today/Bahria_Town_Group/, https://alchetron.com/Bahria-Town
- q035: snippet 3; answer "Rajiv Gandhi"; 465 ms; urls: https://en.wikipedia.org/wiki/Indira_Gandhi_National_Open_University, https://en.wikipedia.org/wiki/Indira_Gandhi, https://simple.wikipedia.org/wiki/Indira_Gandhi, https://www.researchgate.net/publication/355481810_A_Briefly_Description_About_Indira_Gandhi_National_Open_University
- q036: page 1; answer "15"; 505 ms; urls: https://en.wikipedia.org/wiki/2019_Indian_Premier_League_Final, https://en.wikipedia.org/wiki/Dwayne_Bravo, https://www.cricbuzz.com/player-match-highlights/22509/1/242/bowling, https://iplt20stats.com/ipl-2019/chennai-super-kings/player/dwayne-bravo, https://cricketxi.com/indian-premier-league-2019/players/dwayne-bravo-158/
- q037: snippet 1; answer "221"; 929 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://commons.wikimedia.org/wiki/Category:K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://mapcarta.com/12945700
- q038: snippet 1; answer "1878"; 322 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3, https://corregimientos.antioquia.gov.co/chigorodo/, https://en.wikipedia.org/wiki/Chigorod%C3%B3, https://es.wikipedia.org/wiki/Chigorod%C3%B3, https://www.wikiwand.com/en/Chigorod%C3%B3
- q039: not found; answer "Devon Scout-Hale."; 9499 ms; urls: none
- q040: snippet 1; answer "48"; 1320 ms; urls: https://elvitarot.com/decks/oracle/moonology-messages-oracle/, https://elvitarot.com/blog/moonology-messages-oracle-card-meanings/, https://www.thenile.com.au/books/yasmin-boland/moonology-messages-oracle/9781788177689, https://www.penguin.co.nz/books/moonology-messages-oracle-9781788177689, https://www.amazon.co.za/MoonologyTM-Messages-Oracle-48-Card-Guidebook/dp/1788177681
- q041: snippet 1; answer "1984 to 1986"; 1265 ms; urls: https://en.wikipedia.org/wiki/Valery_Panov, https://en.wikipedia.org/wiki/Royal_Ballet_of_Flanders, https://nanna.lib.umanitoba.ca/valery-panov-fonds, https://www.imdb.com/name/nm0659716/bio/, https://everything.explained.today/Valery_Panov/
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 1306 ms; urls: https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://en.wikipedia.org/wiki/Machine_Girl, https://www.albumoftheyear.org/artist/9474-machine-girl/, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://www.discogs.com/release/8834681-Machine-Girl-WLFGRL
- q043: not found; answer "219"; 6550 ms; urls: none
- q044: snippet 1; answer "Eagle"; 1280 ms; urls: https://en.wikipedia.org/wiki/Clan_Agnew, https://simple.wikipedia.org/wiki/Clan_Agnew, https://www.scotsconnection.com/clan_crests/agnew.htm, https://www.geni.com/projects/Agnew-Clan/16316, https://www.scotclans.com/blogs/clans-a/clan-agnew-crest-coats-of-arms
- q045: not found; answer "1.3"; 1284 ms; urls: https://minecraft.wiki/w/Java_Edition_version_history, https://en.wikipedia.org/wiki/Development_of_Minecraft:_Java_Edition, https://minecraft.fandom.com/wiki/Java_Edition_version_history/Development_versions, https://minecraft.wiki/w/Java_Edition_version_history/Development_versions, https://minecraft.wiki/w/Java_Edition_Beta
- q046: snippet 2; answer "2015"; 1284 ms; urls: https://www.brickowl.com/catalog/lego-dark-blue-ant-23714, https://brickranker.com/rankings/pieces/23714/ant, https://www.brickowl.com/catalog/lego-ant-23714, https://bricker.info/parts/23714, https://www.bricklink.com/catalogItemIn.asp?P=23714&colorID=63&in=A
- q047: snippet 1; answer "Hans Bohn"; 428 ms; urls: https://en.wikipedia.org/wiki/Allegro_(typeface), https://en.wikipedia.org/wiki/Hans_Bohn, https://en-academic.com/dic.nsf/enwiki/2051330/, https://www.wikiwand.com/en/Allegro_(typeface), https://terriannleidich.com/typefaces/allegro/
- q048: snippet 2; answer "1996"; 1283 ms; urls: https://en.wikipedia.org/wiki/List_of_Dollywood_attractions, https://everything.explained.today/%5C/Dollywood/, https://alchetron.com/Dollywood, https://www.tiktok.com/@nathansmalls22/video/7672863487634181406, https://themeparkfanon.fandom.com/wiki/Six_Flags_Dollywood_(AT%26T)
- q049: not found; answer "10 years 3 months"; 1270 ms; urls: https://en.wikipedia.org/wiki/Coco_Gauff, https://tennis-infinity.com/coco-gauff, https://sports.yahoo.com/tennis/articles/coco-gauff-told-she-trait-180000638.html, https://www.vogue.com/article/5-standout-moments-coco-gauff-career-so-far, https://thebiographybytes.com/coco-gauff/
- q050: not found; answer "Now, my son"; 1325 ms; urls: https://outlast.fandom.com/wiki/Martin_Archimbaud, https://outlast.fandom.com/wiki/The_Passion_of_Father_Martin, https://www.imdb.com/title/tt2984660/quotes/?item=qt4849343, https://www.imdb.com/title/tt2984660/characters/nm0032001, https://www.youtube.com/watch?v=rQ45AgY5k9E
- q051: not found; answer "Marcelo Viana"; 14122 ms; urls: https://simple.wikipedia.org/wiki/Vice_President_of_Brazil, https://www.scribd.com/document/501419028/Resume, https://www.mathunion.org/fileadmin/IMU/EC/2011-2014/CV-EC-Viana-Marcelo.pdf, https://en.wikipedia.org/wiki/Vice_President_of_Brazil
- q052: snippet 1; answer "31 December 1998"; 1316 ms; urls: https://en.wikipedia.org/wiki/Erling_Norvik, https://reference.org/facts/Erling_Norvik/LjWTqMbe, https://no.wikipedia.org/wiki/Erling_Norvik, https://nn.wikipedia.org/wiki/Erling_Norvik, https://www.bornglorious.com/person/?pi=322151
- q053: not found; answer "Kate Stoneman"; 6796 ms; urls: none
- q054: not found; answer "Rajendra Achyut Badwe"; 7277 ms; urls: none
- q055: snippet 4; answer "Francisco de las Carreras"; 1279 ms; urls: https://en.wikipedia.org/wiki/Supreme_Court_of_Argentina, https://simple.wikipedia.org/wiki/Supreme_Court_of_Argentina, https://es.wikipedia.org/wiki/Anexo:Presidentes_de_la_Corte_Suprema_de_Justicia_de_la_Naci%C3%B3n_Argentina, https://en.wikipedia.org/wiki/Francisco_de_las_Carreras, https://everything.explained.today/Francisco_de_las_Carreras/
- q056: snippet 3; answer "13 March 2021"; 1274 ms; urls: https://en.wikipedia.org/wiki/Indu_Malhotra, https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://www.lawyersclubindia.com/news/justice-indu-malhotra-journey-till-retirement-18447.asp, https://grokipedia.com/page/Indu_Malhotra, https://theprint.in/judiciary/firm-meticulous-justice-indu-malhotra-retires-after-short-sc-stint-of-less-than-3-years/621376/
- q057: snippet 2; answer "Liverpool 2 - 1 Leicester"; 1290 ms; urls: https://www.transfermarkt.com/liverpool-fc_leicester-city/index/spielbericht/3838265, https://www.theguardian.com/football/live/2022/dec/30/liverpool-v-leicester-city-premier-league-live-score-updates, https://www.espn.com/soccer/match/_/gameId/637995/leicester-city-liverpool, https://www.espn.com/soccer/report/_/gameId/637995, https://footballan.com/game/liverpool-leicester-2022-12-30/
- q058: page 3; answer "Meenakshi Balakrishnan"; 1317 ms; urls: https://awards.acm.org/lawler/award-recipients, https://www.bitsaa.org/news/18254, https://en.wikipedia.org/wiki/ACM_Eugene_L._Lawler_Award, https://awards.acm.org/about/2018-service-awards, https://www.acm.org/articles/bulletins/2019/april/acm-service-awards-2018
- q059: snippet 4; answer "Carlo Balboni"; 1815 ms; urls: https://www.capitale.gouv.qc.ca/commemorations/monument-dante-alighieri/, https://questoapp.com/quebec/places-to-visit/monument-dante-alighieri, https://questoapp.com/fr/quebec/places-to-visit/monument-dante-alighieri, https://artpublic.ville.quebec.qc.ca/oeuvres/buste-de-dante-alighieri/, https://ca.near-place.com/monument-dante-alighieri-rue-dauteuil-quebec
- q060: page 1; answer "Josh Souza"; 1275 ms; urls: https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://jacksrealityremakes.miraheze.org/wiki/Big_Brother_1_(American_season), https://simple.wikipedia.org/wiki/Big_Brother_(American_TV_series), https://www.wikiwand.com/en/Big_Brother_1_(American_season)
- q061: snippet 4; answer "Two."; 1288 ms; urls: https://es.wikipedia.org/wiki/Jos%C3%A9_Figueres_Ferrer, https://en.wikipedia.org/wiki/Henrietta_Boggs, https://simple.wikipedia.org/wiki/Henrietta_Boggs, https://academia-lab.com/encyclopedia/jose-figueres-ferrer/, https://www.bhamwiki.com/w/Henrietta_Boggs-MacGuire
- q062: snippet 1; answer "J.B.S. Haldane"; 1302 ms; urls: https://wellcomecollection.org/works/zdcptznd, https://www.jstor.org/stable/82622, https://en.wikipedia.org/wiki/Darwin_Medal, https://catalogues.royalsociety.org/calmview/Record.aspx?src=CalmView.Catalog&id=MDA%2FD%2F2%2F3, https://royalsociety.org/medals-and-prizes/darwin-medal/
- q063: not found; answer "3"; 1267 ms; urls: https://en.wikipedia.org/wiki/Charles_P._Snyder_(admiral), https://www.usnwcarchives.org/repositories/2/resources/212, https://ancestors.familysearch.org/en/M711-M16/adm.-charles-phillip-snyder-1879-1964, https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7, https://alchetron.com/Charles-P-Snyder-(admiral)
- q064: snippet 1; answer "1986"; 1284 ms; urls: https://gender.stanford.edu/news/remembering-deborah-rhode, https://gender.stanford.edu/people/deborah-l-rhode, https://gender.stanford.edu/about/history, https://gender.stanford.edu/50/notable-moments-timeline, https://exhibits.stanford.edu/feminist/feature/clayman-institute-timeline
- q065: not found; answer "March 1925"; 1266 ms; urls: none
- q066: page 1; answer "New York City"; 1276 ms; urls: https://en.wikipedia.org/wiki/Shirin_Neshat, https://archive.org/details/unveilingshirinn00fran, https://parrishart.org/exhibitions/shirin-neshat/, https://parrishart.org/news/parrish-art-museum-presents-2025-exhibition-shirin-neshat-born-of-fire-april-20-september-1-2025/, https://www.richardsaltoun.com/artists/937-shirin-neshat/bibliography/
- q067: snippet 1; answer "4"; 1274 ms; urls: https://demonssouls.wikidot.com/grass-farming, https://demonssouls.wikidot.com/half-moon-grass, https://www.demonssouls.com/Half_Moon_Grass, https://demonssouls.wiki.fextralife.com/Half_Moon_Grass, https://www.demonssouls.com/Grass_Farming
- q068: not found; answer "February 24th, 1953"; 1275 ms; urls: https://corregimientos.antioquia.gov.co/taraza/, https://en.wikipedia.org/wiki/Taraz%C3%A1, https://es.wikipedia.org/wiki/Taraz%C3%A1, https://www.fotw.info/flags/co-anttz.html, https://aroundus.com/p/5053351-taraza
- q069: snippet 1; answer "Gilgit"; 1329 ms; urls: https://en.wikipedia.org/wiki/List_of_lakes_of_Pakistan, https://www.collegesidekick.com/study-docs/24333180, https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in, https://mcqsplanet.com/2024/01/30/gashoo-lake-is-located-in___/, https://testpointpk.com/v2.testpoint.pk/public/mcqs/63897/gashoo-lake-is-located-in
- q070: page 3; answer "Sherrill"; 1272 ms; urls: https://www.wikidata.org/wiki/Q11203265, https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html, https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal, https://commons.wikimedia.org/wiki/Category:Recipients_of_the_Garvan%E2%80%93Olin_Medal, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS678.html
- q071: not found; answer "March 1958."; 1311 ms; urls: none
- q072: snippet 3; answer "Nelson and Winnie."; 1278 ms; urls: https://fm.miwatch.org/meet-the-unforgettable-twins-from-the-cosby-show.html, https://en.wikipedia.org/wiki/List_of_The_Cosby_Show_characters, https://en.wikipedia.org/wiki/Sondra_Huxtable, https://thecosbyshoww.fandom.com/wiki/Characters, https://www.wikiwand.com/en/List_of_The_Cosby_Show_characters
- q073: snippet 1; answer ""Clint Eastwood.""; 1633 ms; urls: https://www.ngv.vic.gov.au/explore/collection/work/66840/, https://www.metmuseum.org/art/collection/search/811170, https://collections.discovernewfields.org/art/artwork/78525, https://magazine.luxus-plus.com/en/vivienne-westwoods-most-memorable-fashion-shows/, https://magazine.luxus-plus.com/en/a-brief-history-of-luxury-vivienne-westwood-queen-of-punk-fashion/
- q074: not found; answer "GigaPOWERS"; 3545 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328, https://oilandgasnewsonline.com/Article/35310/Advancing_industry_with_innovation
- q075: not found; answer "October 9, 1952"; 7065 ms; urls: none
- q076: page 2; answer "2005"; 1287 ms; urls: https://pubs.geoscienceworld.org/gsl/jgs/article-abstract/162/4/577/94393/Society-Awards-for-2005, https://en.wikipedia.org/wiki/Edward_A._Irving, https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://pt.wikipedia.org/wiki/Edward_A._Irving, https://en.wikipedia.org/wiki/Wollaston_Medal
- q077: snippet 1; answer "1786"; 1310 ms; urls: https://corregimientos.antioquia.gov.co/san-carlos/, https://en.wikipedia.org/wiki/San_Carlos,_Antioquia, https://it.wikipedia.org/wiki/San_Carlos_(Antioquia), https://es.wikipedia.org/wiki/San_Carlos_(Antioquia), https://en-academic.com/dic.nsf/enwiki/1192541
- q078: not found; answer "24 August 1942"; 1328 ms; urls: https://en.wikipedia.org/wiki/Otto_Georg_Thierack, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://grokipedia.com/page/Otto_Georg_Thierack
- q079: snippet 3; answer "physics"; 1290 ms; urls: https://en.wikipedia.org/wiki/Kiyoshi_Oka, https://zenodo.org/records/20415432/files/06%20Reader%20PDF%20-%20Oka%20-%20Collected%20Papers.pdf, https://grokipedia.com/page/kiyoshi_oka, https://en-academic.com/dic.nsf/enwiki/219047, https://kids.kiddle.co/Kiyoshi_Oka
- q080: snippet 1; answer "2010"; 1272 ms; urls: https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aGUiLCJmZWxsb3dzaGlwIl0=, https://handwiki.org/wiki/Biography:John_B._Goodenough, https://cockrell.utexas.edu/news/englands-royal-society-elects-john-goodenough-to-membership/, https://en.wikipedia.org/wiki/List_of_Fellows_of_the_Royal_Society_elected_in_2010, https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aW0iLCJpbiIsImF1c3RpbiJd
- q081: snippet 3; answer "2022"; 1312 ms; urls: https://univharvard.org/about/history/honorary-degrees/index.html, https://www.harvard.edu/about/history/honorary-degrees/, https://www.sipa.columbia.edu/communities-connections/faculty/rt-hon-dame-jacinda-ardern, https://www.nzherald.co.nz/entertainment/opinion-taylor-swift-and-jacinda-ardern-just-got-theirs-but-do-honorary-degrees-mean-anything/2FCROOXKBTSQX4ATNKRYNN6EZE/, https://indiannewslink.co.nz/harvard-to-honour-ardern-with-honorary-degree/
- q082: snippet 1; answer "#blacklivesmatter"; 1272 ms; urls: https://americandialect.org/2014-word-of-the-year-is-blacklivesmatter/, https://americandialect.org/woty/all-of-the-words-of-the-year-1990-to-present/, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://time.com/3662593/2014-word-of-year-blacklivesmatter/
- q083: page 5; answer "5"; 1303 ms; urls: https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0370113, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0357764, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0374755, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0371615, https://en.wikipedia.org/wiki/Metropolitan_Opera
- q084: snippet 1; answer "1902"; 1275 ms; urls: https://en.wikipedia.org/wiki/Hod_Stuart, https://en.wikipedia.org/wiki/Pittsburgh_Bankers, https://reference.org/facts/Hod_Stuart/Vl1XbzXc, https://nb.findagrave.com/memorial/21347992/william_hodgson-stuart, https://grokipedia.com/page/hod_stuart
- q085: snippet 1; answer "2001"; 1306 ms; urls: https://www.sourcewatch.org/index.php/Tim_Griffin, https://leadershipataglance.org/list/view.html?tid=272, https://www.justice.gov/archive/usao/are/news/2006/december/12152006.pdf, https://en.wikipedia.org/wiki/Tim_Griffin, https://arkansasag.gov/meet-tim/
- q086: snippet 2; answer "1816"; 1307 ms; urls: https://www.wikidata.org/wiki/Q1577790, https://en.wikipedia.org/wiki/Motavita, https://es.wikipedia.org/wiki/Motavita, https://reference.org/facts/Motavita/AAk3ge9b, https://elliberal.com.co/municipios/motavita
- q087: snippet 1; answer "20 April 1922"; 2153 ms; urls: https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://www.wikiwand.com/en/Chanie_Rosenberg, https://everything.explained.today/Chanie_Rosenberg/, https://www.marxists.org/history/etol/writers/rosenberg/biog/gluckstein.html, https://www.marxists.org/history/etol/writers/rosenberg/index.htm
- q088: snippet 4; answer "P. Dhanapal"; 1296 ms; urls: https://assembly.tn.gov.in/archive/14th_2011/overview.html, https://en.wikipedia.org/wiki/D._Jayakumar, https://en.wikipedia.org/wiki/14th_Tamil_Nadu_Assembly, https://indianexpress.com/article/news-archive/web/tamil-nadu-assembly-speaker-resigns/, https://www.ndtv.com/south/tamil-nadu-assembly-speaker-resigns-500540
- q089: not found; answer "0"; 1277 ms; urls: https://knom.org/search/How%20many%20people%20won%20the%20Arab%20Creativity%20Oscar%20before%20Mishary%20Alafasy, https://en.wikipedia.org/wiki/Sharjah_Award_for_Arab_Creativity, https://arabthought.org/en/arabcreativity/index, https://www.wordplays.com/crossword-solver/How-many-people-won-the-Arab-Creativity-Oscar-before-Mishary-Alafasy%3F, https://en.wikipedia.org/wiki/Mishari_bin_Rashid_Alafasy
- q090: snippet 1; answer "Jawaharlal Nehru"; 1274 ms; urls: https://en.wikipedia.org/wiki/Government_Medical_College,_Srinagar, https://en.wikipedia.org/wiki/Jawaharlal_Nehru, https://grokipedia.com/page/Government_Medical_College,_Srinagar, https://everything.explained.today/Government_Medical_College%2C_Srinagar/, https://scientiaeducare.com/government-medical-college-srinagar/
- q091: page 1; answer "5"; 1276 ms; urls: https://en.wikipedia.org/wiki/Junya_Watanabe, https://www.fashionabc.org/wiki/junya-watanabe, https://en.wikipedia.org/wiki/Rei_Kawakubo, https://www.showstudio.com/contributors/junya_watanabe, https://thefashiondb.com/people/junya-watanabe
- q092: snippet 1; answer "En Marche!"; 1281 ms; urls: https://simple.wikipedia.org/wiki/Emmanuel_Macron, https://en.wikipedia.org/wiki/Renaissance_(French_political_party), https://en.wikipedia.org/wiki/Emmanuel_Macron, https://grokipedia.com/page/Renaissance_(French_political_party), https://modeldiplomat.com/learn/glossary/emmanuel-macron
- q093: snippet 1; answer "Pankaj Singh Pundir"; 1293 ms; urls: https://en.wikipedia.org/wiki/Sher_Singh_Rana, https://en.bharatpedia.org/wiki/Sher_Singh_Rana, https://www.wikiwand.com/en/Sher_Singh_Rana, https://everything.explained.today/Sher_Singh_Rana/, https://grokipedia.com/page/Sher_Singh_Rana
- q094: snippet 2; answer "Adelboden"; 1335 ms; urls: https://en.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://www.wikidata.org/wiki/Q2163905, https://de.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://www.wikiwand.com/en/Rolf_Zurbr%C3%BCgg, https://prabook.com/web/rolf.zurbrugg/1928030
- q095: snippet 1; answer "Columbia High School"; 1321 ms; urls: https://en.wikipedia.org/wiki/Richard_Meier, https://www.hamptons20centurymodern.org/richard-meier, https://nl.wikipedia.org/wiki/Richard_Meier, https://innovatives.blog/richard-meier-architect-high-school, https://elegantdecor.blog/richard-meier-architect-high-school
- q096: snippet 3; answer "Pathankot"; 1269 ms; urls: https://jamaat.org/en/history, https://www.ijtema.net/en/about/ijtema, https://en.wikipedia.org/wiki/Jamaat-e-Islami_Kashmir, https://docslib.org/doc/3564831/historical-narrative-of-jamaat-e-islami-hind-volume-1-first, https://jamaateislamihind.org/eng/history-timeline/
- q097: snippet 1; answer "2014"; 1306 ms; urls: https://en.wikipedia.org/wiki/Peter_Scholze, https://handwiki.org/wiki/Biography:Peter_Scholze, https://www.factsnippet.com/site/facts-about-peter-scholze.html, https://celebrity-birthdays.com/people/peter-scholze, https://www.mpim-bonn.mpg.de/node/11554/
- q098: snippet 1; answer "new work"; 9613 ms; urls: https://www.mutualart.com/Exhibition/Helmut-Lang/8423EE73FC52CC10, https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://purple.fr/diary/helmut-lang-new-work-exhibition-sperone-westwater-gallery-new-york/, https://i-d.co/article/helmut-lang-on-the-art-life-and-his-ambitious-new-show/, https://www.speronewestwater.com/exhibitions/helmut-lang4
- q099: page 3; answer "University of California, Berkeley"; 1304 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors-hall-of-fame/, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html, https://wacohistory.org/items/show/242?tour=11&index=2
- q100: snippet 2; answer "Benjamin Netanyahu"; 2186 ms; urls: https://en.wikipedia.org/wiki/Benjamin_Netanyahu, https://www.ifcj.org/news/fellowship-blog/israels-longest-serving-prime-minister, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://theworlddata.com/israel-prime-ministers-statistics/, https://www.atlasbig.com/politics/israel-prime-ministers
