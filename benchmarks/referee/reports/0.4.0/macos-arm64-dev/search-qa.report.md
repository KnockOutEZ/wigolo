# Referee run rel040-search-qa

- Set: search-qa
- Date: 2026-12-14T03:02:51.833Z
- Version: 0.4.0+nogit
- Machine: darwin 27.2.0 arm64, node v22.14.0, 12 cpus
- Passed: 94/100
- searchqa.found: 62
- searchqa.foundUpperBound: 80
- searchqa.notFound: 20
- searchqa.failed: 0
- searchqa.noResults: 6
- searchqa.engineWarnings: 93
- searchqa.medianMs: 1368.5
- searchqa.p95Ms: 3516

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
| q001 | pass | 0 | 3132 | found_page |
| q002 | pass | 0 | 1845 | found_snippet |
| q003 | pass | 0 | 1864 | found_snippet |
| q004 | pass | 0 | 1876 | found_snippet |
| q005 | pass | 0 | 1945 | found_page |
| q006 | pass | 0 | 1936 | found_page |
| q007 | pass | 0 | 4313 | found_snippet |
| q008 | pass | 0 | 2010 | not_found |
| q009 | pass | 0 | 1839 | not_found |
| q010 | pass | 0 | 1895 | found_snippet |
| q011 | pass | 0 | 2098 | found_page |
| q012 | FAIL | 1 | 3507 | not_found |
| q013 | pass | 0 | 1989 | found_page |
| q014 | pass | 0 | 2863 | not_found |
| q015 | pass | 0 | 4770 | found_snippet |
| q016 | pass | 0 | 4292 | found_page |
| q017 | pass | 0 | 1877 | found_page |
| q018 | pass | 0 | 1928 | found_snippet |
| q019 | pass | 0 | 2925 | found_page |
| q020 | pass | 0 | 2035 | found_snippet |
| q021 | pass | 0 | 1977 | found_snippet |
| q022 | pass | 0 | 1893 | found_snippet |
| q023 | pass | 0 | 1943 | found_snippet |
| q024 | pass | 0 | 3560 | found_snippet |
| q025 | pass | 0 | 1975 | found_snippet |
| q026 | pass | 0 | 3362 | found_snippet |
| q027 | pass | 0 | 1850 | found_snippet |
| q028 | pass | 0 | 2087 | found_snippet |
| q029 | pass | 0 | 1917 | found_snippet |
| q030 | pass | 0 | 1937 | not_found |
| q031 | pass | 0 | 1870 | found_snippet |
| q032 | pass | 0 | 1917 | found_page |
| q033 | pass | 0 | 2096 | found_page |
| q034 | pass | 0 | 4327 | found_snippet |
| q035 | pass | 0 | 1911 | found_snippet |
| q036 | pass | 0 | 1882 | found_page |
| q037 | pass | 0 | 2027 | found_snippet |
| q038 | pass | 0 | 1895 | found_snippet |
| q039 | pass | 0 | 3440 | found_snippet |
| q040 | pass | 0 | 3508 | found_snippet |
| q041 | pass | 0 | 2839 | found_snippet |
| q042 | pass | 0 | 2043 | found_snippet |
| q043 | FAIL | 1 | 3313 | not_found |
| q044 | FAIL | 1 | 2070 | not_found |
| q045 | pass | 0 | 1903 | not_found |
| q046 | pass | 0 | 2137 | found_snippet |
| q047 | pass | 0 | 2101 | found_snippet |
| q048 | pass | 0 | 2095 | found_snippet |
| q049 | pass | 0 | 3364 | not_found |
| q050 | pass | 0 | 3314 | not_found |
| q051 | pass | 0 | 3838 | found_snippet |
| q052 | pass | 0 | 2007 | found_snippet |
| q053 | FAIL | 1 | 3583 | not_found |
| q054 | pass | 0 | 3380 | found_page |
| q055 | pass | 0 | 1841 | found_snippet |
| q056 | pass | 0 | 1979 | found_snippet |
| q057 | pass | 0 | 2063 | found_snippet |
| q058 | pass | 0 | 1999 | found_snippet |
| q059 | pass | 0 | 1866 | found_snippet |
| q060 | pass | 0 | 3574 | found_page |
| q061 | pass | 0 | 2025 | found_snippet |
| q062 | pass | 0 | 1928 | found_snippet |
| q063 | pass | 0 | 1925 | not_found |
| q064 | pass | 0 | 1882 | not_found |
| q065 | FAIL | 1 | 3376 | not_found |
| q066 | pass | 0 | 1858 | found_page |
| q067 | pass | 0 | 1854 | found_snippet |
| q068 | pass | 0 | 4304 | not_found |
| q069 | pass | 0 | 1799 | found_snippet |
| q070 | pass | 0 | 1793 | found_page |
| q071 | pass | 0 | 6290 | not_found |
| q072 | pass | 0 | 4319 | found_snippet |
| q073 | pass | 0 | 2853 | found_snippet |
| q074 | pass | 0 | 6096 | found_snippet |
| q075 | FAIL | 1 | 3346 | not_found |
| q076 | pass | 0 | 4535 | found_page |
| q077 | pass | 0 | 1858 | found_snippet |
| q078 | pass | 0 | 1982 | not_found |
| q079 | pass | 0 | 1916 | found_snippet |
| q080 | pass | 0 | 1931 | found_snippet |
| q081 | pass | 0 | 1898 | found_snippet |
| q082 | pass | 0 | 4642 | found_snippet |
| q083 | pass | 0 | 2036 | not_found |
| q084 | pass | 0 | 2031 | found_snippet |
| q085 | pass | 0 | 3527 | found_snippet |
| q086 | pass | 0 | 2044 | found_page |
| q087 | pass | 0 | 2094 | found_snippet |
| q088 | pass | 0 | 1901 | found_snippet |
| q089 | pass | 0 | 1879 | not_found |
| q090 | pass | 0 | 5510 | found_snippet |
| q091 | pass | 0 | 1994 | found_page |
| q092 | pass | 0 | 1971 | found_snippet |
| q093 | pass | 0 | 1847 | found_snippet |
| q094 | pass | 0 | 5870 | found_snippet |
| q095 | pass | 0 | 2013 | found_snippet |
| q096 | pass | 0 | 1832 | found_snippet |
| q097 | pass | 0 | 4163 | found_snippet |
| q098 | pass | 0 | 5758 | found_snippet |
| q099 | pass | 0 | 2073 | found_snippet |
| q100 | pass | 0 | 1974 | found_snippet |

