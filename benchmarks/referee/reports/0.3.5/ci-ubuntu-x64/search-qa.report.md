# Referee run search-qa-2026-11-30T16-46-54-964Z

- Set: search-qa
- Date: 2026-11-30T17:18:54.429Z
- Version: 0.3.5+nogit
- Machine: linux 7.0.0-1020-azure x64, node v22.23.5, 4 cpus
- Passed: 99/100
- searchqa.found: 15
- searchqa.foundUpperBound: 20
- searchqa.notFound: 80
- searchqa.failed: 0
- searchqa.noResults: 1
- searchqa.engineWarnings: 100
- searchqa.medianMs: 6340.5
- searchqa.p95Ms: 7854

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
| q001 | pass | 0 | 13605 | not_found |
| q002 | pass | 0 | 9100 | not_found |
| q003 | pass | 0 | 11579 | not_found |
| q004 | pass | 0 | 13843 | not_found |
| q005 | pass | 0 | 7073 | not_found |
| q006 | pass | 0 | 14348 | not_found |
| q007 | pass | 0 | 11036 | not_found |
| q008 | pass | 0 | 11245 | not_found |
| q009 | pass | 0 | 7875 | not_found |
| q010 | pass | 0 | 10369 | not_found |
| q011 | pass | 0 | 8263 | not_found |
| q012 | pass | 0 | 10287 | not_found |
| q013 | pass | 0 | 11874 | not_found |
| q014 | pass | 0 | 10265 | not_found |
| q015 | pass | 0 | 12642 | not_found |
| q016 | pass | 0 | 8309 | not_found |
| q017 | pass | 0 | 10067 | not_found |
| q018 | pass | 0 | 6811 | found_snippet |
| q019 | pass | 0 | 9235 | not_found |
| q020 | pass | 0 | 10366 | not_found |
| q021 | pass | 0 | 12949 | not_found |
| q022 | pass | 0 | 10286 | not_found |
| q023 | pass | 0 | 7784 | not_found |
| q024 | pass | 0 | 10335 | found_snippet |
| q025 | pass | 0 | 9804 | not_found |
| q026 | pass | 0 | 9167 | not_found |
| q027 | pass | 0 | 8971 | not_found |
| q028 | pass | 0 | 7674 | found_snippet |
| q029 | pass | 0 | 5853 | found_snippet |
| q030 | pass | 0 | 6314 | not_found |
| q031 | pass | 0 | 13270 | not_found |
| q032 | pass | 0 | 9716 | not_found |
| q033 | pass | 0 | 5234 | found_page |
| q034 | pass | 0 | 13250 | found_page |
| q035 | pass | 0 | 13780 | not_found |
| q036 | pass | 0 | 19500 | not_found |
| q037 | pass | 0 | 25090 | found_snippet |
| q038 | pass | 0 | 23737 | not_found |
| q039 | pass | 0 | 24236 | not_found |
| q040 | pass | 0 | 25184 | not_found |
| q041 | pass | 0 | 21814 | found_snippet |
| q042 | pass | 0 | 21508 | found_snippet |
| q043 | pass | 0 | 24983 | not_found |
| q044 | pass | 0 | 24139 | not_found |
| q045 | pass | 0 | 24162 | not_found |
| q046 | pass | 0 | 23993 | not_found |
| q047 | pass | 0 | 24230 | not_found |
| q048 | pass | 0 | 24012 | not_found |
| q049 | pass | 0 | 25918 | not_found |
| q050 | pass | 0 | 21847 | not_found |
| q051 | pass | 0 | 25441 | found_page |
| q052 | pass | 0 | 24193 | not_found |
| q053 | pass | 0 | 21909 | found_snippet |
| q054 | pass | 0 | 22692 | found_snippet |
| q055 | pass | 0 | 22550 | not_found |
| q056 | pass | 0 | 23773 | not_found |
| q057 | pass | 0 | 21684 | not_found |
| q058 | pass | 0 | 21797 | not_found |
| q059 | pass | 0 | 21779 | not_found |
| q060 | pass | 0 | 21723 | found_page |
| q061 | pass | 0 | 25122 | not_found |
| q062 | pass | 0 | 25985 | not_found |
| q063 | pass | 0 | 25004 | not_found |
| q064 | pass | 0 | 23876 | not_found |
| q065 | pass | 0 | 24337 | not_found |
| q066 | pass | 0 | 25304 | found_snippet |
| q067 | pass | 0 | 24190 | not_found |
| q068 | pass | 0 | 23258 | not_found |
| q069 | pass | 0 | 26981 | not_found |
| q070 | FAIL | 1 | 21815 | not_found |
| q071 | pass | 0 | 24630 | not_found |
| q072 | pass | 0 | 22381 | not_found |
| q073 | pass | 0 | 23065 | not_found |
| q074 | pass | 0 | 25054 | found_snippet |
| q075 | pass | 0 | 25585 | not_found |
| q076 | pass | 0 | 21494 | found_snippet |
| q077 | pass | 0 | 21521 | found_snippet |
| q078 | pass | 0 | 21597 | not_found |
| q079 | pass | 0 | 21849 | not_found |
| q080 | pass | 0 | 23778 | not_found |
| q081 | pass | 0 | 24214 | not_found |
| q082 | pass | 0 | 21992 | not_found |
| q083 | pass | 0 | 25290 | not_found |
| q084 | pass | 0 | 24468 | not_found |
| q085 | pass | 0 | 24202 | not_found |
| q086 | pass | 0 | 22569 | not_found |
| q087 | pass | 0 | 23928 | not_found |
| q088 | pass | 0 | 22369 | not_found |
| q089 | pass | 0 | 24899 | not_found |
| q090 | pass | 0 | 22651 | not_found |
| q091 | pass | 0 | 25323 | not_found |
| q092 | pass | 0 | 27708 | not_found |
| q093 | pass | 0 | 22066 | not_found |
| q094 | pass | 0 | 22808 | not_found |
| q095 | pass | 0 | 22271 | not_found |
| q096 | pass | 0 | 22781 | not_found |
| q097 | pass | 0 | 23906 | not_found |
| q098 | pass | 0 | 25411 | found_snippet |
| q099 | pass | 0 | 21708 | found_page |
| q100 | pass | 0 | 22183 | found_snippet |

