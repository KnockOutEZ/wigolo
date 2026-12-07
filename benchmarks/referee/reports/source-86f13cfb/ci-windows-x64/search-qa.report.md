# Referee run search-qa-2026-12-07T16-23-59-140Z

- Set: search-qa
- Date: 2026-12-07T16:28:57.353Z
- Version: 0.3.5+86f13cf
- Machine: win32 10.0.26100 x64, node v22.23.5, 4 cpus
- Passed: 92/100
- searchqa.found: 58
- searchqa.foundUpperBound: 75
- searchqa.notFound: 25
- searchqa.failed: 0
- searchqa.noResults: 8
- searchqa.engineWarnings: 97
- searchqa.medianMs: 1491
- searchqa.p95Ms: 1972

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
| q001 | pass | 0 | 3178 | not_found |
| q002 | pass | 0 | 2422 | found_page |
| q003 | pass | 0 | 2344 | found_snippet |
| q004 | pass | 0 | 2413 | found_page |
| q005 | pass | 0 | 2378 | found_page |
| q006 | pass | 0 | 2275 | found_snippet |
| q007 | pass | 0 | 2680 | found_snippet |
| q008 | pass | 0 | 2334 | not_found |
| q009 | pass | 0 | 2258 | not_found |
| q010 | pass | 0 | 2552 | found_snippet |
| q011 | pass | 0 | 2516 | found_snippet |
| q012 | FAIL | 1 | 1736 | not_found |
| q013 | pass | 0 | 2289 | found_page |
| q014 | pass | 0 | 2809 | not_found |
| q015 | pass | 0 | 2380 | found_snippet |
| q016 | pass | 0 | 2186 | not_found |
| q017 | pass | 0 | 2265 | found_page |
| q018 | FAIL | 1 | 2277 | not_found |
| q019 | pass | 0 | 2094 | found_page |
| q020 | pass | 0 | 2092 | found_snippet |
| q021 | pass | 0 | 2150 | found_snippet |
| q022 | pass | 0 | 2044 | found_snippet |
| q023 | pass | 0 | 2005 | found_snippet |
| q024 | pass | 0 | 2031 | found_snippet |
| q025 | pass | 0 | 2041 | found_snippet |
| q026 | pass | 0 | 2033 | found_snippet |
| q027 | pass | 0 | 2221 | found_snippet |
| q028 | pass | 0 | 2621 | found_snippet |
| q029 | pass | 0 | 2261 | found_snippet |
| q030 | pass | 0 | 2095 | not_found |
| q031 | pass | 0 | 2251 | found_snippet |
| q032 | pass | 0 | 2085 | found_page |
| q033 | pass | 0 | 2090 | found_page |
| q034 | pass | 0 | 2070 | found_snippet |
| q035 | pass | 0 | 2114 | found_snippet |
| q036 | pass | 0 | 2191 | found_page |
| q037 | pass | 0 | 2791 | found_snippet |
| q038 | pass | 0 | 2806 | found_snippet |
| q039 | pass | 0 | 2807 | found_snippet |
| q040 | pass | 0 | 2794 | found_snippet |
| q041 | pass | 0 | 2770 | found_snippet |
| q042 | pass | 0 | 2715 | found_snippet |
| q043 | FAIL | 1 | 2340 | not_found |
| q044 | pass | 0 | 2762 | found_snippet |
| q045 | pass | 0 | 2801 | found_snippet |
| q046 | pass | 0 | 2766 | found_snippet |
| q047 | pass | 0 | 2180 | found_snippet |
| q048 | pass | 0 | 2703 | found_snippet |
| q049 | pass | 0 | 2716 | not_found |
| q050 | pass | 0 | 2627 | not_found |
| q051 | FAIL | 1 | 5150 | not_found |
| q052 | pass | 0 | 2585 | found_snippet |
| q053 | FAIL | 1 | 2265 | not_found |
| q054 | FAIL | 1 | 2271 | not_found |
| q055 | pass | 0 | 2579 | not_found |
| q056 | pass | 0 | 2671 | found_snippet |
| q057 | pass | 0 | 2701 | found_snippet |
| q058 | pass | 0 | 2652 | found_page |
| q059 | pass | 0 | 3828 | found_page |
| q060 | pass | 0 | 2649 | found_page |
| q061 | pass | 0 | 2653 | found_snippet |
| q062 | pass | 0 | 2630 | found_snippet |
| q063 | pass | 0 | 3535 | not_found |
| q064 | pass | 0 | 2674 | found_snippet |
| q065 | FAIL | 1 | 2289 | not_found |
| q066 | pass | 0 | 2687 | found_page |
| q067 | pass | 0 | 2628 | found_page |
| q068 | pass | 0 | 2649 | not_found |
| q069 | pass | 0 | 2745 | found_snippet |
| q070 | pass | 0 | 2581 | found_page |
| q071 | pass | 0 | 2930 | not_found |
| q072 | pass | 0 | 2739 | not_found |
| q073 | pass | 0 | 3519 | found_snippet |
| q074 | pass | 0 | 2834 | found_snippet |
| q075 | FAIL | 1 | 2363 | not_found |
| q076 | pass | 0 | 2733 | found_snippet |
| q077 | pass | 0 | 2776 | found_snippet |
| q078 | pass | 0 | 2840 | not_found |
| q079 | pass | 0 | 2782 | found_snippet |
| q080 | pass | 0 | 2772 | found_snippet |
| q081 | pass | 0 | 2688 | found_snippet |
| q082 | pass | 0 | 2668 | found_snippet |
| q083 | pass | 0 | 2649 | found_page |
| q084 | pass | 0 | 2694 | found_snippet |
| q085 | pass | 0 | 2692 | found_snippet |
| q086 | pass | 0 | 2640 | found_snippet |
| q087 | pass | 0 | 3063 | found_snippet |
| q088 | pass | 0 | 2752 | found_snippet |
| q089 | pass | 0 | 2637 | not_found |
| q090 | pass | 0 | 2669 | found_snippet |
| q091 | pass | 0 | 2588 | not_found |
| q092 | pass | 0 | 2641 | found_snippet |
| q093 | pass | 0 | 2651 | found_snippet |
| q094 | pass | 0 | 2600 | found_snippet |
| q095 | pass | 0 | 2603 | found_snippet |
| q096 | pass | 0 | 2710 | not_found |
| q097 | pass | 0 | 2717 | found_snippet |
| q098 | pass | 0 | 2621 | found_snippet |
| q099 | pass | 0 | 2599 | found_page |
| q100 | pass | 0 | 3372 | found_snippet |

