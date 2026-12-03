# Referee run search-qa-2026-11-30T16-47-38-473Z

- Set: search-qa
- Date: 2026-11-30T17:45:29.941Z
- Version: 0.3.5+nogit
- Machine: win32 10.0.26100 x64, node v22.23.5, 4 cpus
- Passed: 97/100
- searchqa.found: 2
- searchqa.foundUpperBound: 2
- searchqa.notFound: 98
- searchqa.failed: 0
- searchqa.noResults: 3
- searchqa.engineWarnings: 100
- searchqa.medianMs: 6884
- searchqa.p95Ms: 8882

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
| q001 | pass | 0 | 16777 | not_found |
| q002 | pass | 0 | 8846 | not_found |
| q003 | pass | 0 | 19909 | not_found |
| q004 | pass | 0 | 70538 | not_found |
| q005 | pass | 0 | 77925 | not_found |
| q006 | pass | 0 | 7347 | not_found |
| q007 | pass | 0 | 27815 | not_found |
| q008 | pass | 0 | 30417 | not_found |
| q009 | pass | 0 | 29403 | not_found |
| q010 | pass | 0 | 13676 | not_found |
| q011 | pass | 0 | 6900 | not_found |
| q012 | pass | 0 | 7178 | not_found |
| q013 | pass | 0 | 67445 | not_found |
| q014 | pass | 0 | 9903 | not_found |
| q015 | pass | 0 | 77897 | not_found |
| q016 | pass | 0 | 6366 | found_snippet |
| q017 | pass | 0 | 67302 | not_found |
| q018 | pass | 0 | 30419 | not_found |
| q019 | pass | 0 | 12363 | not_found |
| q020 | FAIL | 1 | 1302 | not_found |
| q021 | pass | 0 | 69263 | not_found |
| q022 | pass | 0 | 8867 | not_found |
| q023 | pass | 0 | 18965 | not_found |
| q024 | pass | 0 | 6187 | found_snippet |
| q025 | pass | 0 | 12958 | not_found |
| q026 | pass | 0 | 9204 | not_found |
| q027 | pass | 0 | 69679 | not_found |
| q028 | pass | 0 | 27038 | not_found |
| q029 | pass | 0 | 27176 | not_found |
| q030 | pass | 0 | 11279 | not_found |
| q031 | pass | 0 | 81356 | not_found |
| q032 | pass | 0 | 8928 | not_found |
| q033 | pass | 0 | 67111 | not_found |
| q034 | pass | 0 | 7916 | not_found |
| q035 | pass | 0 | 25688 | not_found |
| q036 | pass | 0 | 10360 | not_found |
| q037 | pass | 0 | 9072 | not_found |
| q038 | pass | 0 | 17306 | not_found |
| q039 | pass | 0 | 75092 | not_found |
| q040 | pass | 0 | 114973 | not_found |
| q041 | pass | 0 | 50433 | not_found |
| q042 | FAIL | 1 | 25244 | not_found |
| q043 | pass | 0 | 22997 | not_found |
| q044 | pass | 0 | 70687 | not_found |
| q045 | pass | 0 | 29469 | not_found |
| q046 | pass | 0 | 21852 | not_found |
| q047 | FAIL | 1 | 21847 | not_found |
| q048 | pass | 0 | 21785 | not_found |
| q049 | pass | 0 | 23888 | not_found |
| q050 | pass | 0 | 83004 | not_found |
| q051 | pass | 0 | 34435 | not_found |
| q052 | pass | 0 | 26037 | not_found |
| q053 | pass | 0 | 23856 | not_found |
| q054 | pass | 0 | 33041 | not_found |
| q055 | pass | 0 | 30220 | not_found |
| q056 | pass | 0 | 40697 | not_found |
| q057 | pass | 0 | 70702 | not_found |
| q058 | pass | 0 | 72510 | not_found |
| q059 | pass | 0 | 21545 | not_found |
| q060 | pass | 0 | 71899 | not_found |
| q061 | pass | 0 | 23879 | not_found |
| q062 | pass | 0 | 24752 | not_found |
| q063 | pass | 0 | 49524 | not_found |
| q064 | pass | 0 | 22064 | not_found |
| q065 | pass | 0 | 22852 | not_found |
| q066 | pass | 0 | 21539 | not_found |
| q067 | pass | 0 | 78438 | not_found |
| q068 | pass | 0 | 33523 | not_found |
| q069 | pass | 0 | 21326 | not_found |
| q070 | pass | 0 | 84694 | not_found |
| q071 | pass | 0 | 22731 | not_found |
| q072 | pass | 0 | 73347 | not_found |
| q073 | pass | 0 | 22007 | not_found |
| q074 | pass | 0 | 25447 | not_found |
| q075 | pass | 0 | 76268 | not_found |
| q076 | pass | 0 | 21262 | not_found |
| q077 | pass | 0 | 21429 | not_found |
| q078 | pass | 0 | 27950 | not_found |
| q079 | pass | 0 | 23036 | not_found |
| q080 | pass | 0 | 21902 | not_found |
| q081 | pass | 0 | 21994 | not_found |
| q082 | pass | 0 | 21655 | not_found |
| q083 | pass | 0 | 24277 | not_found |
| q084 | pass | 0 | 31306 | not_found |
| q085 | pass | 0 | 22025 | not_found |
| q086 | pass | 0 | 31799 | not_found |
| q087 | pass | 0 | 28086 | not_found |
| q088 | pass | 0 | 69414 | not_found |
| q089 | pass | 0 | 42506 | not_found |
| q090 | pass | 0 | 22330 | not_found |
| q091 | pass | 0 | 23877 | not_found |
| q092 | pass | 0 | 26888 | not_found |
| q093 | pass | 0 | 70773 | not_found |
| q094 | pass | 0 | 25440 | not_found |
| q095 | pass | 0 | 74010 | not_found |
| q096 | pass | 0 | 21780 | not_found |
| q097 | pass | 0 | 24040 | not_found |
| q098 | pass | 0 | 22248 | not_found |
| q099 | pass | 0 | 21464 | not_found |
| q100 | pass | 0 | 22233 | not_found |

