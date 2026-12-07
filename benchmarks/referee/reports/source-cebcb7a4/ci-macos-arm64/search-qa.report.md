# Referee run search-qa-2026-12-07T17-48-06-890Z

- Set: search-qa
- Date: 2026-12-07T17:54:56.058Z
- Version: 0.3.5+cebcb7a
- Machine: darwin 25.6.0 arm64, node v22.23.5, 3 cpus
- Passed: 93/100
- searchqa.found: 59
- searchqa.foundUpperBound: 75
- searchqa.notFound: 25
- searchqa.failed: 0
- searchqa.noResults: 7
- searchqa.engineWarnings: 98
- searchqa.medianMs: 1959.5
- searchqa.p95Ms: 2616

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
| q001 | pass | 0 | 7922 | not_found |
| q002 | pass | 0 | 4040 | found_page |
| q003 | pass | 0 | 3436 | found_snippet |
| q004 | pass | 0 | 3861 | found_page |
| q005 | pass | 0 | 3268 | found_page |
| q006 | pass | 0 | 4035 | found_snippet |
| q007 | pass | 0 | 4145 | found_snippet |
| q008 | pass | 0 | 3067 | found_page |
| q009 | pass | 0 | 3498 | not_found |
| q010 | pass | 0 | 3744 | found_snippet |
| q011 | pass | 0 | 4713 | found_snippet |
| q012 | FAIL | 1 | 2765 | not_found |
| q013 | pass | 0 | 3194 | found_page |
| q014 | pass | 0 | 4257 | not_found |
| q015 | pass | 0 | 3505 | found_snippet |
| q016 | pass | 0 | 3231 | not_found |
| q017 | pass | 0 | 3715 | found_page |
| q018 | pass | 0 | 4677 | found_snippet |
| q019 | pass | 0 | 4105 | found_page |
| q020 | pass | 0 | 4481 | found_snippet |
| q021 | pass | 0 | 3960 | found_snippet |
| q022 | pass | 0 | 4851 | found_snippet |
| q023 | pass | 0 | 3893 | found_snippet |
| q024 | pass | 0 | 3817 | found_snippet |
| q025 | pass | 0 | 3751 | found_snippet |
| q026 | pass | 0 | 3996 | found_snippet |
| q027 | pass | 0 | 4631 | found_snippet |
| q028 | pass | 0 | 4064 | found_snippet |
| q029 | pass | 0 | 5325 | found_snippet |
| q030 | pass | 0 | 4579 | not_found |
| q031 | pass | 0 | 4925 | found_snippet |
| q032 | pass | 0 | 4574 | found_page |
| q033 | pass | 0 | 3689 | found_page |
| q034 | pass | 0 | 3697 | found_snippet |
| q035 | pass | 0 | 3977 | found_snippet |
| q036 | pass | 0 | 3613 | not_found |
| q037 | pass | 0 | 3382 | found_snippet |
| q038 | pass | 0 | 3620 | found_snippet |
| q039 | pass | 0 | 3370 | found_snippet |
| q040 | pass | 0 | 3468 | found_snippet |
| q041 | pass | 0 | 3504 | found_snippet |
| q042 | pass | 0 | 3434 | found_snippet |
| q043 | FAIL | 1 | 2364 | not_found |
| q044 | pass | 0 | 3307 | found_snippet |
| q045 | pass | 0 | 3939 | found_snippet |
| q046 | pass | 0 | 3750 | found_snippet |
| q047 | pass | 0 | 3419 | found_snippet |
| q048 | pass | 0 | 3435 | found_snippet |
| q049 | pass | 0 | 3264 | not_found |
| q050 | pass | 0 | 3930 | not_found |
| q051 | FAIL | 1 | 5369 | not_found |
| q052 | pass | 0 | 4048 | found_snippet |
| q053 | FAIL | 1 | 3011 | not_found |
| q054 | FAIL | 1 | 2928 | not_found |
| q055 | pass | 0 | 3393 | not_found |
| q056 | pass | 0 | 3593 | found_page |
| q057 | pass | 0 | 3959 | found_snippet |
| q058 | pass | 0 | 3537 | found_page |
| q059 | pass | 0 | 4120 | found_page |
| q060 | pass | 0 | 3377 | found_page |
| q061 | pass | 0 | 3616 | found_snippet |
| q062 | pass | 0 | 3434 | found_snippet |
| q063 | pass | 0 | 3472 | not_found |
| q064 | pass | 0 | 4553 | found_snippet |
| q065 | FAIL | 1 | 2655 | not_found |
| q066 | pass | 0 | 3577 | found_page |
| q067 | pass | 0 | 3481 | found_snippet |
| q068 | pass | 0 | 3549 | not_found |
| q069 | pass | 0 | 3226 | found_snippet |
| q070 | pass | 0 | 3400 | found_page |
| q071 | pass | 0 | 3256 | not_found |
| q072 | pass | 0 | 3737 | not_found |
| q073 | pass | 0 | 3972 | found_snippet |
| q074 | pass | 0 | 3308 | found_snippet |
| q075 | FAIL | 1 | 2423 | not_found |
| q076 | pass | 0 | 3792 | found_snippet |
| q077 | pass | 0 | 3616 | found_snippet |
| q078 | pass | 0 | 4148 | not_found |
| q079 | pass | 0 | 3147 | found_snippet |
| q080 | pass | 0 | 2994 | found_snippet |
| q081 | pass | 0 | 3459 | found_snippet |
| q082 | pass | 0 | 3388 | found_snippet |
| q083 | pass | 0 | 3616 | not_found |
| q084 | pass | 0 | 3232 | found_snippet |
| q085 | pass | 0 | 3212 | found_snippet |
| q086 | pass | 0 | 3163 | found_snippet |
| q087 | pass | 0 | 4236 | found_snippet |
| q088 | pass | 0 | 3102 | found_snippet |
| q089 | pass | 0 | 3447 | not_found |
| q090 | pass | 0 | 3374 | found_snippet |
| q091 | pass | 0 | 3482 | not_found |
| q092 | pass | 0 | 3172 | found_snippet |
| q093 | pass | 0 | 3529 | found_snippet |
| q094 | pass | 0 | 3616 | found_snippet |
| q095 | pass | 0 | 3377 | found_snippet |
| q096 | pass | 0 | 3272 | not_found |
| q097 | pass | 0 | 3249 | found_snippet |
| q098 | pass | 0 | 3744 | found_snippet |
| q099 | pass | 0 | 3758 | found_page |
| q100 | pass | 0 | 4153 | found_snippet |

