# Referee run search-qa-2026-12-14T02-55-40-047Z

- Set: search-qa
- Date: 2026-12-14T03:03:36.976Z
- Version: 0.4.0+nogit
- Machine: darwin 25.6.0 arm64, node v22.23.5, 3 cpus
- Passed: 91/100
- searchqa.found: 55
- searchqa.foundUpperBound: 74
- searchqa.notFound: 26
- searchqa.failed: 0
- searchqa.noResults: 9
- searchqa.engineWarnings: 100
- searchqa.medianMs: 1491.5
- searchqa.p95Ms: 5987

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
| q001 | FAIL | 1 | 13784 | not_found |
| q002 | pass | 0 | 3665 | found_page |
| q003 | pass | 0 | 6866 | found_snippet |
| q004 | pass | 0 | 2529 | found_page |
| q005 | pass | 0 | 4293 | found_page |
| q006 | pass | 0 | 4380 | found_snippet |
| q007 | pass | 0 | 8246 | found_snippet |
| q008 | pass | 0 | 2562 | found_page |
| q009 | pass | 0 | 2884 | not_found |
| q010 | pass | 0 | 3863 | found_snippet |
| q011 | pass | 0 | 3373 | not_found |
| q012 | FAIL | 1 | 7143 | not_found |
| q013 | pass | 0 | 2533 | found_page |
| q014 | pass | 0 | 3091 | not_found |
| q015 | pass | 0 | 2750 | found_snippet |
| q016 | pass | 0 | 6935 | found_page |
| q017 | pass | 0 | 2580 | found_page |
| q018 | pass | 0 | 2881 | found_page |
| q019 | pass | 0 | 6377 | found_page |
| q020 | pass | 0 | 5282 | found_snippet |
| q021 | pass | 0 | 5202 | found_snippet |
| q022 | pass | 0 | 1880 | found_snippet |
| q023 | pass | 0 | 2086 | found_snippet |
| q024 | pass | 0 | 2143 | found_snippet |
| q025 | pass | 0 | 2001 | found_snippet |
| q026 | pass | 0 | 2020 | found_snippet |
| q027 | pass | 0 | 1800 | found_snippet |
| q028 | pass | 0 | 1973 | found_snippet |
| q029 | pass | 0 | 1352 | found_snippet |
| q030 | pass | 0 | 1318 | not_found |
| q031 | pass | 0 | 1286 | not_found |
| q032 | pass | 0 | 1210 | found_page |
| q033 | pass | 0 | 1442 | found_page |
| q034 | pass | 0 | 4693 | found_snippet |
| q035 | pass | 0 | 5461 | found_snippet |
| q036 | pass | 0 | 3238 | found_page |
| q037 | pass | 0 | 6541 | found_snippet |
| q038 | pass | 0 | 5402 | found_snippet |
| q039 | FAIL | 1 | 7060 | not_found |
| q040 | pass | 0 | 5454 | found_snippet |
| q041 | pass | 0 | 5341 | found_snippet |
| q042 | pass | 0 | 2524 | found_snippet |
| q043 | FAIL | 1 | 5229 | not_found |
| q044 | pass | 0 | 4855 | found_snippet |
| q045 | pass | 0 | 5929 | not_found |
| q046 | pass | 0 | 5370 | found_snippet |
| q047 | pass | 0 | 4540 | found_snippet |
| q048 | pass | 0 | 5691 | found_snippet |
| q049 | pass | 0 | 6037 | not_found |
| q050 | pass | 0 | 3287 | not_found |
| q051 | FAIL | 1 | 14692 | not_found |
| q052 | pass | 0 | 7271 | found_snippet |
| q053 | FAIL | 1 | 9649 | not_found |
| q054 | FAIL | 1 | 7530 | not_found |
| q055 | pass | 0 | 3764 | found_snippet |
| q056 | pass | 0 | 2806 | found_snippet |
| q057 | pass | 0 | 3044 | found_snippet |
| q058 | pass | 0 | 3170 | found_page |
| q059 | pass | 0 | 3394 | not_found |
| q060 | pass | 0 | 2710 | found_page |
| q061 | pass | 0 | 2938 | found_snippet |
| q062 | pass | 0 | 2934 | found_snippet |
| q063 | pass | 0 | 2814 | not_found |
| q064 | pass | 0 | 2532 | found_snippet |
| q065 | FAIL | 1 | 7090 | not_found |
| q066 | pass | 0 | 3420 | found_page |
| q067 | pass | 0 | 3141 | found_snippet |
| q068 | pass | 0 | 6952 | not_found |
| q069 | pass | 0 | 6942 | found_snippet |
| q070 | pass | 0 | 7878 | found_page |
| q071 | pass | 0 | 3440 | not_found |
| q072 | pass | 0 | 6798 | found_snippet |
| q073 | pass | 0 | 3873 | found_snippet |
| q074 | pass | 0 | 2732 | found_snippet |
| q075 | FAIL | 1 | 6922 | not_found |
| q076 | pass | 0 | 7211 | found_page |
| q077 | pass | 0 | 3347 | found_snippet |
| q078 | pass | 0 | 6773 | not_found |
| q079 | pass | 0 | 3232 | found_snippet |
| q080 | pass | 0 | 2974 | found_snippet |
| q081 | pass | 0 | 3040 | found_snippet |
| q082 | pass | 0 | 3243 | not_found |
| q083 | pass | 0 | 3199 | not_found |
| q084 | pass | 0 | 3085 | found_snippet |
| q085 | pass | 0 | 2999 | found_snippet |
| q086 | pass | 0 | 3027 | found_snippet |
| q087 | pass | 0 | 3606 | found_snippet |
| q088 | pass | 0 | 2809 | found_snippet |
| q089 | pass | 0 | 7460 | not_found |
| q090 | pass | 0 | 3509 | found_snippet |
| q091 | pass | 0 | 6863 | found_page |
| q092 | pass | 0 | 3295 | found_snippet |
| q093 | pass | 0 | 6864 | found_snippet |
| q094 | pass | 0 | 6177 | found_snippet |
| q095 | pass | 0 | 2948 | found_snippet |
| q096 | pass | 0 | 3199 | not_found |
| q097 | pass | 0 | 2737 | found_snippet |
| q098 | pass | 0 | 2507 | found_snippet |
| q099 | pass | 0 | 2037 | found_page |
| q100 | pass | 0 | 3230 | found_snippet |