## Details

- q001: not found; answer "Nine"; 5428 ms; urls: https://www.nasa.gov/, https://science.nasa.gov/, https://www.nasa.gov/?m=0, https://science.nasa.gov/apod/, https://mars.nasa.gov/
- q002: not found; answer "University of Chile"; 3716 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q003: not found; answer "four times"; 3602 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q004: not found; answer "Wolf's Prairie"; 3644 ms; urls: https://dictionary.cambridge.org/dictionary/english/original, https://dictionary.cambridge.org/us/dictionary/english/original, https://www.youtube.com/watch?v=hkqyuVOi3fU, https://www.merriam-webster.com/dictionary/original, https://www.thefreedictionary.com/original
- q005: not found; answer "John Skelton"; 6687 ms; urls: https://www.carved.com/, https://www.carved.com/phone-cases, https://dictionary.cambridge.org/dictionary/english/carved, https://en.wikipedia.org/wiki/Carved_(2024_film), https://www.descansogardens.org/carved/
- q006: not found; answer "Karachi, Pakistan"; 3929 ms; urls: https://www.slc.gov/, https://en.wikipedia.org/wiki/City, https://en.wikipedia.org/wiki/Salt_Lake_City, https://sslc.gov/, https://www.saltlakecounty.gov/
- q007: not found; answer "20 May 1992"; 5241 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/, https://www.calendarr.com/united-states/day-of-year/
- q008: not found; answer "none"; 3677 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q009: not found; answer "Electronics Engineer"; 3593 ms; urls: https://en.wikipedia.org/wiki/Profession, https://dictionary.cambridge.org/dictionary/english/profession, https://dictionary.cambridge.org/us/dictionary/english/profession, https://en.wikipedia.org/wiki/Professional, https://www.merriam-webster.com/dictionary/profession
- q010: not found; answer "1898"; 3633 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q011: not found; answer "Brian T. Burgess"; 4299 ms; urls: https://case.edu/, https://www.case.org/, https://case.edu/cwruhome.html, https://www.case.org/membership, https://cpdocket.cp.cuyahogacounty.gov/Search.aspx
- q012: not found; answer "A crab and Heracles"; 3624 ms; urls: https://kos.com/, https://kos.gr/, https://en.wikipedia.org/wiki/Kos, https://www.dailykos.com/, https://www.dailykos.com/stories/
- q013: not found; answer "7"; 3654 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q014: not found; answer "1948"; 7275 ms; urls: http://arxiv.org/abs/1411.4413v2, http://arxiv.org/abs/2601.07595v3, http://arxiv.org/abs/2403.03004v1, http://arxiv.org/abs/2608.11620v2, http://arxiv.org/abs/2610.20276v1
- q015: not found; answer "1270 mm"; 3905 ms; urls: https://wheelbase.io/, https://www.wheelbase.co.uk/, https://www.wheelbase.net/, https://en.wikipedia.org/wiki/Wheelbase, https://www.wheelbasepro.com/
- q016: snippet 1; answer "Edward Teller"; 3666 ms; urls: https://en.wikipedia.org/wiki/List_of_Ig_Nobel_Prize_winners, https://www.nobeledge.org/prize/en/1991/peace, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.nobelprize.org/prizes/peace/1991/summary/?mod=article_inline, https://www.nobelpeacecenter.org/en/news/the-silence-of-aung-san-suu-kyi
- q017: not found; answer "Charles Frank"; 3565 ms; urls: https://www.scientist.com/, https://en.wikipedia.org/wiki/Scientist, https://dictionary.cambridge.org/dictionary/english/scientist, https://www.nasa.gov/learning-resources/career-spotlight-scientist-for-students/, https://www.famousscientists.org/popular/
- q018: not found; answer "Ovidiu Savin"; 7222 ms; urls: https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded, https://www.dictionary.com/browse/awarded, https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded
- q019: not found; answer ""Saint-Gral Labyrinth""; 3580 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q020: not found; answer "1985"; 248 ms; urls: none
- q021: not found; answer "Norberto Raffo"; 3643 ms; urls: https://www.racing.com/, https://www.onlinegames.io/t/racing/, https://www.crazygames.com/t/racing, https://www.msn.com/en-us/play/racing, https://www.drifted.com/racing-games/
- q022: not found; answer "1954"; 3641 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q023: not found; answer "Carl Preser"; 3648 ms; urls: https://dictionary.cambridge.org/dictionary/english/wrote, https://dictionary.cambridge.org/us/dictionary/english/wrote, https://en.wiktionary.org/wiki/wrote, https://www.merriam-webster.com/dictionary/wrote, https://twominenglish.com/wrote-or-written/
- q024: snippet 1; answer "Covid"; 3645 ms; urls: https://en.wikipedia.org/wiki/2020, https://en.wikipedia.org/wiki/2020_in_the_United_States, https://www.onthisday.com/date/2020, https://abcnews.com/2020, https://www.hulu.com/series/abc-2020-1ad6a7fd-8188-4c3d-b164-ba7640d3329a
- q025: not found; answer "Damir Dzumhur"; 3658 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://babynames.com/, https://nameberry.com/
- q026: not found; answer "78"; 3599 ms; urls: https://en.wikipedia.org/wiki/Age, https://dictionary.cambridge.org/dictionary/english/age, https://dictionary.cambridge.org/us/dictionary/english/age, https://www.calculator.net/age-calculator.html, https://www.merriam-webster.com/dictionary/age
- q027: not found; answer "Dentist"; 3582 ms; urls: https://en.m.wikipedia.org/wiki/James_(novel), https://en.m.wikipedia.org/wiki/James_(band), https://www.blueletterbible.org/Comm/macarthur_john/bible-introductions/james-intro.cfm, https://www.biblegateway.com/passage/?search=James%201&version=NIV, https://www.biblegateway.com/passage/?search=James%201&version=KJV
- q028: not found; answer "$250,000"; 7513 ms; urls: https://www.merriam-webster.com/dictionary/much, https://m.youtube.com/watch?v=60IbxyhRStQ, https://dictionary.cambridge.org/dictionary/english/much, https://dictionary.cambridge.org/us/dictionary/english/much, https://en.m.wikipedia.org/wiki/Much
- q029: not found; answer "March 24, 1998"; 4291 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://todaydateandtime.com/, https://www.thefreedictionary.com/day
- q030: not found; answer "1 year and 24 days"; 3601 ms; urls: https://www.geeksforgeeks.org/maths/length-width-height/, https://en.wikipedia.org/wiki/Length, https://dictionary.cambridge.org/dictionary/english/length, https://en.wikipedia.org/wiki/Unit_of_length, https://dictionary.cambridge.org/us/dictionary/english/length
- q031: not found; answer "Finn-Dorset"; 3671 ms; urls: https://dictionary.cambridge.org/dictionary/english/breed, https://en.wikipedia.org/wiki/Breed, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/breed, https://www.akc.org/dog-breeds/, https://www.merriam-webster.com/dictionary/breed
- q032: not found; answer "Ghiyas-ud-din Balban."; 3597 ms; urls: https://dictionary.cambridge.org/dictionary/english/received, https://dictionary.cambridge.org/dictionary/english/receive, https://www.merriam-webster.com/dictionary/received, https://www.thefreedictionary.com/received, https://twominenglish.com/received-vs-recived/
- q033: not found; answer "Julio Corzo"; 3646 ms; urls: https://en.wikipedia.org/wiki/Carlos_(given_name), https://en.wikipedia.org/wiki/Carlos, https://momlovesbest.com/carlos-name-meaning, https://nameberry.com/name/carlos, https://www.youtube.com/@carlhoos
- q034: not found; answer "Lahore"; 4344 ms; urls: https://www.saltlakecounty.gov/, https://www.slc.gov/, https://en.wikipedia.org/wiki/City, https://en.wikipedia.org/wiki/Salt_Lake_City, https://sslc.gov/
- q035: not found; answer "Rajiv Gandhi"; 10891 ms; urls: https://chief.com/, https://en.wikipedia.org/wiki/Chief, https://dictionary.cambridge.org/dictionary/english/chief, https://www.merriam-webster.com/dictionary/chief, https://www.legrandav.com/products/chief
- q036: not found; answer "15"; 3769 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q037: not found; answer "221"; 6296 ms; urls: https://en.wikipedia.org/wiki/2022, https://en.wikipedia.org/wiki/2022_in_the_United_States, https://simple.wikipedia.org/wiki/2022, https://www.samhsa.gov/data/data-we-collect/nsduh-national-survey-drug-use-and-health/national-releases/2022, https://www.onthisday.com/date/2022
- q038: not found; answer "1878"; 5673 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q039: not found; answer "Devon Scout-Hale."; 6922 ms; urls: https://en.m.wikipedia.org/wiki/Mark, https://en.m.wikipedia.org/wiki/The_Mark_(2027_film), https://www.biblegateway.com/passage/?search=mark%201&version=NIV, https://www.marks.com/en/sale-clearance/sale.html, https://www.merriam-webster.com/dictionary/mark
- q040: not found; answer "48"; 8607 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q041: not found; answer "1984 to 1986"; 7019 ms; urls: https://between.us/, https://dictionary.cambridge.org/dictionary/english/between, https://en.m.wikipedia.org/wiki/Between_(TV_series), https://www.merriam-webster.com/dictionary/between, https://www.vocabulary.com/dictionary/between
- q042: not found; answer "MACHINE GIRL VS MACHINE GIRL"; 7050 ms; urls: none
- q043: not found; answer "219"; 8042 ms; urls: https://www.census.gov/popclock/, https://www.census.gov/popclock/print.php?component=counter, https://en.wikipedia.org/wiki/List_of_countries_and_dependencies_by_population, https://en.wikipedia.org/wiki/World_population, https://www.worldometers.info/world-population/
- q044: not found; answer "Eagle"; 6944 ms; urls: https://crest.com/en-us, https://crest.com/en-us/oral-care-products, https://ca.crest.com/en-ca, https://www.crest-approved.org/, https://en.wikipedia.org/wiki/Crest_(toothpaste)
- q045: not found; answer "1.3"; 6915 ms; urls: https://en.wikipedia.org/wiki/Software_versioning, https://learn.microsoft.com/en-us/windows/client-management/client-tools/windows-version-search, https://en.wiktionary.org/wiki/version, https://dictionary.cambridge.org/dictionary/english/version, https://dictionary.cambridge.org/us/dictionary/english/version
- q046: not found; answer "2015"; 6932 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q047: not found; answer "Hans Bohn"; 3527 ms; urls: none
- q048: not found; answer "1996"; 6928 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q049: not found; answer "10 years 3 months"; 6940 ms; urls: https://en.wikipedia.org/wiki/Age, https://dictionary.cambridge.org/dictionary/english/age, https://dictionary.cambridge.org/us/dictionary/english/age, https://www.calculator.net/age-calculator.html, https://www.calculatorsoup.com/calculators/time/age-calculator.php
- q050: not found; answer "Now, my son"; 7937 ms; urls: https://www.last.fm/, https://www.last.fm/login, https://dictionary.cambridge.org/dictionary/english/last, https://en.wikipedia.org/wiki/Last, https://www.merriam-webster.com/dictionary/last
- q051: not found; answer "Marcelo Viana"; 16322 ms; urls: https://www.britannica.com/place/Brazil, https://www.healthline.com/health/beauty-skin-care/bikini-wax-vs-brazilian-wax, https://www.merriam-webster.com/dictionary/Brazilian, https://twominenglish.com/brasilian-or-brazilian/, https://dictionary.cambridge.org/dictionary/english/brazilian
- q052: not found; answer "31 December 1998"; 6932 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://www.calendarr.com/united-states/day-of-year/, https://www.dictionary.com/browse/day
- q053: not found; answer "Kate Stoneman"; 6922 ms; urls: https://www.firstfinancial.org/locations/, https://www.firstinspires.org/, https://dictionary.cambridge.org/dictionary/english/first, https://www.patientfirst.com/, https://www.fnb-online.com/
- q054: not found; answer "Rajendra Achyut Badwe"; 7107 ms; urls: https://dictionary.cambridge.org/dictionary/english/full, https://en.m.wikipedia.org/wiki/Full, https://en.m.wiktionary.org/wiki/full, https://www.merriam-webster.com/dictionary/full, https://www.merriam-webster.com/thesaurus/full
- q055: not found; answer "Francisco de las Carreras"; 9128 ms; urls: https://www.firstfinancial.org/locations/, https://www.firstinspires.org/, https://dictionary.cambridge.org/dictionary/english/first, https://www.fnb-online.com/, https://kidsfirstswimschools.com/pricing/dundalk/
- q056: not found; answer "13 March 2021"; 9314 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://www.calendarr.com/united-states/day-of-year/, https://todaydateandtime.com/
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 6960 ms; urls: https://halftime.org/, https://www.halftime.net/, https://en.wikipedia.org/wiki/Half-time, https://www.merriam-webster.com/dictionary/halftime, https://en.wikipedia.org/wiki/List_of_Super_Bowl_halftime_shows
- q058: not found; answer "Meenakshi Balakrishnan"; 6874 ms; urls: https://en.wikipedia.org/wiki/2018, https://en.wikipedia.org/wiki/2018_in_the_United_States, https://www.history.com/articles/2018-events, https://www.onthisday.com/date/2018, https://www.thefactsite.com/year/2018/
- q059: not found; answer "Carlo Balboni"; 7142 ms; urls: https://www.poetryfoundation.org/poets/dante-alighieri, https://www.britannica.com/biography/Dante-Alighieri, https://en.wikipedia.org/wiki/Dante_Alighieri, https://it.wikipedia.org/wiki/Dante_Alighieri, https://es.wikipedia.org/wiki/Dante_Alighieri
- q060: not found; answer "Josh Souza"; 6872 ms; urls: https://en.m.wikipedia.org/wiki/Season, https://education.nationalgeographic.org/resource/season/, https://simple.m.wikipedia.org/wiki/Season, https://www.merriam-webster.com/dictionary/season, https://sassyfeeds.com/seasons-and-dates-in-the-us-a-complete-guide-to-weather-changes-across-the-year/
- q061: not found; answer "Two."; 6878 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q062: not found; answer "J.B.S. Haldane"; 6873 ms; urls: https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded, https://en.m.wikipedia.org/wiki/Award, https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded
- q063: not found; answer "3"; 7033 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q064: not found; answer "1986"; 6913 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q065: not found; answer "March 1925"; 6896 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://en.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://vocaberry.com/vocabulary/months-of-the-year-in-english/
- q066: not found; answer "New York City"; 7328 ms; urls: https://www.slc.gov/, https://en.wikipedia.org/wiki/City, https://en.wikipedia.org/wiki/Salt_Lake_City, https://sslc.gov/, https://nslcity.org/
- q067: not found; answer "4"; 6897 ms; urls: https://dictionary.cambridge.org/dictionary/english/much, https://dictionary.cambridge.org/us/dictionary/english/much, https://en.m.wikipedia.org/wiki/Much, https://www.merriam-webster.com/dictionary/much, https://www.thefreedictionary.com/much
- q068: not found; answer "February 24th, 1953"; 6864 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://www.calendarr.com/united-states/day-of-year/, https://www.dictionary.com/browse/day
- q069: not found; answer "Gilgit"; 7413 ms; urls: https://www.slc.gov/, https://en.wikipedia.org/wiki/Salt_Lake_City, https://sslc.gov/, https://www.saltlakecounty.gov/, https://en.wikipedia.org/wiki/City
- q070: not found; answer "Sherrill"; 8882 ms; urls: https://en.wikipedia.org/wiki/Surname, https://www.familysearch.org/en/surname, https://www.surnameorigin.org/, https://forebears.io/surnames, https://dictionary.cambridge.org/dictionary/english/surname
- q071: not found; answer "March 1958."; 6866 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://en.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://vocaberry.com/vocabulary/months-of-the-year-in-english/
- q072: not found; answer "Nelson and Winnie."; 6874 ms; urls: https://en.m.wikipedia.org/wiki/Twin, https://en.m.wikipedia.org/wiki/Twins_(1988_film), https://www.mlb.com/twins?msockid=2d99648f5e2e6c192f617cae5fa96d9f, https://twinsdaily.com/, https://www.mlb.com/twins/news?msockid=2d99648f5e2e6c192f617cae5fa96d9f
- q073: not found; answer ""Clint Eastwood.""; 6920 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q074: not found; answer "GigaPOWERS"; 8187 ms; urls: https://www.merriam-webster.com/thesaurus/advanced, https://www.merriam-webster.com/dictionary/advanced, https://advanced.gg/, https://dictionary.cambridge.org/dictionary/english/advanced, https://www.google.com/advanced_search
- q075: not found; answer "October 9, 1952"; 6876 ms; urls: https://dictionary.cambridge.org/dictionary/english/were, https://en.wiktionary.org/wiki/were, https://www.thoughtco.com/were-were-and-where-1692789, https://www.merriam-webster.com/dictionary/were, https://www.dictionary.com/articles/where-vs-were
- q076: not found; answer "2005"; 6879 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q077: not found; answer "1786"; 6886 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q078: not found; answer "24 August 1942"; 6870 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://www.calendarr.com/united-states/day-of-year/, https://todaydateandtime.com/
- q079: not found; answer "physics"; 6916 ms; urls: https://en.wikipedia.org/wiki/Kiyoshi, https://en.wikipedia.org/wiki/Kiyoshi_Kurosawa, https://kimetsu-no-yaiba.fandom.com/wiki/Kiyoshi, https://kiyoshibistro.com/, https://kiyoshirestaurants.com/
- q080: not found; answer "2010"; 6982 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q081: not found; answer "2022"; 7432 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q082: not found; answer "#blacklivesmatter"; 6918 ms; urls: https://simple.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014_United_States_elections, https://fr.wikipedia.org/wiki/2014, https://www.thefactsite.com/year/2014/
- q083: not found; answer "5"; 6935 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q084: not found; answer "1902"; 6885 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q085: not found; answer "2001"; 6908 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q086: not found; answer "1816"; 9074 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q087: not found; answer "20 April 1922"; 6924 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://dictionary.cambridge.org/us/dictionary/english/day, https://nationaltoday.com/today/, https://www.calendarr.com/united-states/day-of-year/
- q088: not found; answer "P. Dhanapal"; 6921 ms; urls: https://www.deputy.com/, https://once.deputy.com/login, https://www.deputy.com/login-splash-prod, https://help.deputy.com/hc/en-au, https://en.wikipedia.org/wiki/Deputy
- q089: not found; answer "0"; 7094 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q090: not found; answer "Jawaharlal Nehru"; 6928 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q091: not found; answer "5"; 6935 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q092: not found; answer "En Marche!"; 7219 ms; urls: https://dictionary.cambridge.org/dictionary/english/initial, https://dictionary.cambridge.org/us/dictionary/english/initial, https://en.m.wiktionary.org/wiki/initial, https://en.m.wikipedia.org/wiki/Initial, https://www.vocabulary.com/dictionary/initial
- q093: not found; answer "Pankaj Singh Pundir"; 6883 ms; urls: https://en.wikipedia.org/wiki/Birth, https://en.wikipedia.org/wiki/Childbirth, https://www.mayoclinic.org/healthy-lifestyle/labor-and-delivery/in-depth/stages-of-labor/art-20046545, https://my.clevelandclinic.org/health/body/22640-stages-of-labor, https://www.youtube.com/watch?v=4FpMt06sYDY
- q094: not found; answer "Adelboden"; 6875 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q095: not found; answer "Columbia High School"; 6859 ms; urls: https://en.m.wikipedia.org/wiki/High, https://dictionary.cambridge.org/dictionary/english/high, https://en.m.wiktionary.org/wiki/high, https://www.merriam-webster.com/dictionary/high, https://www.definitions.net/definition/HIGH
- q096: not found; answer "Pathankot"; 6875 ms; urls: https://www.firstinspires.org/, https://dictionary.cambridge.org/dictionary/english/first, https://www.firstfinancial.org/locations/, https://www.merriam-webster.com/dictionary/first, https://www.fnb-online.com/
- q097: not found; answer "2014"; 6924 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://simple.wikipedia.org/wiki/Year
- q098: not found; answer "new work"; 6888 ms; urls: https://www.merriam-webster.com/dictionary/name, https://www.behindthename.com/, https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name
- q099: not found; answer "University of California, Berkeley"; 6899 ms; urls: https://en.wikipedia.org/wiki/University, https://www.cccua.edu/_migration/index.html, https://www.purdue.edu/, https://www.stanford.edu/, https://www.upenn.edu/
- q100: not found; answer "Benjamin Netanyahu"; 6879 ms; urls: https://www.firstinspires.org/, https://www.firstfinancial.org/locations/, https://dictionary.cambridge.org/dictionary/english/first, https://www.fnb-online.com/, https://kidsfirstswimschools.com/pricing/dundalk/
