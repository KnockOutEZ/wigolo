# Referee run search-qa-2026-11-30T11-07-04-223Z

- Set: search-qa
- Date: 2026-11-30T12:18:16.728Z
- Version: 0.3.4+nogit
- Machine: win32 10.0.26100 x64, node v22.23.5, 4 cpus
- Passed: 100/100
- searchqa.found: 9
- searchqa.foundUpperBound: 13
- searchqa.notFound: 87
- searchqa.failed: 0
- searchqa.noResults: 8
- searchqa.engineWarnings: 100
- searchqa.medianMs: 7517
- searchqa.p95Ms: 11958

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
| q001 | pass | 0 | 23937 | not_found |
| q002 | pass | 0 | 70469 | not_found |
| q003 | pass | 0 | 10482 | not_found |
| q004 | pass | 0 | 9956 | not_found |
| q005 | pass | 0 | 69356 | not_found |
| q006 | pass | 0 | 7645 | not_found |
| q007 | pass | 0 | 26852 | not_found |
| q008 | pass | 0 | 7982 | found_page |
| q009 | pass | 0 | 15035 | not_found |
| q010 | pass | 0 | 16589 | not_found |
| q011 | pass | 0 | 68088 | not_found |
| q012 | pass | 0 | 8884 | not_found |
| q013 | pass | 0 | 30440 | not_found |
| q014 | pass | 0 | 8843 | not_found |
| q015 | pass | 0 | 70632 | not_found |
| q016 | pass | 0 | 29366 | not_found |
| q017 | pass | 0 | 75909 | not_found |
| q018 | pass | 0 | 6339 | found_snippet |
| q019 | pass | 0 | 81187 | not_found |
| q020 | pass | 0 | 13425 | not_found |
| q021 | pass | 0 | 7002 | found_snippet |
| q022 | pass | 0 | 13507 | not_found |
| q023 | pass | 0 | 66084 | not_found |
| q024 | pass | 0 | 3545 | not_found |
| q025 | pass | 0 | 80097 | not_found |
| q026 | pass | 0 | 6468 | not_found |
| q027 | pass | 0 | 71490 | not_found |
| q028 | pass | 0 | 8630 | found_snippet |
| q029 | pass | 0 | 26577 | not_found |
| q030 | pass | 0 | 19297 | not_found |
| q031 | pass | 0 | 13636 | not_found |
| q032 | pass | 0 | 26798 | not_found |
| q033 | pass | 0 | 67343 | not_found |
| q034 | pass | 0 | 9526 | not_found |
| q035 | pass | 0 | 17139 | not_found |
| q036 | pass | 0 | 42901 | not_found |
| q037 | pass | 0 | 66436 | found_snippet |
| q038 | pass | 0 | 14464 | not_found |
| q039 | pass | 0 | 72082 | not_found |
| q040 | pass | 0 | 44298 | not_found |
| q041 | pass | 0 | 70986 | not_found |
| q042 | pass | 0 | 76471 | not_found |
| q043 | pass | 0 | 23441 | not_found |
| q044 | pass | 0 | 76632 | not_found |
| q045 | pass | 0 | 30341 | not_found |
| q046 | pass | 0 | 26563 | not_found |
| q047 | pass | 0 | 27655 | not_found |
| q048 | pass | 0 | 21441 | found_snippet |
| q049 | pass | 0 | 21721 | not_found |
| q050 | pass | 0 | 99870 | not_found |
| q051 | pass | 0 | 21330 | found_page |
| q052 | pass | 0 | 41028 | not_found |
| q053 | pass | 0 | 24682 | not_found |
| q054 | pass | 0 | 69328 | not_found |
| q055 | pass | 0 | 24292 | not_found |
| q056 | pass | 0 | 71904 | found_snippet |
| q057 | pass | 0 | 70187 | not_found |
| q058 | pass | 0 | 73107 | not_found |
| q059 | pass | 0 | 24303 | not_found |
| q060 | pass | 0 | 77632 | not_found |
| q061 | pass | 0 | 70343 | not_found |
| q062 | pass | 0 | 90995 | not_found |
| q063 | pass | 0 | 27432 | not_found |
| q064 | pass | 0 | 21592 | not_found |
| q065 | pass | 0 | 27746 | not_found |
| q066 | pass | 0 | 73089 | not_found |
| q067 | pass | 0 | 26724 | found_snippet |
| q068 | pass | 0 | 54977 | not_found |
| q069 | pass | 0 | 72368 | found_snippet |
| q070 | pass | 0 | 72631 | not_found |
| q071 | pass | 0 | 29525 | not_found |
| q072 | pass | 0 | 72890 | found_page |
| q073 | pass | 0 | 75077 | not_found |
| q074 | pass | 0 | 106467 | not_found |
| q075 | pass | 0 | 30543 | not_found |
| q076 | pass | 0 | 21683 | not_found |
| q077 | pass | 0 | 21556 | not_found |
| q078 | pass | 0 | 41477 | not_found |
| q079 | pass | 0 | 30303 | not_found |
| q080 | pass | 0 | 21593 | not_found |
| q081 | pass | 0 | 21631 | not_found |
| q082 | pass | 0 | 21624 | not_found |
| q083 | pass | 0 | 71773 | not_found |
| q084 | pass | 0 | 21619 | not_found |
| q085 | pass | 0 | 21623 | not_found |
| q086 | pass | 0 | 21308 | not_found |
| q087 | pass | 0 | 69715 | not_found |
| q088 | pass | 0 | 76472 | not_found |
| q089 | pass | 0 | 74966 | not_found |
| q090 | pass | 0 | 83156 | not_found |
| q091 | pass | 0 | 41809 | not_found |
| q092 | pass | 0 | 26837 | not_found |
| q093 | pass | 0 | 77281 | not_found |
| q094 | pass | 0 | 81687 | not_found |
| q095 | pass | 0 | 44009 | not_found |
| q096 | pass | 0 | 24913 | not_found |
| q097 | pass | 0 | 21570 | not_found |
| q098 | pass | 0 | 83009 | not_found |
| q099 | pass | 0 | 21453 | found_page |
| q100 | pass | 0 | 26607 | found_snippet |