## Details

- q001: not found; answer "Nine"; 5304 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9, https://www.theguardian.com/science/2020/nov/18/nasa-landing-astronauts-moon-by-2024-unlikely
- q002: page 3; answer "University of Chile"; 2115 ms; urls: https://es.wikipedia.org/wiki/Ana_Figueroa, https://www.encyclopedia.com/humanities/encyclopedias-almanacs-transcripts-and-maps/figueroa-gajardo-ana-1907-1970, https://www.encyclopedia.com/women/encyclopedias-almanacs-transcripts-and-maps/figueroa-ana-1907-1970, https://alchetron.com/Ana-Figuero, https://pt.wikipedia.org/wiki/Ana_Figueroa_Gajardo
- q003: snippet 1; answer "four times"; 1780 ms; urls: https://notablepeopleproject.org/bil_keane, https://www.wikiwand.com/en/Bil_Keane, https://www.liquisearch.com/bil_keane/awards, https://en-academic.com/dic.nsf/enwiki/442164, https://military-history.fandom.com/wiki/Bil_Keane
- q004: page 3; answer "Wolf's Prairie"; 2056 ms; urls: https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB, https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234, https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan, https://grokipedia.com/page/Berrien_Springs,_Michigan, https://www.wikiwand.com/en/articles/Berrien_Springs,_MI
- q005: page 1; answer "John Skelton"; 1906 ms; urls: https://www.findagrave.com/memorial/90917390/edward_william_frank-james, https://www.flickr.com/photos/33037982@N04/52490219972, https://en.wikipedia.org/wiki/Edward_James, https://reference.org/facts/Edward_James/YRoI4zQo, https://www.westdean.ac.uk/founder
- q006: snippet 1; answer "Karachi, Pakistan"; 2289 ms; urls: https://reference.org/facts/Yasir_Naqvi/fCeluNEV, https://fr.wikipedia.org/wiki/Yasir_Naqvi, https://en.wikipedia.org/wiki/Yasir_Naqvi, https://www.bornglorious.com/person/?pi=8049806, https://kids.kiddle.co/Yasir_Naqvi
- q007: snippet 3; answer "20 May 1992"; 2264 ms; urls: https://grokipedia.com/page/sross_c2, https://en.wikipedia.org/wiki/Stretched_Rohini_Satellite_Series, https://www.satnow.com/space-mission-details/isro/sross-c, https://www.isro.gov.in/SROSS_C.html?timeline=timeline, https://spacelaunchlive.com/launches/aslv-sross-c/
- q008: page 4; answer "none"; 1321 ms; urls: https://poidata.io/report/lake/puerto-rico, https://welcome.topuertorico.org/reference/hydro.shtml, https://welcome.topuertorico.org/reference/lakes.shtml, https://en.wikipedia.org/wiki/Geography_of_Puerto_Rico, https://en.wikipedia.org/wiki/List_of_lakes_of_Puerto_Rico
- q009: not found; answer "Electronics Engineer"; 1639 ms; urls: https://www.gmanetwork.com/news/lifestyle/hobbiesandactivities/800107/here-the-new-characters-you-ll-meet-in-money-heist-part-5-including-tokyo-s-supposedly-dea/story/, https://indianexpress.com/article/entertainment/web-series/money-heist-5-berlin-has-a-son-meet-rafael-the-new-cast-member-watch-video-7462952/, https://www.youtube.com/watch?v=P-EdapS8VX4, https://www.timesmojo.com/is-berlin-really-dead-in-money-heist/, https://tvshowpilot.com/fun-posts/money-heist-questions-answered/
- q010: snippet 2; answer "1898"; 1643 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Venecia, https://en.wikipedia.org/wiki/Venecia,_Antioquia, https://aroundus.com/p/5042386-venecia, https://grokipedia.com/page/venecia_antioquia, https://www.scribd.com/document/944756574/VENICE-ARTICLE
- q011: snippet 4; answer "Brian T. Burgess"; 2261 ms; urls: https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf, https://www.law.cornell.edu/supremecourt/text/18-8369, https://www.oyez.org/cases/2019/18-8369, https://en.wikipedia.org/wiki/Lomax_v._Ortiz-Marquez
- q012: not found; answer "A crab and Heracles"; 584 ms; urls: none
- q013: page 2; answer "7"; 1501 ms; urls: https://en.wikipedia.org/wiki/Severance_%28TV_series%29, https://discover.oreateai.com/discover/exactly-how-many-years-burt-goodman-worked-at-lumon-industries, https://severance-tv.fandom.com/wiki/Burt_Goodman, https://blackstarnews.com/severance-season-2-ending-explained/, https://www.elle.com/uk/life-and-culture/culture/g64120753/severance-cast-characters/
- q014: not found; answer "1948"; 2094 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: snippet 2; answer "1270 mm"; 1788 ms; urls: https://www.aliexpress.com/s/wiki-ssr/article/how-many-millimeter-is-the-wheelbase-on-a-honda-cl125_1005007117938842, https://www.aliexpress.com/s/wiki-ssr/article/wheelbase-of-honda-cl125-in-millimeter, https://www.aliexpress.com/s/wiki-ssr/article/what-is-the-wheelbase-of-the-honda-cl125-in-millimeters_33009941904, https://handwiki.org/wiki/Engineering:Honda_CL125, https://www.aliexpress.com/s/wiki-ssr/article/honda-cl125-wheelbase-millimeter
- q016: not found; answer "Edward Teller"; 1518 ms; urls: https://www.nobeledge.org/prize/en/1991/peace, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.nobelprize.org/prizes/peace/1991/summary/?mod=article_inline, https://en.wikipedia.org/wiki/Ig_Nobel_Prize, https://www.nobelpeacecenter.org/en/news/the-silence-of-aung-san-suu-kyi
- q017: page 2; answer "Charles Frank"; 1607 ms; urls: https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient, https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize, https://zh.wikipedia.org/wiki/%E7%88%B1%E6%98%8E%E8%AF%BA%E5%A4%AB%E5%A5%96, https://commons.wikimedia.org/wiki/Category:Recipients_of_the_Gregori_Aminoff_Prize, https://en.wikipedia.org/wiki/Gregori_Aminoff
- q018: snippet 1; answer "Ovidiu Savin"; 2718 ms; urls: https://www.math.columbia.edu/2012/05/17/savin-award/, https://www2.sissa.it/news/stampacchia-medal-sissa-professor-guido-de-philippis, https://umi.dm.unibo.it/premi-old/gold-medal-guido-stampacchia/, https://ettoremajoranafoundation.com/en/stampacchia-award-gold-medal-for-mathematics-for-the-best-student/, https://umi.dm.unibo.it/2017/10/11/sixth-edition-gold-medal-guido-stampacchia-prize/
- q019: page 2; answer ""Saint-Gral Labyrinth""; 2162 ms; urls: https://kiseki.fandom.com/wiki/Sen_no_Kiseki_IV_-The_End_of_Saga-_Original_Soundtrack, http://falcomcdcatalog.jeremyevans.net/album/304, https://www.discogs.com/sell/release/28340392, https://archive.org/details/the-legend-of-heroes-sen-no-kiseki-iv-the-end-of-saga-original-soundtrack-nw10103470_202409, https://www.amazon.com/Legend-Heroes-Kiseki-Original-Soundtrack/dp/B07KSSSQDT
- q020: snippet 1; answer "1985"; 2281 ms; urls: https://www.bbc.co.uk/news/uk-wales-52495668, https://www.bbc.co.uk/cymrufyw/54992271, https://notablepeopleproject.org/teleri_bevan, https://www.linkedin.com/jobs/teleri-bevan-moved-from-deputy-head-of-programs-to-head-of-programs-bbc-wales-year-jobs, https://everything.explained.today/Teleri_Bevan/
- q021: snippet 1; answer "Norberto Raffo"; 2119 ms; urls: https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://en.wikipedia.org/wiki/List_of_Copa_Libertadores_top_scorers, https://www.facebook.com/fb-answers/racing-top-scorer-copa-libertadores-1967/, https://www.facebook.com/fb-answers/racing-copa-libertadores-1967-top-scorer/, https://alchetron.com/1967-Copa-Libertadores
- q022: snippet 1; answer "1954"; 2616 ms; urls: https://findingaids.syr.edu/catalog/keane_b, https://en.wikipedia.org/wiki/Channel_Chuckles, https://pabook.libraries.psu.edu/literary-cultural-heritage-map-pa/bios/keane__bil, https://www.messingermortuary.com/obituaries/Bil-Keane?obId=27125309, https://www.lambiek.net/artists/k/keane_bil.htm
- q023: snippet 1; answer "Carl Preser"; 1997 ms; urls: https://lyricstranslate.com/en/german-state-anthems-das-hessenlied-lyrics.html, https://lyricstranslate.com/en/das-hessenlied-song-hesse.html, https://www.wikiwand.com/en/Hessenlied, https://anthems.fandom.com/wiki/Hessenlied, https://en-academic.com/dic.nsf/enwiki/2891876
- q024: snippet 1; answer "Covid"; 1913 ms; urls: https://americandialect.org/2020-word-of-the-year-is-covid/, https://americandialect.org/wp-content/uploads/2020-Word-of-the-Year-PRESS-RELEASE.pdf, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://www.michiganpublic.org/arts-culture/2021-01-10/twts-the-american-dialect-societys-so-2020-word-of-the-year
- q025: snippet 1; answer "Damir Dzumhur"; 2181 ms; urls: https://www.tennis.com/news/articles/umpire-directly-influenced-the-match-dzumhur-on-acapulco-default, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-041250934.html, https://sg.news.yahoo.com/tennis-dzumhur-faces-disciplinary-probe-040717711.html, https://newswingz.com/tennis-player-damir-dzumhur-faces-disciplinary-probe-fined-for-walking-off-court/, https://www.cnn.com/2021/03/17/tennis/damir-dzumhur-tennis-spt-intl
- q026: snippet 2; answer "78"; 2061 ms; urls: https://sabr.org/bioproj/person/dick-drago/, https://www.newsbreak.com/boston-500265/3217981015302-dick-drago-staple-of-red-sox-pitching-staff-in-1970s-dies-at-78, https://nypost.com/2023/11/06/sports/red-sox-world-series-pitcher-dick-drago-dead/, https://www.mlbtraderumors.com/2023/11/dick-drago-passes-away.html, https://www.foxnews.com/sports/ex-mlb-pitcher-dick-drago-dead?msockid=2f87a1687d5a69893437b9407c9d68d5
- q027: snippet 1; answer "Dentist"; 2467 ms; urls: https://aaregistry.org/story/james-zwerg-minister-and-activist-born/, https://www.factsnippet.com/site/facts-about-james-zwerg.html, https://albertearljr.com/james-zwerg/, https://tangietwoods.blog/2024/01/16/james-zwerg-civil-rights-activist/, https://everything.explained.today/James_Zwerg/
- q028: snippet 1; answer "$250,000"; 1835 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/, https://alchetron.com/Benny-Hinn, https://bijog.com/biography/benny-hinn/page-1
- q029: snippet 1; answer "March 24, 1998"; 2580 ms; urls: https://reference.org/facts/black_star_square/Pq2INJNz, https://en.wikipedia.org/wiki/Black_Star_Square, https://www.facebook.com/100051717494776/posts/-did-you-know-ghanas-independence-square-or-blackstars-square-is-the-largest-cit/1121471692920070/, https://everything.explained.today/Black_Star_Square/, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 2245 ms; urls: https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://www.wikiwand.com/en/Mirza_Hameedullah_Beg, https://everything.explained.today/M._H._Beg/, https://www.scribd.com/document/931381652/Chief-Justices-of-India, https://grokipedia.com/page/Mirza_Hameedullah_Beg
- q031: snippet 2; answer "Finn-Dorset"; 2329 ms; urls: https://en.wikipedia.org/wiki/Dolly_(sheep), https://www.britannica.com/biography/Which-breed-of-sheep-was-Dolly-genetically-related-to, https://www.wikiwand.com/en/Dolly_(sheep), https://www.britannica.com/topic/Dolly-cloned-sheep, https://en.wikipedia.org/wiki/Finn_Dorset
- q032: page 2; answer "Ghiyas-ud-din Balban."; 2308 ms; urls: https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://prepp.in/news/e-492-ghiyas-ud-din-balban-1266-1287-ad-important-ruler-of-the-mamluk-dynasty-medieval-india-history-notes, https://testbook.com/question-answer/for-the-first-time-in-the-history-of-the-sul--6290ab70826aeb31265ba5a0, https://grokipedia.com/page/Ulugh_Khan
- q033: page 4; answer "Julio Corzo"; 1926 ms; urls: https://simple.wikipedia.org/wiki/Carlos_Menem, https://www.scribd.com/document/891233703/Carlos-Menem-Biography-Facts-Britannica, https://www.britannica.com/biography/Carlos-Menem, https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://en.wikipedia.org/wiki/Carlos_Menem
- q034: snippet 2; answer "Lahore"; 1973 ms; urls: https://en.wikipedia.org/wiki/Portal:Pakistan/Selected_article/34, https://bahriatowncompany.wixsite.com/bahritown/post/bahria-town-private-limited-real-estate-development-company-in-karachi, https://everything.explained.today/Bahria_Town_Group/, https://www.wikiwand.com/en/Bahria_Town, https://everything.explained.today/%5C/Bahria_Town/
- q035: snippet 1; answer "Rajiv Gandhi"; 2031 ms; urls: https://www.researchgate.net/publication/355481810_A_Briefly_Description_About_Indira_Gandhi_National_Open_University, https://gallery.ignou.ac.in/index.php?/category/15, https://www.linkedin.com/jobs/who-was-the-chief-guest-at-the-first-convocation-of-indira-gandhi-national-open-university-in-1989-jobs, https://www.ignou.ac.in/viewFile/pdd/books/IGNOUPhotoBook_Part5.pdf, https://www.casemine.com/search/in/Who%2Bwas%2Bthe%2Bchief%2Bguest%2Bof%2Bthe%2Bfirst%2Bconvocation%2Bof%2BIndira%2BGandhi%2BNational%2BOpen%2BUniversity%2C%2BNew%2BDelhi%2C%2Bheld%2Bin%2B1989
- q036: not found; answer "15"; 1832 ms; urls: https://www.cricbuzz.com/player-match-highlights/22509/1/242/bowling, https://www.iplt20.com/videos/s-final-mi-vs-csk-dwayne-bravo-wicket-dcnu8e, https://iplt20stats.com/ipl-2019/chennai-super-kings/player/dwayne-bravo, https://www.cricinfo.com/series/ipl-2019-1165643/chennai-super-kings-vs-mumbai-indians-final-1181768/full-scorecard, https://cricketxi.com/indian-premier-league-2019/players/dwayne-bravo-158/
- q037: snippet 1; answer "221"; 1580 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://mapcarta.com/12945700, https://mapy.com/en/?source=osm&id=640976
- q038: snippet 1; answer "1878"; 2010 ms; urls: https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3, https://corregimientos.antioquia.gov.co/chigorodo/, https://en.wikipedia.org/wiki/Chigorod%C3%B3, https://www.wikidata.org/wiki/Q2088075, https://elliberal.com.co/municipios/chigorodo
- q039: snippet 5; answer "Devon Scout-Hale."; 1936 ms; urls: https://en.wikipedia.org/wiki/Good_News_About_Hell, https://www.usmagazine.com/entertainment/pictures/severance-season-1-recap-what-to-know-about-season-2/, https://variety.com/lists/severance-season-2-cast-new-characters/gemma-scout-ms-casey-dichen-lachman/, https://screenrant.com/severance-senator-wife-gabby-baby-william-pregnant-innies/, https://severance-tv.fandom.com/wiki/Devon_Scout-Hale
- q040: snippet 1; answer "48"; 1721 ms; urls: https://www.barnesandnoble.com/w/moonology-trade-messages-oracle-yasmin-boland/1143868184, https://elvitarot.com/blog/moonology-oracle-card-meanings/, https://www.spiritualityinhand.co.uk/product/moonology-messages-oracle-card-deck, https://www.tarot.nl/en/product/moonology-messages-oracle, /rebates/welcome?url=https%3a%2f%2fwww.abebooks.com%2fMoonology%25C3%25A2%25C2%25A2-Messages-Oracle-48-Card-Deck-Guidebook%2f32499634298%2fbd&murl=https%3a%2f%2faffiliates.abebooks.com%2fc%2f2003851%2f76887%2f2029%3fsharedid%3dbing%26u%3dhttps%253a%252f%252fwww.abebooks.com%252fMoonology%2525C3%2525A2%2525C2%2525A2-Messages-Oracle-48-Card-Deck-Guidebook%252f32499634298%252fbd%26subId1%3d&id=abebooks&name=abebooks&ra=2%&hash=963b2641b2aa197e3106d1b946d1174cea19c2d22eb58d0f5326c6a9777bacd2&network=ImpactRadius&pid=bingweb&exp=ERROR&expe=NOREWARDSCOOKIE&pig=418F6E9E2077433C926440925FCA9F57
- q041: snippet 1; answer "1984 to 1986"; 2054 ms; urls: https://everything.explained.today/Valery_Panov/, https://nanna.lib.umanitoba.ca/valery-panov-fonds, https://www.pressreader.com/uk/the-daily-telegraph/20250708/282381225556779, https://www.imdb.com/name/nm0659716/bio/, https://www.pressreader.com/usa/the-boston-globe/20250701/282033333191685
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 1809 ms; urls: https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://www.discogs.com/release/8834681-Machine-Girl-WLFGRL, https://rateyourmusic.com/release/ep/machine-girl/machine-girl-vs-machine-girl/, https://grokipedia.com/page/machine_girl
- q043: not found; answer "219"; 1296 ms; urls: none
- q044: snippet 1; answer "Eagle"; 1907 ms; urls: https://www.scotsconnection.com/clan_crests/agnew.htm, https://www.family-crests.com/agnew, https://tartanshop.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://www.scotclans.com/blogs/clans-a/clan-agnew-crest-coats-of-arms, https://scotstee.com/blogs/clan-agnew-tartans-crest-and-the-story-behind
- q045: snippet 4; answer "1.3"; 2122 ms; urls: https://minecraft.wiki/w/Third-person_view, https://www.wordplays.com/crossword-solver/minecraft-java-edition-third-person-view-bobbing-added-in-which-beta, https://www.wordplays.com/crossword-solver/mine-craft-Java-edition-third-person-view-bobbing-added-in-which-beta, https://minecraft.fandom.com/wiki/Java_Edition_Beta_1.3, https://www.curseforge.com/minecraft-bedrock/texture-packs/java-hvb-java-hands-and-view-bobbing
- q046: snippet 1; answer "2015"; 2127 ms; urls: https://brickranker.com/rankings/pieces/23714/ant, https://www.toysperiod.com/lego-set-reference/parts/animal-kingdom/creeping-and-crawling/23714_ant/, https://bricker.info/parts/23714, https://brickatlas.net/years, https://www.minifig-pictures.be/controler/c_FicheAnimal.php?Code=23714
- q047: snippet 1; answer "Hans Bohn"; 1612 ms; urls: https://en.wikipedia.org/wiki/Allegro_(typeface), https://www.youtube.com/watch?v=cKIy5XFVPow, https://letterlibrary.org/typeface/allegro-llt831-r831/, https://en-academic.com/dic.nsf/enwiki/2051330/, https://alchetron.com/Allegro-%28typeface%29
- q048: snippet 1; answer "1996"; 1729 ms; urls: https://www.facebook.com/fb-answers/thunder-road-dollywood-opening-year/, https://www.facebook.com/fb-answers/dollywood-thunder-road/, https://populartimelines.com/timeline/Dollywood/full, https://everything.explained.today/%5C/Dollywood/, https://www.tiktok.com/@nathansmalls22/video/7672863487634181406
- q049: not found; answer "10 years 3 months"; 2084 ms; urls: https://hawaiitennis.org/what-is-the-duration-of-coco-gauff-s-tennis-career.html, https://tennis-infinity.com/coco-gauff, https://thebiographybytes.com/coco-gauff/, https://factmandu.com/coco-gauff, https://www.forbes.com/sites/justinbirnbaum/2025/12/16/how-coco-gauff-wins-big-on-and-off-the-court/
- q050: not found; answer "Now, my son"; 2075 ms; urls: https://outlast.fandom.com/wiki/The_Passion_of_Father_Martin, https://www.imdb.com/title/tt2984660/characters/nm0032001, https://outlast-archive.fandom.com/wiki/The_Passion_of_Father_Martin, https://www.imdb.com/title/tt2984660/quotes/?item=qt4849343, https://outlast.fandom.com/wiki/Martin_Archimbaud
- q051: not found; answer "Marcelo Viana"; 3848 ms; urls: none
- q052: snippet 1; answer "31 December 1998"; 2394 ms; urls: https://en.wikipedia.org/wiki/Erling_Norvik, https://www.bornglorious.com/person/?pi=322151, https://prabook.com/web/erling.norvik/2423428, https://en-academic.com/dic.nsf/enwiki/597399, https://happyhappybirthday.net/en/age/erling-norvik-person_xyyefe
- q053: not found; answer "Kate Stoneman"; 1307 ms; urls: none
- q054: not found; answer "Rajendra Achyut Badwe"; 1347 ms; urls: none
- q055: not found; answer "Francisco de las Carreras"; 1955 ms; urls: https://reference.org/facts/Supreme_Court_of_Argentina/p09LDIo2, https://law.interactiveatlas.org/national-supreme-courts-last-resort/final-appeal-courts/supreme-court-of-justice-of-the-nation-argentina, https://en-academic.com/dic.nsf/enwiki/1316588, https://www.detailedpedia.com/wiki-Supreme_Court_of_Argentina, https://www.wikiwand.com/en/articles/Argentine_Supreme_Court
- q056: page 4; answer "13 March 2021"; 1949 ms; urls: https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://www.scobserver.in/journal/j-indu-malhotras-9-most-significant-judgments/, https://www.hindustantimes.com/india-news/praise-for-justice-indu-malhotra-days-before-her-retirement-101615401804749.html, https://www.scribd.com/document/631130919/Judgements-by-Justice-Indu-Malhotra, https://www.gktoday.in/indu-malhotra/
- q057: snippet 3; answer "Liverpool 2 - 1 Leicester"; 2051 ms; urls: https://www.statmuse.com/fc/ask?q=liverpool+vs+leicester+halftime+score+december%2C30%2C2022, https://www.transfermarkt.com/liverpool-fc_leicester-city/index/spielbericht/3838265, https://www.theguardian.com/football/live/2022/dec/30/liverpool-v-leicester-city-premier-league-live-score-updates, https://www.footballdatabase.eu/en/match/overview/2402678-liverpool-leicester, https://www.statmuse.com/fc/match/12-30-2022-liv-vs-lei-12185
- q058: page 3; answer "Meenakshi Balakrishnan"; 1921 ms; urls: https://awards.acm.org/lawler/award-recipients, https://www.bitsaa.org/news/18254, https://en.wikipedia.org/wiki/ACM_Eugene_L._Lawler_Award, https://www.youtube.com/watch?v=05VHKvlt6tU&ntb=1&msockid=e1ceb21ff26611f18c8724bf3e239548, https://awards.acm.org/about/2018-service-awards
- q059: page 1; answer "Carlo Balboni"; 2778 ms; urls: https://www.capitale.gouv.qc.ca/commemorations/monument-dante-alighieri/, https://questoapp.com/quebec/places-to-visit/monument-dante-alighieri, https://questoapp.com/fr/quebec/places-to-visit/monument-dante-alighieri, https://claudeyvonne.blogspot.com/2010/04/le-monument-dante-alighieri.html, https://artpublic.ville.quebec.qc.ca/oeuvres/buste-de-dante-alighieri/
- q060: page 1; answer "Josh Souza"; 2005 ms; urls: https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://beths-big-brotherseason1.fandom.com/wiki/The_Saboteur, https://big-brother-america.fandom.com/wiki/The_Saboteur, http://www.thefutoncritic.com/news/2010/06/29/who-is-the-big-brother-saboteur/20100629cbs01/, https://big-brother-fan.fandom.com/wiki/The_Saboteur
- q061: snippet 1; answer "Two."; 2058 ms; urls: https://academia-lab.com/encyclopedia/jose-figueres-ferrer/, https://www.bhamwiki.com/w/Henrietta_Boggs-MacGuire, https://www.alabamapioneers.com/a-lady-from-birmingham-became-a-first-lady-of-costa-rica-and-is-now-living-in-montgomery-alabama-2/, https://www.thoughtco.com/biography-of-jose-pepe-figueres-2136347, https://qcostarica.com/first-lady-of-the-revolution-the-henrietta-boggs-story/
- q062: snippet 1; answer "J.B.S. Haldane"; 1919 ms; urls: https://wellcomecollection.org/works/zdcptznd, https://www.jstor.org/stable/82622, /rebates/welcome?url=https%3a%2f%2fwww.newspapers.com%2farticle%2fthe-guardian-darwin-medal-for-professor%2f94511135%2f&murl=https%3a%2f%2fwww.jdoqocy.com%2fclick-9069228-11455311%3furl%3dhttps%253a%252f%252fwww.newspapers.com%252farticle%252fthe-guardian-darwin-medal-for-professor%252f94511135%252f%26afsrc%3d1%26SID%3d&id=newspapers&name=newspapers&ra=20%&hash=10bf38600ff20742b9cf8245141f05e03352eaf6a8110914aed98888f9c741b9&network=CJ&pid=bingweb&exp=ERROR&expe=NOREWARDSCOOKIE&pig=5C35DE9D52D34535A29CA0FDF970181A, https://en.wikipedia.org/wiki/Darwin%E2%80%93Wallace_Medal, https://www.nndb.com/honors/028/000111692/
- q063: not found; answer "3"; 1953 ms; urls: https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7, https://www.usnwcarchives.org/repositories/2/resources/212, https://ancestors.familysearch.org/en/M711-M16/adm.-charles-phillip-snyder-1879-1964, https://everything.explained.today/Charles_P._Snyder_(admiral)/, https://alchetron.com/Charles-P-Snyder-(admiral)
- q064: snippet 1; answer "1986"; 2248 ms; urls: https://gender.stanford.edu/news/remembering-deborah-rhode, https://gender.stanford.edu/people/deborah-l-rhode, https://gender.stanford.edu/people/adrian-daub/former-directors, https://exhibits.stanford.edu/feminist/feature/clayman-institute-timeline, https://historicalsociety.stanford.edu/deborah-rhode
- q065: not found; answer "March 1925"; 1302 ms; urls: none
- q066: page 1; answer "New York City"; 2011 ms; urls: https://archive.org/details/unveilingshirinn00fran, https://everything.explained.today/Shirin_Neshat/, https://www.richardsaltoun.com/artists/937-shirin-neshat/bibliography/, https://franklinfurnace.hemi.press/chapter/shirin-neshat/, https://dirimart.com/usr/library/documents/main/shirin-neshat_cv_en.pdf
- q067: snippet 2; answer "4"; 1941 ms; urls: https://demonssouls.wiki.fextralife.com/Half_Moon_Grass, https://demonssouls.wikidot.com/grass-farming, https://www.demonssouls.com/Grass_Farming, https://www.reddit.com/r/demonssouls/comments/lknq9e/best_farming_spot_for_half_moon_grass/, https://www.demonssouls.com/Half_Moon_Grass
- q068: not found; answer "February 24th, 1953"; 1885 ms; urls: https://corregimientos.antioquia.gov.co/taraza/, https://vexillology.miraheze.org/wiki/Municipality_of_Taraz%C3%A1, https://www.fotw.info/flags/co-anttz.html, https://en.wikipedia.org/wiki/Taraz%C3%A1, https://mapy.com/en/?source=osm&id=13197658
- q069: snippet 1; answer "Gilgit"; 1915 ms; urls: https://testpointpk.com/v2.testpoint.pk/public/mcqs/63897/gashoo-lake-is-located-in, https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in-, https://www.collegesidekick.com/study-docs/24333180, https://mcqsplanet.com/2024/01/30/gashoo-lake-is-located-in___/, https://www.facebook.com/TourTreka/posts/gasho-lake-situated-in-sai-bala-valley-gilgit-at-elevation-of-9440-ft-and-connec/194641215437203/
- q070: page 5; answer "Sherrill"; 1964 ms; urls: https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html, https://cen.acs.org/articles/96/i2/Francis-P-Garvan-John-M.html, https://cen.acs.org/articles/95/i1/Francis-P-Garvan-John-M.html, https://www.wikidata.org/wiki/Q11203265, https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal
- q071: not found; answer "March 1958."; 1940 ms; urls: https://www.nepm.org/jazz-world/2017-11-27/george-avakian-legendary-record-producer-1919-2017, https://www.discogs.com/artist/255753-George-Avakian, https://www.jazztimes.com/features/tributes-and-obituaries/george-avakian-dies/, https://jazzblues.eu/2017/11/23/george-avakian-dies-at-98-video-interview/, https://www.nytimes.com/2017/11/22/obituaries/george-avakian-dead-record-producer-and-talent-scout.html
- q072: not found; answer "Nelson and Winnie."; 2056 ms; urls: https://qa.answers.com/entertainment/Who_was_the_twins_on_the_Cosby_show, https://www.borderlandbound.com/00222661-the-identical-duo/, https://www.borderlandbound.com/00236813-where-are-the/, https://thecosbyshoww.fandom.com/wiki/Characters, https://www.facebook.com/groups/955190438715411/posts/1550236922544090/
- q073: snippet 2; answer ""Clint Eastwood.""; 2375 ms; urls: https://en.wikipedia.org/wiki/Vivienne_Westwood, https://www.kerrytaylorauctions.com/auction/lot/lot-243---a-rare-vivienne-westwood-dress-clint-eastwood-collection-autumn-winter-1984-85/?lot=34555&sd=1, https://www.ngv.vic.gov.au/explore/collection/work/66840/, https://www.viviennewestwood.com/en-us/westwood-world/the-story-so-far/, https://www.vam.ac.uk/articles/vivienne-westwood-a-taste-for-the-past
- q074: snippet 5; answer "GigaPOWERS"; 1958 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://oilandgasnewsonline.com/Article/33779/GigaPowers_delves_deep_into_reservoirs
- q075: not found; answer "October 9, 1952"; 1284 ms; urls: none
- q076: snippet 3; answer "2005"; 1961 ms; urls: https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://pt.wikipedia.org/wiki/Edward_A._Irving, https://kids.kiddle.co/Edward_A._Irving, https://www.scribd.com/document/430569775/IRVING, https://www.geolsoc.org.uk/about-us/society-awards/wollaston-medal/
- q077: snippet 1; answer "1786"; 1972 ms; urls: https://corregimientos.antioquia.gov.co/san-carlos/, https://www.emis.com/php/company-profile/CO/Municipality_of_San_Carlos_-_Antioquia_en_3046299.html, https://alchetron.com/San-Carlos%2C-Antioquia, https://en-academic.com/dic.nsf/enwiki/1192541, https://es.scribd.com/document/554313811/San-Carlos
- q078: not found; answer "24 August 1942"; 2036 ms; urls: https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://grokipedia.com/page/Otto_Georg_Thierack, https://en-academic.com/dic.nsf/enwiki/1983630
- q079: snippet 2; answer "physics"; 1827 ms; urls: https://handwiki.org/wiki/Biography:Kiyoshi_Oka, http://988.com/detail/scientists/oka_kiyoshi.html, https://grokipedia.com/page/kiyoshi_oka, https://en-academic.com/dic.nsf/enwiki/219047, https://www.nara-wu.ac.jp/aic/gdb/nwugdb/oka/shoukai/bio_eng.html
- q080: snippet 1; answer "2010"; 1737 ms; urls: https://me.utexas.edu/news/826-professor-john-goodenough-elected-royal-society-foreign-member?highlight=WyJ0aGUiLCJmZWxsb3dzaGlwIl0=, https://handwiki.org/wiki/Biography:John_B._Goodenough, https://cockrell.utexas.edu/news/englands-royal-society-elects-john-goodenough-to-membership/, https://en.wikipedia.org/wiki/List_of_Fellows_of_the_Royal_Society_elected_in_2010, https://www.hellenicaworld.com/USA/Person/en/JohnBGoodenough.html
- q081: snippet 2; answer "2022"; 1986 ms; urls: https://www.harvard.edu/about/history/honorary-degrees/, https://www.sipa.columbia.edu/communities-connections/faculty/rt-hon-dame-jacinda-ardern, https://www.mindfood.com/article/jacinda-ardern-taking-up-new-role-at-harvard-university/, https://www.harvardmagazine.com/2022/05/harvard-commencement-honorands-2022, https://indiannewslink.co.nz/harvard-to-honour-ardern-with-honorary-degree/
- q082: snippet 1; answer "#blacklivesmatter"; 1932 ms; urls: https://americandialect.org/2014-word-of-the-year-is-blacklivesmatter/, https://en.wikipedia.org/wiki/List_of_American_Dialect_Society%27s_Words_of_the_Year, https://en.wiktionary.org/wiki/Appendix:American_Dialect_Society_words_of_the_year, https://americandialect.org/woty/all-of-the-words-of-the-year-1990-to-present/, https://www.essence.com/news/blacklivesmatter-2014-word-year-american-dialect-society/
- q083: not found; answer "5"; 2011 ms; urls: https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0360694, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0370113, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0357764, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0371615, https://archives.metopera.org/MetOperaSearch/record.jsp?dockey=0374755
- q084: snippet 1; answer "1902"; 1827 ms; urls: https://en.wikipedia.org/wiki/Hod_Stuart, https://reference.org/facts/Hod_Stuart/Vl1XbzXc, https://nb.findagrave.com/memorial/21347992/william_hodgson-stuart, https://alchetron.com/Hod-Stuart, https://newmindspace.blogspot.com/2011/11/playing-career-of-hod-stuart.html
- q085: snippet 1; answer "2001"; 1833 ms; urls: https://www.sourcewatch.org/index.php/Tim_Griffin, https://leadershipataglance.org/list/view.html?tid=272, https://www.justice.gov/archive/usao/are/news/2006/december/12152006.pdf, https://simple.wikipedia.org/wiki/Tim_Griffin, https://timgriffinforcongress.com/tim
- q086: snippet 3; answer "1816"; 1844 ms; urls: https://www.wikidata.org/wiki/Q1577790, https://reference.org/facts/Motavita/AAk3ge9b, https://alchetron.com/Motavita, https://situr.boyaca.gov.co/centro/municipio-de-motavita/, https://www.aptologia.com/historia-de/motavita
- q087: snippet 1; answer "20 April 1922"; 2848 ms; urls: https://wiki2.org/en/Chanie_Rosenberg, https://everything.explained.today/Chanie_Rosenberg/, https://en.wikipedia.org/wiki/Chanie_Rosenberg, https://www.marxists.org/history/etol/writers/rosenberg/biog/gluckstein.html, https://www.counterfire.org/article/chanie-rosenberg-1922-2021/
- q088: snippet 3; answer "P. Dhanapal"; 1806 ms; urls: https://www.newindianexpress.com/states/tamil-nadu/2012/oct/29/jayaraman-elected-tn-assembly-deputy-speaker-419935.html, https://www.business-standard.com/article/pti-stories/jayaraman-elected-tn-assembly-deputy-speaker-112102900364_1.html, https://indianexpress.com/article/news-archive/web/tamil-nadu-assembly-speaker-resigns/, https://www.dtnext.in/ampstories/tamilnadu-election-2026/tamilnadu-election-2026-webstories/in-pics-tamil-nadu-assembly-speakers-from-1952-to-the-present, https://en.wikipedia.org/wiki/List_of_Speakers_of_the_Tamil_Nadu_Legislative_Assembly
- q089: not found; answer "0"; 2007 ms; urls: https://academyofcheese.org/search/How+many+people+won+the+Arab+Creativity+Oscar+before+Mishary+Alafasy%3F/, https://knom.org/search/How%20many%20people%20won%20the%20Arab%20Creativity%20Oscar%20before%20Mishary%20Alafasy, https://en.wikipedia.org/wiki/Mishari_bin_Rashid_Alafasy, https://www.wordplays.com/crossword-solver/How-many-people-won-the-Arab-Creativity-Oscar-before-Mishary-Alafasy%3F, https://arabthought.org/en/arab-award-platform/award?id=144&urlTitle=arab-creativity-award
- q090: snippet 1; answer "Jawaharlal Nehru"; 1955 ms; urls: https://grokipedia.com/page/Government_Medical_College,_Srinagar, https://everything.explained.today/Government_Medical_College%2C_Srinagar/, https://www.instagram.com/popular/government-medical-college-srinagar-history-foundation-stone-laid-by-jawaharlal-nehru-13-june-1957/, https://future-mbbs.com/india/gmc-srinagar/, https://scientiaeducare.com/government-medical-college-srinagar/
- q091: not found; answer "5"; 1852 ms; urls: https://www.showstudio.com/contributors/junya_watanabe, https://www.showstudio.com/contributors/junya-watanabe-man, https://thefashiondb.com/people/junya-watanabe, https://www.top-fashion-designers.info/junya-watanabe.html, https://www.fmdb.com/brands/junya-watanabe/
- q092: snippet 2; answer "En Marche!"; 1814 ms; urls: https://grokipedia.com/page/Renaissance_(French_political_party), https://modeldiplomat.com/learn/glossary/emmanuel-macron, https://www.politico.eu/article/emmanuel-macron-party-change-name-renaissance/, https://everything.explained.today/La_Republique_En_Marche!/, https://www.lemonde.fr/en/politics/article/2022/09/17/renaissance-emmanuel-macron-s-smaller-than-expected-new-party_5997317_5.html
- q093: snippet 1; answer "Pankaj Singh Pundir"; 1945 ms; urls: https://en.bharatpedia.org/wiki/Sher_Singh_Rana, https://www.famousfix.com/topic/sher-singh-rana, https://everything.explained.today/Sher_Singh_Rana/, https://www.wikiwand.com/en/Sher_Singh_Rana, https://wiki.gudq.com/p/sher-singh-rana-230-2657839
- q094: snippet 2; answer "Adelboden"; 1989 ms; urls: https://en.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://de.wikipedia.org/wiki/Rolf_Zurbr%C3%BCgg, https://www.wikidata.org/wiki/Q2163905, https://prabook.com/web/rolf.zurbrugg/1928030, https://www.wikiwand.com/en/Rolf_Zurbr%C3%BCgg
- q095: snippet 1; answer "Columbia High School"; 1856 ms; urls: https://en.wikipedia.org/wiki/Richard_Meier, https://www.hamptons20centurymodern.org/richard-meier, https://innovatives.blog/richard-meier-architect-high-school, https://www.facebook.com/fb-answers/richard-meier-high-school-attended/, https://grokipedia.com/page/Richard_Meier
- q096: not found; answer "Pathankot"; 1852 ms; urls: https://www.ijtema.net/en/about/ijtema, https://archive.org/download/proceeding-of-jamaat-e-islami-vol-4/Proceeding%20of%20Jamaat%20e%20Islami%20-%20Vol%204.pdf, https://docslib.org/doc/3564831/historical-narrative-of-jamaat-e-islami-hind-volume-1-first, https://jamaateislamihind.org/eng/history-new/, https://jamaateislamihind.org/eng/history-timeline/
- q097: snippet 2; answer "2014"; 1821 ms; urls: https://handwiki.org/wiki/Biography:Peter_Scholze, https://www.geni.com/people/Peter-Scholze/6000000127162090015, https://www.factsnippet.com/site/facts-about-peter-scholze.html, https://www.mpim-bonn.mpg.de/de/node/11554, https://www.mpim-bonn.mpg.de/node/8491/
- q098: snippet 1; answer "new work"; 2046 ms; urls: https://www.mutualart.com/Exhibition/Helmut-Lang/8423EE73FC52CC10, https://purple.fr/diary/helmut-lang-new-work-exhibition-sperone-westwater-gallery-new-york/, https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://www.speronewestwater.com/exhibitions/helmut-lang4, https://i-d.co/article/helmut-lang-on-his-new-body-of-work-and-transformation/
- q099: page 2; answer "University of California, Berkeley"; 2246 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html, https://handwiki.org/wiki/Biography:Allene_Jeanes, https://link.springer.com/chapter/10.1007/978-3-031-75526-2_16
- q100: snippet 1; answer "Benjamin Netanyahu"; 2544 ms; urls: https://israelpedia.org/article/prime-ministers-of-israel, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://www.jagranjosh.com/general-knowledge/benjamin-netanyahu-biography-1820006745-1, https://theisrael.foundation/prime-ministers, https://www.timesofisrael.com/netanyahu-officially-makes-israeli-history-as-longest-serving-prime-minister/