## Details

- q001: page 2; answer "Nine"; 1819 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://en.wikipedia.org/wiki/Artemis_program, https://archive.org/download/artemisplan_sept2020/artemisplan_sept2020_text.pdf, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/
- q002: snippet 5; answer "University of Chile"; 1197 ms; urls: https://es.wikipedia.org/wiki/Ana_Figueroa, https://pt.wikipedia.org/wiki/Ana_Figueroa_Gajardo, https://fr.wikipedia.org/wiki/Ana_Figuero, https://encycloreader.org/r/wikipedia_es.php?q=Ana_Figueroa, https://en.wikipedia.org/wiki/Ana_Figuero
- q003: snippet 1; answer "four times"; 1226 ms; urls: https://en.wikipedia.org/wiki/Bil_Keane, https://www.archbalt.org/bil-keane-creator-of-family-circus-comic-strip-dies-at-age-89/?print=print, https://www.liquisearch.com/bil_keane/awards, https://www.fanstory.com/displaystory.jsp?id=1109569, https://www.wikiwand.com/en/Bil_Keane
- q004: snippet 1; answer "Wolf's Prairie"; 1223 ms; urls: https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan, https://en.wiktionary.org/wiki/Berrien_Springs, https://en.wikipedia.org/wiki/Berrien_County,_Michigan, https://www.infomi.com/city/berriensprings/, https://kids.kiddle.co/Berrien_Springs,_Michigan
- q005: page 1; answer "John Skelton"; 1280 ms; urls: https://en.wikipedia.org/wiki/Edward_James, https://www.hmdb.org/m.asp?m=146985, https://archive.org/details/edwardjamespoetp0000lowe, https://de.wikipedia.org/wiki/Edward_James, https://www.instagram.com/popular/edward-frank-willis-james-headstone-carved-by/
- q006: page 1; answer "Karachi, Pakistan"; 1260 ms; urls: https://en.wikipedia.org/wiki/Yasir_Naqvi, https://reference.org/facts/Yasir_Naqvi/fCeluNEV, https://fr.wikipedia.org/wiki/Yasir_Naqvi, https://grokipedia.com/page/Yasir_Naqvi, https://www.bornglorious.com/person/?pi=8049806
- q007: snippet 1; answer "20 May 1992"; 3534 ms; urls: https://indiaspaceweek.org/static/document/ASLV-D3-SROSS-C_Mission.pdf, https://www.spacelaunchschedule.com/launch/aslv-sross-c/, https://spacelaunchlive.com/launches/aslv-sross-c/, https://www.satnow.com/space-mission-details/isro/sross-c, https://rocketlaunch.org/mission-aslv-sross-c
- q008: not found; answer "none"; 1363 ms; urls: https://welcome.topuertorico.org/reference/hydro.shtml, https://welcome.topuertorico.org/reference/lakes.shtml, https://poidata.io/report/lake/puerto-rico, https://en.wikipedia.org/wiki/List_of_lakes_of_Puerto_Rico, https://en.wikipedia.org/?title=List_of_lakes_in_Puerto_Rico&redirect=no
- q009: not found; answer "Electronics Engineer"; 1189 ms; urls: https://money-heist.fandom.com/wiki/Rafael, https://thecinemaholic.com/rafael-berlin-son-money-heist/, https://indianexpress.com/article/entertainment/web-series/money-heist-5-berlin-has-a-son-meet-rafael-the-new-cast-member-watch-video-7462952/, https://www.esquireme.com/culture/film-and-tv/54639-la-casa-de-papel-unveils-three-new-characters-including-berlins-son, https://www.cheatsheet.com/news/money-heist-fans-surprised-to-learn-berlin-has-a-son.html/
- q010: snippet 1; answer "1898"; 1252 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Venecia, https://en.wikipedia.org/wiki/Venecia,_Antioquia, https://es.wikipedia.org/wiki/Venecia_(Antioquia), https://grokipedia.com/page/venecia_antioquia, https://www.scribd.com/document/944756574/VENICE-ARTICLE
- q011: page 2; answer "Brian T. Burgess"; 1453 ms; urls: https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.supremecourt.gov/search.aspx?filename=/docket/docketfiles/html/public/18-8369.html, https://en.wikipedia.org/wiki/Lomax_v._Ortiz-Marquez, https://www.law.cornell.edu/supremecourt/text/18-8369, https://www.prisonlegalnews.org/news/2020/sep/1/supreme-court-affirms-lower-court-dismissal-colorado-prisoner-forma-pauperis-actions/
- q012: not found; answer "A crab and Heracles"; 2847 ms; urls: none
- q013: page 2; answer "7"; 1330 ms; urls: https://en.wikipedia.org/wiki/Severance_%28TV_series%29, https://discover.oreateai.com/discover/exactly-how-many-years-burt-goodman-worked-at-lumon-industries, https://screenrant.com/severance-burt-character-lumon-role-irving-relationship-explained/, https://www.elle.com/uk/life-and-culture/culture/g64120753/severance-cast-characters/, https://severance-tv.fandom.com/wiki/Burt_Goodman
- q014: not found; answer "1948"; 2225 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: snippet 3; answer "1270 mm"; 4108 ms; urls: https://en.wikipedia.org/wiki/Honda_CL125, https://handwiki.org/wiki/Engineering:Honda_CL125, https://www.aliexpress.com/s/wiki-ssr/article/wheelbase-of-honda-cl125-in-millimeter, https://www.aliexpress.com/s/wiki-ssr/article/how-many-millimeter-is-the-wheelbase-on-a-honda-cl125_1005007117938842, https://www.aliexpress.com/s/wiki-ssr/article/what-is-the-wheelbase-of-the-honda-cl125-in-millimeters_33009941904
- q016: page 3; answer "Edward Teller"; 3513 ms; urls: https://en.wikipedia.org/wiki/Ig_Nobel_Prize, https://www.nobeledge.org/prize/en/1991/peace, https://en.wikipedia.org/wiki/List_of_Ig_Nobel_Prize_winners, https://www.nobelpeaceprize.org/laureates/1991, https://www.nobelprize.org/prizes/peace/1991/summary/
- q017: page 2; answer "Charles Frank"; 1223 ms; urls: https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient, https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize, https://de.wikipedia.org/wiki/Gregori-Aminoff-Preis, https://commons.wikimedia.org/wiki/Category:Recipients_of_the_Gregori_Aminoff_Prize, https://en.wikipedia.org/wiki/Gregori_Aminoff
- q018: snippet 1; answer "Ovidiu Savin"; 1282 ms; urls: https://www.math.columbia.edu/2012/05/17/savin-award/, https://en.wikipedia.org/wiki/Stampacchia_Medal, https://handwiki.org/wiki/Stampacchia_Medal, https://www.math.columbia.edu/2012/, https://en.wikipedia.org/wiki/Guido_Stampacchia
- q019: page 2; answer ""Saint-Gral Labyrinth""; 2212 ms; urls: https://kiseki.fandom.com/wiki/Sen_no_Kiseki_IV_-The_End_of_Saga-_Original_Soundtrack, https://archive.org/details/the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack-nw10103470_202409, https://www.discogs.com/release/28340392-Falcom-Sound-Team-jdk-The-Legend-Of-Heroes-Sen-No-Kiseki-IV-The-End-Of-Saga-Original-Soundtrack-%E8%8B%B1, https://www.discogs.com/sell/release/28340392, https://genius.com/albums/Falcom-sound-team-jdk/Iv-the-end-of-saga-the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack
- q020: snippet 3; answer "1985"; 1381 ms; urls: https://www.bbc.co.uk/news/uk-wales-52495668, https://www.bbc.co.uk/cymrufyw/54992271, https://en.wikipedia.org/wiki/Teleri_Bevan, https://notablepeopleproject.org/teleri_bevan, https://www.abbreviations.com/TELERI%20BEVAN%20MOVE%20FROM%20DEPUTY%20HEAD%20OF%20PROGRAMS%20TO%20HEAD%20OF%20PROGRAMS%20FOR%20BBC%20WALES%20%20YEAR
- q021: snippet 4; answer "Norberto Raffo"; 1328 ms; urls: https://en.wikipedia.org/wiki/Norberto_Raffo, https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://www.rsssf.org/sacups/copalibtops.html, https://www.facebook.com/fb-answers/racing-top-scorer-copa-libertadores-1967/, https://www.facebook.com/fb-answers/racing-copa-libertadores-1967-top-scorer/
- q022: snippet 2; answer "1954"; 1237 ms; urls: https://en.wikipedia.org/wiki/Bil_Keane, https://findingaids.syr.edu/catalog/keane_b, https://en.wikipedia.org/wiki/Channel_Chuckles, https://pabook.libraries.psu.edu/literary-cultural-heritage-map-pa/bios/keane__bil, https://www.lambiek.net/artists/k/keane_bil.htm
- q023: snippet 1; answer "Carl Preser"; 1306 ms; urls: https://en.wikipedia.org/wiki/Hessenlied, https://de.wikipedia.org/wiki/Hessenlied, https://lyricstranslate.com/en/das-hessenlied-hesse-hesse-tune.html, https://anthems.fandom.com/wiki/Hessenlied, https://www.wikiwand.com/en/Hessenlied
- q024: snippet 1; answer "Covid"; 2893 ms; urls: https://americandialect.org/2020-word-of-the-year-is-covid/, https://www.wordorigins.org/harmless-drudge/american-dialect-societys-word-of-the-year-for-2020, https://reference.org/facts/list_of_american_dialect_societys_words_of_the_year/zzv5Nf0u, https://americandialect.org/nominations-for-words-of-the-year-2020/, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year
- q025: snippet 1; answer "Damir Dzumhur"; 1281 ms; urls: https://www.tennis.com/news/articles/umpire-directly-influenced-the-match-dzumhur-on-acapulco-default, https://sandiegolocaldirectory.org/sports/damir-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court/, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-040717711.html, https://www.devdiscourse.com/article/sports-games/1498098-tennis-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court, https://www.cnn.com/2021/03/17/tennis/damir-dzumhur-tennis-spt-intl
- q026: snippet 2; answer "78"; 2716 ms; urls: https://en.wikipedia.org/wiki/Dick_Drago, https://sabr.org/bioproj/person/dick-drago/, https://nypost.com/2023/11/06/sports/red-sox-world-series-pitcher-dick-drago-dead/, https://www.mlbtraderumors.com/2023/11/dick-drago-passes-away.html, https://www.baseball-reference.com/players/d/dragodi01.shtml
- q027: snippet 1; answer "Dentist"; 1188 ms; urls: https://en.wikipedia.org/wiki/James_Zwerg, https://aaregistry.org/story/james-zwerg-minister-and-activist-born/, https://spartacus-educational.com/USAzwerg.htm, https://www.factsnippet.com/site/facts-about-james-zwerg.html, https://grokipedia.com/page/James_Zwerg
- q028: snippet 1; answer "$250,000"; 1438 ms; urls: https://sermons-online.org/benny-hinn-ministries, https://sermons-online.org/benny-hinn, https://www.factsnippet.com/site/facts-about-benny-hinn.html, https://alchetron.com/Benny-Hinn, https://thefamousinfo.com/benny-hinn/
- q029: snippet 1; answer "March 24, 1998"; 1262 ms; urls: https://en.wikipedia.org/wiki/Black_Star_Square, https://reference.org/facts/black_star_square/Pq2INJNz, https://www.clintonlibrary.gov/museum/online-exhibits/president-clintons-trip-africa-1998, https://clintonwhitehouse5.archives.gov/Africa/photo-23.html, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 1306 ms; urls: https://en.wikipedia.org/wiki/Mirza_Hameedullah_Beg, https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://www.barelaw.in/mirza-hameedullah-beg-the-influential-tenure/, https://grokipedia.com/page/Mirza_Hameedullah_Beg, https://www.wikiwand.com/en/Mirza_Hameedullah_Beg
- q031: snippet 1; answer "Finn-Dorset"; 1218 ms; urls: https://en.wikipedia.org/wiki/Dolly_(sheep), https://www.britannica.com/biography/Which-breed-of-sheep-was-Dolly-genetically-related-to, https://www.wikiwand.com/en/Dolly_(sheep), https://everything.explained.today/Dolly_the_sheep/, https://www.britannica.com/topic/Dolly-cloned-sheep
- q032: page 4; answer "Ghiyas-ud-din Balban."; 1271 ms; urls: https://en.wikipedia.org/wiki/Ulugh_Khan, https://en.wikipedia.org/wiki/Battle_of_Kili, https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://www.notesonindianhistory.com/2018/06/mongol-invasions-during-balbans-reign.html
- q033: page 1; answer "Julio Corzo"; 1437 ms; urls: https://en.wikipedia.org/wiki/Eduardo_Bauz%C3%A1, https://en.wikipedia.org/wiki/Presidency_of_Carlos_Menem, https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://es.wikipedia.org/wiki/Categor%C3%ADa:Gabinete_de_Carlos_Menem, https://www.famousfix.com/list/menem-cabinet-1
- q034: snippet 1; answer "Lahore"; 3514 ms; urls: https://en.wikipedia.org/wiki/Portal:Pakistan/Selected_article/34, https://en.wikipedia.org/wiki/Bahria_Town_Karachi, https://de.wikipedia.org/wiki/Bahria_Town, https://everything.explained.today/Bahria_Town_Group/, https://grokipedia.com/page/Bahria_Town_Lahore
- q035: snippet 4; answer "Rajiv Gandhi"; 1247 ms; urls: https://en.wikipedia.org/wiki/Indira_Gandhi_National_Open_University, https://en.wikipedia.org/wiki/Indira_Gandhi, https://www.linkedin.com/jobs/who-was-the-chief-guest-at-the-first-convocation-of-indira-gandhi-national-open-university-held-in-1989-jobs, https://www.researchgate.net/publication/355481810_A_Briefly_Description_About_Indira_Gandhi_National_Open_University, https://www.telegraphindia.com/edugraph/news/indira-gandhi-national-open-university-holds-39th-convocation-vice-president-shri-c-p-radhakrishnan-graces-ceremony/cid/2155030
- q036: page 1; answer "15"; 1250 ms; urls: https://en.wikipedia.org/wiki/2019_Indian_Premier_League_Final, https://en.wikipedia.org/wiki/Dwayne_Bravo, https://www.cricbuzz.com/player-match-highlights/22509/1/242/bowling, https://www.cricbuzz.com/cricket-match-highlights/22509/mi-vs-csk-final-indian-premier-league-2019, https://iplt20stats.com/ipl-2019/chennai-super-kings/player/dwayne-bravo
- q037: snippet 1; answer "221"; 1383 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.csgb.gov.tr/arama/?searchTerm=K%C4%B1z%C4%B1la%C4%9Fa%C3%A7+district+Ka%C5%9F+Antalya+Province+Turkey+population+2022&pageNumber=1, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://mapcarta.com/12945700
- q038: snippet 1; answer "1878"; 1243 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3, https://corregimientos.antioquia.gov.co/chigorodo/, https://en.wikipedia.org/wiki/Chigorod%C3%B3, https://es.wikipedia.org/wiki/Chigorod%C3%B3, https://kids.kiddle.co/Chigorod%C3%B3
- q039: snippet 2; answer "Devon Scout-Hale."; 2793 ms; urls: https://screenrant.com/severance-senator-wife-gabby-baby-william-pregnant-innies/, https://severance-tv.fandom.com/wiki/Devon_Scout-Hale, https://severance-tv.fandom.com/wiki/Mark_Scout, https://caughtup.tv/guide/severance/devon/, https://hollywoodlife.com/2022/03/03/severance-devon-why-mark-severed-jen-tullock-interview/
- q040: snippet 1; answer "48"; 2791 ms; urls: https://www.sacredessence.co.uk/products/hay-house-moonology-messages-oracle-48-card-deck-guidebook-by-yasmin-boland, https://www.spiritualityinhand.co.uk/product/moonology-messages-oracle-card-deck, https://elvitarot.com/blog/moonology-messages-oracle-card-meanings/, https://elvitarot.com/decks/oracle/moonology-messages-oracle/, https://www.tarot.nl/en/product/moonology-messages-oracle
- q041: snippet 3; answer "1984 to 1986"; 2179 ms; urls: https://en.wikipedia.org/wiki/Royal_Ballet_of_Flanders, https://en.wikipedia.org/wiki/Valery_Panov, https://nanna.lib.umanitoba.ca/valery-panov-fonds, http://www.balletpanov.com/en/valery-panov, https://archive.batsheva.co.il/en/people/valery-panov/
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 1403 ms; urls: https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://en.wikipedia.org/wiki/Machine_Girl, https://www.albumoftheyear.org/artist/9474-machine-girl/, https://musicbrainz.org/artist/c7df5ec5-380a-40f9-856f-28fb4a33d946, https://www.youtube.com/watch?v=Qa1Lwob2Blk
- q043: not found; answer "219"; 2674 ms; urls: none
- q044: not found; answer "Eagle"; 1418 ms; urls: none
- q045: not found; answer "1.3"; 1258 ms; urls: https://minecraft.wiki/w/Java_Edition_Beta, https://minecraft.wiki/w/Java_Edition_version_history/Development_versions, https://feedback.minecraft.net/hc/en-us/sections/360001185332-Beta-and-Preview-Information-and-Changelogs, https://minecraft.fandom.com/wiki/Java_Edition_version_history, https://feedback.minecraft.net/hc/en-us/articles/51028856552845-Minecraft-Beta-Preview-27-0-22
- q046: snippet 3; answer "2015"; 1484 ms; urls: https://www.brickowl.com/catalog/lego-dark-blue-ant-23714, https://www.brickowl.com/catalog/lego-ant-23714, https://www.minifig-pictures.be/controler/c_FichePart.php?Part=13656, https://brickranker.com/rankings/pieces/23714/ant, https://www.brickowl.com/catalog/lego-ant-with-marbled-black-23714-62575
- q047: snippet 1; answer "Hans Bohn"; 1440 ms; urls: https://en.wikipedia.org/wiki/Allegro_(typeface), https://en.wikipedia.org/wiki/Hans_Bohn, https://letterlibrary.org/typeface/allegro-llt831-r831/, https://www.wikiwand.com/en/Allegro_(typeface), https://terriannleidich.com/typefaces/allegro/
- q048: snippet 1; answer "1996"; 1436 ms; urls: https://www.tiktok.com/@nathansmalls22/video/7672863487634181406, https://www.facebook.com/fb-answers/thunder-road-dollywood-opening-year/, https://bgtsafari.com/2026/09/27/did-you-know-the-dreamsong-theater-at-dollywood-used-to-house-a-motion-simulator-ride/, https://www.tiktok.com/@nathanjohnsontpp/video/7672863487634181406, https://www.baltimoresun.com/1996/05/12/bumpy-but-fun-ride-added-at-dollywood-park-the-jolting-car-chases-of-the-moonshine-era-are-recalled-by-multimillion-dollar-motion-simulator/
- q049: not found; answer "10 years 3 months"; 2713 ms; urls: https://hawaiitennis.org/what-is-the-duration-of-coco-gauff-s-tennis-career.html, https://tennis-infinity.com/coco-gauff, https://sports.yahoo.com/tennis/articles/coco-gauff-told-she-trait-180000638.html, https://tennispredict.com/coco-gauff/, https://thebiographybytes.com/coco-gauff/
- q050: not found; answer "Now, my son"; 2620 ms; urls: https://outlast.fandom.com/wiki/The_Passion_of_Father_Martin, https://outlast.fandom.com/wiki/Martin_Archimbaud, https://www.imdb.com/title/tt2984660/quotes/?item=qt4849343, https://www.imdb.com/title/tt2984660/characters/nm0032001, https://steamcommunity.com/app/238320/discussions/0/558747287783519873/
- q051: snippet 4; answer "Marcelo Viana"; 3176 ms; urls: https://twas.org/directory/viana-da-silva-marcelo-miranda, https://www.mathunion.org/fileadmin/IMU/EC/2011-2014/CV-EC-Viana-Marcelo.pdf, https://w3.impa.br/~viana/out/resume.pdf, https://www.scribd.com/document/501419028/Resume
- q052: snippet 1; answer "31 December 1998"; 1355 ms; urls: https://en.wikipedia.org/wiki/Erling_Norvik, https://no.wikipedia.org/wiki/Erling_Norvik, https://nn.wikipedia.org/wiki/Erling_Norvik, https://www.bornglorious.com/person/?pi=322151, https://entityfacts.com/en/person/erling-norvik
- q053: not found; answer "Kate Stoneman"; 2914 ms; urls: none
- q054: page 1; answer "Rajendra Achyut Badwe"; 2715 ms; urls: https://en.wikipedia.org/wiki/List_of_Padma_Shri_award_recipients_in_medicine, https://www.indian-heritage.org/current/PadmaAwards1954-2009.pdf, https://en.wikipedia.org/wiki/Sushruta, https://www.instagram.com/popular/what-was-the-full-name-of-the-indian-medical-doctor-and-surgical-oncologist-who-received-the-padma-shri-and-the-lal-bahadur-shastri-national-award-in-january-and-october-2013-respectively/, https://www.linkedin.com/jobs/what-was-the-full-name-of-the-indian-medical-doctor-and-surgical-oncologist-who-received-the-padma-shri-and-the-lal-bahadur-shastri-national-award-in-january-and-october-2013-respectively%3F-jobs
- q055: snippet 1; answer "Francisco de las Carreras"; 1187 ms; urls: https://en.wikipedia.org/wiki/Francisco_de_las_Carreras, https://en.wikipedia.org/wiki/Supreme_Court_of_Argentina, https://simple.wikipedia.org/wiki/Supreme_Court_of_Argentina, https://reference.org/facts/Supreme_Court_of_Argentina/p09LDIo2, https://es.wikipedia.org/wiki/Anexo:Presidentes_de_la_Corte_Suprema_de_Justicia_de_la_Naci%C3%B3n_Argentina
- q056: snippet 2; answer "13 March 2021"; 1335 ms; urls: https://en.wikipedia.org/wiki/Indu_Malhotra, https://www.scribd.com/document/631130919/Judgements-by-Justice-Indu-Malhotra, https://www.thehindu.com/news/national/justice-indu-malhotra-ends-3-year-tenure-in-sc/article34051362.ece, https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://www.lawyersclubindia.com/news/justice-indu-malhotra-journey-till-retirement-18447.asp
- q057: snippet 4; answer "Liverpool 2 - 1 Leicester"; 1414 ms; urls: https://www.espn.com/soccer/match/_/gameId/637995/leicester-city-liverpool, https://www.statmuse.com/fc/match/12-30-2022-liv-vs-lei-12185, https://www.espn.com/soccer/report/_/gameId/637995, https://footballan.com/game/liverpool-leicester-2022-12-30/, https://www.sportsmole.co.uk/football/premier-league/liverpool-vs-leicester-city_game_156885.html
- q058: snippet 1; answer "Meenakshi Balakrishnan"; 1355 ms; urls: https://awards.acm.org/about/2018-service-awards, https://www.acm.org/articles/bulletins/2019/april/acm-service-awards-2018, https://awards.acm.org/lawler/award-recipients, https://www.bitsaa.org/news/18254, https://en.wikipedia.org/wiki/ACM_Eugene_L._Lawler_Award
- q059: snippet 1; answer "Carlo Balboni"; 1204 ms; urls: https://www.capitale.gouv.qc.ca/commemorations/monument-dante-alighieri/, https://artpublic.ville.quebec.qc.ca/oeuvres/buste-de-dante-alighieri/, https://claudeyvonne.blogspot.com/2010/04/le-monument-dante-alighieri.html, https://questoapp.com/quebec/places-to-visit/monument-dante-alighieri, https://questoapp.com/fr/quebec/places-to-visit/monument-dante-alighieri
- q060: page 1; answer "Josh Souza"; 2927 ms; urls: https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://jacksrealityremakes.miraheze.org/wiki/Big_Brother_1_(American_season), https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series), https://btv-big-brother.fandom.com/wiki/Big_Brother_1_(US), https://www.wikiwand.com/en/Big_Brother_1_(American_season)
- q061: snippet 3; answer "Two."; 1358 ms; urls: https://es.wikipedia.org/wiki/Jos%C3%A9_Figueres_Ferrer, https://en.wikipedia.org/wiki/Henrietta_Boggs, https://academia-lab.com/encyclopedia/jose-figueres-ferrer/, https://www.bhamwiki.com/w/Henrietta_Boggs-MacGuire, https://en.kinorium.com/name/7042967/info/
- q062: snippet 1; answer "J.B.S. Haldane"; 1283 ms; urls: https://wellcomecollection.org/works/zdcptznd, https://en.wikipedia.org/wiki/Darwin_Medal, https://royalsociety.org/medals-and-prizes/darwin-medal/, https://www.jstor.org/stable/82622, https://catalogues.royalsociety.org/calmview/Record.aspx?src=CalmView.Catalog&id=MDA%2FD%2F2%2F3
- q063: not found; answer "3"; 1278 ms; urls: https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7, https://www.usnwcarchives.org/repositories/2/resources/212, https://ancestors.familysearch.org/en/M711-M16/adm.-charles-phillip-snyder-1879-1964, https://en.wikipedia.org/wiki/Charles_P._Snyder_(admiral), https://everything.explained.today/Charles_P._Snyder_(admiral)/
- q064: not found; answer "1986"; 1229 ms; urls: https://gender.stanford.edu/people/deborah-l-rhode, https://gender.stanford.edu/news/remembering-deborah-rhode, https://law.stanford.edu/stanford-lawyer/articles/deborah-rhode/, https://en.wikipedia.org/wiki/Deborah_Rhode, https://archives.stanford.edu/catalog/sc0705_aspace_ref1991_yyp
- q065: not found; answer "March 1925"; 2734 ms; urls: none
- q066: page 1; answer "New York City"; 1204 ms; urls: https://en.wikipedia.org/wiki/Shirin_Neshat, https://archive.org/details/unveilingshirinn00fran, https://parrishart.org/news/parrish-art-museum-presents-2025-exhibition-shirin-neshat-born-of-fire-april-20-september-1-2025/, https://parrishart.org/exhibitions/shirin-neshat/, https://www.richardsaltoun.com/artists/937-shirin-neshat/bibliography/
- q067: snippet 4; answer "4"; 1220 ms; urls: https://demonssouls.wikidot.com/grass-farming, https://demonssouls.wiki.fextralife.com/Half_Moon_Grass, https://demonssouls.wiki.fextralife.com/Royalty, https://www.reddit.com/r/demonssouls/comments/k7ry7c/whats_a_good_way_to_farm_grass_in_the_beginning/, https://demonssouls.fandom.com/wiki/Royalty
- q068: not found; answer "February 24th, 1953"; 3516 ms; urls: https://corregimientos.antioquia.gov.co/taraza/, https://en.wikipedia.org/wiki/Taraz%C3%A1, https://es.wikipedia.org/wiki/Taraz%C3%A1, https://www.fotw.info/flags/co-anttz.html, https://www.wikiwand.com/en/Taraz%C3%A1
- q069: snippet 3; answer "Gilgit"; 1142 ms; urls: https://en.wikipedia.org/wiki/Ansoo_Lake, https://en.wikipedia.org/wiki/List_of_lakes_of_Pakistan, https://www.collegesidekick.com/study-docs/24333180, https://mcqsplanet.com/2024/01/30/gashoo-lake-is-located-in___/, https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in
- q070: page 1; answer "Sherrill"; 1166 ms; urls: https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal, https://cen.acs.org/articles/96/i2/Francis-P-Garvan-John-M.html, https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html, https://www.wikidata.org/wiki/Q11203265, https://cen.acs.org/articles/95/i1/Francis-P-Garvan-John-M.html
- q071: not found; answer "March 1958."; 3515 ms; urls: https://en.wikipedia.org/wiki/George_Avakian, https://www.jazztimes.com/features/tributes-and-obituaries/george-avakian-dies/?v=a672068055fa, https://jazzblues.eu/2017/11/23/george-avakian-dies-at-98-video-interview/, https://tidal.com/artist/4914674, https://grokipedia.com/page/George_Avakian
- q072: snippet 4; answer "Nelson and Winnie."; 3513 ms; urls: https://en.wikipedia.org/wiki/List_of_The_Cosby_Show_characters, https://www.facebook.com/hero90s/posts/what-happened-to-the-baby-twins-on-the-cosby-showeverett-and-ronald-wilson-twin-/612095311955992/, https://www.funtrivia.com/trivia-quiz/Television/Cosby-Show-Characters-193166.html, https://www.imdb.com/title/tt0547019/, https://www.facebook.com/blackhistoryyearrounddirectory/posts/whatever-happened-to-the-baby-twins-on-the-cosby-showeverett-and-ronald-wilson-w/1078588784296567/
- q073: snippet 1; answer ""Clint Eastwood.""; 2152 ms; urls: https://www.kerrytaylorauctions.com/auction/lot/lot-243---a-rare-vivienne-westwood-dress-clint-eastwood-collection-autumn-winter-1984-85/?lot=34555&sd=1, https://www.ngv.vic.gov.au/explore/collection/work/66840/, https://www.metmuseum.org/art/collection/search/811170, https://londonrunway.co.uk/the-legacy-of-vivienne-westwood/, https://magazine.luxus-plus.com/en/vivienne-westwoods-most-memorable-fashion-shows/
- q074: snippet 1; answer "GigaPOWERS"; 3533 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://www.spa.gov.sa/743095, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328
- q075: not found; answer "October 9, 1952"; 2692 ms; urls: none
- q076: page 1; answer "2005"; 3518 ms; urls: https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://science.interactiveatlas.org/scientist-earth-sciences/geophysicists-and-seismologists/ted-irving, https://en.wikipedia.org/wiki/Edward_A._Irving, https://www.marefa.org/%D8%A5%D8%AF%D9%88%D8%A7%D8%B1%D8%AF_%D8%A5%D8%B1%D9%81%D9%86%D8%AC, https://www.scribd.com/document/430569775/IRVING
- q077: snippet 5; answer "1786"; 1199 ms; urls: https://corregimientos.antioquia.gov.co/san-carlos/, https://en.wikipedia.org/wiki/San_Carlos,_Antioquia, https://es.wikipedia.org/wiki/San_Carlos_(Antioquia), https://www.emis.com/php/company-profile/CO/Municipality_of_San_Carlos_-_Antioquia_en_3046299.html, https://alchetron.com/San-Carlos%2C-Antioquia
- q078: not found; answer "24 August 1942"; 1335 ms; urls: https://en.wikipedia.org/wiki/Otto_Georg_Thierack, https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://de.wikipedia.org/wiki/Otto_Georg_Thierack
- q079: snippet 1; answer "physics"; 1265 ms; urls: https://zenodo.org/records/20415432/files/06%20Reader%20PDF%20-%20Oka%20-%20Collected%20Papers.pdf, https://en.wikipedia.org/wiki/Kiyoshi_Oka, https://handwiki.org/wiki/Biography:Kiyoshi_Oka, https://mathshistory.st-andrews.ac.uk/Biographies/Oka/, https://grokipedia.com/page/kiyoshi_oka
- q080: snippet 1; answer "2010"; 1278 ms; urls: https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aGUiLCJmZWxsb3dzaGlwIl0=, https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aW0iLCJpbiIsImF1c3RpbiJd, https://en.wikipedia.org/wiki/List_of_Fellows_of_the_Royal_Society_elected_in_2010, https://cockrell.utexas.edu/news/englands-royal-society-elects-john-goodenough-to-membership/, https://en.wikipedia.org/wiki/John_B._Goodenough
- q081: snippet 3; answer "2022"; 1243 ms; urls: https://www.hks.harvard.edu/centers/cpl/leaders-in-practice/hauser-leaders-program/bios, https://www.harvard.edu/about/history/honorary-degrees/, https://www.sipa.columbia.edu/communities-connections/faculty/rt-hon-dame-jacinda-ardern, https://univharvard.org/about/history/honorary-degrees/index.html, https://indiannewslink.co.nz/harvard-to-honour-ardern-with-honorary-degree/
- q082: snippet 1; answer "#blacklivesmatter"; 3516 ms; urls: https://americandialect.org/2014-word-of-the-year-is-blacklivesmatter/, https://americandialect.org/wp-content/uploads/2014-Word-of-the-Year-PRESS-RELEASE.pdf, https://docslib.org/doc/960447/2014-word-of-the-year-is-blacklivesmatter-as-voted-by-american-dialect-society, https://time.com/3662593/2014-word-of-year-blacklivesmatter/, https://archive.nytimes.com/artsbeat.blogs.nytimes.com/2015/01/10/dialect-society-names-its-word-of-the-year-blacklivesmatter/
- q083: not found; answer "5"; 1374 ms; urls: https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0357764, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0374755, https://openevalz.com/eval/simpleqa/problem/4232?model=z-ai/glm-5.3-flash&scaffold=baseline&token_limit=4096&provider=nebius
- q084: snippet 1; answer "1902"; 1375 ms; urls: https://reference.org/facts/Hod_Stuart/Vl1XbzXc, https://en.wikipedia.org/wiki/Hod_Stuart, https://nb.findagrave.com/memorial/21347992/william_hodgson-stuart, https://sportshalloffames.com/hod-stuart-hockey/, https://newmindspace.blogspot.com/2011/11/playing-career-of-hod-stuart.html
- q085: snippet 1; answer "2001"; 2888 ms; urls: https://www.sourcewatch.org/index.php/Tim_Griffin, https://leadershipataglance.org/list/view.html?tid=272, https://www.justice.gov/archive/usao/are/news/2006/december/12152006.pdf, https://arkansasag.gov/meet-tim/, https://en.wikipedia.org/wiki/Tim_Griffin
- q086: page 1; answer "1816"; 1391 ms; urls: https://en.wikipedia.org/wiki/Motavita, https://www.wikidata.org/wiki/Q1577790, https://reference.org/facts/Motavita/AAk3ge9b, https://es.wikipedia.org/wiki/Motavita, https://alchetron.com/Motavita
- q087: snippet 1; answer "20 April 1922"; 1440 ms; urls: https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://everything.explained.today/Chanie_Rosenberg/, https://www.thesouthafrican.com/culture/art-artists/record-breaker-who-is-marlene-dumas/, https://www.marxists.org/history/etol/writers/rosenberg/biog/gluckstein.html, https://www.britannica.com/biography/Charlize-Theron
- q088: snippet 5; answer "P. Dhanapal"; 1239 ms; urls: https://assembly.tn.gov.in/archive/14th_2011/overview.html, https://en.wikipedia.org/wiki/D._Jayakumar, https://en.wikipedia.org/wiki/List_of_Speakers_of_the_Tamil_Nadu_Legislative_Assembly, https://www.hindustantimes.com/india/tamil-nadu-assembly-speaker-resigns/story-whiCMNTNvCPYUiQTxbworN.html, https://indianexpress.com/article/news-archive/web/tamil-nadu-assembly-speaker-resigns/
- q089: not found; answer "0"; 1229 ms; urls: https://en.wikipedia.org/wiki/Sharjah_Award_for_Arab_Creativity, https://arabthought.org/en/arabcreativity/index, https://oscar-creator.org/en/winners, https://www.wordplays.com/crossword-solver/How-many-people-won-the-Arab-Creativity-Oscar-before-Mishary-Alafasy%3F, https://arabthought.org/ar/arabcreativity/index
- q090: snippet 1; answer "Jawaharlal Nehru"; 3515 ms; urls: https://en.wikipedia.org/wiki/Government_Medical_College,_Srinagar, https://en.wikipedia.org/wiki/Jawaharlal_Nehru, https://everything.explained.today/Government_Medical_College%2C_Srinagar/, https://grokipedia.com/page/Government_Medical_College,_Srinagar, https://future-mbbs.com/india/gmc-srinagar/
- q091: page 1; answer "5"; 1341 ms; urls: https://en.wikipedia.org/wiki/Junya_Watanabe, https://www.fashionabc.org/wiki/junya-watanabe, https://www.showstudio.com/contributors/junya_watanabe, https://thefashiondb.com/people/junya-watanabe, https://www.showstudio.com/contributors/junya-watanabe-man
- q092: snippet 1; answer "En Marche!"; 1328 ms; urls: https://en.wikipedia.org/wiki/Emmanuel_Macron, https://en.wikipedia.org/wiki/Renaissance_(French_political_party), https://www.politico.eu/article/emmanuel-macron-party-change-name-renaissance/, https://grokipedia.com/page/Renaissance_(French_political_party), https://www.brusselstimes.com/291752/french-president-macrons-party-now-called-renaissance
- q093: snippet 1; answer "Pankaj Singh Pundir"; 1203 ms; urls: https://en.wikipedia.org/wiki/Sher_Singh_Rana, https://en.bharatpedia.org/wiki/Sher_Singh_Rana, https://grokipedia.com/page/Sher_Singh_Rana, https://en.everybodywiki.com/Sher_Singh_Rana, https://www.wikiwand.com/en/Sher_Singh_Rana
- q094: snippet 1; answer "Adelboden"; 3516 ms; urls: https://en.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://en.wikipedia.org/wiki/Adelboden, https://de.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://www.wikiwand.com/en/Rolf_Zurbr%C3%BCgg, https://www.biographies.net/people/en/rolf_zurbrugg
- q095: snippet 3; answer "Columbia High School"; 1352 ms; urls: https://en.wikipedia.org/wiki/Richard_Meier, https://reference.org/facts/Richard_Meier/X0FBknTw, https://innovatives.blog/richard-meier-architect-high-school, https://elegantdecor.blog/richard-meier-architect-high-school, https://www.scribd.com/document/461799760/Richard-Mierar
- q096: snippet 1; answer "Pathankot"; 1183 ms; urls: https://en.wikipedia.org/wiki/Jamaat-e-Islami_Kashmir
- q097: snippet 1; answer "2014"; 3511 ms; urls: https://en.wikipedia.org/wiki/Peter_Scholze, https://handwiki.org/wiki/Biography:Peter_Scholze, https://it.wikipedia.org/wiki/Peter_Scholze, https://grokipedia.com/page/Peter_Scholze, https://www.geni.com/people/Peter-Scholze/6000000127162090015
- q098: snippet 2; answer "new work"; 3534 ms; urls: https://acfny.org/event/acfny-recommends-helmut-lang/, https://www.speronewestwater.com/exhibitions/helmut-lang4, https://grokipedia.com/page/Helmut_Lang_(artist), https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://artdaily.cc/news/94836/Sperone-Westwater-exhibits-new-work-by-Helmut-Lang
- q099: snippet 3; answer "University of California, Berkeley"; 1417 ms; urls: https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors-hall-of-fame/, https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://handwiki.org/wiki/Biography:Allene_Jeanes, https://wacohistory.org/items/show/242, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes
- q100: snippet 1; answer "Benjamin Netanyahu"; 1329 ms; urls: https://en.wikipedia.org/wiki/List_of_prime_ministers_of_Israel, https://en.wikipedia.org/wiki/Benjamin_Netanyahu, https://theworlddata.com/israel-prime-ministers-statistics/, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://sundayguardianlive.com/world/who-is-benjamin-netanyahu-meet-israels-longest-serving-prime-minister-check-his-age-education-wife-children-family-net-worth-political-legacy-awards-all-you-need-to-know-313960/