## Details

- q001: not found; answer "Nine"; 5956 ms; urls: https://www.nasa.gov/, https://science.nasa.gov/, https://www.nasa.gov/?m=0, https://eyes.nasa.gov/apps/earth/, https://science.nasa.gov/apod/
- q002: not found; answer "University of Chile"; 4866 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://namemc.com/, https://lingojam.com/StylishNameMaker
- q003: not found; answer "four times"; 4778 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q004: not found; answer "Wolf's Prairie"; 4572 ms; urls: https://dictionary.cambridge.org/dictionary/english/original, https://dictionary.cambridge.org/us/dictionary/english/original, https://en.m.wikipedia.org/wiki/Originality, https://m.youtube.com/watch?v=hkqyuVOi3fU, https://www.merriam-webster.com/dictionary/original
- q005: not found; answer "John Skelton"; 4749 ms; urls: https://www.carved.com/, https://www.carved.com/phone-cases, https://en.m.wikipedia.org/wiki/Carved_(2024_film), https://dictionary.cambridge.org/dictionary/english/carved, https://en.m.wikipedia.org/wiki/Carving
- q006: not found; answer "Karachi, Pakistan"; 4581 ms; urls: https://www.seattle.gov/, https://www.seattle.gov/city-light/, https://cityu.edu/, https://en.wikipedia.org/wiki/Seattle, https://services.seattle.gov/portal/customization/seattle/welcome.aspx
- q007: not found; answer "20 May 1992"; 10434 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/
- q008: page 3; answer "none"; 4141 ms; urls: https://en.wikipedia.org/wiki/Puerto_Rico, https://en.wikipedia.org/wiki/Economy_of_Puerto_Rico, https://www.californialawreview.org/print/americans-almost-and-forgotten, https://techrights.org/o/2019/04/10/new-fedora-29-images/, https://techrights.org/o/2019/06/06/zorin-os-15-released/
- q009: not found; answer "Electronics Engineer"; 4930 ms; urls: https://dictionary.cambridge.org/dictionary/english/profession, https://en.wikipedia.org/wiki/Profession, https://dictionary.cambridge.org/ja/dictionary/english/profession, https://eigomaster.org/archives/3360, https://en.wikipedia.org/wiki/Professional
- q010: not found; answer "1898"; 6704 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q011: not found; answer "Brian T. Burgess"; 4977 ms; urls: https://www.case.org/, https://www.case.org/about-case, https://en.wikipedia.org/wiki/Case, https://casenumberlookup.com/, https://www.mycnhstore.com/us/en/casece
- q012: not found; answer "A crab and Heracles"; 4926 ms; urls: https://kos.com/, https://kos.gr/, https://en.m.wikipedia.org/wiki/Kos, https://www.dailykos.com/, https://www.discovergreece.com/dodecanese/kos
- q013: not found; answer "7"; 5487 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q014: not found; answer "1948"; 5593 ms; urls: http://arxiv.org/abs/1411.4413v2, http://arxiv.org/abs/2601.07595v3, http://arxiv.org/abs/2403.03004v1, http://arxiv.org/abs/2608.11620v2, http://arxiv.org/abs/2610.20276v1
- q015: not found; answer "1270 mm"; 5907 ms; urls: https://en.wikipedia.org/wiki/Dallas_Stars, https://en.wikipedia.org/wiki/Saint_Andrew%27s_Day, https://www.nhl.com/stars/roster/, https://en.wikipedia.org/wiki/Andrew_the_Apostle, https://www.espn.com/nhl/team/roster/_/name/dal/dallas-stars
- q016: not found; answer "Edward Teller"; 4789 ms; urls: https://en.wikipedia.org/wiki/South_Korean_won, https://dictionary.cambridge.org/dictionary/english/won, https://en.wikipedia.org/wiki/Won, https://www.merriam-webster.com/dictionary/won, https://www.dictionary.com/browse/won
- q017: not found; answer "Charles Frank"; 4798 ms; urls: https://www.scientist.com/, https://en.wikipedia.org/wiki/Scientist, https://dictionary.cambridge.org/dictionary/english/scientist, https://www.nasa.gov/learning-resources/career-spotlight-scientist-for-students/, https://www.famousscientists.org/popular/
- q018: snippet 2; answer "Ovidiu Savin"; 4535 ms; urls: https://www.math.columbia.edu/2012/05/17/savin-award/, https://umi.dm.unibo.it/premi-old/gold-medal-guido-stampacchia/, https://ettoremajoranafoundation.com/en/stampacchia-award-gold-medal-for-mathematics-for-the-best-student/, https://umi.dm.unibo.it/wp-content/uploads/2015/03/Regulation_Gold_Medal_eng.pdf, https://en.wikipedia.org/wiki/Stampacchia_Medal
- q019: not found; answer ""Saint-Gral Labyrinth""; 5006 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://namemc.com/, https://lingojam.com/StylishNameMaker
- q020: not found; answer "1985"; 4838 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q021: snippet 1; answer "Norberto Raffo"; 4755 ms; urls: https://en.wikipedia.org/wiki/1967_Copa_Libertadores, https://en.wikipedia.org/wiki/Norberto_Raffo, https://alchetron.com/1967-Copa-Libertadores, https://alchetron.com/Norberto-Raffo, https://www.worldfootball.net/competition/co24/conmebol-copa-libertadores/se4893/1967/statistics-scorers/
- q022: not found; answer "1954"; 5339 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q023: not found; answer "Carl Preser"; 4787 ms; urls: https://www.facebook.com/groups/786460850560979/posts/1135817725625288/, https://www.facebook.com/ABC7/posts/harvard-university-student-julia-riew-wrote-shimcheong-a-folktale-a-full-length-/10158929538817452/, https://www.facebook.com/groups/Normanfrankelestian/posts/40028418033471992/, https://www.facebook.com/groups/906440674786331/posts/1494685702628489/, https://www.facebook.com/DrRonyMusic/videos/i-wrote-this-song-in-2020i-was-a-frontline-doctorin-a-covid-icui-saw-my-colleagu/575712998063638/
- q024: not found; answer "Covid"; 2192 ms; urls: https://api.worldbank.org/v2/country/all/indicator/EG.IMP.CONS.ZS?date=2020:2025&format=json&per_page=20000, https://api.worldbank.org/v2/country/all/indicator/NY.GDP.MKTP.CD?format=json&date=2020:2024, https://api.worldbank.org/v2/country/all/indicator/NY.GDP.MKTP.KD?format=json&per_page=20000&date=2020:2026, https://api.worldbank.org/v2/country/USA/indicator/SL.UEM.TOTL.ZS?format=json&per_page=10, https://api.worldbank.org/v2/country/BGD/indicator/NY.GDP.MKTP.CD?format=json&per_page=100
- q025: not found; answer "Damir Dzumhur"; 4832 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://namemc.com/, https://lingojam.com/StylishNameMaker
- q026: not found; answer "78"; 4789 ms; urls: https://m.agedm.io/, https://www.agedm.io/update, https://www.calculator.net/age-calculator.html, https://agedm365.com.cn/, https://github.com/agefanscom/website
- q027: not found; answer "Dentist"; 6254 ms; urls: https://zh.wikipedia.org/zh-tw/%E5%8B%92%E5%B8%83%E6%9C%97%C2%B7%E8%A9%B9%E5%A7%86%E6%96%AF, https://en.wikipedia.org/wiki/James_(given_name), https://en.wikipedia.org/wiki/James, https://agupubs.onlinelibrary.wiley.com/journal/19422466, https://kprofiles.com/james-cortis-profile/
- q028: snippet 1; answer "$250,000"; 4578 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/, https://alchetron.com/Benny-Hinn, https://www.citimuzik.com/2024/04/benny-hinn-net-worth.html
- q029: not found; answer "March 24, 1998"; 11958 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/
- q030: not found; answer "1 year and 24 days"; 4569 ms; urls: https://www.geeksforgeeks.org/maths/length-width-height/, https://en.wikipedia.org/wiki/Length, https://dictionary.cambridge.org/dictionary/english/length, https://dictionary.cambridge.org/us/dictionary/english/length, https://en.wikipedia.org/wiki/Unit_of_length
- q031: not found; answer "Finn-Dorset"; 4828 ms; urls: https://breed.hackpascal.net/, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/breed, https://dictionary.cambridge.org/dictionary/english/breed, https://winward-king.github.io/2023/05/27/Hardware/02Breed/index.html, https://en.wikipedia.org/wiki/Breed
- q032: not found; answer "Ghiyas-ud-din Balban."; 4926 ms; urls: https://dictionary.cambridge.org/dictionary/english/received, https://dictionary.cambridge.org/dictionary/english/receive, https://www.merriam-webster.com/dictionary/received, https://twominenglish.com/received-vs-recived/, https://www.thefreedictionary.com/received
- q033: not found; answer "Julio Corzo"; 4522 ms; urls: https://en.wikipedia.org/wiki/Carlos_(given_name), https://en.wikipedia.org/wiki/Carlos, https://es.wikipedia.org/wiki/Carlos, https://athlonsports.com/tennis/carlos-alcaraz-health-update-what-went-wrong-and-is-he-out-of-the-atp-finals, https://momlovesbest.com/carlos-name-meaning
- q034: not found; answer "Lahore"; 5583 ms; urls: https://www.seattle.gov/, https://www.seattle.gov/city-light/, https://cityu.edu/, https://en.wikipedia.org/wiki/Seattle, https://services.seattle.gov/portal/customization/seattle/welcome.aspx
- q035: not found; answer "Rajiv Gandhi"; 5445 ms; urls: https://chief.com/, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/chief, https://dictionary.cambridge.org/dictionary/english/chief, https://en.wikipedia.org/wiki/Chief, https://baike.baidu.com/item/chief/2306424
- q036: not found; answer "15"; 4878 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q037: snippet 1; answer "221"; 4501 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://mapcarta.com/12945700, https://mapy.com/en/?source=osm&id=640976
- q038: not found; answer "1878"; 5522 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q039: not found; answer "Devon Scout-Hale."; 7556 ms; urls: https://en.wikipedia.org/wiki/Mark, https://en.wikipedia.org/wiki/The_Mark_(2027_film), https://www.biblegateway.com/passage/?search=mark%201&version=NIV, https://www.marks.com/en/sale-clearance/sale.html, https://www.merriam-webster.com/dictionary/mark
- q040: not found; answer "48"; 7628 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q041: not found; answer "1984 to 1986"; 8147 ms; urls: https://between.us/, https://dictionary.cambridge.org/dictionary/english/between, https://en.wikipedia.org/wiki/Between_(TV_series), https://www.merriam-webster.com/dictionary/between, https://betweenle.com/
- q042: not found; answer "MACHINE GIRL VS MACHINE GIRL"; 7635 ms; urls: https://www.merriam-webster.com/dictionary/EP, https://www.ep.com/company/about-us/, https://my.ep.com/, https://www.edqm.eu/en/european-pharmacopoeia, https://www.ep.com/
- q043: not found; answer "219"; 9114 ms; urls: https://population.io/, https://www.census.gov/popclock/, https://www.census.gov/popclock/print.php?component=counter, https://en.wikipedia.org/wiki/List_of_countries_and_dependencies_by_population, https://en.wikipedia.org/wiki/World_population
- q044: not found; answer "Eagle"; 7706 ms; urls: https://crest.com/en-us, https://crest.com/en-us/oral-care-products, https://ca.crest.com/en-ca, https://www.crest-approved.org/, https://en.m.wikipedia.org/wiki/Crest_(toothpaste)
- q045: not found; answer "1.3"; 7855 ms; urls: https://learn.microsoft.com/en-us/windows/client-management/client-tools/windows-version-search, https://version.com/, https://en.wiktionary.org/wiki/version, https://dictionary.cambridge.org/dictionary/english/version, https://dictionary.cambridge.org/us/dictionary/english/version
- q046: not found; answer "2015"; 7530 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/List_of_years, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q047: not found; answer "Hans Bohn"; 7524 ms; urls: https://en.wikipedia.org/wiki/Veterans_Day, https://department.va.gov/veterans-day/, https://americansforprosperity.org/blog/what-is-veterans-day-and-why-do-we-celebrate-it/, https://department.va.gov/veterans-day/facts-and-information/, https://www.woundedwarriorproject.org/newsroom/featured-stories/what-does-veterans-day-mean
- q048: snippet 1; answer "1996"; 6904 ms; urls: https://en.wikipedia.org/wiki/Dollywood, https://ijr.com/x/dollywood-Q530744, https://www.year.org/
- q049: not found; answer "10 years 3 months"; 7518 ms; urls: https://m.agedm.io/, https://www.agedm.io/update, https://www.calculator.net/age-calculator.html, https://agedm365.com.cn/, https://github.com/agefanscom/website
- q050: not found; answer "Now, my son"; 8162 ms; urls: https://www.last.fm/, https://www.last.fm/login, https://dictionary.cambridge.org/dictionary/english/last, https://en.m.wikipedia.org/wiki/Last, https://www.merriam-webster.com/dictionary/last
- q051: page 3; answer "Marcelo Viana"; 6847 ms; urls: https://www.imsa.miami.edu/events/gala-opening-conference/index.html, https://www.scribd.com/document/501419028/Resume, https://en.wikipedia.org/wiki/International_Mathematical_Union, https://www.mathunion.org/icmi/organization/icmi-executive-committee/past-icmi-executive-committees, https://www.mathunion.org/organization/imu-executive-committee
- q052: not found; answer "31 December 1998"; 15499 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/
- q053: not found; answer "Kate Stoneman"; 7516 ms; urls: https://www.first.org/, https://www.sjckids.org/, https://servicefirstnc.org/, https://en.m.wikipedia.org/wiki/First, https://www.firstinspires.org/
- q054: not found; answer "Rajendra Achyut Badwe"; 7853 ms; urls: https://mypikpak.com/s/VNk-Y1bmHXw52ljDTzxnBKDEo1, https://mypikpak.com/s/VNjqojbqwxvl9oXutjvIIZpXo1/VNjqNkPWw6lmKomQUgs-9uSBo1, https://inapp.mypikpak.com/en-US, https://mypikpak.com/s/VNoMQjttIHGsIwH483BlNEkNo1, https://drive.mypikpak.com/
- q055: not found; answer "Francisco de las Carreras"; 7528 ms; urls: https://www.first.org/, https://www.sjckids.org/, https://servicefirstnc.org/, https://en.m.wikipedia.org/wiki/First, https://www.firstinspires.org/
- q056: snippet 5; answer "13 March 2021"; 7744 ms; urls: https://www.lawyersclubindia.com/articles/justice-indu-malhotra-journey-till-retirement-13760.asp, https://grokipedia.com/page/Indu_Malhotra, https://www.scribd.com/document/631130919/Judgements-by-Justice-Indu-Malhotra, https://www.hindustantimes.com/india-news/praise-for-justice-indu-malhotra-days-before-her-retirement-101615401804749.html, https://theprint.in/judiciary/firm-meticulous-justice-indu-malhotra-retires-after-short-sc-stint-of-less-than-3-years/621376/
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 7536 ms; urls: https://en.wikipedia.org/wiki/Instagram, https://www.facebook.com/instagram/, https://www.instagram.com/, https://www.instagram.com/instagram/, https://about.instagram.com/
- q058: not found; answer "Meenakshi Balakrishnan"; 7551 ms; urls: https://en.m.wikipedia.org/wiki/2018, https://en.m.wikipedia.org/wiki/2018_in_the_United_States, https://simple.m.wikipedia.org/wiki/2018, https://www.history.com/articles/2018-events, https://www.onthisday.com/date/2018
- q059: not found; answer "Carlo Balboni"; 7594 ms; urls: https://www.poetryfoundation.org/poets/dante-alighieri, https://www.britannica.com/biography/Dante-Alighieri, https://en.wikipedia.org/wiki/Dante_Alighieri, https://www.britannica.com/biography/Dante-Alighieri/Dantes-intellectual-development-and-public-career, https://en.wikipedia.org/wiki/Inferno_(Dante)
- q060: not found; answer "Josh Souza"; 7501 ms; urls: https://en.wikipedia.org/wiki/Season, https://simple.wikipedia.org/wiki/Season, https://education.nationalgeographic.org/resource/season/, https://dictionary.cambridge.org/dictionary/english/season, https://www.merriam-webster.com/dictionary/season
- q061: not found; answer "Two."; 7671 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q062: not found; answer "J.B.S. Haldane"; 8872 ms; urls: https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded, https://en.wikipedia.org/wiki/Award, https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded
- q063: not found; answer "3"; 7572 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q064: not found; answer "1986"; 4192 ms; urls: none
- q065: not found; answer "March 1925"; 7543 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://en.wikipedia.org/wiki/Month, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://www.timeanddate.com/calendar/months/, https://vocaberry.com/vocabulary/months-of-the-year-in-english/
- q066: not found; answer "New York City"; 9157 ms; urls: https://www.seattle.gov/, https://www.seattle.gov/city-light/, https://cityu.edu/, https://en.wikipedia.org/wiki/Seattle, https://services.seattle.gov/portal/customization/seattle/welcome.aspx
- q067: snippet 4; answer "4"; 15090 ms; urls: https://www.eia.gov/naturalgas/importsexports/liquefactioncapacity/U.S.liquefactioncapacity.xlsx, https://app.ehomeamerica.org/images/How%20Much%20Savings.xls, https://pages.stern.nyu.edu/~adamodar/pc/datasets/wcdata.xls, https://www.energy.gov/sites/prod/files/2014/01/f7/energy_savings_insulation_worksheet.xls, https://www.hud.gov/sites/dfiles/OCHCO/documents/91186-A.xlsx
- q068: not found; answer "February 24th, 1953"; 20381 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/
- q069: snippet 1; answer "Gilgit"; 9073 ms; urls: https://testpointpk.com/v2.testpoint.pk/public/mcqs/63897/gashoo-lake-is-located-in, https://testpointpk.com/mcqs/63897/gashoo-lake-is-located-in-, https://www.collegesidekick.com/study-docs/24333180, https://www.dawn.com/news/1701628, https://mcqsplanet.com/2024/01/30/gashoo-lake-is-located-in___/
- q070: not found; answer "Sherrill"; 8178 ms; urls: https://en.m.wikipedia.org/wiki/Delta_Air_Lines, https://www.delta.com/, https://www.delta.com/flightsearch/book-a-flight, https://x.com/Delta, https://www.kayak.com/Delta.DL.airline.html?msockid=0f32933f8ae26f7a27e78b1e8be66ede
- q071: not found; answer "March 1958."; 7698 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://en.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://vocaberry.com/vocabulary/months-of-the-year-in-english/
- q072: page 1; answer "Nelson and Winnie."; 8817 ms; urls: https://theworld.org/stories/2016/05/26/what-cosby-show-meant-south-africa, https://en.wikipedia.org/wiki/Clair_Huxtable, https://writing.colostate.edu/gallery/talkingback/issue1/koch.htm, https://www.baseballmusings.com/archives/2008_09.php, https://en.m.wikipedia.org/wiki/Twins_(1988_film)
- q073: not found; answer ""Clint Eastwood.""; 7606 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://namemc.com/, https://lingojam.com/StylishNameMaker
- q074: not found; answer "GigaPOWERS"; 16531 ms; urls: https://www.merriam-webster.com/thesaurus/advanced, https://www.merriam-webster.com/dictionary/advanced, https://advanced.gg/, https://www.advanced.com/, https://dictionary.cambridge.org/dictionary/english/advanced
- q075: not found; answer "October 9, 1952"; 7490 ms; urls: https://dictionary.cambridge.org/dictionary/english/were, https://www.thoughtco.com/were-were-and-where-1692789, https://www.merriam-webster.com/dictionary/were, https://www.dictionary.com/articles/where-vs-were, https://www.grammarly.com/blog/commonly-confused-words/was-vs-were/?msockid=1574112ef3406c5338cb090ff2756d45
- q076: not found; answer "2005"; 4178 ms; urls: none
- q077: not found; answer "1786"; 4176 ms; urls: none
- q078: not found; answer "24 August 1942"; 8608 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/
- q079: not found; answer "physics"; 9003 ms; urls: https://en.wikipedia.org/wiki/Kiyoshi, https://en.wikipedia.org/wiki/Kiyoshi_Kurosawa, https://www.kiyoshiworld.com/en/about-kiyoshi, https://kimetsu-no-yaiba.fandom.com/wiki/Kiyoshi, https://kiyoshibistro.com/
- q080: not found; answer "2010"; 4161 ms; urls: none
- q081: not found; answer "2022"; 4173 ms; urls: none
- q082: not found; answer "#blacklivesmatter"; 7535 ms; urls: https://simple.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014_in_the_United_States, https://www.wikiwand.com/en/2014, https://www.onthisday.com/events/date/2014
- q083: not found; answer "5"; 7518 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q084: not found; answer "1902"; 4168 ms; urls: none
- q085: not found; answer "2001"; 4180 ms; urls: none
- q086: not found; answer "1816"; 5634 ms; urls: https://audioreads.org/valerius-the-reanimated-roman/, https://en.wikipedia.org/wiki/Tunja
- q087: not found; answer "20 April 1922"; 21793 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/
- q088: not found; answer "P. Dhanapal"; 7852 ms; urls: https://www.deputy.com/, https://once.deputy.com/login, https://www.deputy.com/mobile, https://en.wikipedia.org/wiki/Deputy, https://en.wikipedia.org/wiki/Deputy_(TV_series)
- q089: not found; answer "0"; 7551 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q090: not found; answer "Jawaharlal Nehru"; 7650 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://namemc.com/, https://lingojam.com/StylishNameMaker
- q091: not found; answer "5"; 7540 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q092: not found; answer "En Marche!"; 7665 ms; urls: https://dictionary.cambridge.org/dictionary/english/initial, https://dictionary.cambridge.org/us/dictionary/english/initial, https://en.wikipedia.org/wiki/Initial, https://en.wiktionary.org/wiki/initial, https://www.vocabulary.com/dictionary/initial
- q093: not found; answer "Pankaj Singh Pundir"; 7526 ms; urls: https://en.wikipedia.org/wiki/Birth, https://www.mayoclinic.org/healthy-lifestyle/labor-and-delivery/in-depth/stages-of-labor/art-20046545, https://en.wikipedia.org/wiki/Childbirth, https://www.babycenter.com/pregnancy/your-body/live-birth-natural_3656508, https://www.youtube.com/watch?v=VHcej771Afg
- q094: not found; answer "Adelboden"; 7667 ms; urls: https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/, https://namemc.com/, https://lingojam.com/StylishNameMaker
- q095: not found; answer "Columbia High School"; 7922 ms; urls: https://highschool.nebraska.edu/, https://en.m.wikipedia.org/wiki/High, https://dictionary.cambridge.org/dictionary/english/high, https://en.m.wiktionary.org/wiki/high, https://www.merriam-webster.com/dictionary/high
- q096: not found; answer "Pathankot"; 7926 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://dictionary.cambridge.org/dictionary/english/first, https://www.sjckids.org/, https://servicefirstnc.org/
- q097: not found; answer "2014"; 4164 ms; urls: none
- q098: not found; answer "new work"; 7872 ms; urls: https://www.merriam-webster.com/dictionary/name, https://www.behindthename.com/, https://www.name.com/, https://en.wikipedia.org/wiki/Name, https://www.names.org/
- q099: page 2; answer "University of California, Berkeley"; 7518 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html, https://en.wikipedia.org/wiki/Allene_Jeanes, https://handwiki.org/wiki/Biography:Allene_Jeanes
- q100: snippet 1; answer "Benjamin Netanyahu"; 7561 ms; urls: https://en.wikipedia.org/wiki/List_of_prime_ministers_of_Israel, https://israelpedia.org/article/prime-ministers-of-israel, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://theisrael.foundation/prime-ministers, https://www.jagranjosh.com/general-knowledge/benjamin-netanyahu-biography-1820006745-1
