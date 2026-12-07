# Referee run search-qa-2026-12-07T17-46-36-264Z

- Set: search-qa
- Date: 2026-12-07T17:52:20.148Z
- Version: 0.3.5+cebcb7a
- Machine: linux 7.0.0-1020-azure x64, node v22.23.5, 4 cpus
- Passed: 91/100
- searchqa.found: 56
- searchqa.foundUpperBound: 76
- searchqa.notFound: 24
- searchqa.failed: 0
- searchqa.noResults: 9
- searchqa.engineWarnings: 97
- searchqa.medianMs: 1646
- searchqa.p95Ms: 2564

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
| q001 | pass | 0 | 3466 | not_found |
| q002 | pass | 0 | 2400 | found_page |
| q003 | pass | 0 | 2517 | found_snippet |
| q004 | pass | 0 | 2526 | found_page |
| q005 | pass | 0 | 2454 | found_page |
| q006 | pass | 0 | 2691 | found_snippet |
| q007 | pass | 0 | 2807 | found_snippet |
| q008 | pass | 0 | 2563 | found_page |
| q009 | pass | 0 | 2474 | not_found |
| q010 | pass | 0 | 2527 | found_snippet |
| q011 | pass | 0 | 3086 | found_snippet |
| q012 | FAIL | 1 | 2003 | not_found |
| q013 | pass | 0 | 2540 | found_page |
| q014 | pass | 0 | 10637 | not_found |
| q015 | pass | 0 | 2990 | found_snippet |
| q016 | pass | 0 | 2385 | not_found |
| q017 | pass | 0 | 2440 | found_page |
| q018 | FAIL | 1 | 3109 | not_found |
| q019 | pass | 0 | 2458 | found_page |
| q020 | pass | 0 | 2737 | found_snippet |
| q021 | pass | 0 | 2563 | found_snippet |
| q022 | pass | 0 | 2549 | found_snippet |
| q023 | pass | 0 | 2426 | found_snippet |
| q024 | pass | 0 | 2607 | found_snippet |
| q025 | pass | 0 | 2599 | found_snippet |
| q026 | pass | 0 | 2414 | found_snippet |
| q027 | pass | 0 | 2642 | found_snippet |
| q028 | pass | 0 | 2825 | found_snippet |
| q029 | pass | 0 | 2596 | found_snippet |
| q030 | pass | 0 | 2478 | not_found |
| q031 | pass | 0 | 2541 | found_snippet |
| q032 | pass | 0 | 2666 | found_page |
| q033 | pass | 0 | 2455 | found_page |
| q034 | pass | 0 | 2472 | found_snippet |
| q035 | pass | 0 | 2637 | found_snippet |
| q036 | pass | 0 | 2471 | found_page |
| q037 | pass | 0 | 3398 | found_snippet |
| q038 | pass | 0 | 2464 | found_snippet |
| q039 | FAIL | 1 | 1901 | not_found |
| q040 | pass | 0 | 2426 | found_snippet |
| q041 | pass | 0 | 2542 | found_snippet |
| q042 | pass | 0 | 2309 | found_snippet |
| q043 | FAIL | 1 | 2545 | not_found |
| q044 | pass | 0 | 3104 | found_snippet |
| q045 | pass | 0 | 3097 | not_found |
| q046 | pass | 0 | 3073 | found_snippet |
| q047 | pass | 0 | 2653 | found_snippet |
| q048 | pass | 0 | 3143 | found_snippet |
| q049 | pass | 0 | 3111 | not_found |
| q050 | pass | 0 | 3108 | not_found |
| q051 | pass | 0 | 4175 | found_page |
| q052 | pass | 0 | 3081 | found_snippet |
| q053 | FAIL | 1 | 2558 | not_found |
| q054 | FAIL | 1 | 2510 | not_found |
| q055 | pass | 0 | 3062 | found_page |
| q056 | pass | 0 | 3124 | found_snippet |
| q057 | pass | 0 | 3103 | found_snippet |
| q058 | pass | 0 | 3105 | found_page |
| q059 | pass | 0 | 3986 | found_page |
| q060 | pass | 0 | 3129 | found_page |
| q061 | pass | 0 | 3095 | found_snippet |
| q062 | pass | 0 | 3114 | found_snippet |
| q063 | pass | 0 | 3107 | not_found |
| q064 | pass | 0 | 3082 | found_snippet |
| q065 | FAIL | 1 | 2618 | not_found |
| q066 | pass | 0 | 3144 | found_page |
| q067 | pass | 0 | 3107 | found_page |
| q068 | pass | 0 | 3119 | not_found |
| q069 | pass | 0 | 3076 | found_snippet |
| q070 | pass | 0 | 3137 | found_page |
| q071 | pass | 0 | 3111 | not_found |
| q072 | pass | 0 | 3143 | found_page |
| q073 | pass | 0 | 3988 | found_snippet |
| q074 | pass | 0 | 4617 | found_snippet |
| q075 | FAIL | 1 | 2540 | not_found |
| q076 | pass | 0 | 3131 | found_snippet |
| q077 | pass | 0 | 3111 | found_snippet |
| q078 | pass | 0 | 3760 | not_found |
| q079 | pass | 0 | 3074 | found_snippet |
| q080 | pass | 0 | 3077 | found_snippet |
| q081 | pass | 0 | 3109 | found_snippet |
| q082 | pass | 0 | 3312 | found_snippet |
| q083 | pass | 0 | 3120 | not_found |
| q084 | pass | 0 | 3139 | found_snippet |
| q085 | pass | 0 | 3092 | found_snippet |
| q086 | pass | 0 | 3093 | found_snippet |
| q087 | pass | 0 | 4535 | found_snippet |
| q088 | pass | 0 | 3104 | found_snippet |
| q089 | pass | 0 | 3099 | not_found |
| q090 | pass | 0 | 3116 | found_snippet |
| q091 | pass | 0 | 3129 | not_found |
| q092 | pass | 0 | 3086 | found_snippet |
| q093 | pass | 0 | 3285 | found_snippet |
| q094 | pass | 0 | 3121 | found_snippet |
| q095 | pass | 0 | 3028 | found_snippet |
| q096 | FAIL | 1 | 2481 | not_found |
| q097 | pass | 0 | 3121 | found_snippet |
| q098 | pass | 0 | 4364 | found_snippet |
| q099 | pass | 0 | 3033 | found_page |
| q100 | pass | 0 | 3980 | found_snippet |