## Details

- q001: not found; answer "Nine"; 11449 ms; urls: none
- q002: page 4; answer "University of Chile"; 921 ms; urls: https://pt.wikipedia.org/wiki/Ana_Figueroa_Gajardo, https://es.wikipedia.org/wiki/Ana_Figueroa, https://encycloreader.org/r/wikipedia_es.php?q=Ana_Figueroa, https://en.wikipedia.org/wiki/Ana_Figuero, https://fr.wikipedia.org/wiki/Ana_Figuero
- q003: snippet 1; answer "four times"; 4829 ms; urls: https://notablepeopleproject.org/bil_keane, https://www.archbalt.org/bil-keane-creator-of-family-circus-comic-strip-dies-at-age-89/?print=print, https://en.wikipedia.org/wiki/Bil_Keane, https://www.wikiwand.com/en/Bil_Keane, https://www.liquisearch.com/bil_keane/awards
- q004: page 3; answer "Wolf's Prairie"; 911 ms; urls: https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB, https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234, https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan, https://migenweb.org/berrien/history.htm, https://grokipedia.com/page/Berrien_Springs,_Michigan
- q005: page 3; answer "John Skelton"; 3314 ms; urls: https://www.hmdb.org/m.asp?m=146985, https://de.wikipedia.org/wiki/Edward_James, https://en.wikipedia.org/wiki/Edward_James, https://www.findagrave.com/memorial/90917390/edward_william_frank-james, https://www.flickr.com/photos/33037982@N04/52490219972
- q006: snippet 1; answer "Karachi, Pakistan"; 3465 ms; urls: https://reference.org/facts/Yasir_Naqvi/fCeluNEV, https://en.wikipedia.org/wiki/Yasir_Naqvi, https://fr.wikipedia.org/wiki/Yasir_Naqvi, https://www.bornglorious.com/person/?pi=8049806, https://www.ask-oracle.com/birth-chart/yasir-naqvi/
- q007: snippet 1; answer "20 May 1992"; 6971 ms; urls: https://indiaspaceweek.org/static/document/ASLV-D3-SROSS-C_Mission.pdf, https://www.satnow.com/space-mission-details/isro/sross-c, https://www.isro.gov.in/SROSS_C.html?timeline=timeline, https://spacelaunchlive.com/launches/aslv-sross-c/, https://nextspaceflight.com/launches/details/2119/
- q008: page 5; answer "none"; 900 ms; urls: https://welcome.topuertorico.org/reference/lakes.shtml, https://welcome.topuertorico.org/reference/hydro.shtml, https://poidata.io/report/lake/puerto-rico, https://en.wikipedia.org/wiki/List_of_lakes_of_Puerto_Rico, https://en.wikipedia.org/wiki/Geography_of_Puerto_Rico
- q009: not found; answer "Electronics Engineer"; 911 ms; urls: https://indianexpress.com/article/entertainment/web-series/money-heist-5-berlin-has-a-son-meet-rafael-the-new-cast-member-watch-video-7462952/, https://thecinemaholic.com/rafael-berlin-son-money-heist/, https://www.gmanetwork.com/news/lifestyle/hobbiesandactivities/800107/here-the-new-characters-you-ll-meet-in-money-heist-part-5-including-tokyo-s-supposedly-dea/story/, https://www.youtube.com/watch?v=P-EdapS8VX4, https://tvshowpilot.com/fun-posts/money-heist-questions-answered/
- q010: snippet 2; answer "1898"; 908 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Venecia, https://en.wikipedia.org/wiki/Venecia,_Antioquia, https://es.wikipedia.org/wiki/Venecia_(Antioquia), https://www.scribd.com/document/944756574/VENICE-ARTICLE, https://aroundus.com/p/5042386-venecia
- q011: not found; answer "Brian T. Burgess"; 1000 ms; urls: https://supreme.justia.com/cases/federal/us/590/18-8369/, https://ballotpedia.org/Lomax_v._Ortiz-Marquez, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf, https://www.law.cornell.edu/supremecourt/text/18-8369, https://en.wikipedia.org/wiki/Lomax_v._Ortiz-Marquez
- q012: not found; answer "A crab and Heracles"; 4754 ms; urls: none
- q013: page 2; answer "7"; 510 ms; urls: https://en.wikipedia.org/wiki/Severance_%28TV_series%29, https://discover.oreateai.com/discover/exactly-how-many-years-burt-goodman-worked-at-lumon-industries, https://screenrant.com/severance-burt-character-lumon-role-irving-relationship-explained/, https://severance-tv.fandom.com/wiki/Burt_Goodman, https://www.elle.com/uk/life-and-culture/culture/g64120753/severance-cast-characters/
- q014: not found; answer "1948"; 1230 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: snippet 3; answer "1270 mm"; 855 ms; urls: https://en.wikipedia.org/wiki/Honda_CL125, https://handwiki.org/wiki/Engineering:Honda_CL125, https://www.aliexpress.com/s/wiki-ssr/article/wheelbase-of-honda-cl125-in-millimeter, https://www.aliexpress.com/s/wiki-ssr/article/how-many-millimeter-is-the-wheelbase-on-a-honda-cl125_1005007117938842, https://www.aliexpress.com/s/wiki-ssr/article/what-is-the-wheelbase-of-the-honda-cl125-in-millimeters_33009941904
- q016: page 1; answer "Edward Teller"; 4875 ms; urls: https://en.wikipedia.org/wiki/List_of_Ig_Nobel_Prize_winners, https://en.wikipedia.org/wiki/Ig_Nobel_Prize, https://fr.wikipedia.org/wiki/Liste_des_laur%C3%A9ats_d%27un_prix_Ig-Nobel, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.facebook.com/fb-answers/who-won-the-1991-ig-nobel-peace-prize/
- q017: page 1; answer "Charles Frank"; 437 ms; urls: https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize, https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient, https://www.rockefeller.edu/news/31300-seth-a-darst-honored-with-gregori-aminoff-prize/, https://de.wikipedia.org/wiki/Gregori-Aminoff-Preis, https://en.wikipedia.org/wiki/Omar_M._Yaghi
- q018: page 1; answer "Ovidiu Savin"; 708 ms; urls: https://www.math.columbia.edu/2012/05/17/savin-award/, https://ettoremajoranafoundation.com/en/stampacchia-award-gold-medal-for-mathematics-for-the-best-student/, https://en.wikipedia.org/wiki/Stampacchia_Medal, https://handwiki.org/wiki/Stampacchia_Medal, https://it.wikipedia.org/wiki/Medaglia_Stampacchia
- q019: page 2; answer ""Saint-Gral Labyrinth""; 4492 ms; urls: https://kiseki.fandom.com/wiki/Sen_no_Kiseki_IV_-The_End_of_Saga-_Original_Soundtrack, https://archive.org/details/the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack-nw10103470_202409, https://www.discogs.com/sell/release/28340392, https://www.discogs.com/release/28340392-Falcom-Sound-Team-jdk-The-Legend-Of-Heroes-Sen-No-Kiseki-IV-The-End-Of-Saga-Original-Soundtrack-%E8%8B%B1, http://falcomcdcatalog.jeremyevans.net/album/304
- q020: snippet 1; answer "1985"; 3384 ms; urls: https://www.bbc.co.uk/news/uk-wales-52495668, https://www.bbc.co.uk/cymrufyw/54992271, https://notablepeopleproject.org/teleri_bevan, https://cy.wikipedia.org/wiki/Teleri_Bevan, https://en.wikipedia.org/wiki/Teleri_Bevan
- q021: snippet 2; answer "Norberto Raffo"; 3839 ms; urls: https://en.wikipedia.org/wiki/Norberto_Raffo, https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://www.rsssf.org/sacups/copalibtops.html, https://www.facebook.com/fb-answers/racing-top-scorer-copa-libertadores-1967/, https://www.facebook.com/fb-answers/racing-copa-libertadores-1967-top-scorer/
- q022: snippet 1; answer "1954"; 482 ms; urls: https://findingaids.syr.edu/catalog/keane_b, https://en.wikipedia.org/wiki/Bil_Keane, https://en.wikipedia.org/wiki/Channel_Chuckles, https://www.lambiek.net/artists/k/keane_bil.htm, https://books.google.com/books/about/Pick_Up_what_Things.html?id=d-_Y1HGUh0oC
- q023: snippet 1; answer "Carl Preser"; 473 ms; urls: https://en.wikipedia.org/wiki/Hessenlied, https://de.wikipedia.org/wiki/Hessenlied, https://lyricstranslate.com/en/german-state-anthems-das-hessenlied-lyrics.html, https://lyricstranslate.com/en/das-hessenlied-hesse-hesse-tune.html, https://anthems.fandom.com/wiki/Hessenlied
- q024: snippet 1; answer "Covid"; 388 ms; urls: https://americandialect.org/2020-word-of-the-year-is-covid/, https://americandialect.org/wp-content/uploads/2020-Word-of-the-Year-PRESS-RELEASE.pdf, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://www.wordorigins.org/harmless-drudge/american-dialect-societys-word-of-the-year-for-2020
- q025: snippet 1; answer "Damir Dzumhur"; 524 ms; urls: https://www.tennis.com/news/articles/umpire-directly-influenced-the-match-dzumhur-on-acapulco-default, https://sandiegolocaldirectory.org/sports/damir-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court/
- q026: snippet 3; answer "78"; 406 ms; urls: https://en.wikipedia.org/wiki/Dick_Drago, https://sabr.org/bioproj/person/dick-drago/, https://nypost.com/2023/11/06/sports/red-sox-world-series-pitcher-dick-drago-dead/, https://www.mlbtraderumors.com/2023/11/dick-drago-passes-away.html, https://www.foxnews.com/sports/ex-mlb-pitcher-dick-drago-dead?msockid=01c007e2ec4166d12fd11fcded88678e
- q027: snippet 1; answer "Dentist"; 339 ms; urls: https://aaregistry.org/story/james-zwerg-minister-and-activist-born/, https://en.wikipedia.org/wiki/James_Zwerg, https://spartacus-educational.com/USAzwerg.htm, https://www.factsnippet.com/site/facts-about-james-zwerg.html, https://everything.explained.today/James_Zwerg/
- q028: snippet 1; answer "$250,000"; 794 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://en.wikipedia.org/wiki/Benny_Hinn, https://alchetron.com/Benny-Hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/
- q029: snippet 1; answer "March 24, 1998"; 334 ms; urls: https://en.wikipedia.org/wiki/Black_Star_Square, https://reference.org/facts/black_star_square/Pq2INJNz, https://clintonwhitehouse5.archives.gov/Africa/photo-23.html, https://www.clintonlibrary.gov/museum/online-exhibits/president-clintons-trip-africa-1998, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 329 ms; urls: https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://en.bharatpedia.org/wiki/Mirza_Hameedullah_Beg, https://en.wikipedia.org/wiki/Mirza_Hameedullah_Beg, https://en.wikipedia.org/wiki/List_of_chief_justices_of_India, https://grokipedia.com/page/Mirza_Hameedullah_Beg
- q031: not found; answer "Finn-Dorset"; 313 ms; urls: https://en.m.wikipedia.org/wiki/Breed, https://dictionary.cambridge.org/dictionary/english/breed, https://simple.m.wikipedia.org/wiki/Breed, https://en.m.wiktionary.org/wiki/breed, https://www.akc.org/dog-breeds/
- q032: page 4; answer "Ghiyas-ud-din Balban."; 311 ms; urls: https://en.wikipedia.org/wiki/Ulugh_Khan, https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://en.wikipedia.org/wiki/Battle_of_Kili, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://military-history.fandom.com/wiki/Ulugh_Khan
- q033: page 1; answer "Julio Corzo"; 435 ms; urls: https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://en.wikipedia.org/wiki/Carlos_Menem, https://es.wikipedia.org/wiki/Categor%C3%ADa:Gabinete_de_Carlos_Menem, https://en.wikipedia.org/wiki/Eduardo_Bauz%C3%A1, https://www.britannica.com/biography/Carlos-Menem
- q034: snippet 4; answer "Lahore"; 3252 ms; urls: https://en.wikipedia.org/wiki/Portal:Pakistan/Selected_article/34, https://en.wikipedia.org/wiki/Bahria_Town_Rawalpindi, https://en.wikipedia.org/wiki/Bahria_Town, https://bahriatowncompany.wixsite.com/bahritown/post/bahria-town-private-limited-real-estate-development-company-in-karachi, https://alchetron.com/Bahria-Town
- q035: snippet 2; answer "Rajiv Gandhi"; 4139 ms; urls: https://en.wikipedia.org/wiki/Indira_Gandhi_National_Open_University, https://www.researchgate.net/publication/355481810_A_Briefly_Description_About_Indira_Gandhi_National_Open_University, https://www.linkedin.com/jobs/who-was-the-chief-guest-at-the-first-convocation-of-indira-gandhi-national-open-university-held-in-1989-jobs, https://www.ignou.ac.in/viewFile/pdd/books/IGNOUPhotoBook_Part5.pdf, https://gallery.ignou.ac.in/index.php?/category/15
- q036: page 1; answer "15"; 1483 ms; urls: https://en.wikipedia.org/wiki/2019_Indian_Premier_League_Final, https://en.wikipedia.org/wiki/Dwayne_Bravo, https://www.cricbuzz.com/player-match-highlights/22509/1/242/bowling, https://iplt20stats.com/ipl-2019/chennai-super-kings/player/dwayne-bravo, https://www.iplt20.com/videos/s-final-mi-vs-csk-dwayne-bravo-six-0wq83t
- q037: snippet 1; answer "221"; 5446 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://mapcarta.com/12945700, https://www.724gettransfer.com/en/blog/to-reach-kizilagac-you-can-fly-into-antalya-airport
- q038: snippet 1; answer "1878"; 3967 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3, https://corregimientos.antioquia.gov.co/chigorodo/, https://en.wikipedia.org/wiki/Chigorod%C3%B3, https://es.wikipedia.org/wiki/Chigorod%C3%B3, https://www.wikiwand.com/en/Chigorod%C3%B3
- q039: not found; answer "Devon Scout-Hale."; 5652 ms; urls: none
- q040: snippet 2; answer "48"; 4087 ms; urls: https://elvitarot.com/blog/moonology-oracle-card-meanings/, https://www.sacredessence.co.uk/products/hay-house-moonology-messages-oracle-48-card-deck-guidebook-by-yasmin-boland, https://elvitarot.com/blog/moonology-messages-oracle-card-meanings/, https://rockandrealm.com/products/moonology-messages-oracle, https://www.tarot.nl/en/product/moonology-messages-oracle
- q041: snippet 1; answer "1984 to 1986"; 4138 ms; urls: https://en.wikipedia.org/wiki/Valery_Panov, https://en.wikipedia.org/wiki/Royal_Ballet_of_Flanders, https://nanna.lib.umanitoba.ca/valery-panov-fonds, https://www.imdb.com/name/nm0659716/bio/, https://everything.explained.today/Valery_Panov/
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 1427 ms; urls: https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://en.wikipedia.org/wiki/Machine_Girl, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://www.discogs.com/release/8834681-Machine-Girl-WLFGRL, https://genius.com/artists/Machine-girl/albums
- q043: not found; answer "219"; 3902 ms; urls: none
- q044: snippet 1; answer "Eagle"; 3773 ms; urls: https://en.wikipedia.org/wiki/Clan_Agnew, https://www.scotsconnection.com/clan_crests/agnew.htm, https://www.geni.com/projects/Agnew-Clan/16316, https://www.scotclans.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://tartanshop.com/blogs/clans-a/clan-agnew-crest-coats-of-arms
- q045: not found; answer "1.3"; 4594 ms; urls: https://en.wikipedia.org/wiki/Development_of_Minecraft:_Java_Edition, https://minecraft.fandom.com/wiki/Java_Edition_version_history/Development_versions, https://minecraft.wiki/w/Java_Edition_Beta, https://minecraft.fandom.com/wiki/Java_Edition_version_history, https://minecraft.wiki/w/Java_Edition_version_history/Development_versions
- q046: snippet 1; answer "2015"; 3777 ms; urls: https://brickranker.com/rankings/pieces/23714/ant, https://rebrickable.com/parts/23714/insect-ant-with-lower-antistud-plain/, https://www.bricklink.com/catalogItemIn.asp?P=23714&colorID=63&in=A, https://bricker.info/parts/23714, https://www.brickowl.com/catalog/lego-dark-blue-ant-23714
- q047: snippet 1; answer "Hans Bohn"; 3362 ms; urls: https://en.wikipedia.org/wiki/Allegro_(typeface), https://en.wikipedia.org/wiki/Hans_Bohn, https://letterlibrary.org/typeface/allegro-llt831-r831/, https://terriannleidich.com/typefaces/allegro/, https://www.maryevans.com/contributors/cop/hans-bohn-45372591.html
- q048: snippet 2; answer "1996"; 4410 ms; urls: https://en.wikipedia.org/wiki/List_of_Dollywood_attractions, https://www.facebook.com/fb-answers/thunder-road-dollywood-opening-year/, https://www.facebook.com/fb-answers/dollywood-thunder-road/, https://everything.explained.today/%5C/Dollywood/, https://www.tiktok.com/@nathansmalls22/video/7672863487634181406
- q049: not found; answer "10 years 3 months"; 4640 ms; urls: https://sports.yahoo.com/tennis/articles/coco-gauff-told-she-trait-180000638.html, https://tennis-infinity.com/coco-gauff, https://en.wikipedia.org/wiki/Coco_Gauff_career_statistics, https://en.wikipedia.org/wiki/Coco_Gauff, https://www.blackpast.org/african-american-history/cori-coco-gauff-2004/
- q050: not found; answer "Now, my son"; 1518 ms; urls: https://outlast.fandom.com/wiki/Martin_Archimbaud, https://outlast.fandom.com/wiki/The_Passion_of_Father_Martin, https://www.imdb.com/title/tt2984660/quotes/?item=qt4849343, https://www.imdb.com/title/tt2984660/characters/nm0032001, https://steamcommunity.com/app/238320/discussions/0/558747287783519873/
- q051: not found; answer "Marcelo Viana"; 12600 ms; urls: none
- q052: snippet 1; answer "31 December 1998"; 5053 ms; urls: https://en.wikipedia.org/wiki/Erling_Norvik, https://no.wikipedia.org/wiki/Erling_Norvik, https://nn.wikipedia.org/wiki/Erling_Norvik, https://www.bornglorious.com/person/?pi=322151, https://en-academic.com/dic.nsf/enwiki/597399
- q053: not found; answer "Kate Stoneman"; 7093 ms; urls: none
- q054: not found; answer "Rajendra Achyut Badwe"; 5249 ms; urls: none
- q055: snippet 1; answer "Francisco de las Carreras"; 1543 ms; urls: https://en.wikipedia.org/wiki/Francisco_de_las_Carreras, https://en.wikipedia.org/wiki/Supreme_Court_of_Argentina, https://simple.wikipedia.org/wiki/Supreme_Court_of_Argentina, https://es.wikipedia.org/wiki/Anexo:Presidentes_de_la_Corte_Suprema_de_Justicia_de_la_Naci%C3%B3n_Argentina, https://en-academic.com/dic.nsf/enwiki/1316588
- q056: snippet 4; answer "13 March 2021"; 1455 ms; urls: https://en.wikipedia.org/wiki/Indu_Malhotra, https://www.scribd.com/document/631130919/Judgements-by-Justice-Indu-Malhotra, https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://www.lawyersclubindia.com/news/justice-indu-malhotra-journey-till-retirement-18447.asp, https://www.scobserver.in/journal/j-indu-malhotras-9-most-significant-judgments/
- q057: snippet 2; answer "Liverpool 2 - 1 Leicester"; 1479 ms; urls: https://www.transfermarkt.co.uk/liverpool-fc_leicester-city/index/spielbericht/3838265, https://www.theguardian.com/football/live/2022/dec/30/liverpool-v-leicester-city-premier-league-live-score-updates, https://www.espn.com/soccer/match/_/gameId/637995/leicester-city-liverpool, https://www.espn.com/soccer/report/_/gameId/637995, https://footballan.com/game/liverpool-leicester-2022-12-30/
- q058: page 3; answer "Meenakshi Balakrishnan"; 1474 ms; urls: https://awards.acm.org/lawler/award-recipients, https://www.bitsaa.org/news/18254, https://en.wikipedia.org/wiki/ACM_Eugene_L._Lawler_Award, https://awards.acm.org/about/2018-service-awards, https://www.acm.org/articles/bulletins/2019/april/acm-service-awards-2018
- q059: not found; answer "Carlo Balboni"; 1808 ms; urls: https://www.britannica.com/biography/Dante-Alighieri, https://en.wikipedia.org/wiki/Dante_Alighieri, https://fr.wikipedia.org/wiki/Dante_Alighieri, https://es.wikipedia.org/wiki/Dante_Alighieri, https://it.wikipedia.org/wiki/Dante_Alighieri
- q060: page 1; answer "Josh Souza"; 1471 ms; urls: https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://jacksrealityremakes.miraheze.org/wiki/Big_Brother_1_(American_season), https://tvtropes.org/pmwiki/pmwiki.php/Characters/BigBrother1, https://grokipedia.com/page/Big_Brother_1_(American_season)
- q061: snippet 3; answer "Two."; 1491 ms; urls: https://es.wikipedia.org/wiki/Jos%C3%A9_Figueres_Ferrer, https://en.wikipedia.org/wiki/Henrietta_Boggs, https://academia-lab.com/encyclopedia/jose-figueres-ferrer/, https://www.bhamwiki.com/w/Henrietta_Boggs-MacGuire, https://www.imdb.com/name/nm6693683/bio/
- q062: snippet 1; answer "J.B.S. Haldane"; 1423 ms; urls: https://wellcomecollection.org/works/zdcptznd, https://www.jstor.org/stable/82622, https://en.wikipedia.org/wiki/Darwin_Medal, https://royalsociety.org/medals-and-prizes/darwin-medal/, https://en.wikipedia.org/wiki/Darwin%E2%80%93Wallace_Medal
- q063: not found; answer "3"; 1492 ms; urls: https://en.wikipedia.org/wiki/Charles_P._Snyder_(admiral), https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7, https://www.usnwcarchives.org/repositories/2/resources/212, https://ancestors.familysearch.org/en/M711-M16/adm.-charles-phillip-snyder-1879-1964, https://everything.explained.today/Charles_P._Snyder_(admiral)/
- q064: snippet 1; answer "1986"; 1463 ms; urls: https://gender.stanford.edu/news/remembering-deborah-rhode, https://gender.stanford.edu/people/deborah-l-rhode, https://gender.stanford.edu/about/history, https://gender.stanford.edu/50/notable-moments-timeline, https://spotlight.stanford.edu/feminist/feature/clayman-institute-timeline
- q065: not found; answer "March 1925"; 5233 ms; urls: none
- q066: page 1; answer "New York City"; 1475 ms; urls: https://en.wikipedia.org/wiki/Shirin_Neshat, https://archive.org/details/unveilingshirinn00fran, https://parrishart.org/exhibitions/shirin-neshat/, https://parrishart.org/news/parrish-art-museum-presents-2025-exhibition-shirin-neshat-born-of-fire-april-20-september-1-2025/, https://brooklynrail.org/2025/05/artseen/shirin-neshat-born-of-fire/
- q067: snippet 1; answer "4"; 1484 ms; urls: https://demonssouls.wikidot.com/grass-farming, https://demonssouls.wikidot.com/half-moon-grass, https://www.demonssouls.com/Half_Moon_Grass, https://demonssouls.wiki.fextralife.com/Half_Moon_Grass, https://www.demonssouls.com/Grass_Farming
- q068: not found; answer "February 24th, 1953"; 5391 ms; urls: https://corregimientos.antioquia.gov.co/taraza/, https://en.wikipedia.org/wiki/Taraz%C3%A1, https://www.wikidata.org/wiki/Q2075499, https://es.wikipedia.org/wiki/Taraz%C3%A1, https://www.fotw.info/flags/co-anttz.html
- q069: snippet 1; answer "Gilgit"; 5061 ms; urls: https://en.wikipedia.org/wiki/List_of_lakes_of_Pakistan, https://en.wikipedia.org/wiki/Ansoo_Lake, https://www.collegesidekick.com/study-docs/24333180, https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in, https://testpointpk.com/v2.testpoint.pk/public/mcqs/63897/gashoo-lake-is-located-in
- q070: page 4; answer "Sherrill"; 6006 ms; urls: https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html, https://cen.acs.org/articles/87/i6/Francis-P-Garvan-John-M.html, https://en.wikipedia.org/?title=Francis_P._Garvan_Medal&redirect=no, https://en.wikipedia.org/wiki/Category:Recipients_of_the_Garvan%E2%80%93Olin_Medal, https://commons.wikimedia.org/wiki/Category:Recipients_of_the_Garvan%E2%80%93Olin_Medal
- q071: not found; answer "March 1958."; 1476 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://en.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://vocaberry.com/vocabulary/months-of-the-year-in-english/
- q072: snippet 3; answer "Nelson and Winnie."; 4976 ms; urls: https://fm.miwatch.org/meet-the-unforgettable-twins-from-the-cosby-show.html, https://en.wikipedia.org/wiki/List_of_The_Cosby_Show_characters, https://en.wikipedia.org/wiki/Sondra_Huxtable, https://qa.answers.com/entertainment/Who_was_the_twins_on_the_Cosby_show, https://thecosbyshoww.fandom.com/wiki/Characters
- q073: snippet 1; answer ""Clint Eastwood.""; 2518 ms; urls: https://www.kerrytaylorauctions.com/auction/lot/lot-243---a-rare-vivienne-westwood-dress-clint-eastwood-collection-autumn-winter-1984-85/?lot=34555&sd=1, https://www.ngv.vic.gov.au/explore/collection/work/66840/, https://www.metmuseum.org/art/collection/search/811170, https://magazine.luxus-plus.com/en/vivienne-westwoods-most-memorable-fashion-shows/, https://magazine.luxus-plus.com/en/a-brief-history-of-luxury-vivienne-westwood-queen-of-punk-fashion/
- q074: snippet 5; answer "GigaPOWERS"; 1474 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328, https://www.spa.gov.sa/N2316618
- q075: not found; answer "October 9, 1952"; 5306 ms; urls: none
- q076: page 2; answer "2005"; 5272 ms; urls: https://pubs.geoscienceworld.org/gsl/jgs/article-abstract/162/4/577/94393/Society-Awards-for-2005, https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://pt.wikipedia.org/wiki/Edward_A._Irving, https://en.wikipedia.org/wiki/Wollaston_Medal, https://en.wikipedia.org/wiki/Edward_A._Irving
- q077: snippet 1; answer "1786"; 1496 ms; urls: https://corregimientos.antioquia.gov.co/san-carlos/, https://en.wikipedia.org/wiki/San_Carlos,_Antioquia, https://it.wikipedia.org/wiki/San_Carlos_(Antioquia), https://es.wikipedia.org/wiki/San_Carlos_(Antioquia), https://en-academic.com/dic.nsf/enwiki/1192541
- q078: not found; answer "24 August 1942"; 5037 ms; urls: https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://en.wikipedia.org/wiki/Otto_Georg_Thierack, https://de.wikipedia.org/wiki/Otto_Georg_Thierack, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges
- q079: snippet 1; answer "physics"; 1483 ms; urls: https://www.edgepedia.org/kiyoshi-oka, https://en.wikipedia.org/wiki/Kiyoshi_Oka, https://zenodo.org/records/20415432/files/06%20Reader%20PDF%20-%20Oka%20-%20Collected%20Papers.pdf, http://988.com/detail/scientists/oka_kiyoshi.html, https://grokipedia.com/page/kiyoshi_oka
- q080: snippet 1; answer "2010"; 1475 ms; urls: https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aGUiLCJmZWxsb3dzaGlwIl0=, https://handwiki.org/wiki/Biography:John_B._Goodenough, https://cockrell.utexas.edu/news/englands-royal-society-elects-john-goodenough-to-membership/, https://en.wikipedia.org/wiki/List_of_Fellows_of_the_Royal_Society_elected_in_2010, https://en.wikipedia.org/wiki/John_B._Goodenough
- q081: snippet 3; answer "2022"; 1472 ms; urls: https://univharvard.org/about/history/honorary-degrees/index.html, https://www.harvard.edu/about/history/honorary-degrees/, https://www.sipa.columbia.edu/communities-connections/faculty/rt-hon-dame-jacinda-ardern, https://www.nzherald.co.nz/entertainment/opinion-taylor-swift-and-jacinda-ardern-just-got-theirs-but-do-honorary-degrees-mean-anything/2FCROOXKBTSQX4ATNKRYNN6EZE/, https://indiannewslink.co.nz/harvard-to-honour-ardern-with-honorary-degree/
- q082: not found; answer "#blacklivesmatter"; 1482 ms; urls: https://en.wikipedia.org/wiki/2014, https://simple.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014_in_the_United_States, https://www.timeanddate.com/calendar/?year=2014, https://www.timeanddate.com/calendar/?year=2014&country=1
- q083: not found; answer "5"; 1481 ms; urls: https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0370113, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0374755, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0357764, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0371615, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0384133
- q084: snippet 1; answer "1902"; 1501 ms; urls: https://reference.org/facts/Hod_Stuart/Vl1XbzXc, https://en.wikipedia.org/wiki/Hod_Stuart, https://en.wikipedia.org/wiki/Pittsburgh_Bankers, https://de.wikipedia.org/wiki/Hod_Stuart, https://grokipedia.com/page/hod_stuart
- q085: snippet 1; answer "2001"; 1469 ms; urls: https://www.sourcewatch.org/index.php/Tim_Griffin, https://www.justice.gov/archive/usao/are/news/2006/december/12152006.pdf, https://en.wikipedia.org/wiki/Tim_Griffin, https://arkansasag.gov/meet-tim/, https://www.rnla.org/tg4arkansas
- q086: snippet 2; answer "1816"; 1471 ms; urls: https://www.wikidata.org/wiki/Q1577790, https://en.wikipedia.org/wiki/Motavita, https://es.wikipedia.org/wiki/Motavita, https://reference.org/facts/Motavita/AAk3ge9b, https://elliberal.com.co/municipios/motavita
- q087: snippet 1; answer "20 April 1922"; 1962 ms; urls: https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://everything.explained.today/Chanie_Rosenberg/, https://www.marxists.org/history/etol/writers/rosenberg/biog/gluckstein.html, https://www.counterfire.org/article/chanie-rosenberg-1922-2021/, https://www.marxists.org/history/etol/writers/rosenberg/index.htm
- q088: snippet 4; answer "P. Dhanapal"; 1475 ms; urls: https://assembly.tn.gov.in/archive/14th_2011/overview.html, https://en.wikipedia.org/wiki/List_of_Speakers_of_the_Tamil_Nadu_Legislative_Assembly, https://en.wikipedia.org/wiki/D._Jayakumar, https://indianexpress.com/article/news-archive/web/tamil-nadu-assembly-speaker-resigns/, https://www.newindianexpress.com/states/tamil-nadu/2012/sep/30/tamil-nadu-speaker-resigns-410949.html
- q089: not found; answer "0"; 5987 ms; urls: https://knom.org/search/How%20many%20people%20won%20the%20Arab%20Creativity%20Oscar%20before%20Mishary%20Alafasy, https://academyofcheese.org/search/How+many+people+won+the+Arab+Creativity+Oscar+before+Mishary+Alafasy%3F/, https://en.wikipedia.org/wiki/Mishari_bin_Rashid_Alafasy, https://en.wikipedia.org/wiki/Sharjah_Award_for_Arab_Creativity, https://arabthought.org/en/arabcreativity/index
- q090: snippet 1; answer "Jawaharlal Nehru"; 1521 ms; urls: https://en.wikipedia.org/wiki/Government_Medical_College,_Srinagar, https://en.wikipedia.org/wiki/Jawaharlal_Nehru, https://grokipedia.com/page/Government_Medical_College,_Srinagar, https://everything.explained.today/Government_Medical_College%2C_Srinagar/, https://future-mbbs.com/india/gmc-srinagar/
- q091: page 1; answer "5"; 5399 ms; urls: https://en.wikipedia.org/wiki/Junya_Watanabe, https://www.showstudio.com/contributors/junya_watanabe, https://thefashiondb.com/people/junya-watanabe, https://www.showstudio.com/contributors/junya-watanabe-man, https://www.top-fashion-designers.info/junya-watanabe.html
- q092: snippet 3; answer "En Marche!"; 1505 ms; urls: https://en.wikipedia.org/wiki/Renaissance_(French_political_party), https://en.wikipedia.org/wiki/Emmanuel_Macron, https://modeldiplomat.com/learn/glossary/emmanuel-macron, https://www.politico.eu/article/emmanuel-macron-party-change-name-renaissance/, https://grokipedia.com/page/Renaissance_(French_political_party)
- q093: snippet 1; answer "Pankaj Singh Pundir"; 5298 ms; urls: https://en.bharatpedia.org/wiki/Sher_Singh_Rana, https://en.wikipedia.org/wiki/Sher_Singh_Rana, https://everything.explained.today/Sher_Singh_Rana/, https://grokipedia.com/page/Sher_Singh_Rana, https://www.wikiwand.com/en/Sher_Singh_Rana
- q094: snippet 1; answer "Adelboden"; 4623 ms; urls: https://www.wikidata.org/wiki/Q2163905, https://en.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://de.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://www.wikiwand.com/en/Rolf_Zurbr%C3%BCgg, https://prabook.com/web/rolf.zurbrugg/1928030
- q095: snippet 1; answer "Columbia High School"; 1472 ms; urls: https://www.hamptons20centurymodern.org/richard-meier, https://reference.org/facts/Richard_Meier/X0FBknTw, https://innovatives.blog/richard-meier-architect-high-school, https://prabook.com/web/richard.meier/675104, https://www.scribd.com/document/461799760/Richard-Mierar
- q096: not found; answer "Pathankot"; 1478 ms; urls: https://www.ijtema.net/en/about/ijtema, https://docslib.org/doc/3564831/historical-narrative-of-jamaat-e-islami-hind-volume-1-first, https://jamaateislamihind.org/eng/history-new/, https://en.wikipedia.org/wiki/Jamaat-e-Islami, https://jamaateislamihind.org/eng/our-legacy/
- q097: snippet 1; answer "2014"; 1264 ms; urls: https://en.wikipedia.org/wiki/Peter_Scholze, https://handwiki.org/wiki/Biography:Peter_Scholze, https://www.factsnippet.com/site/facts-about-peter-scholze.html, https://www.geni.com/people/Peter-Scholze/6000000127162090015, https://www.mpim-bonn.mpg.de/node/11554/
- q098: snippet 1; answer "new work"; 761 ms; urls: https://www.mutualart.com/Exhibition/Helmut-Lang/8423EE73FC52CC10, https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://purple.fr/diary/helmut-lang-new-work-exhibition-sperone-westwater-gallery-new-york/, https://www.vogue.com/article/helmut-lang-network-series-exhibition-at-the-journal-gallery, https://www.speronewestwater.com/exhibitions/helmut-lang4
- q099: page 3; answer "University of California, Berkeley"; 575 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors-hall-of-fame/, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html, https://wacohistory.org/items/show/242?tour=11&index=2
- q100: snippet 3; answer "Benjamin Netanyahu"; 928 ms; urls: https://en.wikipedia.org/wiki/Benjamin_Netanyahu, https://theworlddata.com/israel-prime-ministers-statistics/, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://sundayguardianlive.com/world/who-is-benjamin-netanyahu-meet-israels-longest-serving-prime-minister-check-his-age-education-wife-children-family-net-worth-political-legacy-awards-all-you-need-to-know-313960/, https://theisrael.foundation/prime-ministers