## Details

- q001: not found; answer "Nine"; 4580 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9, https://www.cnn.com/2020/09/22/us/nasa-woman-artemis-moon-scn-trnd, https://www.space.com/nasa-artemis-astronauts-for-moon-landing-unveiled
- q002: not found; answer "University of Chile"; 3001 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q003: not found; answer "four times"; 2775 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q004: not found; answer "Wolf's Prairie"; 3765 ms; urls: https://www.original.plus/en, https://dictionary.cambridge.org/dictionary/english/original, https://www.merriam-webster.com/dictionary/original, https://www.merriam-webster.com/thesaurus/original, https://www.originalgrain.com/
- q005: not found; answer "John Skelton"; 3022 ms; urls: https://www.carved.com/, https://www.carved.com/phone-cases, https://en.wikipedia.org/wiki/Carved_(2024_film), https://dictionary.cambridge.org/dictionary/english/carved, https://www.imdb.com/title/tt32743167/
- q006: not found; answer "Karachi, Pakistan"; 4031 ms; urls: https://a836-citypay.nyc.gov/, https://www.nyc.gov/main, https://en.wikipedia.org/wiki/City, https://en.wikipedia.org/wiki/New_York_City, https://mycity.nyc.gov/s/?language=en_US&LanguageCode=en_US
- q007: not found; answer "20 May 1992"; 4175 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://en.wikipedia.org/wiki/Day_(disambiguation), https://www.dictionary.com/browse/day
- q008: not found; answer "none"; 2809 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q009: not found; answer "Electronics Engineer"; 3624 ms; urls: https://simple.m.wikipedia.org/wiki/Profession, https://en.m.wikipedia.org/wiki/Profession, https://dictionary.cambridge.org/dictionary/english/profession, https://en.m.wikipedia.org/wiki/Professional, https://dictionary.cambridge.org/us/dictionary/english/profession
- q010: not found; answer "1898"; 3812 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q011: not found; answer "Brian T. Burgess"; 2566 ms; urls: https://ballotpedia.org/Lomax_v._Ortiz-Marquez, https://en.wikipedia.org/wiki/Lomax_v._Ortiz-Marquez, https://supreme.justia.com/cases/federal/us/590/18-8369/, https://www.law.cornell.edu/supremecourt/text/18-8369, https://www.supremecourt.gov/opinions/19pdf/18-8369_3dq3.pdf
- q012: not found; answer "A crab and Heracles"; 3748 ms; urls: https://kos.com/, https://en.wikipedia.org/wiki/Kos, https://pl.wikipedia.org/wiki/Kos_%28ptak%29, https://pl.wikipedia.org/wiki/Kos_(wyspa), https://www.dailykos.com/
- q013: not found; answer "7"; 2971 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q014: not found; answer "1948"; 4572 ms; urls: http://arxiv.org/abs/1411.4413v2, http://arxiv.org/abs/2601.07595v3, http://arxiv.org/abs/2403.03004v1, http://arxiv.org/abs/2608.11620v2, http://arxiv.org/abs/2610.20276v1
- q015: not found; answer "1270 mm"; 3735 ms; urls: https://wheelbase.io/, https://www.wheelbase.co.uk/, https://www.wheelbase.co.uk/products/road-bikes/, https://en.wikipedia.org/wiki/Wheelbase, https://www.wheelbasepro.com/
- q016: not found; answer "Edward Teller"; 2882 ms; urls: https://en.wikipedia.org/wiki/South_Korean_won, https://dictionary.cambridge.org/dictionary/english/won, https://en.wikipedia.org/wiki/Won, https://dictionary.cambridge.org/us/dictionary/english/won, https://www.merriam-webster.com/dictionary/won
- q017: not found; answer "Charles Frank"; 3655 ms; urls: https://www.scientist.com/, https://en.wikipedia.org/wiki/Scientist, https://dictionary.cambridge.org/dictionary/english/scientist, https://www.nasa.gov/learning-resources/career-spotlight-scientist-for-students/, https://www.famousscientists.org/popular/
- q018: snippet 2; answer "Ovidiu Savin"; 3695 ms; urls: https://www.math.columbia.edu/2012/05/17/savin-award/, https://umi.dm.unibo.it/premi-old/gold-medal-guido-stampacchia/, https://ettoremajoranafoundation.com/en/stampacchia-award-gold-medal-for-mathematics-for-the-best-student/, https://umi.dm.unibo.it/wp-content/uploads/2015/03/Regulation_Gold_Medal_eng.pdf, https://en.wikipedia.org/wiki/Stampacchia_Medal
- q019: not found; answer ""Saint-Gral Labyrinth""; 2919 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q020: not found; answer "1985"; 3734 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q021: not found; answer "Norberto Raffo"; 4023 ms; urls: https://www.racing.com/, https://www.onlinegames.io/t/racing/, https://www.crazygames.com/t/racing, https://www.msn.com/en-us/play/racing, https://www.espn.com/racing/
- q022: not found; answer "1954"; 3841 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q023: not found; answer "Carl Preser"; 2551 ms; urls: https://dictionary.cambridge.org/dictionary/english/wrote, https://dictionary.cambridge.org/us/dictionary/english/wrote, https://www.merriam-webster.com/dictionary/wrote, https://twominenglish.com/wrote-or-written/, https://www.merriam-webster.com/thesaurus/wrote
- q024: snippet 1; answer "Covid"; 5706 ms; urls: https://en.wikipedia.org/wiki/2020, https://en.wikipedia.org/wiki/2020_in_the_United_States, https://www.history.com/a-year-in-history/2020, https://www.onthisday.com/date/2020, https://abcnews.com/2020
- q025: not found; answer "Damir Dzumhur"; 3398 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://babynames.com/, https://nameberry.com/
- q026: not found; answer "78"; 2882 ms; urls: https://en.wikipedia.org/wiki/Age, https://dictionary.cambridge.org/dictionary/english/age, https://www.calculator.net/age-calculator.html, https://www.gigacalculator.com/calculators/age-calculator.php, https://www.calculatorsoup.com/calculators/time/age-calculator.php
- q027: not found; answer "Dentist"; 3643 ms; urls: https://en.wikipedia.org/wiki/James_(band), https://en.wikipedia.org/wiki/James, https://www.biblegateway.com/passage/?search=James%201&version=NIV, https://biblehub.com/james/, https://www.biblegateway.com/passage/?search=James%201&version=KJV
- q028: snippet 1; answer "$250,000"; 2894 ms; urls: https://sermons-online.org/benny-hinn-ministries, https://sermons-online.org/benny-hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/, https://alchetron.com/Benny-Hinn, https://bijog.com/biography/benny-hinn/page-1
- q029: snippet 1; answer "March 24, 1998"; 3710 ms; urls: https://en.wikipedia.org/wiki/Black_Star_Square, https://reference.org/facts/black_star_square/Pq2INJNz, https://wiki2.org/en/Independence_Square_(Ghana), https://gpe.wikipedia.org/wiki/Black_Star_Square, https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html
- q030: not found; answer "1 year and 24 days"; 3693 ms; urls: https://en.bharatpedia.org/wiki/Mirza_Hameedullah_Beg, https://en.wikipedia.org/wiki/Mirza_Hameedullah_Beg, https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://en-academic.com/dic.nsf/enwiki/2567348, https://www.wikiwand.com/en/Mirza_Hameedullah_Beg
- q031: not found; answer "Finn-Dorset"; 3675 ms; urls: https://en.wikipedia.org/wiki/Breed, https://dictionary.cambridge.org/dictionary/english/breed, https://www.akc.org/dog-breeds/, https://www.merriam-webster.com/dictionary/breed, https://www.youtube.com/watch?v=J6EDW5WFb2M
- q032: not found; answer "Ghiyas-ud-din Balban."; 2505 ms; urls: https://dictionary.cambridge.org/dictionary/english/received, https://dictionary.cambridge.org/dictionary/english/receive, https://www.merriam-webster.com/dictionary/received, https://twominenglish.com/received-vs-recived/, https://www.vocabulary.com/dictionary/received
- q033: page 1; answer "Julio Corzo"; 3465 ms; urls: https://en.wikipedia.org/wiki/Carlos_Menem, https://www.scribd.com/document/891233703/Carlos-Menem-Biography-Facts-Britannica, https://www.britannica.com/biography/Carlos-Menem, https://es.wikipedia.org/wiki/Anexo:Gabinete_de_Ministros_de_Carlos_Menem, https://es.wikipedia.org/wiki/Carlos_Menem
- q034: page 4; answer "Lahore"; 7066 ms; urls: https://a836-citypay.nyc.gov/, https://www.nyc.gov/main, https://en.wikipedia.org/wiki/City, https://en.wikipedia.org/wiki/New_York_City, https://mycity.nyc.gov/s/?language=en_US&LanguageCode=en_US
- q035: not found; answer "Rajiv Gandhi"; 6017 ms; urls: https://chief.com/, https://en.wikipedia.org/wiki/Chief, https://dictionary.cambridge.org/dictionary/english/chief, https://www.merriam-webster.com/dictionary/chief, https://www.legrandav.com/products/chief
- q036: not found; answer "15"; 6146 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q037: snippet 1; answer "221"; 10228 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://mapcarta.com/12945700, https://www.724gettransfer.com/en/blog/to-reach-kizilagac-you-can-fly-into-antalya-airport
- q038: not found; answer "1878"; 7073 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q039: not found; answer "Devon Scout-Hale."; 7182 ms; urls: https://en.wikipedia.org/wiki/Mark, https://en.wikipedia.org/wiki/The_Mark_(2027_film), https://www.biblegateway.com/passage/?search=mark%201&version=NIV, https://www.marks.com/en/sale-clearance/sale.html, https://www.merriam-webster.com/dictionary/mark
- q040: not found; answer "48"; 6077 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q041: snippet 1; answer "1984 to 1986"; 5566 ms; urls: https://en.wikipedia.org/wiki/Valery_Panov, https://nanna.lib.umanitoba.ca/valery-panov-fonds, https://www.imdb.com/name/nm0659716/bio/, https://www.brb.org.uk/profile/valery-panov, http://www.balletpanov.com/en/valery-panov
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 6479 ms; urls: https://archive.org/details/MachineGirlMACHINEGIRLVSMACHINEGIRL, https://rateyourmusic.com/release/ep/machine-girl/machine-girl-vs-machine-girl/, https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://machinegirl.bandcamp.com/album/machine-girl-vs-machine-girl
- q043: not found; answer "219"; 7602 ms; urls: https://www.census.gov/popclock/, https://www.census.gov/popclock/print.php?component=counter, https://en.wikipedia.org/wiki/List_of_countries_and_dependencies_by_population, https://en.wikipedia.org/wiki/World_population, https://www.worldometers.info/world-population/
- q044: not found; answer "Eagle"; 6646 ms; urls: https://crest.com/en-us, https://crest.com/en-us/oral-care-products, https://ca.crest.com/en-ca, https://www.crest-approved.org/, https://en.m.wikipedia.org/wiki/Crest_(toothpaste)
- q045: not found; answer "1.3"; 7040 ms; urls: https://en.wikipedia.org/wiki/Software_versioning, https://learn.microsoft.com/en-us/windows/client-management/client-tools/windows-version-search, https://en.wiktionary.org/wiki/version, https://dictionary.cambridge.org/dictionary/english/version, https://dictionary.cambridge.org/us/dictionary/english/version
- q046: not found; answer "2015"; 7468 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q047: not found; answer "Hans Bohn"; 6965 ms; urls: https://typographer.com/, https://typographer.com/features/, https://en.wikipedia.org/wiki/Typography, https://en.wikipedia.org/wiki/Typographer_(typewriter), https://www.merriam-webster.com/dictionary/typographer
- q048: not found; answer "1996"; 7494 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q049: not found; answer "10 years 3 months"; 6986 ms; urls: https://en.m.wikipedia.org/wiki/Age, https://dictionary.cambridge.org/dictionary/english/age, https://en.m.wiktionary.org/wiki/age, https://www.calculator.net/age-calculator.html, https://www.calculatorsoup.com/calculators/time/age-calculator.php
- q050: not found; answer "Now, my son"; 6965 ms; urls: https://www.flhsmv.gov/florida-highway-patrol/traffic-incidents/, https://trafficincidents.flhsmv.gov/SmartWebClient/CadView.aspx, https://www.flhsmv.gov/traffic-crash-reports/crash-dashboard/, https://www.tpktraffic.com/, https://www.tpktraffic.com/VideoStreamsActiveEvents
- q051: page 3; answer "Marcelo Viana"; 9606 ms; urls: https://www.imsa.miami.edu/events/gala-opening-conference/index.html, https://www.scribd.com/document/501419028/Resume, https://en.wikipedia.org/wiki/International_Mathematical_Union, https://www.mathunion.org/icmi/organization/icmi-executive-committee/past-icmi-executive-committees, https://en.wikipedia.org/wiki/Carolina_Araujo_(mathematician)
- q052: not found; answer "31 December 1998"; 8115 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://en.wikipedia.org/wiki/Day_(disambiguation), https://www.dictionary.com/browse/day
- q053: snippet 2; answer "Kate Stoneman"; 6344 ms; urls: https://www.nyli.org/kate-stoneman-first-woman-to-practice-law-in-new-york/, https://www.albanylaw.edu/katestoneman/about-kate-stoneman, https://en.wikipedia.org/wiki/List_of_first_women_lawyers_and_judges_in_New_York, https://en.wikipedia.org/wiki/Kate_Stoneman, https://legalknowledgebase.com/who-was-the-first-female-lawyer-in-new-york
- q054: snippet 1; answer "Rajendra Achyut Badwe"; 6997 ms; urls: https://en.wikipedia.org/wiki/Rajendra_Achyut_Badwe, https://en.wikipedia.org/wiki/Vijayalakshmi_Deshmane, https://www.instagram.com/popular/what-was-the-full-name-of-the-indian-medical-doctor-and-surgical-oncologist-who-received-the-padma-shri-and-the-lal-bahadur-shastri-national-award-in-january-and-october-2013-respectively/, https://www.feedzop.com/en-in/news/health/dr-vijayalakshmi-deshmane-surgeon-padma-shri-awardee, https://assaminfo.com/famous-people/ravi-kannan-r-biography
- q055: not found; answer "Francisco de las Carreras"; 6951 ms; urls: https://www.firsthorizon.com/, https://security.firsthorizon.com/fhnsso/rlogin.do, https://www.firsthorizon.com/Personal/Login, https://www.first-online.bank/, https://www.myfirstfarmers.com/
- q056: not found; answer "13 March 2021"; 7341 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://en.wikipedia.org/wiki/Day_(disambiguation), https://www.dictionary.com/browse/day
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 6898 ms; urls: https://halftime.org/, https://www.halftime.net/, https://en.wikipedia.org/wiki/Half-time, https://www.merriam-webster.com/dictionary/halftime, https://en.wikipedia.org/wiki/List_of_Super_Bowl_halftime_shows
- q058: not found; answer "Meenakshi Balakrishnan"; 5901 ms; urls: https://www.instagram.com/p/DgSl65qoJIX/, https://www.instagram.com/p/Df1SQU7lRRf/, https://about.instagram.com/blog/announcements/instagram-year-in-review-2018, https://about.instagram.com/blog/announcements/welcome-to-igtv/, https://help.instagram.com/2183694401643300/
- q059: not found; answer "Carlo Balboni"; 6988 ms; urls: https://www.poetryfoundation.org/poets/dante-alighieri, https://www.britannica.com/biography/Dante-Alighieri, https://en.wikipedia.org/wiki/Dante_Alighieri, https://www.britannica.com/biography/Dante-Alighieri/Dantes-intellectual-development-and-public-career, https://en.wikipedia.org/wiki/Inferno_(Dante)
- q060: page 2; answer "Josh Souza"; 6799 ms; urls: https://jacksrealityremakes.miraheze.org/wiki/Big_Brother_1_(American_season), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://bigbrother.fandom.com/wiki/The_Saboteur, https://big-brother-fan.fandom.com/wiki/The_Saboteur, https://bigbrother.fandom.com/wiki/Big_Brother_1_(US)
- q061: not found; answer "Two."; 6115 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q062: not found; answer "J.B.S. Haldane"; 6419 ms; urls: https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded, https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded, https://www.awardedsoftware.com/
- q063: not found; answer "3"; 6013 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q064: not found; answer "1986"; 7175 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q065: not found; answer "March 1925"; 6387 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://en.m.wikipedia.org/wiki/Month, https://en.m.wikipedia.org/wiki/Category:Months, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/
- q066: snippet 2; answer "New York City"; 7059 ms; urls: https://a836-citypay.nyc.gov/, https://www.nyc.gov/main, https://en.wikipedia.org/wiki/City, https://en.wikipedia.org/wiki/New_York_City, https://mycity.nyc.gov/s/?language=en_US&LanguageCode=en_US
- q067: not found; answer "4"; 7228 ms; urls: https://dictionary.cambridge.org/dictionary/english/much, https://dictionary.cambridge.org/us/dictionary/english/much, https://en.m.wiktionary.org/wiki/much, https://www.merriam-webster.com/dictionary/much, https://www.thefreedictionary.com/much
- q068: not found; answer "February 24th, 1953"; 7603 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://en.wikipedia.org/wiki/Day_(disambiguation), https://www.dictionary.com/browse/day
- q069: not found; answer "Gilgit"; 6913 ms; urls: https://en.wikipedia.org/wiki/New_York_City, https://a836-citypay.nyc.gov/, https://www.nyc.gov/main, https://en.wikipedia.org/wiki/City, https://mycity.nyc.gov/s/?language=en_US&LanguageCode=en_US
- q070: not found; answer "Sherrill"; 3530 ms; urls: none
- q071: not found; answer "March 1958."; 6831 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://en.m.wikipedia.org/wiki/Month, https://en.m.wikipedia.org/wiki/Category:Months, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/
- q072: not found; answer "Nelson and Winnie."; 6964 ms; urls: https://en.m.wikipedia.org/wiki/Twin, https://en.m.wikipedia.org/wiki/Twins_(1988_film), https://www.mlb.com/twins?msockid=1881530a10ba69a8293b4b2b111d6836, https://m.imdb.com/title/tt0096320, https://www.britannica.com/science/twin
- q073: not found; answer ""Clint Eastwood.""; 6626 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q074: snippet 5; answer "GigaPOWERS"; 10457 ms; urls: https://www.aramco.com/en/about-us/our-history, https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco, https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328, https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record, https://oilandgasnewsonline.com/Article/33779/GigaPowers_delves_deep_into_reservoirs
- q075: not found; answer "October 9, 1952"; 6755 ms; urls: https://dictionary.cambridge.org/dictionary/english/were, https://en.m.wiktionary.org/wiki/were, https://www.thoughtco.com/were-were-and-where-1692789, https://www.merriam-webster.com/dictionary/were, https://www.dictionary.com/articles/where-vs-were
- q076: snippet 2; answer "2005"; 5692 ms; urls: https://pubs.geoscienceworld.org/gsl/jgs/article-abstract/162/4/577/94393/Society-Awards-for-2005, https://kids.kiddle.co/Edward_A._Irving, https://en.wikipedia.org/wiki/Edward_A._Irving, https://science.interactiveatlas.org/scientists/discipline/geophysics/ted-irving, https://www.scribd.com/document/430569775/IRVING
- q077: snippet 2; answer "1786"; 6323 ms; urls: https://en.wikipedia.org/wiki/San_Carlos,_Antioquia, https://es.scribd.com/document/554313811/San-Carlos, https://www.emis.com/php/company-profile/CO/Municipality_of_San_Carlos_-_Antioquia_en_3046299.html, https://es.wikipedia.org/wiki/San_Carlos_(Antioquia), https://en-academic.com/dic.nsf/enwiki/1192541
- q078: not found; answer "24 August 1942"; 6958 ms; urls: https://en.wikipedia.org/wiki/Otto_Georg_Thierack, https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://grokipedia.com/page/Otto_Georg_Thierack
- q079: not found; answer "physics"; 6011 ms; urls: https://en.wikipedia.org/wiki/Kiyoshi, https://en.wikipedia.org/wiki/Kiyoshi_Kurosawa, https://kimetsu-no-yaiba.fandom.com/wiki/Kiyoshi, https://kiyoshibistro.com/, https://www.momjunction.com/baby-names/kiyoshi/
- q080: not found; answer "2010"; 6988 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q081: not found; answer "2022"; 7671 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q082: not found; answer "#blacklivesmatter"; 7295 ms; urls: https://simple.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014, https://en.wikipedia.org/wiki/2014_in_the_United_States, https://www.buzzfeed.com/briangalindo/things-that-happened-in-2014, https://www.thefactsite.com/year/2014/
- q083: not found; answer "5"; 6110 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q084: not found; answer "1902"; 7673 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q085: not found; answer "2001"; 7074 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q086: not found; answer "1816"; 7088 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q087: not found; answer "20 April 1922"; 7237 ms; urls: https://en.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.wiktionary.org/wiki/day, https://en.wikipedia.org/wiki/Day_(disambiguation), https://nationaltoday.com/today/
- q088: not found; answer "P. Dhanapal"; 6731 ms; urls: https://www.deputy.com/, https://once.deputy.com/login, https://www.deputy.com/login-splash-prod, https://help.deputy.com/hc/en-au, https://en.wikipedia.org/wiki/Deputy
- q089: not found; answer "0"; 6090 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q090: not found; answer "Jawaharlal Nehru"; 6173 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q091: not found; answer "5"; 6093 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q092: not found; answer "En Marche!"; 5716 ms; urls: https://dictionary.cambridge.org/dictionary/english/initial, https://en.wikipedia.org/wiki/Initial, https://www.vocabulary.com/dictionary/initial, https://www.merriam-webster.com/dictionary/initial, https://www.merriam-webster.com/thesaurus/initial
- q093: not found; answer "Pankaj Singh Pundir"; 6980 ms; urls: https://en.wikipedia.org/wiki/Birth, https://dictionary.cambridge.org/dictionary/english/birth, https://en.wikipedia.org/wiki/Childbirth, https://www.youtube.com/watch?v=4FpMt06sYDY, https://www.babycenter.com/pregnancy/your-body/live-birth-natural_3656508
- q094: not found; answer "Adelboden"; 6337 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://babynames.com/
- q095: not found; answer "Columbia High School"; 7019 ms; urls: https://en.wikipedia.org/wiki/High, https://dictionary.cambridge.org/dictionary/english/high, https://en.wiktionary.org/wiki/high, https://www.merriam-webster.com/dictionary/high, https://www.definitions.net/definition/HIGH
- q096: not found; answer "Pathankot"; 7048 ms; urls: https://www.firsthorizon.com/Personal/Login, https://www.myfirstfarmers.com/, https://www.firstbank.com/locations/bristol-tennessee-volunteer-parkway/, https://www.firsthorizon.com/, https://security.firsthorizon.com/fhnsso/rlogin.do
- q097: not found; answer "2014"; 7276 ms; urls: https://www.year.org/, https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/List_of_years, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/dictionary/english/year
- q098: snippet 1; answer "new work"; 10451 ms; urls: https://www.mutualart.com/Exhibition/Helmut-Lang/8423EE73FC52CC10, https://purple.fr/diary/helmut-lang-new-work-exhibition-sperone-westwater-gallery-new-york/, https://www.thecut.com/2017/04/helmut-lang-has-a-new-art-exhibit-at-sperone-westwater.html, https://www.vogue.com/article/helmut-lang-network-series-exhibition-at-the-journal-gallery, https://www.speronewestwater.com/exhibitions/helmut-lang4
- q099: page 2; answer "University of California, Berkeley"; 6981 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://handwiki.org/wiki/Biography:Allene_Jeanes, https://en.wikipedia.org/wiki/Allene_Jeanes, https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors-hall-of-fame/
- q100: snippet 1; answer "Benjamin Netanyahu"; 7854 ms; urls: https://israelpedia.org/article/prime-ministers-of-israel, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://theisrael.foundation/prime-ministers, https://modeldiplomat.com/learn/glossary/benjamin-netanyahu, https://en.wikipedia.org/wiki/List_of_prime_ministers_of_Israel
