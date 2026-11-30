# Referee run search-qa-2026-11-30T11-26-57-864Z

- Set: search-qa
- Date: 2026-11-30T12:50:03.441Z
- Version: 0.3.4+nogit
- Machine: darwin 25.6.0 arm64, node v22.23.5, 3 cpus
- Passed: 100/100
- searchqa.found: 2
- searchqa.foundUpperBound: 5
- searchqa.notFound: 95
- searchqa.failed: 0
- searchqa.noResults: 0
- searchqa.engineWarnings: 100
- searchqa.medianMs: 11233.5
- searchqa.p95Ms: 13332

## Method

- This check is a strict proxy: the exact answer string must be in a top-five snippet (pages count only toward the upper bound), and no model judges it.
- Two numbers. `searchqa.found` counts questions whose answer is in a top-five snippet; it is the headline and the gated number. `searchqa.foundUpperBound` counts questions whose answer is in a snippet or in one of those five pages; it is an upper bound and is not gated.
- Why the page number is only an upper bound: on a hand-checked sample of 29 on-subject pages that contained the answer string but did not answer the question, the page check still counted 11 of 29, while it found 28 of 29 pages that did answer. Page hits over-count.
- A snippet hit needs only the answer. A page hit also needs the answer within 30 words of two distinctive question terms (question words minus a small English stopword list, words under three letters and the answer's own words; all of them if the question has fewer than two), so a bare "7" or "none" elsewhere on the page does not count. So a short answer such as a year or a small number can match a snippet that does not answer the question: on 15 hand-written on-subject snippets that contained the answer string without answering, 14 counted. How often real searches return such snippets was not measured.
- On a list or table page the award or year is often only in the page title or a section heading, far from the row that answers. So the distinctive words of the page `<title>` and of the nearest h1-h3 heading above the answer count as present in every window. They never stand in for the answer itself, which must be in the page body. The body leaves out the title and any element with the `hidden` attribute; text hidden by a style or a class still counts.
- Short answers are held to the body: a number (decimals and years included), a number word (one to twenty, the tens, hundred, thousand, million, billion), "none", "zero", or anything of four characters or fewer after normalisation. For these, a page hit needs two distinctive question terms within 30 words in the body text itself. Title and heading words do not count as present, and question terms that are also in the page title do not count at all, since they name the page's subject and appear all over it. Without this, a year or a small number on a page about the right subject matched by chance. Longer answers (names, phrases, tags) keep the title and heading rule above.
- Remaining risk: a short answer can still match by chance when it sits near two question terms that are not the page subject, and a correct page that words the context differently, or whose title holds most of the question, is missed. A paraphrase or a number written as a word counts as not found.
- Refused searches show up as `searchqa.noResults` (questions whose search returned no results) and `searchqa.engineWarnings` (questions whose search reported at least one engine warning, such as a block or rate limit). A question with no results scores as not found; a question with an engine warning is scored on whatever results came back.
- Search time is the search's own reported `total_time_ms` (else `response_time_ms`); process start and the referee's page fetches are not in it. Searches that crashed, timed out or returned a tool error are left out of the times; a search that answered with an empty set is timed.
- Normalisation, applied to the answer and the text alike: compatibility decomposition with diacritics removed (Džumhur = Dzumhur); lowercase; HTML entities decoded in snippets and pages; an ordinal superscript joined to its number (24<sup>th</sup>) and any other superscript, such as a footnote marker, split from the word before it; dates in the forms "20 May 1992", "20th (of) May, 1992", "May 20(th), 1992" and "1992-05-20" read as one date, and "March 1925" reads as that month, so it is found inside "25 March 1925" (English month names and three-letter abbreviations only); thousands separators dropped (1,078,692 = 1078692); all punctuation removed except a decimal point between digits, which also drops surrounding quotes and a trailing period; whitespace collapsed. The answer must appear as whole words.
- Not normalised: number words are not equated with digits ("four times" does not match "4 times"), and a unit joined to its number is not split ("1270 mm" does not match "1,270mm").

| Task | Result | Exit | ms | Outcome |
| --- | --- | --- | --- | --- |
| q001 | pass | 0 | 47098 | not_found |
| q002 | pass | 0 | 41278 | not_found |
| q003 | pass | 0 | 51612 | not_found |
| q004 | pass | 0 | 112243 | not_found |
| q005 | pass | 0 | 30223 | found_page |
| q006 | pass | 0 | 29449 | not_found |
| q007 | pass | 0 | 36452 | not_found |
| q008 | pass | 0 | 51065 | not_found |
| q009 | pass | 0 | 6570 | not_found |
| q010 | pass | 0 | 41325 | not_found |
| q011 | pass | 0 | 85695 | not_found |
| q012 | pass | 0 | 77640 | not_found |
| q013 | pass | 0 | 51900 | not_found |
| q014 | pass | 0 | 17813 | not_found |
| q015 | pass | 0 | 89556 | not_found |
| q016 | pass | 0 | 36162 | not_found |
| q017 | pass | 0 | 78738 | not_found |
| q018 | pass | 0 | 58791 | not_found |
| q019 | pass | 0 | 32818 | not_found |
| q020 | pass | 0 | 32201 | not_found |
| q021 | pass | 0 | 80378 | not_found |
| q022 | pass | 0 | 34002 | not_found |
| q023 | pass | 0 | 39531 | not_found |
| q024 | pass | 0 | 22949 | found_snippet |
| q025 | pass | 0 | 32691 | not_found |
| q026 | pass | 0 | 65082 | not_found |
| q027 | pass | 0 | 30873 | not_found |
| q028 | pass | 0 | 32627 | found_snippet |
| q029 | pass | 0 | 41114 | not_found |
| q030 | pass | 0 | 34930 | not_found |
| q031 | pass | 0 | 13013 | not_found |
| q032 | pass | 0 | 30671 | found_page |
| q033 | pass | 0 | 75170 | not_found |
| q034 | pass | 0 | 45662 | not_found |
| q035 | pass | 0 | 32500 | not_found |
| q036 | pass | 0 | 38816 | not_found |
| q037 | pass | 0 | 32735 | not_found |
| q038 | pass | 0 | 80736 | not_found |
| q039 | pass | 0 | 31218 | not_found |
| q040 | pass | 0 | 44511 | not_found |
| q041 | pass | 0 | 91367 | not_found |
| q042 | pass | 0 | 35260 | not_found |
| q043 | pass | 0 | 39139 | not_found |
| q044 | pass | 0 | 79975 | not_found |
| q045 | pass | 0 | 34001 | not_found |
| q046 | pass | 0 | 33007 | not_found |
| q047 | pass | 0 | 88961 | not_found |
| q048 | pass | 0 | 32481 | not_found |
| q049 | pass | 0 | 51102 | not_found |
| q050 | pass | 0 | 84205 | not_found |
| q051 | pass | 0 | 30830 | not_found |
| q052 | pass | 0 | 32800 | not_found |
| q053 | pass | 0 | 26794 | not_found |
| q054 | pass | 0 | 38110 | not_found |
| q055 | pass | 0 | 31195 | not_found |
| q056 | pass | 0 | 36987 | not_found |
| q057 | pass | 0 | 78882 | not_found |
| q058 | pass | 0 | 88085 | not_found |
| q059 | pass | 0 | 80296 | not_found |
| q060 | pass | 0 | 28528 | found_page |
| q061 | pass | 0 | 40584 | not_found |
| q062 | pass | 0 | 119336 | not_found |
| q063 | pass | 0 | 41174 | not_found |
| q064 | pass | 0 | 85512 | not_found |
| q065 | pass | 0 | 37076 | not_found |
| q066 | pass | 0 | 37725 | not_found |
| q067 | pass | 0 | 35090 | not_found |
| q068 | pass | 0 | 37817 | not_found |
| q069 | pass | 0 | 30669 | not_found |
| q070 | pass | 0 | 87010 | not_found |
| q071 | pass | 0 | 40516 | not_found |
| q072 | pass | 0 | 87073 | not_found |
| q073 | pass | 0 | 35568 | not_found |
| q074 | pass | 0 | 87694 | not_found |
| q075 | pass | 0 | 41740 | not_found |
| q076 | pass | 0 | 87015 | not_found |
| q077 | pass | 0 | 83413 | not_found |
| q078 | pass | 0 | 43978 | not_found |
| q079 | pass | 0 | 83654 | not_found |
| q080 | pass | 0 | 34113 | not_found |
| q081 | pass | 0 | 33934 | not_found |
| q082 | pass | 0 | 29058 | not_found |
| q083 | pass | 0 | 41724 | not_found |
| q084 | pass | 0 | 84126 | not_found |
| q085 | pass | 0 | 85380 | not_found |
| q086 | pass | 0 | 81612 | not_found |
| q087 | pass | 0 | 38211 | not_found |
| q088 | pass | 0 | 28497 | not_found |
| q089 | pass | 0 | 40871 | not_found |
| q090 | pass | 0 | 37675 | not_found |
| q091 | pass | 0 | 43174 | not_found |
| q092 | pass | 0 | 40920 | not_found |
| q093 | pass | 0 | 34711 | not_found |
| q094 | pass | 0 | 36975 | not_found |
| q095 | pass | 0 | 41599 | not_found |
| q096 | pass | 0 | 28014 | not_found |
| q097 | pass | 0 | 36288 | not_found |
| q098 | pass | 0 | 36564 | not_found |
| q099 | pass | 0 | 31615 | not_found |
| q100 | pass | 0 | 28642 | not_found |

## Details

- q001: not found; answer "Nine"; 10589 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/, https://www.theguardian.com/science/2020/nov/18/nasa-landing-astronauts-moon-by-2024-unlikely, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9
- q002: not found; answer "University of Chile"; 8753 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q003: not found; answer "four times"; 9270 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q004: not found; answer "Wolf's Prairie"; 12458 ms; urls: https://dictionary.cambridge.org/dictionary/english/original, https://dictionary.cambridge.org/us/dictionary/english/original, https://www.youtube.com/watch?v=hkqyuVOi3fU, https://www.merriam-webster.com/dictionary/original, https://www.merriam-webster.com/thesaurus/original
- q005: page 1; answer "John Skelton"; 9159 ms; urls: https://en.wikipedia.org/wiki/Edward_James, https://www.wikidata.org/wiki/Q196055, https://www.hmdb.org/m.asp?m=146985, https://www.findagrave.com/memorial/90917390/edward_william_frank-james, https://eltiempodelaltiplano.com/estado/edward-frank-willis-james-la-historia-del-artista-que-se-enamoro-de-slp/
- q006: not found; answer "Karachi, Pakistan"; 13332 ms; urls: https://en.m.wikipedia.org/wiki/City, https://a836-citypay.nyc.gov/, https://en.m.wikipedia.org/wiki/Holmes,_New_York, https://www.merriam-webster.com/dictionary/city, https://www.city-data.com/
- q007: not found; answer "20 May 1992"; 9112 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://todaydateandtime.com/, https://www.daysoftheyear.com/
- q008: not found; answer "none"; 10784 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q009: not found; answer "Electronics Engineer"; 3330 ms; urls: https://forum.freecad.org/viewtopic.php?t=13658, https://forum.freecad.org/viewtopic.php?t=21425, https://forum.freecad.org/viewtopic.php?t=74980, https://forum.freecad.org/viewtopic.php?t=54693, https://forum.freecad.org/viewforum.php?f=12
- q010: not found; answer "1898"; 12190 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q011: not found; answer "Brian T. Burgess"; 13903 ms; urls: https://www.case.org/, https://www.case.org/about-case, https://www.occourts.org/online-services/case-access, https://eams.dwc.ca.gov/WebEnhancement/, https://casenumberlookup.com/
- q012: not found; answer "A crab and Heracles"; 8796 ms; urls: https://kos.com/, https://kos.wps.cn/, https://kos.gr/, https://www.kos.net/, https://en.wikipedia.org/wiki/Kos
- q013: not found; answer "7"; 9945 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q014: not found; answer "1948"; 10776 ms; urls: http://arxiv.org/abs/1411.4413v2, http://arxiv.org/abs/2601.07595v3, http://arxiv.org/abs/2403.03004v1, http://arxiv.org/abs/2608.11620v2, http://arxiv.org/abs/2610.20276v1
- q015: not found; answer "1270 mm"; 8980 ms; urls: https://wheelbase.io/, https://en.wikipedia.org/wiki/Wheelbase, https://www.wheelbasepro.com/, https://dashboard.wheelbasepro.com/login, https://xnmotors.com/en/knowledge/understanding-the-term-wheelbase-in-cars
- q016: not found; answer "Edward Teller"; 9552 ms; urls: https://en.wikipedia.org/wiki/South_Korean_won, https://dictionary.cambridge.org/dictionary/english/won, https://en.wikipedia.org/wiki/Won, https://www.merriam-webster.com/dictionary/won, https://www.merriam-webster.com/thesaurus/won
- q017: not found; answer "Charles Frank"; 8936 ms; urls: https://www.scientist.com/, https://en.m.wikipedia.org/wiki/Scientist, https://dictionary.cambridge.org/dictionary/english/scientist, https://en.m.wikipedia.org/wiki/Albert_Einstein, https://www.famousscientists.org/popular/
- q018: not found; answer "Ovidiu Savin"; 8283 ms; urls: https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded, https://www.dictionary.com/browse/awarded, https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded
- q019: not found; answer ""Saint-Gral Labyrinth""; 9252 ms; urls: https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/, https://nameberry.com/
- q020: not found; answer "1985"; 8770 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q021: not found; answer "Norberto Raffo"; 7977 ms; urls: https://www.racing.com/, https://en.wikipedia.org/wiki/Racing, https://www.crazygames.com/t/racing, https://www.msn.com/en-us/play/racing, https://www.drifted.com/racing-games/
- q022: not found; answer "1954"; 10149 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q023: not found; answer "Carl Preser"; 8107 ms; urls: https://dictionary.cambridge.org/dictionary/english/wrote, https://dictionary.cambridge.org/us/dictionary/english/wrote, https://en.wiktionary.org/wiki/wrote, https://www.merriam-webster.com/dictionary/wrote, https://twominenglish.com/wrote-or-written/
- q024: snippet 1; answer "Covid"; 8669 ms; urls: https://en.wikipedia.org/wiki/2020, https://en.wikipedia.org/wiki/2020_in_the_United_States, https://www.history.com/a-year-in-history/2020, https://www.onthisday.com/date/2020, https://abcnews.com/2020
- q025: not found; answer "Damir Dzumhur"; 9168 ms; urls: https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://babynames.com/, https://nameberry.com/, https://namemc.com/
- q026: not found; answer "78"; 8761 ms; urls: https://dictionary.cambridge.org/dictionary/english/age, https://en.wikipedia.org/wiki/Age, https://www.calculator.net/age-calculator.html, https://www.theage.com.au/, https://www.calculatorsoup.com/calculators/time/age-calculator.php
- q027: not found; answer "Dentist"; 9032 ms; urls: https://en.wikipedia.org/wiki/James_(band), https://en.wikipedia.org/wiki/James, https://www.biblegateway.com/passage/?search=James%201&version=NIV, https://biblehub.com/james/, https://www.biblegateway.com/passage/?search=James%201&version=KJV
- q028: snippet 1; answer "$250,000"; 8062 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/, https://alchetron.com/Benny-Hinn, https://bijog.com/biography/benny-hinn/page-1
- q029: not found; answer "March 24, 1998"; 9306 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q030: not found; answer "1 year and 24 days"; 8747 ms; urls: https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/length, https://en.wikipedia.org/wiki/Length, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD/length, https://www.geeksforgeeks.org/maths/length-width-height/, https://www.iciba.com/word?w=length
- q031: not found; answer "Finn-Dorset"; 3700 ms; urls: https://www.humancloning.org/what-dolly-the-sheep-changed/, https://www.sciencemediacentre.co.nz/2008/12/05/smc-backgrounder-cloning-beyond-dolly-the-sheep/, https://en.wikipedia.org/wiki/Breed, https://dictionary.cambridge.org/dictionary/english/breed, https://www.akc.org/dog-breeds/
- q032: page 3; answer "Ghiyas-ud-din Balban."; 8693 ms; urls: https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://reference.org/facts/Ulugh_Khan/2c0S0QJr, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://military-history.fandom.com/wiki/Ulugh_Khan, https://everything.explained.today/Ulugh_Khan/
- q033: not found; answer "Julio Corzo"; 8485 ms; urls: https://en.wikipedia.org/wiki/Carlos_(given_name), https://en.wikipedia.org/wiki/San_Carlos,_California, https://es.wikipedia.org/wiki/Carlos, https://momlovesbest.com/carlos-name-meaning, https://www.youtube.com/@carlhoos
- q034: not found; answer "Lahore"; 8713 ms; urls: https://www.seattle.gov/, https://www.seattle.gov/city-light/, https://en.wikipedia.org/wiki/Seattle, https://cityu.edu/, https://services.seattle.gov/portal/customization/seattle/welcome.aspx
- q035: not found; answer "Rajiv Gandhi"; 9523 ms; urls: https://chief.com/, https://chief.com/explore, https://members.chief.com/login, https://en.wikipedia.org/wiki/Chief, https://dictionary.cambridge.org/dictionary/english/chief
- q036: not found; answer "15"; 8339 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q037: not found; answer "221"; 8987 ms; urls: https://en.wikipedia.org/wiki/2022, https://en.wikipedia.org/wiki/2022_in_the_United_States, https://simple.wikipedia.org/wiki/2022, https://www.samhsa.gov/data/data-we-collect/nsduh-national-survey-drug-use-and-health/national-releases/2022, https://www.onthisday.com/date/2022
- q038: not found; answer "1878"; 8986 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q039: not found; answer "Devon Scout-Hale."; 11330 ms; urls: https://mark.com/, https://en.wikipedia.org/wiki/Mark, https://en.wikipedia.org/wiki/The_Mark_(2027_film), https://dictionary.cambridge.org/dictionary/english/mark, https://www.biblegateway.com/passage/?search=mark%201&version=NIV
- q040: not found; answer "48"; 11570 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q041: not found; answer "1984 to 1986"; 11552 ms; urls: https://between.us/, https://dictionary.cambridge.org/dictionary/english/between, https://en.wikipedia.org/wiki/Between_(TV_series), https://www.merriam-webster.com/dictionary/between, https://www.vocabulary.com/dictionary/between
- q042: not found; answer "MACHINE GIRL VS MACHINE GIRL"; 11599 ms; urls: https://www.merriam-webster.com/dictionary/EP, https://soundcamps.com/blog/what-is-an-ep/, https://www.ep.com/company/about-us/, https://my.ep.com/, https://www.ep.com/
- q043: not found; answer "219"; 14412 ms; urls: https://population.io/, https://www.census.gov/popclock/, https://www.census.gov/popclock/print.php?component=counter, https://en.wikipedia.org/wiki/List_of_countries_and_dependencies_by_population, https://en.wikipedia.org/wiki/World_population
- q044: not found; answer "Eagle"; 11011 ms; urls: https://crest.com/en-us, https://crest.com/en-us/oral-care-products, https://ca.crest.com/en-ca, https://www.crest-approved.org/, https://en.wikipedia.org/wiki/Crest_(toothpaste)
- q045: not found; answer "1.3"; 11418 ms; urls: https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/version, https://dictionary.cambridge.org/dictionary/english/version, https://www.merriam-webster.com/dictionary/version, https://baike.baidu.com/item/version/1684222, https://www.iciba.com/word?w=version
- q046: not found; answer "2015"; 11287 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year
- q047: not found; answer "Hans Bohn"; 11363 ms; urls: https://miamievents.org/sports/, https://seatgeek.com/cities/miami/sports?msockid=35b07a99b3bb6c6121c162b8b25b6db2, https://seatgeek.com/cities/miami/sports/this-weekend?msockid=35b07a99b3bb6c6121c162b8b25b6db2, https://www.yelp.com/search?find_desc=Sport+Events&find_loc=Miami%2C+FL&msockid=35b07a99b3bb6c6121c162b8b25b6db2, https://www.vividseats.com/geo/usa/fl/miami/sports?msockid=35b07a99b3bb6c6121c162b8b25b6db2
- q048: not found; answer "1996"; 11336 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year
- q049: not found; answer "10 years 3 months"; 12439 ms; urls: https://dictionary.cambridge.org/dictionary/english/age, https://en.wikipedia.org/wiki/Age, https://www.calculator.net/age-calculator.html, https://www.calculatorsoup.com/calculators/time/age-calculator.php, https://whatsmyage.in/
- q050: not found; answer "Now, my son"; 11793 ms; urls: https://www.last.fm/, https://www.last.fm/login, https://dictionary.cambridge.org/dictionary/english/last, https://en.m.wikipedia.org/wiki/Last, https://my.clevelandclinic.org/health/diseases/local-anesthetic-systemic-toxicity-last
- q051: not found; answer "Marcelo Viana"; 10992 ms; urls: https://www.britannica.com/place/Brazil, https://www.healthline.com/health/beauty-skin-care/bikini-wax-vs-brazilian-wax, https://www.merriam-webster.com/dictionary/Brazilian, https://twominenglish.com/brasilian-or-brazilian/, https://heyexplorer.com/brazilian-culture-facts/
- q052: not found; answer "31 December 1998"; 11574 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://www.daysoftheyear.com/, https://www.calendarr.com/united-states/day-of-year/
- q053: not found; answer "Kate Stoneman"; 10952 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://www.first5la.org/, https://dictionary.cambridge.org/dictionary/english/first, https://cafirst.org/
- q054: not found; answer "Rajendra Achyut Badwe"; 10942 ms; urls: https://dictionary.cambridge.org/dictionary/english/full, https://en.m.wikipedia.org/wiki/Full, https://en.m.wiktionary.org/wiki/full, https://www.merriam-webster.com/dictionary/full, https://www.thefreedictionary.com/full
- q055: not found; answer "Francisco de las Carreras"; 11045 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://www.firstflorida.org/, https://dictionary.cambridge.org/grammar/british-grammar/first, https://dictionary.cambridge.org/dictionary/english/first
- q056: not found; answer "13 March 2021"; 12064 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 12449 ms; urls: https://halftime.org/, https://www.halftime.net/, https://en.m.wikipedia.org/wiki/Half-time, https://en.m.wikipedia.org/wiki/List_of_Super_Bowl_halftime_shows, https://www.merriam-webster.com/dictionary/halftime
- q058: not found; answer "Meenakshi Balakrishnan"; 11289 ms; urls: https://en.m.wikipedia.org/wiki/2018, https://en.m.wikipedia.org/wiki/2018_in_the_United_States, https://simple.m.wikipedia.org/wiki/2018, https://www.history.com/articles/2018-events, https://www.onthisday.com/date/2018
- q059: not found; answer "Carlo Balboni"; 11116 ms; urls: https://www.poetryfoundation.org/poets/dante-alighieri, https://www.britannica.com/biography/Dante-Alighieri, https://en.m.wikipedia.org/wiki/Dante_Alighieri, https://m.youtube.com/watch?v=ma2vJubcleQ, https://www.britannica.com/biography/Dante-Alighieri/Dantes-intellectual-development-and-public-career
- q060: page 2; answer "Josh Souza"; 10986 ms; urls: https://jacksrealityremakes.miraheze.org/wiki/Big_Brother_1_(American_season), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://bigbrother.fandom.com/wiki/The_Saboteur, https://big-brother-fan.fandom.com/wiki/The_Saboteur, https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series)
- q061: not found; answer "Two."; 11828 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q062: not found; answer "J.B.S. Haldane"; 11912 ms; urls: https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded, https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded, https://www.awardedsoftware.com/
- q063: not found; answer "3"; 11386 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q064: not found; answer "1986"; 12454 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q065: not found; answer "March 1925"; 10963 ms; urls: https://en.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://www.britannica.com/science/month, https://vocaberry.com/vocabulary/months-of-the-year-in-english/
- q066: not found; answer "New York City"; 13493 ms; urls: https://www.seattle.gov/, https://www.seattle.gov/city-light/, https://en.wikipedia.org/wiki/Seattle, https://cityu.edu/, https://services.seattle.gov/portal/customization/seattle/welcome.aspx
- q067: not found; answer "4"; 11093 ms; urls: https://dictionary.cambridge.org/dictionary/english/much, https://dictionary.cambridge.org/us/dictionary/english/much, https://en.m.wiktionary.org/wiki/much, https://en.m.wikipedia.org/wiki/Much, https://www.merriam-webster.com/dictionary/much
- q068: not found; answer "February 24th, 1953"; 12140 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://www.daysoftheyear.com/, https://www.calendarr.com/united-states/day-of-year/
- q069: not found; answer "Gilgit"; 13096 ms; urls: https://en.m.wikipedia.org/wiki/City, https://en.m.wikipedia.org/wiki/Holmes,_New_York, https://a836-citypay.nyc.gov/, https://www.merriam-webster.com/dictionary/city, https://www.city-data.com/
- q070: not found; answer "Sherrill"; 12500 ms; urls: https://en.m.wikipedia.org/wiki/Surname, https://www.familysearch.org/en/surname, https://www.surnameorigin.org/, https://one-name.org/surnames_a-z/, https://en.m.wikipedia.org/wiki/Category:Surnames
- q071: not found; answer "March 1958."; 12019 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://simple.m.wikipedia.org/wiki/Month, https://en.m.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/
- q072: not found; answer "Nelson and Winnie."; 13532 ms; urls: https://en.wikipedia.org/wiki/Twin, https://en.wikipedia.org/wiki/Twins_(1988_film), https://www.mlb.com/twins?msockid=10e29cfed0de63e00ef884dfd1da6214, https://www.imdb.com/title/tt0096320, https://www.mlb.com/twins/news?msockid=10e29cfed0de63e00ef884dfd1da6214
- q073: not found; answer ""Clint Eastwood.""; 11195 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://www.behindthename.com/, https://nameberry.com/
- q074: not found; answer "GigaPOWERS"; 11507 ms; urls: https://www.merriam-webster.com/thesaurus/advanced, https://www.merriam-webster.com/dictionary/advanced, https://advanced.gg/, https://dictionary.cambridge.org/dictionary/english/advanced, https://www.advanced-ip-scanner.com/
- q075: not found; answer "October 9, 1952"; 11276 ms; urls: https://dictionary.cambridge.org/dictionary/english/were, https://en.m.wikipedia.org/wiki/Were, https://en.m.wiktionary.org/wiki/were, https://www.thoughtco.com/were-were-and-where-1692789, https://www.merriam-webster.com/dictionary/were
- q076: not found; answer "2005"; 11233 ms; urls: http://www.yunyouhua.org/, http://seo.tophere.cn/, https://www.51seo.net/seo/hangzhou.html, https://www.toutiao.com/article/7659331148455117347/, https://hz.leoshum.com/
- q077: not found; answer "1786"; 11778 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q078: not found; answer "24 August 1942"; 11285 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://todaydateandtime.com/, https://www.daysoftheyear.com/
- q079: not found; answer "physics"; 10987 ms; urls: https://en.wikipedia.org/wiki/Kiyoshi, https://en.wikipedia.org/wiki/Kiyoshi_Kurosawa, https://kimetsu-no-yaiba.fandom.com/wiki/Kiyoshi, https://kiyoshibistro.com/, https://www.momjunction.com/baby-names/kiyoshi/
- q080: not found; answer "2010"; 12725 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year
- q081: not found; answer "2022"; 12022 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year
- q082: not found; answer "#blacklivesmatter"; 11382 ms; urls: https://simple.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014_in_the_United_States, https://fr.wikipedia.org/wiki/2014, https://www.thefactsite.com/year/2014/
- q083: not found; answer "5"; 12500 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q084: not found; answer "1902"; 12395 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q085: not found; answer "2001"; 13298 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q086: not found; answer "1816"; 11202 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q087: not found; answer "20 April 1922"; 13318 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q088: not found; answer "P. Dhanapal"; 9798 ms; urls: https://www.deputy.com/, https://once.deputy.com/login, https://www.deputy.com/login-splash-prod, https://help.deputy.com/hc/en-au, https://en.m.wikipedia.org/wiki/Deputy
- q089: not found; answer "0"; 9407 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q090: not found; answer "Jawaharlal Nehru"; 11234 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://www.behindthename.com/, https://nameberry.com/
- q091: not found; answer "5"; 11231 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q092: not found; answer "En Marche!"; 11387 ms; urls: https://www.initial.com/, https://dictionary.cambridge.org/dictionary/english/initial, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/initial, https://en.wikipedia.org/wiki/Initial, https://global.bing.com/dict/search?q=Initial&FORM=BDVSP6&cc=cn
- q093: not found; answer "Pankaj Singh Pundir"; 11878 ms; urls: https://en.m.wikipedia.org/wiki/Birth, https://en.m.wikipedia.org/wiki/Childbirth, https://www.mayoclinic.org/healthy-lifestyle/labor-and-delivery/in-depth/stages-of-labor/art-20046545, https://medlineplus.gov/childbirth.html, https://m.youtube.com/watch?v=4FpMt06sYDY
- q094: not found; answer "Adelboden"; 11697 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://www.behindthename.com/, https://nameberry.com/
- q095: not found; answer "Columbia High School"; 11653 ms; urls: https://www.cheyennehs.org/, https://dictionary.cambridge.org/dictionary/english/high, https://en.wikipedia.org/wiki/High, https://en.wiktionary.org/wiki/high, https://www.merriam-webster.com/dictionary/high
- q096: not found; answer "Pathankot"; 11547 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://dictionary.cambridge.org/dictionary/english/first, https://www.firefightersfirstcu.org/, https://www.first5la.org/
- q097: not found; answer "2014"; 13487 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q098: not found; answer "new work"; 12397 ms; urls: https://www.behindthename.com/, https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://namemc.com/
- q099: not found; answer "University of California, Berkeley"; 11551 ms; urls: https://en.m.wikipedia.org/wiki/University, https://www.csus.edu/, https://www.csus.edu/college/, https://en.m.wikipedia.org/wiki/List_of_colleges_and_universities_in_California, https://www.cnsu.edu/
- q100: not found; answer "Benjamin Netanyahu"; 11677 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://www.first5la.org/, https://dictionary.cambridge.org/dictionary/english/first, https://cafirst.org/
