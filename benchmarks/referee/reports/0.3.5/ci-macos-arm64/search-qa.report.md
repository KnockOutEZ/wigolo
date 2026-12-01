# Referee run search-qa-2026-12-01T14-57-38-686Z

- Set: search-qa
- Date: 2026-12-01T16:02:51.171Z
- Version: 0.3.5+nogit
- Machine: darwin 25.6.0 arm64, node v22.23.5, 3 cpus
- Passed: 94/100
- searchqa.found: 4
- searchqa.foundUpperBound: 7
- searchqa.notFound: 93
- searchqa.failed: 0
- searchqa.noResults: 6
- searchqa.engineWarnings: 100
- searchqa.medianMs: 7301
- searchqa.p95Ms: 8826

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
| q001 | pass | 0 | 21193 | not_found |
| q002 | pass | 0 | 17919 | not_found |
| q003 | pass | 0 | 14930 | not_found |
| q004 | pass | 0 | 17734 | not_found |
| q005 | pass | 0 | 71620 | not_found |
| q006 | pass | 0 | 12408 | not_found |
| q007 | pass | 0 | 78032 | not_found |
| q008 | pass | 0 | 24276 | not_found |
| q009 | pass | 0 | 20579 | not_found |
| q010 | pass | 0 | 15158 | not_found |
| q011 | pass | 0 | 11698 | not_found |
| q012 | pass | 0 | 11266 | not_found |
| q013 | pass | 0 | 14627 | not_found |
| q014 | pass | 0 | 14770 | not_found |
| q015 | FAIL | 1 | 1410 | not_found |
| q016 | pass | 0 | 72024 | found_snippet |
| q017 | pass | 0 | 77254 | not_found |
| q018 | pass | 0 | 40097 | not_found |
| q019 | pass | 0 | 14764 | not_found |
| q020 | pass | 0 | 72540 | not_found |
| q021 | pass | 0 | 77680 | not_found |
| q022 | pass | 0 | 12412 | not_found |
| q023 | pass | 0 | 20327 | not_found |
| q024 | pass | 0 | 9766 | found_snippet |
| q025 | pass | 0 | 14397 | not_found |
| q026 | pass | 0 | 10530 | not_found |
| q027 | pass | 0 | 69514 | not_found |
| q028 | pass | 0 | 13749 | not_found |
| q029 | pass | 0 | 75842 | not_found |
| q030 | pass | 0 | 21752 | not_found |
| q031 | pass | 0 | 71153 | not_found |
| q032 | pass | 0 | 16175 | not_found |
| q033 | pass | 0 | 68981 | not_found |
| q034 | pass | 0 | 11941 | found_page |
| q035 | pass | 0 | 17743 | not_found |
| q036 | pass | 0 | 12874 | not_found |
| q037 | pass | 0 | 9870 | not_found |
| q038 | pass | 0 | 12483 | not_found |
| q039 | pass | 0 | 75795 | not_found |
| q040 | pass | 0 | 75417 | found_snippet |
| q041 | pass | 0 | 80349 | not_found |
| q042 | FAIL | 1 | 25021 | not_found |
| q043 | FAIL | 1 | 21562 | not_found |
| q044 | pass | 0 | 35964 | not_found |
| q045 | pass | 0 | 37169 | not_found |
| q046 | pass | 0 | 26921 | not_found |
| q047 | FAIL | 1 | 21467 | not_found |
| q048 | pass | 0 | 25919 | not_found |
| q049 | pass | 0 | 25239 | not_found |
| q050 | pass | 0 | 33639 | not_found |
| q051 | pass | 0 | 74635 | found_page |
| q052 | pass | 0 | 78778 | not_found |
| q053 | pass | 0 | 30791 | not_found |
| q054 | pass | 0 | 40820 | not_found |
| q055 | pass | 0 | 33175 | not_found |
| q056 | pass | 0 | 55470 | not_found |
| q057 | pass | 0 | 75372 | not_found |
| q058 | pass | 0 | 71262 | found_page |
| q059 | pass | 0 | 29364 | not_found |
| q060 | pass | 0 | 78366 | not_found |
| q061 | pass | 0 | 43250 | not_found |
| q062 | pass | 0 | 63598 | not_found |
| q063 | pass | 0 | 37028 | found_snippet |
| q064 | pass | 0 | 74036 | not_found |
| q065 | FAIL | 1 | 22388 | not_found |
| q066 | pass | 0 | 43945 | not_found |
| q067 | pass | 0 | 32935 | not_found |
| q068 | pass | 0 | 60253 | not_found |
| q069 | pass | 0 | 37447 | not_found |
| q070 | pass | 0 | 84164 | not_found |
| q071 | pass | 0 | 27257 | not_found |
| q072 | pass | 0 | 78525 | not_found |
| q073 | pass | 0 | 31086 | not_found |
| q074 | pass | 0 | 31363 | not_found |
| q075 | pass | 0 | 85753 | not_found |
| q076 | pass | 0 | 28250 | not_found |
| q077 | pass | 0 | 25899 | not_found |
| q078 | pass | 0 | 79294 | not_found |
| q079 | FAIL | 1 | 21740 | not_found |
| q080 | pass | 0 | 26059 | not_found |
| q081 | pass | 0 | 23308 | not_found |
| q082 | pass | 0 | 28934 | not_found |
| q083 | pass | 0 | 38643 | not_found |
| q084 | pass | 0 | 30034 | not_found |
| q085 | pass | 0 | 24195 | not_found |
| q086 | pass | 0 | 21958 | not_found |
| q087 | pass | 0 | 81573 | not_found |
| q088 | pass | 0 | 75458 | not_found |
| q089 | pass | 0 | 34604 | not_found |
| q090 | pass | 0 | 30549 | not_found |
| q091 | pass | 0 | 36090 | not_found |
| q092 | pass | 0 | 33581 | not_found |
| q093 | pass | 0 | 31550 | not_found |
| q094 | pass | 0 | 31406 | not_found |
| q095 | pass | 0 | 22698 | not_found |
| q096 | pass | 0 | 35988 | not_found |
| q097 | pass | 0 | 27441 | not_found |
| q098 | pass | 0 | 27969 | not_found |
| q099 | pass | 0 | 27261 | not_found |
| q100 | pass | 0 | 37309 | not_found |