## Details

- q001: not found; answer "Nine"; 1844 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/news-release/as-artemis-moves-forward-nasa-picks-spacex-to-land-next-americans-on-moon/, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9, https://www.cnn.com/2020/09/22/us/nasa-woman-artemis-moon-scn-trnd, https://www.space.com/artemis-program-NASA-astronauts-to-moon-explained
- q002: page 3; answer "University of Chile"; 1110 ms; urls: https://es.wikipedia.org/wiki/Ana_Figueroa, https://www.encyclopedia.com/humanities/encyclopedias-almanacs-transcripts-and-maps/figueroa-gajardo-ana-1907-1970, https://www.encyclopedia.com/women/encyclopedias-almanacs-transcripts-and-maps/figueroa-ana-1907-1970, https://alchetron.com/Ana-Figuero, https://pt.wikipedia.org/wiki/Ana_Figueroa_Gajardo
- q003: snippet 1; answer "four times"; 1042 ms; urls: https://notablepeopleproject.org/bil_keane, https://www.archbalt.org/bil-keane-creator-of-family-circus-comic-strip-dies-at-age-89/?print=print, https://www.liquisearch.com/bil_keane/awards, https://en-academic.com/dic.nsf/enwiki/442164, https://www.fanstory.com/displaystory.jsp?id=1109569
- q004: page 3; answer "Wolf's Prairie"; 1122 ms; urls: https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB, https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234, https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan, https://grokipedia.com/page/Berrien_Springs,_Michigan, https://www.wikiwand.com/en/articles/Berrien_Springs,_MI
- q005: page 1; answer "John Skelton"; 1125 ms; urls: https://www.findagrave.com/memorial/90917390/edward_william_frank-james, https://www.hmdb.org/m.asp?m=146985, https://eltiempodelaltiplano.com/estado/edward-frank-willis-james-la-historia-del-artista-que-se-enamoro-de-slp/, https://en.wikipedia.org/wiki/Edward_James
- q006: snippet 1; answer "Karachi, Pakistan"; 1040 ms; urls: https://reference.org/facts/Yasir_Naqvi/fCeluNEV, https://fr.wikipedia.org/wiki/Yasir_Naqvi, https://prabook.com/web/yasir.naqvi/1726860, https://www.ask-oracle.com/birth-chart/yasir-naqvi/, https://kids.kiddle.co/Yasir_Naqvi
- q007: snippet 1; answer "20 May 1992"; 1451 ms; urls: https://indiaspaceweek.org/static/document/ASLV-D3-SROSS-C_Mission.pdf, https://indiaspaceweek.org/static/document/ASLV-D4-SROSS-C2_Mission.pdf, https://www.spacelaunchschedule.com/launch/aslv-sross-c/, https://en.wikipedia.org/wiki/Stretched_Rohini_Satellite_Series, https://www.satnow.com/space-mission-details/isro/sross-c
- q008: not found; answer "none"; 1075 ms; urls: https://poidata.io/report/lake/puerto-rico, https://welcome.topuertorico.org/reference/hydro.shtml, https://welcome.topuertorico.org/reference/lakes.shtml, https://en.enciclopediapr.org/content/reservoirs-in-puerto-rico/, https://puertoricolandscapes.com/blogs/my-experiences-in-puerto-rico/29-lakes-of-puerto-rico
- q009: not found; answer "Electronics Engineer"; 993 ms; urls: https://indianexpress.com/article/entertainment/web-series/money-heist-5-berlin-has-a-son-meet-rafael-the-new-cast-member-watch-video-7462952/, https://www.gmanetwork.com/news/lifestyle/hobbiesandactivities/800107/here-the-new-characters-you-ll-meet-in-money-heist-part-5-including-tokyo-s-supposedly-dea/story/, https://www.youtube.com/watch?v=P-EdapS8VX4, https://tvshowpilot.com/fun-posts/money-heist-questions-answered/, https://www.timesmojo.com/does-berlin-die-in-money-heist/
- q010: snippet 2; answer "1898"; 1218 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Venecia, https://en.wikipedia.org/wiki/Venecia,_Antioquia, https://aroundus.com/p/5042386-venecia, https://grokipedia.com/page/venecia_antioquia, https://www.scribd.com/document/944756574/VENICE-ARTICLE
- q011: snippet 3; answer "Brian T. Burgess"; 1244 ms; urls: https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf, https://www.oyez.org/cases/2019/18-8369, https://www.scotusblog.com/cases/lomax-v-ortiz-marquez/, https://en.wikipedia.org/wiki/Lomax_v._Ortiz-Marquez
- q012: not found; answer "A crab and Heracles"; 610 ms; urls: none
- q013: page 2; answer "7"; 1010 ms; urls: https://en.wikipedia.org/wiki/Severance_%28TV_series%29, https://discover.oreateai.com/discover/exactly-how-many-years-burt-goodman-worked-at-lumon-industries, https://severance-tv.fandom.com/wiki/Burt_Goodman, https://www.elle.com/uk/life-and-culture/culture/g64120753/severance-cast-characters/, https://theory-atlas.com/shows/severance/s2/e6/theories/burt-was-inside-lumon-before-severance-existed
- q014: not found; answer "1948"; 1532 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: snippet 2; answer "1270 mm"; 1126 ms; urls: https://www.aliexpress.com/s/wiki-ssr/article/how-many-millimeter-is-the-wheelbase-on-a-honda-cl125_1005007117938842, https://www.aliexpress.com/s/wiki-ssr/article/wheelbase-of-honda-cl125-in-millimeter, https://www.aliexpress.com/s/wiki-ssr/article/what-is-the-wheelbase-of-the-honda-cl125-in-millimeters_33009941904, https://handwiki.org/wiki/Engineering:Honda_CL125, https://www.aliexpress.com/s/wiki-ssr/article/honda-cl125-wheelbase-millimeter
- q016: not found; answer "Edward Teller"; 971 ms; urls: https://www.nobeledge.org/prize/en/1991/peace, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.nobelprize.org/prizes/peace/1991/summary/?mod=article_inline, https://www.burmalibrary.org/sites/burmalibrary.org/files/obl/docsBA/BA1991-V02-N10.pdf, https://www.nobelpeaceprize.org/laureates/1991
- q017: page 3; answer "Charles Frank"; 1028 ms; urls: https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient, https://reference.org/facts/Gregori_Aminoff_Prize/xpQSldS2, https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize, https://commons.wikimedia.org/wiki/Category:Recipients_of_the_Gregori_Aminoff_Prize, https://en.wikipedia.org/wiki/Gregori_Aminoff
- q018: not found; answer "Ovidiu Savin"; 1208 ms; urls: none
- q019: page 2; answer ""Saint-Gral Labyrinth""; 839 ms; urls: https://kiseki.fandom.com/wiki/Sen_no_Kiseki_IV_-The_End_of_Saga-_Original_Soundtrack, https://archive.org/details/the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack-nw10103470_202409, http://falcomcdcatalog.jeremyevans.net/album/304, https://www.amazon.com/Legend-Heroes-Kiseki-Original-Soundtrack/dp/B07KSSSQDT, https://www.amazon.com/Legend-Heroes-Kiseki-Original-Soundtrack/dp/B07KSSGX2B
- q020: snippet 1; answer "1985"; 816 ms; urls: https://www.bbc.co.uk/news/uk-wales-52495668, https://notablepeopleproject.org/teleri_bevan, https://www.linkedin.com/jobs/teleri-bevan-moved-from-deputy-head-of-programs-to-head-of-programs-bbc-wales-year-jobs, https://everything.explained.today/Teleri_Bevan/, https://benchmarks.wiki/benchmarks/simpleqa/tasks/default--test--030530a2-9e10-59b6-a707-edee06870e88
- q021: snippet 1; answer "Norberto Raffo"; 871 ms; urls: https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://www.facebook.com/fb-answers/racing-top-scorer-copa-libertadores-1967/, https://www.facebook.com/fb-answers/racing-copa-libertadores-1967-top-scorer/, https://alchetron.com/1967-Copa-Libertadores, https://www.besoccer.com/Competition/rankings/copa_libertadores/1967/top-scorers
- q022: snippet 1; answer "1954"; 838 ms; urls: https://findingaids.syr.edu/catalog/keane_b, https://en.wikipedia.org/wiki/Channel_Chuckles, https://www.messingermortuary.com/obituaries/Bil-Keane?obId=27125309, https://www.lambiek.net/artists/k/keane_bil.htm, https://www.librarything.com/a/4367/Bil-Keane
- q023: snippet 1; answer "Carl Preser"; 803 ms; urls: https://lyricstranslate.com/en/german-state-anthems-das-hessenlied-lyrics.html, https://lyricstranslate.com/en/das-hessenlied-song-hesse.html, https://www.wikiwand.com/en/Hessenlied, https://everything.explained.today/Hessenlied/, https://anthems.fandom.com/wiki/Hessenlied
- q024: snippet 1; answer "Covid"; 856 ms; urls: https://americandialect.org/wp-content/uploads/2020-Word-of-the-Year-PRESS-RELEASE.pdf, https://americandialect.org/woty/all-of-the-words-of-the-year-1990-to-present/, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://www.michiganpublic.org/arts-culture/2021-01-10/twts-the-american-dialect-societys-so-2020-word-of-the-year
- q025: snippet 1; answer "Damir Dzumhur"; 849 ms; urls: https://www.tennis.com/news/articles/umpire-directly-influenced-the-match-dzumhur-on-acapulco-default, https://www.investing.com/news/general/tennisdzumhur-faces-disciplinary-probe-fined-for-walking-off-court-2448877, https://www.devdiscourse.com/article/sports-games/1498098-tennis-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-040717711.html, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-041250934.html
- q026: snippet 2; answer "78"; 855 ms; urls: https://sabr.org/bioproj/person/dick-drago/, https://nypost.com/2023/11/06/sports/red-sox-world-series-pitcher-dick-drago-dead/, https://www.cleveland.com/sports/2023/11/former-mlb-pitcher-ohio-native-dies-at-78.html, https://dailycaller.com/2023/11/06/boston-red-sox-mlb-legend-dick-drago-dead-78-surgery-complications-baseball/, https://www.mlbtraderumors.com/2023/11/dick-drago-passes-away.html
- q027: snippet 1; answer "Dentist"; 999 ms; urls: https://aaregistry.org/story/james-zwerg-minister-and-activist-born/, https://www.factsnippet.com/site/facts-about-james-zwerg.html, https://albertearljr.com/james-zwerg/, https://everything.explained.today/James_Zwerg/, https://alchetron.com/James-Zwerg
- q028: snippet 1; answer "$250,000"; 1430 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://alchetron.com/Benny-Hinn, https://bijog.com/biography/benny-hinn/page-1, https://www.citimuzik.com/2024/04/benny-hinn-net-worth.html
- q029: snippet 1; answer "March 24, 1998"; 1076 ms; urls: https://wiki2.org/en/Black_Star_Square, https://reference.org/facts/black_star_square/Pq2INJNz, https://en.wikipedia.org/wiki/Black_Star_Square, https://www.facebook.com/100051717494776/posts/-did-you-know-ghanas-independence-square-or-blackstars-square-is-the-largest-cit/1121471692920070/, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 872 ms; urls: https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://www.wikiwand.com/en/Mirza_Hameedullah_Beg, https://www.barelaw.in/mirza-hameedullah-beg-the-influential-tenure/, https://everything.explained.today/Mirza_Hameedullah_Beg/, https://grokipedia.com/page/Mirza_Hameedullah_Beg
- q031: snippet 3; answer "Finn-Dorset"; 999 ms; urls: https://en.wikipedia.org/wiki/Dolly_(sheep), https://sco.wikipedia.org/wiki/Dolly_(sheep), https://www.britannica.com/biography/Which-breed-of-sheep-was-Dolly-genetically-related-to, https://www.wikiwand.com/en/Dolly_(sheep), https://en.wikipedia.org/wiki/Finn_Dorset
- q032: page 2; answer "Ghiyas-ud-din Balban."; 826 ms; urls: https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://www.gktoday.in/question/balban-got-which-title-on-defeating-mongols, https://www.gktoday.in/question/before-ascending-the-throne-balban-was-awarded-the-prestigious-title-of-ulugh-khan-great-khan-f-00615, https://grokipedia.com/page/Ulugh_Khan
- q033: page 4; answer "Julio Corzo"; 882 ms; urls: https://www.scribd.com/document/891233703/Carlos-Menem-Biography-Facts-Britannica, https://www.britannica.com/biography/Carlos-Menem, https://www.wikiwand.com/en/Carlos_Menem, https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://en.wikipedia.org/wiki/Carlos_Menem
- q034: snippet 2; answer "Lahore"; 864 ms; urls: https://en.wikipedia.org/wiki/Portal:Pakistan/Selected_article/34, https://bahriatowncompany.wixsite.com/bahritown/post/bahria-town-private-limited-real-estate-development-company-in-karachi, https://everything.explained.today/Bahria_Town_Group/, https://www.wikiwand.com/en/Bahria_Town, https://everything.explained.today/%5C/Bahria_Town/
- q035: snippet 1; answer "Rajiv Gandhi"; 873 ms; urls: https://www.researchgate.net/publication/355481810_A_Briefly_Description_About_Indira_Gandhi_National_Open_University, https://www.linkedin.com/jobs/who-was-the-chief-guest-at-the-first-convocation-of-indira-gandhi-national-open-university-in-1989-jobs, https://gallery.ignou.ac.in/index.php?/category/15, https://www.casemine.com/search/in/Who%2Bwas%2Bthe%2Bchief%2Bguest%2Bof%2Bthe%2Bfirst%2Bconvocation%2Bof%2BIndira%2BGandhi%2BNational%2BOpen%2BUniversity%2C%2BNew%2BDelhi%2C%2Bheld%2Bin%2B1989, https://www.casemine.com/search/in/who%2Bwas%2Bthe%2Bchief%2Bguest%2Bat%2Bthe%2Bfirst%2Bconvocation%2Bof%2BIndira%2BGandhi%2BNational%2BOpen%2BUniversity%2Bin%2B1989
- q036: page 1; answer "15"; 976 ms; urls: https://en.wikipedia.org/wiki/2019_Indian_Premier_League_Final, https://www.cricbuzz.com/player-match-highlights/22509/1/242/bowling, https://www.cricbuzz.com/cricket-match-highlights/22509/mi-vs-csk-final-indian-premier-league-2019, https://www.cricinfo.com/series/ipl-2019-1165643/chennai-super-kings-vs-mumbai-indians-final-1181768/ball-by-ball-commentary, https://iplt20stats.com/ipl-2019/chennai-super-kings/player/dwayne-bravo
- q037: snippet 1; answer "221"; 1550 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://mapcarta.com/12945700, https://mapy.com/en/?source=osm&id=640976
- q038: snippet 1; answer "1878"; 1557 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3, https://corregimientos.antioquia.gov.co/chigorodo/, https://en.wikipedia.org/wiki/Chigorod%C3%B3, https://elliberal.com.co/municipios/chigorodo, https://fr.wikipedia.org/wiki/Chigorod%C3%B3
- q039: snippet 4; answer "Devon Scout-Hale."; 1547 ms; urls: https://en.wikipedia.org/wiki/Good_News_About_Hell, https://www.usmagazine.com/entertainment/pictures/severance-season-1-recap-what-to-know-about-season-2/, https://screenrant.com/severance-senator-wife-gabby-baby-william-pregnant-innies/, https://severance-tv.fandom.com/wiki/Devon_Scout-Hale, https://www.tvfanatic.com/the-inner-life-of-severances-jen-tullock/
- q040: snippet 2; answer "48"; 1560 ms; urls: https://elvitarot.com/blog/moonology-oracle-card-meanings/, https://www.tarot.nl/en/product/moonology-messages-oracle, https://elvitarot.com/blog/moonology-messages-oracle-card-meanings/, https://www.amazon.com/MoonologyTM-Messages-Oracle-48-Card-Guidebook/dp/1788177681, https://www.amazon.com/Moonology-Oracle-Cards-Yasmin-Boland/dp/1781809968
- q041: snippet 1; answer "1984 to 1986"; 1529 ms; urls: https://everything.explained.today/Valery_Panov/, https://nanna.lib.umanitoba.ca/valery-panov-fonds, https://www.pressreader.com/uk/the-daily-telegraph/20250708/282381225556779, https://www.imdb.com/name/nm0659716/bio/, https://de.wikipedia.org/wiki/Valery_Panov
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 1499 ms; urls: https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://www.discogs.com/release/8834681-Machine-Girl-WLFGRL, https://www.discogs.com/release/8950367-Machine-Girl-Gemini, https://rateyourmusic.com/release/ep/machine-girl/machine-girl-vs-machine-girl/
- q043: not found; answer "219"; 1246 ms; urls: none
- q044: snippet 1; answer "Eagle"; 1542 ms; urls: https://www.scotsconnection.com/clan_crests/agnew.htm, https://scotstee.com/blogs/clan-agnew-tartans-crest-and-the-story-behind, https://www.geni.com/projects/Agnew-Clan/16316, https://tartanshop.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://www.scotclans.com/blogs/clans-a/clan-agnew-crest-coats-of-arms
- q045: snippet 1; answer "1.3"; 1552 ms; urls: https://minecraft.fandom.com/wiki/Java_Edition_Beta_1.3, https://minecraftversionhistory.fandom.com/wiki/Beta_1.3, https://minecraft.wiki/w/Java_Edition_version_history, https://minecraft.wiki/w/Java_Edition_Beta, https://minecraft.fandom.com/wiki/Java_Edition_version_history
- q046: snippet 1; answer "2015"; 1519 ms; urls: https://brickranker.com/rankings/pieces/23714/ant, https://bricker.info/parts/23714, https://rebrickable.com/parts/23714/insect-ant-with-lower-antistud-plain/, https://www.minifig-pictures.be/controler/c_FichePart.php?Part=13656, https://www.bricklink.com/catalogItemPic.asp?P=23714
- q047: snippet 1; answer "Hans Bohn"; 975 ms; urls: https://en.wikipedia.org/wiki/Allegro_(typeface), https://letterlibrary.org/typeface/allegro-llt831-r831/, https://en-academic.com/dic.nsf/enwiki/2051330/, https://prabook.com/web/hans.bohn/2329264, https://alchetron.com/Allegro-%28typeface%29
- q048: snippet 1; answer "1996"; 1508 ms; urls: https://www.facebook.com/fb-answers/thunder-road-dollywood-opening-year/, https://www.baltimoresun.com/1996/05/12/bumpy-but-fun-ride-added-at-dollywood-park-the-jolting-car-chases-of-the-moonshine-era-are-recalled-by-multimillion-dollar-motion-simulator/, https://en.wikipedia.org/wiki/List_of_Dollywood_attractions, https://www.facebook.com/fb-answers/dollywood-thunder-road/, https://www.tiktok.com/@nathansmalls22/video/7672863487634181406
- q049: not found; answer "10 years 3 months"; 1525 ms; urls: https://hawaiitennis.org/what-is-the-duration-of-coco-gauff-s-tennis-career.html, https://tennis-infinity.com/coco-gauff, https://tennispredict.com/coco-gauff/, https://thebiographybytes.com/coco-gauff/, https://factmandu.com/coco-gauff
- q050: not found; answer "Now, my son"; 1498 ms; urls: https://outlast.fandom.com/wiki/The_Passion_of_Father_Martin, https://www.imdb.com/title/tt2984660/characters/nm0032001, https://www.imdb.com/title/tt2984660/quotes/?item=qt4849343, https://outlast.fandom.com/wiki/Martin_Archimbaud, https://steamcommunity.com/sharedfiles/filedetails/?id=2397300568
- q051: not found; answer "Marcelo Viana"; 4188 ms; urls: none
- q052: snippet 1; answer "31 December 1998"; 1491 ms; urls: https://en.wikipedia.org/wiki/Erling_Norvik, https://reference.org/facts/Erling_Norvik/LjWTqMbe, https://nn.wikipedia.org/wiki/Erling_Norvik, https://de.wikipedia.org/wiki/Erling_Norvik, https://alchetron.com/Erling-Norvik
- q053: not found; answer "Kate Stoneman"; 1232 ms; urls: none
- q054: not found; answer "Rajendra Achyut Badwe"; 1226 ms; urls: none
- q055: not found; answer "Francisco de las Carreras"; 1491 ms; urls: https://reference.org/facts/Supreme_Court_of_Argentina/p09LDIo2, https://en.wikipedia.org/wiki/Horacio_Rosatti, https://www.wordplays.com/crossword-solver/first-president-of-the-Supreme-Court-of-Argentina, https://en-academic.com/dic.nsf/enwiki/1316588, https://www.wikiwand.com/en/articles/Argentine_Supreme_Court_of_Justice
- q056: snippet 3; answer "13 March 2021"; 1506 ms; urls: https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://www.drishtijudiciary.com/important-personalities/indu-malhotra, https://theprint.in/judiciary/firm-meticulous-justice-indu-malhotra-retires-after-short-sc-stint-of-less-than-3-years/621376/, https://www.hindustantimes.com/india-news/praise-for-justice-indu-malhotra-days-before-her-retirement-101615401804749.html, https://www.scribd.com/document/631130919/Judgements-by-Justice-Indu-Malhotra
- q057: snippet 2; answer "Liverpool 2 - 1 Leicester"; 1530 ms; urls: https://www.transfermarkt.com/liverpool-fc_leicester-city/index/spielbericht/3838265, https://www.theguardian.com/football/live/2022/dec/30/liverpool-v-leicester-city-premier-league-live-score-updates, https://www.statmuse.com/fc/match/12-30-2022-liv-vs-lei-12185, https://www.espn.com/soccer/match/_/gameId/637995/leicester-city-liverpool, https://www.lfchistory.net/games/5900
- q058: page 3; answer "Meenakshi Balakrishnan"; 1515 ms; urls: https://awards.acm.org/lawler/award-recipients, https://www.bitsaa.org/news/18254, https://en.wikipedia.org/wiki/ACM_Eugene_L._Lawler_Award, https://www.youtube.com/watch?v=05VHKvlt6tU&ntb=1&msockid=ef71d9cef25a11f19b66de737302f5cd, https://awards.acm.org/about/2018-service-awards
- q059: page 1; answer "Carlo Balboni"; 2641 ms; urls: https://www.capitale.gouv.qc.ca/commemorations/monument-dante-alighieri/, https://questoapp.com/quebec/places-to-visit/monument-dante-alighieri, https://questoapp.com/fr/quebec/places-to-visit/monument-dante-alighieri, https://claudeyvonne.blogspot.com/2010/04/le-monument-dante-alighieri.html, https://artpublic.ville.quebec.qc.ca/oeuvres/buste-de-dante-alighieri/
- q060: page 1; answer "Josh Souza"; 1508 ms; urls: https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series), https://jacksrealityremakes.miraheze.org/wiki/Big_Brother_1_(American_season), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://big-brother-fan.fandom.com/wiki/The_Saboteur, https://btv-big-brother.fandom.com/wiki/Big_Brother_1_(US)
- q061: snippet 1; answer "Two."; 1505 ms; urls: https://academia-lab.com/encyclopedia/jose-figueres-ferrer/, https://www.bhamwiki.com/w/Henrietta_Boggs-MacGuire, https://www.alabamapioneers.com/a-lady-from-birmingham-became-a-first-lady-of-costa-rica-and-is-now-living-in-montgomery-alabama-2/, https://qcostarica.com/first-lady-of-the-revolution-the-henrietta-boggs-story/, https://www.thoughtco.com/biography-of-jose-pepe-figueres-2136347
- q062: snippet 1; answer "J.B.S. Haldane"; 1512 ms; urls: https://wellcomecollection.org/works/zdcptznd, https://www.jstor.org/stable/82622, https://en-academic.com/dic.nsf/enwiki/316994, https://www.nndb.com/honors/028/000111692/, https://www.famousfix.com/topic/darwin-medal
- q063: not found; answer "3"; 2374 ms; urls: https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7, https://www.usnwcarchives.org/repositories/2/resources/212, https://ancestors.familysearch.org/en/M711-M16/adm.-charles-phillip-snyder-1879-1964, https://everything.explained.today/Charles_P._Snyder_(admiral)/, https://alchetron.com/Charles-P-Snyder-(admiral)
- q064: snippet 1; answer "1986"; 1534 ms; urls: https://gender.stanford.edu/news/remembering-deborah-rhode, https://gender.stanford.edu/people/deborah-l-rhode, https://gender.stanford.edu/people/adrian-daub/former-directors, https://humanrightsandupl.tripod.com/deborah_rhode.htm, https://historicalsociety.stanford.edu/deborah-rhode
- q065: not found; answer "March 1925"; 1252 ms; urls: none
- q066: page 1; answer "New York City"; 1485 ms; urls: https://parrishart.org/exhibitions/shirin-neshat/, https://archive.org/details/unveilingshirinn00fran, https://parrishart.org/news/parrish-art-museum-presents-2025-exhibition-shirin-neshat-born-of-fire-april-20-september-1-2025/, https://goodman-gallery.com/exhibitions/solo-exhibition-shirin-neshat, https://www.richardsaltoun.com/artists/937-shirin-neshat/bibliography/
- q067: page 1; answer "4"; 1506 ms; urls: https://demonssouls.wikidot.com/grass-farming, https://www.demonssouls.com/Grass_Farming, https://demonssouls.wiki.fextralife.com/Half_Moon_Grass, https://www.demonssouls.com/Half_Moon_Grass, https://demonssouls.wikidot.com/half-moon-grass
- q068: not found; answer "February 24th, 1953"; 1519 ms; urls: https://corregimientos.antioquia.gov.co/taraza/, https://vexillology.miraheze.org/wiki/Municipality_of_Taraz%C3%A1, https://www.fotw.info/flags/co-anttz.html, https://en.wikipedia.org/wiki/Taraz%C3%A1, https://mapy.com/en/?source=osm&id=13197658
- q069: snippet 1; answer "Gilgit"; 1591 ms; urls: https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in-, https://www.collegesidekick.com/study-docs/24333180, https://mcqsplanet.com/2024/01/30/gashoo-lake-is-located-in___/, https://testpointpk.com/v2.testpoint.pk/public/mcqs/63897/gashoo-lake-is-located-in, https://bamwor.com/en/countries/pakistan/cities/gasho-goze
- q070: page 3; answer "Sherrill"; 1465 ms; urls: https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html, https://cen.acs.org/articles/96/i2/Francis-P-Garvan-John-M.html, https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal, https://cen.acs.org/articles/95/i1/Francis-P-Garvan-John-M.html
- q071: not found; answer "March 1958."; 1516 ms; urls: https://www.discogs.com/artist/255753-George-Avakian, https://www.jazztimes.com/features/tributes-and-obituaries/george-avakian-dies/?v=a672068055fa, https://jazzblues.eu/2017/11/23/george-avakian-dies-at-98-video-interview/, https://www.nytimes.com/2017/11/22/obituaries/george-avakian-dead-record-producer-and-talent-scout.html, https://grokipedia.com/page/George_Avakian
- q072: not found; answer "Nelson and Winnie."; 1527 ms; urls: https://fm.miwatch.org/meet-the-unforgettable-twins-from-the-cosby-show.html, https://qa.answers.com/entertainment/Who_was_the_twins_on_the_Cosby_show, https://www.borderlandbound.com/00222661-the-identical-duo/, https://thecosbyshoww.fandom.com/wiki/Characters, https://thecosbyshoww.fandom.com/wiki/Slumber_Party
- q073: snippet 1; answer ""Clint Eastwood.""; 2378 ms; urls: https://www.kerrytaylorauctions.com/auction/lot/lot-243---a-rare-vivienne-westwood-dress-clint-eastwood-collection-autumn-winter-1984-85/?lot=34555&sd=1, https://pynck.com/2021/07/how-did-designer-vivienne-westwood-become-cult.html, https://en.wikipedia.org/wiki/Vivienne_Westwood, https://www.viviennewestwood.com/westwood-world/the-story-so-far/, https://www.bloomsburyfashioncentral.com/products/whats-in-fashion-photography-archive/designers-in-focus/vivienne-westwood
- q074: snippet 5; answer "GigaPOWERS"; 1625 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://oilandgasnewsonline.com/Article/33779/GigaPowers_delves_deep_into_reservoirs
- q075: not found; answer "October 9, 1952"; 1252 ms; urls: none
- q076: snippet 4; answer "2005"; 1507 ms; urls: https://pubs.geoscienceworld.org/gsl/jgs/article-abstract/162/4/577/94393/Society-Awards-for-2005, https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://pt.wikipedia.org/wiki/Edward_A._Irving, https://kids.kiddle.co/Edward_A._Irving, https://www.scribd.com/document/430569775/IRVING
- q077: snippet 1; answer "1786"; 1578 ms; urls: https://corregimientos.antioquia.gov.co/san-carlos/, https://www.emis.com/php/company-profile/CO/Municipality_of_San_Carlos_-_Antioquia_en_3046299.html, https://en-academic.com/dic.nsf/enwiki/1192541, https://es.scribd.com/document/554313811/San-Carlos, https://infolocal.comfenalcoantioquia.com/index.php/san-carlos
- q078: not found; answer "24 August 1942"; 1588 ms; urls: https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://grokipedia.com/page/Otto_Georg_Thierack, https://en-academic.com/dic.nsf/enwiki/1983630
- q079: snippet 1; answer "physics"; 1562 ms; urls: http://988.com/detail/scientists/oka_kiyoshi.html, https://grokipedia.com/page/kiyoshi_oka, https://www.nara-wu.ac.jp/aic/gdb/nwugdb/oka/shoukai/bio_eng.html, http://www.j4.com/scientists/oka_kiyoshi.php, https://celese.jp/wp-content/uploads/2021/03/CELESE-CS2-Japanese-scientist-10-worksheet.pdf
- q080: snippet 1; answer "2010"; 1578 ms; urls: https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aGUiLCJmZWxsb3dzaGlwIl0=, https://cockrell.utexas.edu/news/englands-royal-society-elects-john-goodenough-to-membership/, https://www.electrochem.org/press/passing-of-john-b-goodenough, https://www.ise-online.org/obituary-john-b-goodenough/, https://historydata.com/person/john-b-goodenough
- q081: snippet 2; answer "2022"; 1514 ms; urls: https://www.harvard.edu/about/history/honorary-degrees/, https://www.sipa.columbia.edu/communities-connections/faculty/rt-hon-dame-jacinda-ardern, https://www.mindfood.com/article/jacinda-ardern-taking-up-new-role-at-harvard-university/, https://www.harvardmagazine.com/2022/05/harvard-commencement-honorands-2022, https://indiannewslink.co.nz/harvard-to-honour-ardern-with-honorary-degree/
- q082: snippet 1; answer "#blacklivesmatter"; 1522 ms; urls: https://americandialect.org/2014-word-of-the-year-is-blacklivesmatter/, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://americandialect.org/woty/all-of-the-words-of-the-year-1990-to-present/, https://www.essence.com/news/blacklivesmatter-2014-word-year-american-dialect-society/, https://time.com/3662593/2014-word-of-year-blacklivesmatter/
- q083: page 4; answer "5"; 1492 ms; urls: https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0357764, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0370113, https://www.metopera.org/about/press-releases/the-mets-new-production-of-wagners--tristan-und-isolde-premieres-march-9/, https://en.wikipedia.org/wiki/Metropolitan_Opera, https://feastofmusic.com/tristan-und-isolde-at-the-metropolitan-opera/
- q084: snippet 1; answer "1902"; 1516 ms; urls: https://en.wikipedia.org/wiki/Hod_Stuart, https://reference.org/facts/Hod_Stuart/Vl1XbzXc, https://newmindspace.blogspot.com/2011/11/playing-career-of-hod-stuart.html, https://alchetron.com/Hod-Stuart, https://everything.explained.today/Hod_Stuart/
- q085: snippet 1; answer "2001"; 1527 ms; urls: https://www.sourcewatch.org/index.php/Tim_Griffin, https://www.justice.gov/archive/usao/are/news/2006/december/12152006.pdf, https://arkansasag.gov/meet-tim/, https://timgriffinforcongress.com/tim, https://www.wsj.com/public/resources/documents/DOJ_tgriffin2.pdf?msockid=26b758b19dd46e343dab40999ce26f9c
- q086: snippet 3; answer "1816"; 1482 ms; urls: https://www.wikidata.org/wiki/Q1577790, https://reference.org/facts/Motavita/AAk3ge9b, https://elliberal.com.co/municipios/motavita, https://situr.boyaca.gov.co/centro/municipio-de-motavita/, https://www.aptologia.com/historia-de/motavita
- q087: snippet 1; answer "20 April 1922"; 1972 ms; urls: https://wiki2.org/en/Chanie_Rosenberg, https://everything.explained.today/Chanie_Rosenberg/, https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://www.marxists.org/history/etol/writers/rosenberg/biog/gluckstein.html, https://www.counterfire.org/article/chanie-rosenberg-1922-2021/
- q088: snippet 4; answer "P. Dhanapal"; 1567 ms; urls: https://en.wikipedia.org/wiki/D._Jayakumar, https://timesofindia.indiatimes.com/aiadmk-mla-d-jayakumar-was-today-elected-as-speaker-of-the-tamil-nadu-assembly-k-dhanapal-was-elected-deputy-speaker-both-were-elected-unopposed-due-to-the-aiadmks-sheer-strength-in-the-234-strong-house-/articleshow/8600985.cms, https://www.newindianexpress.com/states/tamil-nadu/2012/oct/29/jayaraman-elected-tn-assembly-deputy-speaker-419935.html, https://www.ndtv.com/south/tamil-nadu-assembly-speaker-resigns-500540, https://indianexpress.com/article/news-archive/web/tamil-nadu-assembly-speaker-resigns/
- q089: not found; answer "0"; 1490 ms; urls: https://academyofcheese.org/search/How+many+people+won+the+Arab+Creativity+Oscar+before+Mishary+Alafasy%3F/, https://knom.org/search/How%20many%20people%20won%20the%20Arab%20Creativity%20Oscar%20before%20Mishary%20Alafasy, https://en.wikipedia.org/wiki/Mishari_bin_Rashid_Alafasy, https://arabthought.org/en/arab-award-platform/award?id=144&urlTitle=arab-creativity-award, https://www.wordplays.com/crossword-solver/How-many-people-won-the-Arab-Creativity-Oscar-before-Mishary-Alafasy%3F
- q090: snippet 1; answer "Jawaharlal Nehru"; 1530 ms; urls: https://grokipedia.com/page/Government_Medical_College,_Srinagar, https://everything.explained.today/Government_Medical_College%2C_Srinagar/, https://www.instagram.com/popular/government-medical-college-srinagar-history-foundation-stone-laid-by-jawaharlal-nehru-13-june-1957/, https://future-mbbs.com/india/gmc-srinagar/, https://scientiaeducare.com/government-medical-college-srinagar/
- q091: not found; answer "5"; 1469 ms; urls: https://www.showstudio.com/contributors/junya_watanabe, https://www.showstudio.com/contributors/junya-watanabe-man, https://thefashiondb.com/people/junya-watanabe, https://www.top-fashion-designers.info/junya-watanabe.html, https://www.fmdb.com/brands/junya-watanabe/
- q092: snippet 1; answer "En Marche!"; 1472 ms; urls: https://www.thefamouspeople.com/profiles/emmanuel-macron-32523.php, https://grokipedia.com/page/Renaissance_(French_political_party), https://modeldiplomat.com/learn/glossary/emmanuel-macron, https://www.politico.eu/article/emmanuel-macron-party-change-name-renaissance/, https://everything.explained.today/La_Republique_En_Marche!/
- q093: snippet 1; answer "Pankaj Singh Pundir"; 1534 ms; urls: https://en.bharatpedia.org/wiki/Sher_Singh_Rana, https://en.wikipedia.org/wiki/Sher_Singh_Rana, https://www.famousfix.com/topic/sher-singh-rana, https://everything.explained.today/Sher_Singh_Rana/, https://www.wikiwand.com/en/Sher_Singh_Rana
- q094: snippet 1; answer "Adelboden"; 1496 ms; urls: https://de.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://www.wikidata.org/wiki/Q2163905, https://en.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://prabook.com/web/rolf.zurbrugg/1928030, https://www.wikiwand.com/en/Rolf_Zurbr%C3%BCgg
- q095: snippet 1; answer "Columbia High School"; 1490 ms; urls: https://en.wikipedia.org/wiki/Richard_Meier, https://www.hamptons20centurymodern.org/richard-meier, https://innovatives.blog/richard-meier-architect-high-school, https://grokipedia.com/page/Richard_Meier, https://www.factsnippet.com/site/facts-about-richard-meier.html
- q096: not found; answer "Pathankot"; 1509 ms; urls: https://docslib.org/doc/3564831/historical-narrative-of-jamaat-e-islami-hind-volume-1-first, https://archive.org/download/proceeding-of-jamaat-e-islami-vol-4/Proceeding%20of%20Jamaat%20e%20Islami%20-%20Vol%204.pdf, https://jamaateislamihind.org/eng/history-new/, https://jamaateislamihind.org/eng/history-timeline/, https://books.google.com/books/about/Proceeding_of_Jamaat_e_Islami.html?id=5RyErgEACAAJ
- q097: snippet 2; answer "2014"; 1569 ms; urls: https://handwiki.org/wiki/Biography:Peter_Scholze, https://www.geni.com/people/Peter-Scholze/6000000127162090015, https://www.factsnippet.com/site/facts-about-peter-scholze.html, https://www.mpim-bonn.mpg.de/de/node/11554, https://www.mpim-bonn.mpg.de/node/11554/
- q098: snippet 1; answer "new work"; 1468 ms; urls: https://www.mutualart.com/Exhibition/Helmut-Lang/8423EE73FC52CC10, https://purple.fr/diary/helmut-lang-new-work-exhibition-sperone-westwater-gallery-new-york/, https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://www.speronewestwater.com/exhibitions/helmut-lang4, https://archivecoulture.com/designers/helmut-lang
- q099: page 2; answer "University of California, Berkeley"; 1478 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html, https://en.wikipedia.org/wiki/Allene_Jeanes, https://handwiki.org/wiki/Biography:Allene_Jeanes
- q100: snippet 1; answer "Benjamin Netanyahu"; 2274 ms; urls: https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://reference.org/facts/list_of_prime_ministers_of_israel/vKseoHpV, https://israelpedia.org/article/prime-ministers-of-israel, https://theisrael.foundation/prime-ministers, https://www.jpost.com/israel-news/diplomatic-affairs-assessing-mr-longevity-596123