## Details

- q001: not found; answer "Nine"; 1986 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9, https://www.cnn.com/2020/09/22/us/nasa-woman-artemis-moon-scn-trnd
- q002: page 3; answer "University of Chile"; 941 ms; urls: https://es.wikipedia.org/wiki/Ana_Figueroa, https://www.encyclopedia.com/humanities/encyclopedias-almanacs-transcripts-and-maps/figueroa-gajardo-ana-1907-1970, https://www.encyclopedia.com/women/encyclopedias-almanacs-transcripts-and-maps/figueroa-ana-1907-1970, https://alchetron.com/Ana-Figuero, https://pt.wikipedia.org/wiki/Ana_Figueroa_Gajardo
- q003: snippet 1; answer "four times"; 1071 ms; urls: https://notablepeopleproject.org/bil_keane, https://www.archbalt.org/bil-keane-creator-of-family-circus-comic-strip-dies-at-age-89/?print=print, https://www.wikiwand.com/en/Bil_Keane, https://www.liquisearch.com/bil_keane/awards, https://en-academic.com/dic.nsf/enwiki/442164
- q004: page 3; answer "Wolf's Prairie"; 1050 ms; urls: https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB, https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234, https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan, https://www.wikiwand.com/en/articles/Berrien_Springs,_MI, https://grokipedia.com/page/Berrien_Springs,_Michigan
- q005: page 1; answer "John Skelton"; 1015 ms; urls: https://www.findagrave.com/memorial/90917390/edward_william_frank-james, https://www.hmdb.org/m.asp?m=146985, https://eltiempodelaltiplano.com/estado/edward-frank-willis-james-la-historia-del-artista-que-se-enamoro-de-slp/, https://www.culturamas.es/2017/07/23/edward-james-el-ahijado-de-eduardo-vii/, https://de.wikipedia.org/wiki/Edward_James
- q006: snippet 1; answer "Karachi, Pakistan"; 1211 ms; urls: https://reference.org/facts/Yasir_Naqvi/fCeluNEV, https://fr.wikipedia.org/wiki/Yasir_Naqvi, https://en.wikipedia.org/wiki/Yasir_Naqvi, https://www.bornglorious.com/person/?pi=8049806, https://kids.kiddle.co/Yasir_Naqvi
- q007: snippet 1; answer "20 May 1992"; 1401 ms; urls: https://indiaspaceweek.org/static/document/ASLV-D3-SROSS-C_Mission.pdf, https://www.satnow.com/space-mission-details/isro/sross-c, https://spacelaunchlive.com/launches/aslv-sross-c/, https://www.isro.gov.in/SROSS_C.html?timeline=timeline, https://orbitcodex.com/operations/sross-c-aslv
- q008: page 4; answer "none"; 1062 ms; urls: https://poidata.io/report/lake/puerto-rico, https://welcome.topuertorico.org/reference/hydro.shtml, https://en.wikipedia.org/wiki/List_of_lakes_of_Puerto_Rico, https://en.wikipedia.org/wiki/Geography_of_Puerto_Rico, https://puertoricolandscapes.com/blogs/my-experiences-in-puerto-rico/29-lakes-of-puerto-rico
- q009: not found; answer "Electronics Engineer"; 1044 ms; urls: https://indianexpress.com/article/entertainment/web-series/money-heist-5-berlin-has-a-son-meet-rafael-the-new-cast-member-watch-video-7462952/, https://www.gmanetwork.com/news/lifestyle/hobbiesandactivities/800107/here-the-new-characters-you-ll-meet-in-money-heist-part-5-including-tokyo-s-supposedly-dea/story/, https://www.youtube.com/watch?v=P-EdapS8VX4, https://tvshowpilot.com/fun-posts/money-heist-questions-answered/, https://www.cheatsheet.com/news/money-heist-fans-surprised-to-learn-berlin-has-a-son.html/
- q010: snippet 3; answer "1898"; 1085 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Venecia, https://fr.wikipedia.org/wiki/Venecia_(Antioquia), https://aroundus.com/p/5042386-venecia, https://grokipedia.com/page/venecia_antioquia, https://www.scribd.com/document/944756574/VENICE-ARTICLE
- q011: snippet 4; answer "Brian T. Burgess"; 1621 ms; urls: https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf, https://www.law.cornell.edu/supremecourt/text/18-8369, https://www.oyez.org/cases/2019/18-8369, https://caselaw.findlaw.com/court/us-supreme-court/18-8369.html
- q012: not found; answer "A crab and Heracles"; 726 ms; urls: none
- q013: page 2; answer "7"; 1094 ms; urls: https://en.wikipedia.org/wiki/Severance_%28TV_series%29, https://discover.oreateai.com/discover/exactly-how-many-years-burt-goodman-worked-at-lumon-industries, https://severance-tv.fandom.com/wiki/Burt_Goodman, https://blackstarnews.com/severance-season-2-ending-explained/, https://www.elle.com/uk/life-and-culture/culture/g64120753/severance-cast-characters/
- q014: not found; answer "1948"; 3996 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: snippet 1; answer "1270 mm"; 1559 ms; urls: https://www.aliexpress.com/s/wiki-ssr/article/wheelbase-of-honda-cl125-in-millimeter, https://www.aliexpress.com/s/wiki-ssr/article/how-many-millimeter-is-the-wheelbase-on-a-honda-cl125_1005007117938842, https://www.aliexpress.com/s/wiki-ssr/article/what-is-the-wheelbase-of-the-honda-cl125-in-millimeters_33009941904, https://en.wikipedia.org/wiki/Honda_CL125, https://handwiki.org/wiki/Engineering:Honda_CL125
- q016: not found; answer "Edward Teller"; 958 ms; urls: https://www.nobeledge.org/prize/en/1991/peace, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.nobelprize.org/prizes/peace/1991/summary/?mod=article_inline, https://www.nobelpeacecenter.org/en/news/the-silence-of-aung-san-suu-kyi, http://www.nobelprizes.com/nobel/peace/1991a.html
- q017: page 2; answer "Charles Frank"; 1008 ms; urls: https://reference.org/facts/Gregori_Aminoff_Prize/xpQSldS2, https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize, https://www.scientificlib.com/en/Physics/Info/GregoriAminoffPrize.html, https://www.wikiwand.com/en/Gregori_Aminoff_Prize, https://fr-academic.com/dic.nsf/frwiki/1371419
- q018: not found; answer "Ovidiu Savin"; 1861 ms; urls: none
- q019: page 2; answer ""Saint-Gral Labyrinth""; 1034 ms; urls: https://kiseki.fandom.com/wiki/Sen_no_Kiseki_IV_-The_End_of_Saga-_Original_Soundtrack, http://falcomcdcatalog.jeremyevans.net/album/304, https://www.discogs.com/sell/release/28340392, https://archive.org/details/the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack-nw10103470_202409, https://www.amazon.com/Legend-Heroes-Kiseki-Original-Soundtrack/dp/B07KSSSQDT
- q020: snippet 1; answer "1985"; 1310 ms; urls: https://www.bbc.co.uk/news/uk-wales-52495668, https://www.bbc.co.uk/cymrufyw/54992271, https://notablepeopleproject.org/teleri_bevan, https://www.linkedin.com/jobs/teleri-bevan-moved-from-deputy-head-of-programs-to-head-of-programs-bbc-wales-year-jobs, https://everything.explained.today/Teleri_Bevan/
- q021: snippet 1; answer "Norberto Raffo"; 1156 ms; urls: https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://www.facebook.com/fb-answers/racing-top-scorer-copa-libertadores-1967/, https://www.facebook.com/fb-answers/racing-copa-libertadores-1967-top-scorer/, https://alchetron.com/1967-Copa-Libertadores, https://www.besoccer.com/Competition/rankings/copa_libertadores/1967/top-scorers
- q022: snippet 1; answer "1954"; 1113 ms; urls: https://findingaids.syr.edu/catalog/keane_b, https://en.wikipedia.org/wiki/Channel_Chuckles, https://pabook.libraries.psu.edu/literary-cultural-heritage-map-pa/bios/keane__bil, https://www.messingermortuary.com/obituaries/Bil-Keane?obId=27125309, https://www.lambiek.net/artists/k/keane_bil.htm
- q023: snippet 1; answer "Carl Preser"; 1017 ms; urls: https://lyricstranslate.com/en/das-hessenlied-song-hesse.html, https://lyricstranslate.com/en/german-state-anthems-das-hessenlied-lyrics.html, https://www.wikiwand.com/en/Hessenlied, https://anthems.fandom.com/wiki/Hessenlied, https://en-academic.com/dic.nsf/enwiki/2891876
- q024: snippet 1; answer "Covid"; 1116 ms; urls: https://americandialect.org/2020-word-of-the-year-is-covid/, https://americandialect.org/wp-content/uploads/2020-Word-of-the-Year-PRESS-RELEASE.pdf, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://www.michiganpublic.org/arts-culture/2021-01-10/twts-the-american-dialect-societys-so-2020-word-of-the-year
- q025: snippet 1; answer "Damir Dzumhur"; 1197 ms; urls: https://www.tennis.com/news/articles/umpire-directly-influenced-the-match-dzumhur-on-acapulco-default, https://sandiegolocaldirectory.org/sports/damir-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court/, https://www.devdiscourse.com/article/sports-games/1498098-tennis-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-040717711.html, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-041250934.html
- q026: snippet 2; answer "78"; 983 ms; urls: https://sabr.org/bioproj/person/dick-drago/, https://nypost.com/2023/11/06/sports/red-sox-world-series-pitcher-dick-drago-dead/, https://www.newsbreak.com/boston-500265/3217981015302-dick-drago-staple-of-red-sox-pitching-staff-in-1970s-dies-at-78, https://dailycaller.com/2023/11/06/boston-red-sox-mlb-legend-dick-drago-dead-78-surgery-complications-baseball/, https://www.mlbtraderumors.com/2023/11/dick-drago-passes-away.html
- q027: snippet 1; answer "Dentist"; 1205 ms; urls: https://aaregistry.org/story/james-zwerg-minister-and-activist-born/, https://www.factsnippet.com/site/facts-about-james-zwerg.html, https://tangietwoods.blog/2024/01/16/james-zwerg-civil-rights-activist/, https://albertearljr.com/james-zwerg/, https://everything.explained.today/James_Zwerg/
- q028: snippet 1; answer "$250,000"; 1397 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://alchetron.com/Benny-Hinn, https://thefamousinfo.com/benny-hinn/, https://networthpost.com/benny-hinn-net-worth/
- q029: snippet 1; answer "March 24, 1998"; 1177 ms; urls: https://reference.org/facts/black_star_square/Pq2INJNz, https://en.wikipedia.org/wiki/Black_Star_Square, https://www.facebook.com/100051717494776/posts/-did-you-know-ghanas-independence-square-or-blackstars-square-is-the-largest-cit/1121471692920070/, https://everything.explained.today/Black_Star_Square/, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 1031 ms; urls: https://en.bharatpedia.org/wiki/Mirza_Hameedullah_Beg, https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://www.barelaw.in/mirza-hameedullah-beg-the-influential-tenure/, https://www.wikiwand.com/en/Mirza_Hameedullah_Beg, https://www.lawgratis.com/blog-detail/meet-justice-m-hameedullah-beg-and-his-notable-judicial-decisions
- q031: snippet 2; answer "Finn-Dorset"; 1081 ms; urls: https://en.wikipedia.org/wiki/Dolly_(sheep), https://www.britannica.com/biography/Which-breed-of-sheep-was-Dolly-genetically-related-to, https://www.wikiwand.com/en/Dolly_(sheep), https://en.wikipedia.org/wiki/Finn_Dorset, https://www.britannica.com/topic/Dolly-cloned-sheep
- q032: page 2; answer "Ghiyas-ud-din Balban."; 1226 ms; urls: https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://prepp.in/news/e-492-ghiyas-ud-din-balban-1266-1287-ad-important-ruler-of-the-mamluk-dynasty-medieval-india-history-notes, https://testbook.com/question-answer/for-the-first-time-in-the-history-of-the-sul--6290ab70826aeb31265ba5a0, https://grokipedia.com/page/Ulugh_Khan
- q033: page 3; answer "Julio Corzo"; 997 ms; urls: https://www.scribd.com/document/891233703/Carlos-Menem-Biography-Facts-Britannica, https://www.britannica.com/biography/Carlos-Menem, https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://en.wikipedia.org/wiki/Carlos_Menem, https://es.wikipedia.org/wiki/Carlos_Menem
- q034: snippet 3; answer "Lahore"; 1034 ms; urls: https://en.wikipedia.org/wiki/Bahria_Town_Rawalpindi, https://en.wikipedia.org/wiki/Portal:Pakistan/Selected_article/34, https://bahriatowncompany.wixsite.com/bahritown/post/bahria-town-private-limited-real-estate-development-company-in-karachi, https://everything.explained.today/Bahria_Town_Group/, https://www.wikiwand.com/en/Bahria_Town
- q035: snippet 1; answer "Rajiv Gandhi"; 1163 ms; urls: https://www.researchgate.net/publication/355481810_A_Briefly_Description_About_Indira_Gandhi_National_Open_University, https://gallery.ignou.ac.in/index.php?/category/15, https://www.linkedin.com/jobs/who-was-the-chief-guest-at-the-first-convocation-of-indira-gandhi-national-open-university-in-1989-jobs, https://www.ignou.ac.in/viewFile/pdd/books/IGNOUPhotoBook_Part5.pdf, https://www.casemine.com/search/in/Who%2Bwas%2Bthe%2Bchief%2Bguest%2Bof%2Bthe%2Bfirst%2Bconvocation%2Bof%2BIndira%2BGandhi%2BNational%2BOpen%2BUniversity%2C%2BNew%2BDelhi%2C%2Bheld%2Bin%2B1989
- q036: page 1; answer "15"; 1045 ms; urls: https://en.wikipedia.org/wiki/2019_Indian_Premier_League_Final, https://www.cricbuzz.com/player-match-highlights/22509/1/242/bowling, https://www.cricinfo.com/series/ipl-2019-1165643/chennai-super-kings-vs-mumbai-indians-final-1181768/ball-by-ball-commentary, https://iplrecords.com/players/ipl-2019/dwayne-bravo, https://iplt20stats.com/ipl-2019/chennai-super-kings/player/dwayne-bravo
- q037: snippet 1; answer "221"; 1931 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://www.nedir.org/arama.php?ne=K%C4%B1z%C4%B1la%C4%9Fa%C3%A7-Ka%C5%9F-2022-mahalle-population-census, https://mapcarta.com/12945700
- q038: snippet 1; answer "1878"; 1023 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3, https://corregimientos.antioquia.gov.co/chigorodo/, https://en.wikipedia.org/wiki/Chigorod%C3%B3, https://elliberal.com.co/municipios/chigorodo, https://www.wikiwand.com/en/Chigorod%C3%B3
- q039: not found; answer "Devon Scout-Hale."; 613 ms; urls: none
- q040: snippet 1; answer "48"; 1006 ms; urls: https://www.barnesandnoble.com/w/moonology-trade-messages-oracle-yasmin-boland/1143868184, https://elvitarot.com/blog/moonology-oracle-card-meanings/, https://www.hayhouse.com/moonologytm-messages-oracle-card-deck, https://rockandrealm.com/products/moonology-messages-oracle, https://www.tarot.nl/en/product/moonology-messages-oracle
- q041: snippet 1; answer "1984 to 1986"; 1138 ms; urls: https://everything.explained.today/Valery_Panov/, https://nanna.lib.umanitoba.ca/valery-panov-fonds, https://www.imdb.com/name/nm0659716/bio/, https://www.pressreader.com/uk/the-daily-telegraph/20250708/282381225556779, https://www.brb.org.uk/profile/valery-panov
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 895 ms; urls: https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://www.discogs.com/release/8834681-Machine-Girl-WLFGRL, https://rateyourmusic.com/release/ep/machine-girl/machine-girl-vs-machine-girl/, https://grokipedia.com/page/machine_girl
- q043: not found; answer "219"; 1266 ms; urls: none
- q044: snippet 1; answer "Eagle"; 1672 ms; urls: https://www.scotsconnection.com/clan_crests/agnew.htm, https://www.geni.com/projects/Agnew-Clan/16316, https://tartanshop.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://www.scotclans.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://scotstee.com/blogs/clan-agnew-tartans-crest-and-the-story-behind
- q045: not found; answer "1.3"; 1678 ms; urls: https://minecraftversionhistory.fandom.com/wiki/Beta_1.3, https://en.wikipedia.org/wiki/Development_of_Minecraft:_Java_Edition, https://minecraft.fandom.com/wiki/Java_Edition_version_history/Development_versions, https://minecraft.wiki/w/Java_Edition_version_history/Development_versions, https://minecraft.wiki/w/Java_Edition_Beta
- q046: snippet 1; answer "2015"; 1660 ms; urls: https://brickranker.com/rankings/pieces/23714/ant, https://bricker.info/parts/23714, https://www.toysperiod.com/lego-set-reference/parts/animal-kingdom/creeping-and-crawling/23714_ant/, https://rebrickable.com/parts/23714pat0001/insect-ant-with-lower-antistud-with-marbled-trans-brown-pattern/, https://brickatlas.net/years
- q047: snippet 1; answer "Hans Bohn"; 1175 ms; urls: https://en.wikipedia.org/wiki/Allegro_(typeface), https://letterlibrary.org/typeface/allegro-llt831-r831/, https://en-academic.com/dic.nsf/enwiki/2051330/, https://alchetron.com/Allegro-%28typeface%29, https://terriannleidich.com/typefaces/allegro/
- q048: snippet 1; answer "1996"; 1704 ms; urls: https://www.facebook.com/fb-answers/thunder-road-dollywood-opening-year/, https://everything.explained.today/%5C/Dollywood/, https://www.facebook.com/fb-answers/dollywood-thunder-road/, https://populartimelines.com/timeline/Dollywood/full, https://www.tiktok.com/@nathansmalls22/video/7672863487634181406
- q049: not found; answer "10 years 3 months"; 1686 ms; urls: https://hawaiitennis.org/what-is-the-duration-of-coco-gauff-s-tennis-career.html, https://tennis-infinity.com/coco-gauff, https://tennispredict.com/coco-gauff/, https://thebiographybytes.com/coco-gauff/, https://factmandu.com/coco-gauff
- q050: not found; answer "Now, my son"; 1694 ms; urls: https://outlast.fandom.com/wiki/The_Passion_of_Father_Martin, https://steamcommunity.com/app/238320/discussions/0/1353742967811793738/, https://steamcommunity.com/app/238320/discussions/0/846963710969778767/, https://www.youtube.com/watch?v=12jM9US_O00, https://outlast.fandom.com/wiki/Martin_Archimbaud
- q051: page 3; answer "Marcelo Viana"; 2725 ms; urls: https://en.wikipedia.org/wiki/Carolina_Araujo_(mathematician), https://www.scribd.com/document/501419028/Resume, https://en.wikipedia.org/wiki/International_Mathematical_Union, https://lead.hku.hk/en/article/2026/07/hku-chair-professor-xuhua-he-elected-vice-president-of-the-international-mathematical-union/, https://www.mathunion.org/organization/imu-leadership-2023-2026
- q052: snippet 1; answer "31 December 1998"; 1686 ms; urls: https://en.wikipedia.org/wiki/Erling_Norvik, https://reference.org/facts/Erling_Norvik/LjWTqMbe, https://nn.wikipedia.org/wiki/Erling_Norvik, https://de.wikipedia.org/wiki/Erling_Norvik, https://prabook.com/web/erling.norvik/2423428
- q053: not found; answer "Kate Stoneman"; 1316 ms; urls: none
- q054: not found; answer "Rajendra Achyut Badwe"; 1249 ms; urls: none
- q055: page 5; answer "Francisco de las Carreras"; 1644 ms; urls: https://reference.org/facts/Supreme_Court_of_Argentina/p09LDIo2, https://en.wikipedia.org/wiki/List_of_heads_of_state_of_Argentina, https://en-academic.com/dic.nsf/enwiki/1316588, https://www.wikiwand.com/en/articles/Argentine_Supreme_Court, https://grokipedia.com/page/Supreme_Court_of_Argentina
- q056: snippet 4; answer "13 March 2021"; 1710 ms; urls: https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://www.scobserver.in/journal/j-indu-malhotras-9-most-significant-judgments/, https://www.scribd.com/document/631130919/Judgements-by-Justice-Indu-Malhotra, https://airiefvision.wordpress.com/2021/03/13/retirement-justice-indu-malhotra-retires-from-supreme-court-the-first-woman-lawyer-to-be-elevated-directly-to-the-bench/, https://www.hindustantimes.com/india-news/praise-for-justice-indu-malhotra-days-before-her-retirement-101615401804749.html
- q057: snippet 2; answer "Liverpool 2 - 1 Leicester"; 1670 ms; urls: https://www.transfermarkt.com/liverpool-fc_leicester-city/index/spielbericht/3838265, https://www.theguardian.com/football/live/2022/dec/30/liverpool-v-leicester-city-premier-league-live-score-updates, https://www.statmuse.com/fc/match/12-30-2022-liv-vs-lei-12185, https://www.espn.com/soccer/match/_/gameId/637995/leicester-city-liverpool, https://www.lfchistory.net/games/5900
- q058: page 3; answer "Meenakshi Balakrishnan"; 1674 ms; urls: https://awards.acm.org/lawler/award-recipients, https://www.bitsaa.org/news/18254, https://en.wikipedia.org/wiki/ACM_Eugene_L._Lawler_Award, https://www.youtube.com/watch?v=05VHKvlt6tU&ntb=1&msockid=87c3a3e6f26611f193d21823fa3a642d, https://awards.acm.org/about/2018-service-awards
- q059: page 1; answer "Carlo Balboni"; 2527 ms; urls: https://www.capitale.gouv.qc.ca/commemorations/monument-dante-alighieri/, https://questoapp.com/quebec/places-to-visit/monument-dante-alighieri, https://questoapp.com/fr/quebec/places-to-visit/monument-dante-alighieri, https://claudeyvonne.blogspot.com/2010/04/le-monument-dante-alighieri.html, https://artpublic.ville.quebec.qc.ca/oeuvres/buste-de-dante-alighieri/
- q060: page 1; answer "Josh Souza"; 1688 ms; urls: https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://big-brother-fan.fandom.com/wiki/The_Saboteur, https://www.wikiwand.com/en/Big_Brother_1_(American_season), https://grokipedia.com/page/Big_Brother_1_(American_season)
- q061: snippet 1; answer "Two."; 1665 ms; urls: https://academia-lab.com/encyclopedia/jose-figueres-ferrer/, https://www.bhamwiki.com/w/Henrietta_Boggs-MacGuire, https://www.imdb.com/name/nm6693683/bio/, https://www.alabamapioneers.com/a-lady-from-birmingham-became-a-first-lady-of-costa-rica-and-is-now-living-in-montgomery-alabama-2/, https://www.thoughtco.com/biography-of-jose-pepe-figueres-2136347
- q062: snippet 1; answer "J.B.S. Haldane"; 1644 ms; urls: https://wellcomecollection.org/works/zdcptznd, https://www.jstor.org/stable/82622, /rebates/welcome?url=https%3a%2f%2fwww.newspapers.com%2farticle%2fthe-guardian-darwin-medal-for-professor%2f94511135%2f&murl=https%3a%2f%2fwww.jdoqocy.com%2fclick-9069228-11455311%3furl%3dhttps%253a%252f%252fwww.newspapers.com%252farticle%252fthe-guardian-darwin-medal-for-professor%252f94511135%252f%26afsrc%3d1%26SID%3d&id=newspapers&name=newspapers&ra=20%&hash=10bf38600ff20742b9cf8245141f05e03352eaf6a8110914aed98888f9c741b9&network=CJ&pid=bingweb&exp=ERROR&expe=NOREWARDSCOOKIE&pig=A94EF2019FD34BC8A214A8FBE28D41A5, https://en.wikipedia.org/wiki/Darwin%E2%80%93Wallace_Medal, https://www.nndb.com/honors/028/000111692/
- q063: not found; answer "3"; 1670 ms; urls: https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7, https://www.usnwcarchives.org/repositories/2/resources/212, https://ancestors.familysearch.org/en/M711-M16/adm.-charles-phillip-snyder-1879-1964, https://everything.explained.today/Charles_P._Snyder_(admiral)/, https://alchetron.com/Charles-P-Snyder-(admiral)
- q064: snippet 1; answer "1986"; 1678 ms; urls: https://gender.stanford.edu/news/remembering-deborah-rhode, https://gender.stanford.edu/people/deborah-l-rhode, https://exhibits.stanford.edu/feminist/feature/clayman-institute-timeline, https://historicalsociety.stanford.edu/deborah-rhode, https://www.encyclopedia.com/arts/educational-magazines/rhode-deborah-l-1952
- q065: not found; answer "March 1925"; 1319 ms; urls: none
- q066: page 1; answer "New York City"; 1700 ms; urls: https://parrishart.org/exhibitions/shirin-neshat/, https://parrishart.org/news/parrish-art-museum-presents-2025-exhibition-shirin-neshat-born-of-fire-april-20-september-1-2025/, https://brooklynrail.org/2025/05/artseen/shirin-neshat-born-of-fire/, https://goodman-gallery.com/exhibitions/solo-exhibition-shirin-neshat, https://hamptons.com/shirin-neshat-born-of-fire-at-the-parrish-art-museum-a-monumental-retrospective/
- q067: page 1; answer "4"; 1659 ms; urls: https://demonssouls.wikidot.com/grass-farming, https://demonssouls.wiki.fextralife.com/Half_Moon_Grass, https://www.demonssouls.com/Grass_Farming, https://www.reddit.com/r/demonssouls/comments/lknq9e/best_farming_spot_for_half_moon_grass/, https://www.demonssouls.com/Half_Moon_Grass
- q068: not found; answer "February 24th, 1953"; 1703 ms; urls: https://corregimientos.antioquia.gov.co/taraza/, https://vexillology.miraheze.org/wiki/Municipality_of_Taraz%C3%A1, https://www.fotw.info/flags/co-anttz.html, https://en.wikipedia.org/wiki/Taraz%C3%A1, https://mapy.com/en/?source=osm&id=13197658
- q069: snippet 1; answer "Gilgit"; 1668 ms; urls: https://testpointpk.com/v2.testpoint.pk/public/mcqs/63897/gashoo-lake-is-located-in, https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in-, https://www.collegesidekick.com/study-docs/24333180, https://mcqsplanet.com/2024/01/30/gashoo-lake-is-located-in___/, https://bamwor.com/en/countries/pakistan/cities/gasho-goze
- q070: page 1; answer "Sherrill"; 1646 ms; urls: https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal, https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html, https://cen.acs.org/articles/96/i2/Francis-P-Garvan-John-M.html, https://cen.acs.org/articles/95/i1/Francis-P-Garvan-John-M.html, https://www.wikidata.org/wiki/Q11203265
- q071: not found; answer "March 1958."; 1684 ms; urls: https://www.wbgo.org/music/2017-11-22/george-avakian-record-producer-of-singular-influence-dies-at-98, https://armenianprelacy.org/2025/03/13/birth-of-george-avakian-march-15-1919/, https://www.discogs.com/artist/255753-George-Avakian, https://www.jazztimes.com/features/tributes-and-obituaries/george-avakian-dies/?v=a672068055fa, https://www.jazzwax.com/p/george-avakian-1919-2017html
- q072: page 4; answer "Nelson and Winnie."; 1690 ms; urls: https://qa.answers.com/entertainment/Who_was_the_twins_on_the_Cosby_show, https://www.borderlandbound.com/00222661-the-identical-duo/, https://thecosbyshoww.fandom.com/wiki/Characters, https://www.funtrivia.com/trivia-quiz/Television/Cosby-Show-Characters-193166.html, https://www.facebook.com/hero90s/posts/what-happened-to-the-baby-twins-on-the-cosby-showeverett-and-ronald-wilson-twin-/612095311955992/
- q073: snippet 1; answer ""Clint Eastwood.""; 2556 ms; urls: https://www.kerrytaylorauctions.com/auction/lot/lot-243---a-rare-vivienne-westwood-dress-clint-eastwood-collection-autumn-winter-1984-85/?lot=34555&sd=1, https://www.ngv.vic.gov.au/explore/collection/work/66840/, https://www.bloomsburyfashioncentral.com/imagecollection?docid=BFC_images_imageCollection_vivienneWestwoodAW1984, https://www.youtube.com/watch?v=THH_vbrE4ss, https://www.youtube.com/watch?v=KVhbh9AOnMY
- q074: snippet 5; answer "GigaPOWERS"; 3197 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://oilandgasnewsonline.com/Article/33779/GigaPowers_delves_deep_into_reservoirs
- q075: not found; answer "October 9, 1952"; 1256 ms; urls: none
- q076: snippet 4; answer "2005"; 1704 ms; urls: https://pubs.geoscienceworld.org/gsl/jgs/article-abstract/162/4/577/94393/Society-Awards-for-2005, https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://pt.wikipedia.org/wiki/Edward_A._Irving, https://kids.kiddle.co/Edward_A._Irving, https://www.scribd.com/document/430569775/IRVING
- q077: snippet 1; answer "1786"; 1687 ms; urls: https://corregimientos.antioquia.gov.co/san-carlos/, https://www.emis.com/php/company-profile/CO/Municipality_of_San_Carlos_-_Antioquia_en_3046299.html, https://alchetron.com/San-Carlos%2C-Antioquia, https://en-academic.com/dic.nsf/enwiki/1192541, https://es.scribd.com/document/554313811/San-Carlos
- q078: not found; answer "24 August 1942"; 2307 ms; urls: https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://en.wikipedia.org/wiki/Otto_Georg_Thierack, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://grokipedia.com/page/Otto_Georg_Thierack
- q079: snippet 1; answer "physics"; 1680 ms; urls: http://988.com/detail/scientists/oka_kiyoshi.html, https://grokipedia.com/page/kiyoshi_oka, https://en-academic.com/dic.nsf/enwiki/219047, https://www.nara-wu.ac.jp/aic/gdb/nwugdb/oka/shoukai/bio_eng.html, https://kenji.blog/en/p/oka-kiyoshi/
- q080: snippet 1; answer "2010"; 1646 ms; urls: https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aGUiLCJmZWxsb3dzaGlwIl0=, https://handwiki.org/wiki/Biography:John_B._Goodenough, https://cockrell.utexas.edu/news/englands-royal-society-elects-john-goodenough-to-membership/, https://en.wikipedia.org/wiki/List_of_Fellows_of_the_Royal_Society_elected_in_2010, https://sigarra.up.pt/feup/en/FUNC_GERAL.FORMVIEW?P_CODIGO=615375
- q081: snippet 3; answer "2022"; 1670 ms; urls: https://www.harvard.edu/about/history/honorary-degrees/, https://www.mindfood.com/article/jacinda-ardern-taking-up-new-role-at-harvard-university/, https://www.harvardmagazine.com/2022/05/harvard-commencement-honorands-2022, https://indiannewslink.co.nz/harvard-to-honour-ardern-with-honorary-degree/, https://www.masslive.com/galleries/ORQLUKIFJFECJD6VYV3Q2444ZM/
- q082: snippet 1; answer "#blacklivesmatter"; 1876 ms; urls: https://americandialect.org/2014-word-of-the-year-is-blacklivesmatter/, https://www.michiganpublic.org/arts-culture/2015-01-19/the-american-dialect-word-of-the-year-for-2014, https://americandialect.org/wp-content/uploads/2014-Word-of-the-Year-PRESS-RELEASE.pdf, https://americandialect.org/category/words-of-the-year/, https://americandialect.org/woty/
- q083: not found; answer "5"; 1693 ms; urls: https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0370113, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0371615, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0374755, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0357764, https://www.metopera.org/about/press-releases/the-mets-new-production-of-wagners--tristan-und-isolde-premieres-march-9/
- q084: snippet 1; answer "1902"; 1728 ms; urls: https://en.wikipedia.org/wiki/Hod_Stuart, https://reference.org/facts/Hod_Stuart/Vl1XbzXc, https://alchetron.com/Hod-Stuart, https://newmindspace.blogspot.com/2011/11/playing-career-of-hod-stuart.html, https://everything.explained.today/Hod_Stuart/
- q085: snippet 1; answer "2001"; 1670 ms; urls: https://www.sourcewatch.org/index.php/Tim_Griffin, https://www.justice.gov/archive/usao/are/news/2006/december/12152006.pdf, https://arkansasag.gov/meet-tim/, https://timgriffinforcongress.com/tim, https://www.wsj.com/public/resources/documents/DOJ_tgriffin2.pdf?msockid=1857e503e43268583f15fd2be5ef69ed
- q086: snippet 3; answer "1816"; 1664 ms; urls: https://www.wikidata.org/wiki/Q1577790, https://reference.org/facts/Motavita/AAk3ge9b, https://elliberal.com.co/municipios/motavita, https://situr.boyaca.gov.co/centro/municipio-de-motavita/, https://www.aptologia.com/historia-de/motavita
- q087: snippet 1; answer "20 April 1922"; 3074 ms; urls: https://wiki2.org/en/Chanie_Rosenberg, https://everything.explained.today/Chanie_Rosenberg/, https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://www.marxists.org/history/etol/writers/rosenberg/biog/gluckstein.html, https://www.counterfire.org/article/chanie-rosenberg-1922-2021/
- q088: snippet 3; answer "P. Dhanapal"; 1682 ms; urls: https://timesofindia.indiatimes.com/aiadmk-mla-d-jayakumar-was-today-elected-as-speaker-of-the-tamil-nadu-assembly-k-dhanapal-was-elected-deputy-speaker-both-were-elected-unopposed-due-to-the-aiadmks-sheer-strength-in-the-234-strong-house-/articleshow/8600985.cms, https://www.newindianexpress.com/states/tamil-nadu/2012/oct/29/jayaraman-elected-tn-assembly-deputy-speaker-419935.html, https://indianexpress.com/article/news-archive/web/tamil-nadu-assembly-speaker-resigns/, https://www.newindianexpress.com/states/tamil-nadu/2012/sep/30/tamil-nadu-speaker-resigns-410949.html, https://www.livechennai.com/detailnews.asp?newsid=3392
- q089: not found; answer "0"; 1662 ms; urls: https://academyofcheese.org/search/How+many+people+won+the+Arab+Creativity+Oscar+before+Mishary+Alafasy%3F/, https://knom.org/search/How%20many%20people%20won%20the%20Arab%20Creativity%20Oscar%20before%20Mishary%20Alafasy, https://en.wikipedia.org/wiki/Mishari_bin_Rashid_Alafasy, https://arabthought.org/en/arab-award-platform/award?id=144&urlTitle=arab-creativity-award, https://www.wordplays.com/crossword-solver/How-many-people-won-the-Arab-Creativity-Oscar-before-Mishary-Alafasy%3F
- q090: snippet 1; answer "Jawaharlal Nehru"; 1703 ms; urls: https://grokipedia.com/page/Government_Medical_College,_Srinagar, https://everything.explained.today/Government_Medical_College%2C_Srinagar/, https://future-mbbs.com/india/gmc-srinagar/, https://www.instagram.com/popular/government-medical-college-srinagar-history-foundation-stone-laid-by-jawaharlal-nehru-13-june-1957/, https://scientiaeducare.com/government-medical-college-srinagar/
- q091: not found; answer "5"; 1699 ms; urls: https://www.showstudio.com/contributors/junya_watanabe, https://www.showstudio.com/contributors/junya-watanabe-man, https://thefashiondb.com/people/junya-watanabe, https://www.top-fashion-designers.info/junya-watanabe.html, https://www.fmdb.com/brands/junya-watanabe/
- q092: snippet 2; answer "En Marche!"; 1658 ms; urls: https://grokipedia.com/page/Renaissance_(French_political_party), https://modeldiplomat.com/learn/glossary/emmanuel-macron, https://www.politico.eu/article/emmanuel-macron-party-change-name-renaissance/, https://everything.explained.today/La_Republique_En_Marche!/, https://www.brusselstimes.com/291752/french-president-macrons-party-now-called-renaissance
- q093: snippet 1; answer "Pankaj Singh Pundir"; 1851 ms; urls: https://en.bharatpedia.org/wiki/Sher_Singh_Rana, https://www.famousfix.com/topic/sher-singh-rana, https://everything.explained.today/Sher_Singh_Rana/, https://www.wikiwand.com/en/Sher_Singh_Rana, https://wiki.gudq.com/p/sher-singh-rana-230-2657839
- q094: snippet 1; answer "Adelboden"; 1681 ms; urls: https://de.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://en.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://prabook.com/web/rolf.zurbrugg/1928030, https://www.wikiwand.com/en/Rolf_Zurbr%C3%BCgg, https://everything.explained.today/Rolf_Zurbr%C3%BCgg/
- q095: snippet 1; answer "Columbia High School"; 1625 ms; urls: https://www.hamptons20centurymodern.org/richard-meier, https://innovatives.blog/richard-meier-architect-high-school, https://ponderworthy.com/richard-meier-architect-high-school-attended-the-real-story-2vo, https://prabook.com/web/richard.meier/675104, https://www.scribd.com/document/461799760/Richard-Mierar
- q096: not found; answer "Pathankot"; 1238 ms; urls: none
- q097: snippet 2; answer "2014"; 1694 ms; urls: https://handwiki.org/wiki/Biography:Peter_Scholze, https://www.geni.com/people/Peter-Scholze/6000000127162090015, https://www.mpim-bonn.mpg.de/node/11554/, https://www.mpim-bonn.mpg.de/node/8491/, https://grokipedia.com/page/Peter_Scholze
- q098: snippet 1; answer "new work"; 2945 ms; urls: https://www.mutualart.com/Exhibition/Helmut-Lang/8423EE73FC52CC10, https://purple.fr/diary/helmut-lang-new-work-exhibition-sperone-westwater-gallery-new-york/, https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://www.speronewestwater.com/exhibitions/helmut-lang4, https://artdaily.cc/news/94836/Sperone-Westwater-exhibits-new-work-by-Helmut-Lang
- q099: page 2; answer "University of California, Berkeley"; 1633 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://en.wikipedia.org/wiki/Allene_Jeanes, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html, https://link.springer.com/content/pdf/10.1007/978-3-031-75526-2_16
- q100: snippet 1; answer "Benjamin Netanyahu"; 2564 ms; urls: https://israelpedia.org/article/prime-ministers-of-israel, https://famousy.org/celebrity/benjamin-netanyahu/, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, http://wiki.nitrosworld.org/wiki/List_of_Prime_Ministers_of_Israel, https://www.jpost.com/israel-news/prime-minister-netanyahu-set-for-political-longevity-history-595437