## Details

- q001: not found; answer "Nine"; 5877 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/, https://www.theguardian.com/science/2020/nov/18/nasa-landing-astronauts-moon-by-2024-unlikely, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9
- q002: not found; answer "University of Chile"; 4206 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q003: not found; answer "four times"; 4788 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q004: not found; answer "Wolf's Prairie"; 5313 ms; urls: https://dictionary.cambridge.org/dictionary/english/original, https://dictionary.cambridge.org/us/dictionary/english/original, https://en.m.wikipedia.org/wiki/Originality, https://www.merriam-webster.com/dictionary/original, https://www.merriam-webster.com/thesaurus/original
- q005: not found; answer "John Skelton"; 4186 ms; urls: https://www.carved.com/, https://www.carved.com/phone-cases, https://en.wikipedia.org/wiki/Carved_(2024_film), https://dictionary.cambridge.org/dictionary/english/carved, https://www.descansogardens.org/carved/
- q006: not found; answer "Karachi, Pakistan"; 4820 ms; urls: https://en.wikipedia.org/wiki/City, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/city, https://en.wikipedia.org/wiki/Beijing, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD/city, https://simple.wikipedia.org/wiki/City
- q007: not found; answer "20 May 1992"; 4259 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/day, https://dictionary.cambridge.org/dictionary/english/day, https://baike.baidu.com/item/day/2306273, https://www.iciba.com/word?w=day
- q008: not found; answer "none"; 4237 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q009: not found; answer "Electronics Engineer"; 4020 ms; urls: https://simple.wikipedia.org/wiki/Profession, https://en.wikipedia.org/wiki/Profession, https://dictionary.cambridge.org/dictionary/english/profession, https://dictionary.cambridge.org/us/dictionary/english/profession, https://en.wikipedia.org/wiki/Professional
- q010: not found; answer "1898"; 4627 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q011: not found; answer "Brian T. Burgess"; 4672 ms; urls: https://www.case.org/, https://www.case.org/about-case, https://www.uscourts.gov/court-records/find-a-case-pacer, https://epublic-access.riverside.courts.ca.gov/public-portal/?q=node/369, https://en.wikipedia.org/wiki/Case
- q012: not found; answer "A crab and Heracles"; 4049 ms; urls: https://kos.com/, https://kos.gr/, https://en.m.wikipedia.org/wiki/Kos, https://de.m.wikipedia.org/wiki/Kos, https://www.dailykos.com/
- q013: not found; answer "7"; 4155 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q014: not found; answer "1948"; 7338 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: not found; answer "1270 mm"; 419 ms; urls: none
- q016: snippet 1; answer "Edward Teller"; 4382 ms; urls: https://en.wikipedia.org/wiki/List_of_Ig_Nobel_Prize_winners, https://www.nobeledge.org/prize/en/1991/peace, https://www.nobelprize.org/prizes/peace/1991/summary/, https://www.nobelprize.org/prizes/peace/1991/summary/?mod=article_inline, https://www.nobelpeaceprize.org/laureates/1991
- q017: not found; answer "Charles Frank"; 6353 ms; urls: https://www.scientist.com/, https://en.wikipedia.org/wiki/Scientist, https://dictionary.cambridge.org/dictionary/english/scientist, https://www.famousscientists.org/popular/, https://en.wikipedia.org/wiki/Albert_Einstein
- q018: not found; answer "Ovidiu Savin"; 4165 ms; urls: https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded, https://www.dictionary.com/browse/awarded, https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded
- q019: not found; answer ""Saint-Gral Labyrinth""; 4186 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q020: not found; answer "1985"; 3900 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q021: not found; answer "Norberto Raffo"; 4079 ms; urls: https://www.racing.com/, https://www.onlinegames.io/t/racing/, https://www.crazygames.com/t/racing, https://www.msn.com/en-us/play/racing, https://www.espn.com/racing/
- q022: not found; answer "1954"; 4223 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q023: not found; answer "Carl Preser"; 3808 ms; urls: https://dictionary.cambridge.org/dictionary/english/wrote, https://dictionary.cambridge.org/us/dictionary/english/wrote, https://en.wiktionary.org/wiki/wrote, https://www.merriam-webster.com/dictionary/wrote, https://twominenglish.com/wrote-or-written/
- q024: snippet 1; answer "Covid"; 3871 ms; urls: https://en.wikipedia.org/wiki/2020, https://en.wikipedia.org/wiki/2020_in_the_United_States, https://www.onthisday.com/date/2020, https://abcnews.com/2020, https://www.hulu.com/series/abc-2020-1ad6a7fd-8188-4c3d-b164-ba7640d3329a
- q025: not found; answer "Damir Dzumhur"; 3796 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://babynames.com/, https://nameberry.com/
- q026: not found; answer "78"; 3865 ms; urls: https://m.agedm.io/, https://www.agedm.io/update, https://en.wikipedia.org/wiki/Age, https://dictionary.cambridge.org/dictionary/english/age, https://www.calculator.net/age-calculator.html
- q027: not found; answer "Dentist"; 3788 ms; urls: https://en.m.wikipedia.org/wiki/James_(band), https://en.m.wikipedia.org/wiki/James_(given_name), https://www.biblegateway.com/passage/?search=James%201&version=NIV, https://www.biblegateway.com/passage/?search=James%201&version=KJV, https://biblehub.com/james/
- q028: not found; answer "$250,000"; 4000 ms; urls: https://en.wiktionary.org/wiki/much, https://www.merriam-webster.com/dictionary/much, https://dictionary.cambridge.org/dictionary/english/much, https://dictionary.cambridge.org/us/dictionary/english/much, https://en.wikipedia.org/wiki/Much
- q029: not found; answer "March 24, 1998"; 4193 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/day, https://dictionary.cambridge.org/dictionary/english/day, https://baike.baidu.com/item/day/2306273, https://www.iciba.com/word?w=day
- q030: not found; answer "1 year and 24 days"; 3931 ms; urls: https://www.geeksforgeeks.org/maths/length-width-height/, https://en.wikipedia.org/wiki/Length, https://dictionary.cambridge.org/dictionary/english/length, https://en.wikipedia.org/wiki/Unit_of_length, https://dictionary.cambridge.org/us/dictionary/english/length
- q031: not found; answer "Finn-Dorset"; 3963 ms; urls: https://en.m.wikipedia.org/wiki/Breed, https://dictionary.cambridge.org/dictionary/english/breed, https://en.m.wikipedia.org/wiki/Lists_of_breeds, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/breed, https://www.akc.org/dog-breeds/
- q032: not found; answer "Ghiyas-ud-din Balban."; 3883 ms; urls: https://dictionary.cambridge.org/dictionary/english/received, https://dictionary.cambridge.org/dictionary/english/receive, https://www.merriam-webster.com/dictionary/received, https://www.thefreedictionary.com/received, https://www.vocabulary.com/dictionary/received
- q033: not found; answer "Julio Corzo"; 3892 ms; urls: https://en.wikipedia.org/wiki/Carlos_(given_name), https://en.wikipedia.org/wiki/Carlos, https://www.cityofsancarlos.org/, https://es.wikipedia.org/wiki/Carlos, https://momlovesbest.com/carlos-name-meaning
- q034: page 3; answer "Lahore"; 5668 ms; urls: https://en.wikipedia.org/wiki/City, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/city, https://en.wikipedia.org/wiki/Beijing, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD/city, https://simple.wikipedia.org/wiki/City
- q035: not found; answer "Rajiv Gandhi"; 4682 ms; urls: https://chief.com/, https://chief.org/, https://en.wikipedia.org/wiki/Chief, https://dictionary.cambridge.org/dictionary/english/chief, https://chiefmarkets.com/
- q036: not found; answer "15"; 4086 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://en.m.wiktionary.org/wiki/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q037: not found; answer "221"; 3838 ms; urls: https://en.wikipedia.org/wiki/2022, https://en.wikipedia.org/wiki/2022_in_the_United_States, https://simple.wikipedia.org/wiki/2022, https://www.samhsa.gov/data/data-we-collect/nsduh-national-survey-drug-use-and-health/national-releases/2022, https://www.onthisday.com/date/2022
- q038: not found; answer "1878"; 3771 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q039: not found; answer "Devon Scout-Hale."; 7083 ms; urls: https://mark.com/, https://en.wikipedia.org/wiki/Mark, https://en.wikipedia.org/wiki/The_Mark_(2027_film), https://www.biblegateway.com/passage/?search=mark%201&version=NIV, https://www.merriam-webster.com/dictionary/mark
- q040: snippet 2; answer "48"; 7112 ms; urls: https://elvitarot.com/blog/moonology-oracle-card-meanings/, https://www.tarot.nl/en/product/moonology-messages-oracle, https://elvitarot.com/blog/moonology-messages-oracle-card-meanings/, https://www.aeclectic.net/tarot/cards/moonology-oracle/, https://www.amazon.co.uk/MoonologyTM-Messages-Oracle-48-Card-Guidebook/dp/1788177681
- q041: not found; answer "1984 to 1986"; 7299 ms; urls: https://between.us/, https://help.between.us/hc/en-us, https://dictionary.cambridge.org/dictionary/english/between, https://en.wikipedia.org/wiki/Between_(TV_series), https://www.merriam-webster.com/dictionary/between
- q042: not found; answer "MACHINE GIRL VS MACHINE GIRL"; 7077 ms; urls: none
- q043: not found; answer "219"; 3536 ms; urls: none
- q044: not found; answer "Eagle"; 7230 ms; urls: https://crest.com/en-us, https://crest.com/en-us/oral-care-products/mouthwash, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/crest, https://crest-lab.github.io/crest-docs/, https://www.merriam-webster.com/dictionary/crest
- q045: not found; answer "1.3"; 7265 ms; urls: https://learn.microsoft.com/en-us/windows/client-management/client-tools/windows-version-search, https://version.fi/, https://en.wiktionary.org/wiki/version, https://dictionary.cambridge.org/dictionary/english/version, https://dictionary.cambridge.org/us/dictionary/english/version
- q046: not found; answer "2015"; 7312 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q047: not found; answer "Hans Bohn"; 3546 ms; urls: none
- q048: not found; answer "1996"; 7262 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q049: not found; answer "10 years 3 months"; 7309 ms; urls: https://en.wikipedia.org/wiki/Age, https://m.agedm.io/, https://www.agedm.io/update, https://dictionary.cambridge.org/dictionary/english/age, https://www.calculator.net/age-calculator.html
- q050: not found; answer "Now, my son"; 7303 ms; urls: https://www.last.fm/, https://www.last.fm/login, https://dictionary.cambridge.org/dictionary/english/last, https://www.englishgrammar.org/latest-vs-last-difference/, https://en.m.wikipedia.org/wiki/Last
- q051: page 1; answer "Marcelo Viana"; 7384 ms; urls: https://www.scribd.com/document/501419028/Resume, https://www.mathunion.org/imu-news/archive/2026/imu-news-139-september-2026, https://lead.hku.hk/sc/article/2026/07/hku-chair-professor-xuhua-he-elected-vice-president-of-the-international-mathematical-union/, https://www.mathunion.org/fileadmin/IMU/EC/2011-2014/CV-EC-Viana-Marcelo.pdf, https://www.scifac.hku.hk/news/xuhua-he-elected-vp-of-IMU
- q052: not found; answer "31 December 1998"; 7378 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/day, https://dictionary.cambridge.org/dictionary/english/day, https://baike.baidu.com/item/day/2306273, https://www.iciba.com/word?w=day
- q053: not found; answer "Kate Stoneman"; 6376 ms; urls: https://www.parks.ca.gov/?page_id=28011, https://first5sandiego.org/, https://cafirst.org/, https://www.firstuusandiego.org/, https://sdhc.org/housing-opportunities/first-time-homebuyers/
- q054: not found; answer "Rajendra Achyut Badwe"; 7514 ms; urls: https://dictionary.cambridge.org/dictionary/english/full, https://en.wikipedia.org/wiki/Full, https://www.merriam-webster.com/dictionary/full, https://www.thefreedictionary.com/full, https://www.merriam-webster.com/thesaurus/full
- q055: not found; answer "Francisco de las Carreras"; 7395 ms; urls: https://first5sandiego.org/, https://cafirst.org/, https://www.firstuusandiego.org/, https://sdhc.org/housing-opportunities/first-time-homebuyers/, https://cafirst.org/frc/san-diego/
- q056: not found; answer "13 March 2021"; 8343 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/day, https://dictionary.cambridge.org/dictionary/english/day, https://baike.baidu.com/item/day/2306273, https://www.iciba.com/word?w=day
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 7279 ms; urls: https://halftime.org/, https://www.halftime.net/, https://en.wikipedia.org/wiki/Half-time, https://www.merriam-webster.com/dictionary/halftime, https://en.wikipedia.org/wiki/List_of_Super_Bowl_halftime_shows
- q058: page 5; answer "Meenakshi Balakrishnan"; 7751 ms; urls: https://cacm.acm.org/opinion/acm-awards-honor-cs-contributions/, https://www.bitsaa.org/news/18254, https://awards.acm.org/lawler/award-recipients, https://www.youtube.com/watch?v=05VHKvlt6tU, https://www.linkedin.com/posts/association-for-computing-machinery_worldhumanitarianday-activity-6701932353217990656-f_t8
- q059: not found; answer "Carlo Balboni"; 9303 ms; urls: https://www.poetryfoundation.org/poets/dante-alighieri, https://www.britannica.com/biography/Dante-Alighieri, https://fr.wikipedia.org/wiki/Dante_Alighieri, https://it.wikipedia.org/wiki/Dante_Alighieri, https://en.wikipedia.org/wiki/Dante_Alighieri
- q060: not found; answer "Josh Souza"; 7653 ms; urls: https://en.m.wikipedia.org/wiki/Hunting_Season_(2025_film), https://en.m.wikipedia.org/wiki/Season, https://simple.m.wikipedia.org/wiki/Season, https://education.nationalgeographic.org/resource/season/, https://www.merriam-webster.com/dictionary/season
- q061: not found; answer "Two."; 8826 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q062: not found; answer "J.B.S. Haldane"; 8363 ms; urls: https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded, https://en.wikipedia.org/wiki/Award, https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded
- q063: snippet 5; answer "3"; 7770 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q064: not found; answer "1986"; 7663 ms; urls: https://www.year.org/, https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year
- q065: not found; answer "March 1925"; 3562 ms; urls: none
- q066: not found; answer "New York City"; 8614 ms; urls: https://www.manchesternh.gov/, https://www.manchesternh.gov/Mobile-App/City-Directory, https://en.wikipedia.org/wiki/City, https://www.cityyear.org/new-hampshire, https://egov2.manchesternh.gov/Click2GovTX/index.html
- q067: not found; answer "4"; 9085 ms; urls: https://dictionary.cambridge.org/dictionary/english/much, https://dictionary.cambridge.org/us/dictionary/english/much, https://en.m.wikipedia.org/wiki/Much, https://en.m.wiktionary.org/wiki/much, https://www.merriam-webster.com/dictionary/much
- q068: not found; answer "February 24th, 1953"; 9669 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/day, https://dictionary.cambridge.org/dictionary/english/day, https://baike.baidu.com/item/day/2306273, https://www.iciba.com/word?w=day
- q069: not found; answer "Gilgit"; 8688 ms; urls: https://en.wikipedia.org/wiki/City, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/city, https://en.wikipedia.org/wiki/Beijing, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD/city, https://simple.wikipedia.org/wiki/City
- q070: not found; answer "Sherrill"; 10998 ms; urls: https://en.wikipedia.org/wiki/Surname, https://www.familysearch.org/en/surname, https://forebears.io/surnames, https://www.surnameorigin.org/, https://dictionary.cambridge.org/dictionary/english/surname
- q071: not found; answer "March 1958."; 7348 ms; urls: https://en.m.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/, https://www.timeanddate.com/calendar/monthly.html, https://www.britannica.com/science/month
- q072: not found; answer "Nelson and Winnie."; 8455 ms; urls: https://en.wikipedia.org/wiki/Twin, https://en.wikipedia.org/wiki/Twins_(1988_film), https://www.mlb.com/twins?msockid=348102fdc9c2672b21d11adfc8586627, https://www.imdb.com/title/tt0096320, https://www.britannica.com/science/twin
- q073: not found; answer ""Clint Eastwood.""; 7401 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q074: not found; answer "GigaPOWERS"; 8364 ms; urls: https://www.merriam-webster.com/thesaurus/advanced, https://www.merriam-webster.com/dictionary/advanced, https://advanced.gg/, https://dictionary.cambridge.org/dictionary/english/advanced, https://www.thefreedictionary.com/advanced
- q075: not found; answer "October 9, 1952"; 7350 ms; urls: https://dictionary.cambridge.org/dictionary/english/were, https://dictionary.cambridge.org/us/dictionary/english/were, https://www.thoughtco.com/were-were-and-where-1692789, https://www.merriam-webster.com/dictionary/were, https://www.dictionary.com/articles/where-vs-were
- q076: not found; answer "2005"; 8066 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q077: not found; answer "1786"; 7498 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q078: not found; answer "24 August 1942"; 7686 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/day, https://dictionary.cambridge.org/dictionary/english/day, https://baike.baidu.com/item/day/2306273, https://www.iciba.com/word?w=day
- q079: not found; answer "physics"; 3541 ms; urls: none
- q080: not found; answer "2010"; 8190 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q081: not found; answer "2022"; 7575 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q082: not found; answer "#blacklivesmatter"; 8108 ms; urls: https://simple.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014_in_the_United_States, https://www.wikiwand.com/en/2014, https://www.buzzfeed.com/briangalindo/things-that-happened-in-2014
- q083: not found; answer "5"; 7658 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q084: not found; answer "1902"; 8525 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q085: not found; answer "2001"; 7683 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q086: not found; answer "1816"; 8133 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q087: not found; answer "20 April 1922"; 8276 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E8%8B%B1%E8%AF%AD-%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93/day, https://dictionary.cambridge.org/dictionary/english/day, https://baike.baidu.com/item/day/2306273, https://www.iciba.com/word?w=day
- q088: not found; answer "P. Dhanapal"; 8240 ms; urls: https://www.deputy.com/, https://once.deputy.com/login, https://app.deputy.com/, https://www.deputy.com/login-splash-prod, https://help.deputy.com/hc/en-au
- q089: not found; answer "0"; 7315 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q090: not found; answer "Jawaharlal Nehru"; 8357 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q091: not found; answer "5"; 7385 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q092: not found; answer "En Marche!"; 8941 ms; urls: https://dictionary.cambridge.org/dictionary/english/initial, https://dictionary.cambridge.org/us/dictionary/english/initial, https://en.wikipedia.org/wiki/Initial, https://en.wiktionary.org/wiki/initial, https://www.merriam-webster.com/dictionary/initial
- q093: not found; answer "Pankaj Singh Pundir"; 7801 ms; urls: https://en.wikipedia.org/wiki/Birth, https://en.wikipedia.org/wiki/Childbirth, https://dictionary.cambridge.org/dictionary/english/birth, https://www.youtube.com/watch?v=4FpMt06sYDY, https://www.babycenter.com/pregnancy/your-body/live-birth-natural_3656508
- q094: not found; answer "Adelboden"; 7335 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q095: not found; answer "Columbia High School"; 7546 ms; urls: https://en.wikipedia.org/wiki/High, https://dictionary.cambridge.org/dictionary/english/high, https://en.wiktionary.org/wiki/high, https://www.merriam-webster.com/dictionary/high, https://www.definitions.net/definition/HIGH
- q096: not found; answer "Pathankot"; 7389 ms; urls: https://first5sandiego.org/, https://thefirstteesandiego.org/, https://cafirst.org/, https://www.firstuusandiego.org/, https://sdhc.org/housing-opportunities/first-time-homebuyers/
- q097: not found; answer "2014"; 7907 ms; urls: https://en.m.wikipedia.org/wiki/Year, https://en.m.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.m.wiktionary.org/wiki/year, https://simple.m.wikipedia.org/wiki/Year
- q098: not found; answer "new work"; 7809 ms; urls: https://www.merriam-webster.com/dictionary/name, https://www.behindthename.com/, https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name
- q099: not found; answer "University of California, Berkeley"; 8585 ms; urls: https://www.asu.edu/academics/colleges-schools/tempe, https://www.asu.edu/, https://en.m.wikipedia.org/wiki/University, https://www.arizona.edu/, https://en.m.wikipedia.org/wiki/Arizona_State_University
- q100: not found; answer "Benjamin Netanyahu"; 7477 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://dictionary.cambridge.org/dictionary/english/first, https://fbclol.org/, https://www.floridasfirst.org/
