# Referee run search-qa-2026-11-30T11-06-36-848Z

- Set: search-qa
- Date: 2026-11-30T11:38:16.330Z
- Version: 0.3.4+nogit
- Machine: linux 7.0.0-1020-azure x64, node v22.23.5, 4 cpus
- Passed: 100/100
- searchqa.found: 10
- searchqa.foundUpperBound: 17
- searchqa.notFound: 83
- searchqa.failed: 0
- searchqa.noResults: 0
- searchqa.engineWarnings: 100
- searchqa.medianMs: 6769.5
- searchqa.p95Ms: 7852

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
| q001 | pass | 0 | 11840 | not_found |
| q002 | pass | 0 | 9693 | not_found |
| q003 | pass | 0 | 12500 | not_found |
| q004 | pass | 0 | 11423 | not_found |
| q005 | pass | 0 | 6665 | found_page |
| q006 | pass | 0 | 9670 | not_found |
| q007 | pass | 0 | 18310 | not_found |
| q008 | pass | 0 | 9986 | found_page |
| q009 | pass | 0 | 8732 | not_found |
| q010 | pass | 0 | 10153 | not_found |
| q011 | pass | 0 | 7142 | not_found |
| q012 | pass | 0 | 10008 | not_found |
| q013 | pass | 0 | 12515 | not_found |
| q014 | pass | 0 | 9696 | not_found |
| q015 | pass | 0 | 13889 | not_found |
| q016 | pass | 0 | 7986 | not_found |
| q017 | pass | 0 | 10893 | not_found |
| q018 | pass | 0 | 6793 | found_snippet |
| q019 | pass | 0 | 9709 | not_found |
| q020 | pass | 0 | 9386 | not_found |
| q021 | pass | 0 | 10179 | not_found |
| q022 | pass | 0 | 10121 | not_found |
| q023 | pass | 0 | 13210 | not_found |
| q024 | pass | 0 | 8770 | found_page |
| q025 | pass | 0 | 9801 | not_found |
| q026 | pass | 0 | 13830 | not_found |
| q027 | pass | 0 | 9741 | not_found |
| q028 | pass | 0 | 7902 | found_snippet |
| q029 | pass | 0 | 13333 | not_found |
| q030 | pass | 0 | 6728 | not_found |
| q031 | pass | 0 | 12927 | not_found |
| q032 | pass | 0 | 7594 | found_page |
| q033 | pass | 0 | 7697 | not_found |
| q034 | pass | 0 | 10275 | not_found |
| q035 | pass | 0 | 19607 | not_found |
| q036 | pass | 0 | 14471 | found_page |
| q037 | pass | 0 | 6913 | found_snippet |
| q038 | pass | 0 | 9802 | not_found |
| q039 | pass | 0 | 16446 | not_found |
| q040 | pass | 0 | 25332 | not_found |
| q041 | pass | 0 | 21633 | found_snippet |
| q042 | pass | 0 | 21435 | found_snippet |
| q043 | pass | 0 | 23594 | not_found |
| q044 | pass | 0 | 26516 | not_found |
| q045 | pass | 0 | 25649 | not_found |
| q046 | pass | 0 | 22562 | not_found |
| q047 | pass | 0 | 21918 | not_found |
| q048 | pass | 0 | 24419 | not_found |
| q049 | pass | 0 | 23107 | not_found |
| q050 | pass | 0 | 21830 | not_found |
| q051 | pass | 0 | 25975 | not_found |
| q052 | pass | 0 | 26379 | not_found |
| q053 | pass | 0 | 22687 | not_found |
| q054 | pass | 0 | 21558 | found_snippet |
| q055 | pass | 0 | 22478 | not_found |
| q056 | pass | 0 | 26364 | not_found |
| q057 | pass | 0 | 23317 | not_found |
| q058 | pass | 0 | 22060 | not_found |
| q059 | pass | 0 | 23002 | not_found |
| q060 | pass | 0 | 21521 | found_page |
| q061 | pass | 0 | 25422 | not_found |
| q062 | pass | 0 | 31381 | not_found |
| q063 | pass | 0 | 25542 | not_found |
| q064 | pass | 0 | 22920 | not_found |
| q065 | pass | 0 | 25344 | not_found |
| q066 | pass | 0 | 22023 | found_snippet |
| q067 | pass | 0 | 25081 | not_found |
| q068 | pass | 0 | 26371 | not_found |
| q069 | pass | 0 | 23321 | not_found |
| q070 | pass | 0 | 23539 | not_found |
| q071 | pass | 0 | 24691 | not_found |
| q072 | pass | 0 | 22554 | not_found |
| q073 | pass | 0 | 22963 | not_found |
| q074 | pass | 0 | 22382 | not_found |
| q075 | pass | 0 | 26117 | not_found |
| q076 | pass | 0 | 23220 | not_found |
| q077 | pass | 0 | 21874 | found_snippet |
| q078 | pass | 0 | 22400 | not_found |
| q079 | pass | 0 | 23018 | not_found |
| q080 | pass | 0 | 23411 | not_found |
| q081 | pass | 0 | 23276 | not_found |
| q082 | pass | 0 | 22379 | not_found |
| q083 | pass | 0 | 25605 | not_found |
| q084 | pass | 0 | 22501 | not_found |
| q085 | pass | 0 | 22790 | not_found |
| q086 | pass | 0 | 22937 | not_found |
| q087 | pass | 0 | 23724 | not_found |
| q088 | pass | 0 | 21627 | not_found |
| q089 | pass | 0 | 25280 | not_found |
| q090 | pass | 0 | 23018 | not_found |
| q091 | pass | 0 | 25938 | not_found |
| q092 | pass | 0 | 27955 | not_found |
| q093 | pass | 0 | 23224 | not_found |
| q094 | pass | 0 | 22861 | not_found |
| q095 | pass | 0 | 22024 | not_found |
| q096 | pass | 0 | 21488 | found_snippet |
| q097 | pass | 0 | 22468 | not_found |
| q098 | pass | 0 | 22616 | not_found |
| q099 | pass | 0 | 21554 | found_page |
| q100 | pass | 0 | 21597 | found_snippet |

## Details

- q001: not found; answer "Nine"; 4672 ms; urls: https://www.nasa.gov/humans-in-space/artemis/, https://www.nasa.gov/blogs/missions/2020/09/21/artemis-plan-to-land-first-woman-next-man-on-moon-in-2024/, https://refractor.io/space/nasa-artemis-moon-landing-program-update/, https://www.theguardian.com/science/2020/nov/18/nasa-landing-astronauts-moon-by-2024-unlikely, https://www.businessinsider.com/nasa-details-of-artemis-missions-astronauts-return-to-moon-2020-9
- q002: not found; answer "University of Chile"; 3928 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q003: not found; answer "four times"; 4169 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q004: not found; answer "Wolf's Prairie"; 4358 ms; urls: https://dictionary.cambridge.org/dictionary/english/original, https://dictionary.cambridge.org/us/dictionary/english/original, https://www.youtube.com/watch?v=hkqyuVOi3fU, https://www.merriam-webster.com/dictionary/original, https://www.thefreedictionary.com/original
- q005: page 4; answer "John Skelton"; 4493 ms; urls: https://en.wikipedia.org/wiki/Edward_James, https://www.wikidata.org/wiki/Q196055, https://www.hmdb.org/m.asp?m=146985, https://www.findagrave.com/memorial/90917390/edward_william_frank-james, https://eltiempodelaltiplano.com/estado/edward-frank-willis-james-la-historia-del-artista-que-se-enamoro-de-slp/
- q006: not found; answer "Karachi, Pakistan"; 4926 ms; urls: https://en.m.wikipedia.org/wiki/City, https://a836-citypay.nyc.gov/, https://en.m.wikipedia.org/wiki/Holmes,_New_York, https://www.merriam-webster.com/dictionary/city, https://www.city-data.com/
- q007: not found; answer "20 May 1992"; 4788 ms; urls: http://www.bbc.com/news, https://en.wikipedia.org/wiki/The_Varsity_(restaurant), https://www.zhihu.com/question/280270981, https://thevarsity.com/pages/the-varsity-atlanta, https://www.zhihu.com/question/49980157
- q008: page 3; answer "none"; 5079 ms; urls: https://en.wikipedia.org/wiki/Puerto_Rico, https://en.wikipedia.org/wiki/Economy_of_Puerto_Rico, https://www.californialawreview.org/print/americans-almost-and-forgotten, https://techrights.org/o/2019/04/10/new-fedora-29-images/, https://techrights.org/o/2019/06/06/zorin-os-15-released/
- q009: not found; answer "Electronics Engineer"; 4059 ms; urls: https://simple.m.wikipedia.org/wiki/Profession, https://en.m.wikipedia.org/wiki/Profession, https://dictionary.cambridge.org/dictionary/english/profession, https://en.m.wikipedia.org/wiki/Professional, https://dictionary.cambridge.org/us/dictionary/english/profession
- q010: not found; answer "1898"; 3912 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q011: not found; answer "Brian T. Burgess"; 3182 ms; urls: https://case-co-3486.myshopify.com/, https://g-case.myshopify.com/, https://casevoltage.myshopify.com/products/funny-cartoon-magnetic-phone-case-for-for-iphone-16-pro-max-15-14-13-17-pro-cover-with-magsafe-holder-chain-cute-shockproof-case, https://g-g-quality-case.myshopify.com/collections/cases, https://casevoltage.myshopify.com/products/for-iphone-16-15-14-13-12-11-xr-xs-pro-max-mini-plus-e-blue-red-elmo-case-with-holder-rope
- q012: not found; answer "A crab and Heracles"; 4535 ms; urls: https://kos.com/, https://kos.gr/, https://en.m.wikipedia.org/wiki/Kos, https://www.dailykos.com/, https://www.discovergreece.com/dodecanese/kos
- q013: not found; answer "7"; 4248 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.m.wikipedia.org/wiki/Many, https://dictionary.cambridge.org/us/dictionary/english/many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many
- q014: not found; answer "1948"; 5053 ms; urls: http://arxiv.org/abs/1411.4413v2, http://arxiv.org/abs/2601.07595v3, http://arxiv.org/abs/2403.03004v1, http://arxiv.org/abs/2608.11620v2, http://arxiv.org/abs/2610.20276v1
- q015: not found; answer "1270 mm"; 3449 ms; urls: https://wheelbase.io/, https://en.wikipedia.org/wiki/Wheelbase, https://www.wheelbasepro.com/, https://dashboard.wheelbasepro.com/login, https://xnmotors.com/en/knowledge/understanding-the-term-wheelbase-in-cars
- q016: not found; answer "Edward Teller"; 4030 ms; urls: https://en.wikipedia.org/wiki/South_Korean_won, https://dictionary.cambridge.org/dictionary/english/won, https://en.wikipedia.org/wiki/Won, https://www.merriam-webster.com/dictionary/won, https://www.dictionary.com/browse/won
- q017: not found; answer "Charles Frank"; 4468 ms; urls: https://www.scientist.com/, https://en.wikipedia.org/wiki/Scientist, https://dictionary.cambridge.org/dictionary/english/scientist, https://www.nasa.gov/learning-resources/career-spotlight-scientist-for-students/, https://www.famousscientists.org/popular/
- q018: snippet 2; answer "Ovidiu Savin"; 4378 ms; urls: https://www.math.columbia.edu/2012/05/17/savin-award/, https://umi.dm.unibo.it/premi-old/gold-medal-guido-stampacchia/, https://umi.dm.unibo.it/wp-content/uploads/2015/03/Regulation_Gold_Medal_eng.pdf, https://grokipedia.com/page/stampacchia_medal, https://en.wikipedia.org/wiki/Stampacchia_Medal
- q019: not found; answer ""Saint-Gral Labyrinth""; 3981 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q020: not found; answer "1985"; 3859 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q021: not found; answer "Norberto Raffo"; 3940 ms; urls: https://www.racing.com/, https://www.crazygames.com/t/racing, https://poki.com/en/racing?msockid=215107535567695c08d21f7254916876, https://www.msn.com/en-us/play/racing, https://www.drifted.com/racing-games/
- q022: not found; answer "1954"; 4512 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q023: not found; answer "Carl Preser"; 4041 ms; urls: https://dictionary.cambridge.org/dictionary/english/wrote, https://dictionary.cambridge.org/us/dictionary/english/wrote, https://en.wiktionary.org/wiki/wrote, https://www.merriam-webster.com/dictionary/wrote, https://twominenglish.com/wrote-or-written/
- q024: page 1; answer "Covid"; 6530 ms; urls: https://en.wikipedia.org/wiki/2020, https://en.wikipedia.org/wiki/2020_in_the_United_States, https://www.onthisday.com/date/2020, https://abcnews.com/2020
- q025: not found; answer "Damir Dzumhur"; 3746 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://nameberry.com/, https://nickfinder.com/
- q026: not found; answer "78"; 4041 ms; urls: https://en.m.wikipedia.org/wiki/Age, https://dictionary.cambridge.org/dictionary/english/age, https://agecalculator.io/how-old-am-i/, https://age-calculator.org/, https://www.calculator.net/age-calculator.html
- q027: not found; answer "Dentist"; 4482 ms; urls: https://en.wikipedia.org/wiki/James, https://en.wikipedia.org/wiki/James_(band), https://www.biblegateway.com/passage/?search=James%201&version=NIV, https://biblehub.com/james/, https://www.biblegateway.com/passage/?search=James%201&version=KJV
- q028: snippet 1; answer "$250,000"; 2790 ms; urls: https://sermons-online.org/author/1074-bennyhinn, https://sermons-online.org/benny-hinn, https://trendygh.com/is-benny-hinn-still-alive-or-dead/, https://alchetron.com/Benny-Hinn, https://bijog.com/biography/benny-hinn/page-1
- q029: not found; answer "March 24, 1998"; 4535 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q030: not found; answer "1 year and 24 days"; 3047 ms; urls: https://en.bharatpedia.org/wiki/Mirza_Hameedullah_Beg, https://en.wikipedia.org/wiki/Mirza_Hameedullah_Beg, https://reference.org/facts/Mirza_Hameedullah_Beg/bGGFN81Y, https://en-academic.com/dic.nsf/enwiki/2567348, https://www.lawgratis.com/blog-detail/meet-justice-m-hameedullah-beg-and-his-notable-judicial-decisions
- q031: not found; answer "Finn-Dorset"; 4522 ms; urls: https://en.wikipedia.org/wiki/Breed, https://dictionary.cambridge.org/dictionary/english/breed, https://www.akc.org/dog-breeds/, https://en.wikipedia.org/wiki/Lists_of_breeds, https://www.merriam-webster.com/dictionary/breed
- q032: page 3; answer "Ghiyas-ud-din Balban."; 4066 ms; urls: https://reference.org/facts/Ulugh_Khan/2c0S0QJr, https://the-epoch-institute.org/encyclopedia/ulugh-khan, https://testbook.com/question-answer/who-got-the-title-of-ulagh-khan-for-defeating-the--6594355e3d3dff60d8c903c6, https://military-history.fandom.com/wiki/Ulugh_Khan, https://everything.explained.today/Ulugh_Khan/
- q033: not found; answer "Julio Corzo"; 4001 ms; urls: https://en.m.wikipedia.org/wiki/Carlos_(given_name), https://en.m.wikipedia.org/wiki/Carlos, https://es.m.wikipedia.org/wiki/Carlos, https://m.imdb.com/title/tt1321865/, https://momlovesbest.com/carlos-name-meaning
- q034: not found; answer "Lahore"; 4717 ms; urls: https://en.m.wikipedia.org/wiki/City, https://a836-citypay.nyc.gov/, https://en.m.wikipedia.org/wiki/Holmes,_New_York, https://www.merriam-webster.com/dictionary/city, https://www.britannica.com/question/What-is-a-city
- q035: not found; answer "Rajiv Gandhi"; 7004 ms; urls: https://chief.com/, https://chief.org/, https://en.wikipedia.org/wiki/Chief, https://dictionary.cambridge.org/dictionary/english/chief, https://dictionary.cambridge.org/us/dictionary/english/chief
- q036: page 5; answer "15"; 4180 ms; urls: https://en.wikipedia.org/wiki/2019_Indian_Premier_League_Final, https://www.iplt20.com/videos/s-final-mi-vs-csk-dwayne-bravo-six-0wq83t, https://www.iplt20.com/videos/s-final-mi-vs-csk-dwayne-bravo-wicket-dcnu8e, https://www.cricbuzz.com/player-match-highlights/22509/1/242/bowling, https://iplrecords.com/players/ipl-2019/dwayne-bravo
- q037: snippet 1; answer "221"; 4266 ms; urls: https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Manavgat, https://www.wikiwand.com/en/K%C4%B1z%C4%B1la%C4%9Fa%C3%A7,_Ka%C5%9F, https://mapcarta.com/12945700, https://www.724gettransfer.com/en/blog/to-reach-kizilagac-you-can-fly-into-antalya-airport
- q038: not found; answer "1878"; 4468 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q039: not found; answer "Devon Scout-Hale."; 7852 ms; urls: https://mark.com/, https://en.wikipedia.org/wiki/Mark, https://en.wikipedia.org/wiki/The_Mark_(2027_film), https://dictionary.cambridge.org/dictionary/english/mark, https://www.biblegateway.com/passage/?search=mark%201&version=NIV
- q040: not found; answer "48"; 6283 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q041: snippet 2; answer "1984 to 1986"; 6074 ms; urls: https://en.wikipedia.org/wiki/Valery_Panov, https://everything.explained.today/Valery_Panov/, https://www.imdb.com/name/nm0659716/bio/, http://www.balletpanov.com/en/valery-panov, https://www.brb.org.uk/profile/valery-panov
- q042: snippet 1; answer "MACHINE GIRL VS MACHINE GIRL"; 6434 ms; urls: https://archive.org/details/MachineGirlMACHINEGIRLVSMACHINEGIRL, https://rateyourmusic.com/release/ep/machine-girl/machine-girl-vs-machine-girl/, https://www.albumoftheyear.org/album/124975-machine-girl-machine-girl-vs-machine-girl.php, https://www.youtube.com/watch?v=Qa1Lwob2Blk, https://machinegirl.bandcamp.com/album/machine-girl-vs-machine-girl
- q043: not found; answer "219"; 7814 ms; urls: https://population.io/, https://www.census.gov/popclock/, https://www.census.gov/popclock/print.php?component=counter, https://en.wikipedia.org/wiki/List_of_countries_and_dependencies_by_population, https://en.wikipedia.org/wiki/World_population
- q044: not found; answer "Eagle"; 7223 ms; urls: https://crest.com/en-us, https://crest.com/en-us/oral-care-products, https://ca.crest.com/en-ca, https://www.crest-approved.org/, https://en.wikipedia.org/wiki/Crest_(toothpaste)
- q045: not found; answer "1.3"; 7186 ms; urls: https://en.wikipedia.org/wiki/Software_versioning, https://learn.microsoft.com/en-us/windows/client-management/client-tools/windows-version-search, https://en.wiktionary.org/wiki/version, https://dictionary.cambridge.org/dictionary/english/version, https://dictionary.cambridge.org/us/dictionary/english/version
- q046: not found; answer "2015"; 7448 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q047: not found; answer "Hans Bohn"; 7270 ms; urls: https://www.pinterest.com/, https://stackoverflow.com/questions/65468063/bootstrap-5-layout-for-different-sizes-cards-like-pinterest, https://stackoverflow.com/questions/27127156/how-to-find-your-pinterest-board-id, https://stackoverflow.com/questions/44377343/css-only-masonry-layout, https://stackoverflow.com/questions/18968132/css-code-for-pinterest-layout-style
- q048: not found; answer "1996"; 10443 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q049: not found; answer "10 years 3 months"; 7448 ms; urls: https://en.wikipedia.org/wiki/Coco_Gauff, https://hawaiitennis.org/what-is-the-duration-of-coco-gauff-s-tennis-career.html, https://www.vogue.com/article/5-standout-moments-coco-gauff-career-so-far, https://tennispredict.com/coco-gauff/, https://tennis-infinity.com/coco-gauff
- q050: not found; answer "Now, my son"; 7100 ms; urls: https://www.last.fm/, https://www.last.fm/login, https://dictionary.cambridge.org/dictionary/english/last, https://en.wikipedia.org/wiki/Last, https://www.merriam-webster.com/dictionary/last
- q051: not found; answer "Marcelo Viana"; 9382 ms; urls: https://miamitobrazilrodizio.com/, https://www.britannica.com/place/Brazil, https://www.merriam-webster.com/dictionary/Brazilian, https://www.healthline.com/health/beauty-skin-care/bikini-wax-vs-brazilian-wax, https://twominenglish.com/brasilian-or-brazilian/
- q052: not found; answer "31 December 1998"; 7592 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q053: not found; answer "Kate Stoneman"; 7030 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://www.firstflorida.org/, https://dictionary.cambridge.org/grammar/british-grammar/first, https://dictionary.cambridge.org/dictionary/english/first
- q054: snippet 1; answer "Rajendra Achyut Badwe"; 7051 ms; urls: https://en.wikipedia.org/wiki/Rajendra_Achyut_Badwe, https://en.wikipedia.org/wiki/Vijayalakshmi_Deshmane, https://www.instagram.com/popular/what-was-the-full-name-of-the-indian-medical-doctor-and-surgical-oncologist-who-received-the-padma-shri-and-the-lal-bahadur-shastri-national-award-in-january-and-october-2013-respectively/, https://www.linkedin.com/jobs/what-was-the-full-name-of-the-indian-medical-doctor-and-surgical-oncologist-who-received-the-padma-shri-and-the-lal-bahadur-shastri-national-award-in-january-and-october-2013-respectively%3F-jobs, https://assaminfo.com/famous-people/ravi-kannan-r-biography
- q055: not found; answer "Francisco de las Carreras"; 6978 ms; urls: https://www.first.org/, https://www.firstinspires.org/, https://www.firstflorida.org/, https://dictionary.cambridge.org/grammar/british-grammar/first, https://dictionary.cambridge.org/dictionary/english/first
- q056: not found; answer "13 March 2021"; 7519 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 7483 ms; urls: https://halftime.org/, https://www.halftime.net/, https://en.m.wikipedia.org/wiki/Half-time, https://en.m.wikipedia.org/wiki/List_of_Super_Bowl_halftime_shows, https://www.merriam-webster.com/dictionary/halftime
- q058: not found; answer "Meenakshi Balakrishnan"; 9059 ms; urls: https://en.m.wikipedia.org/wiki/2018, https://en.m.wikipedia.org/wiki/2018_in_the_United_States, https://simple.m.wikipedia.org/wiki/2018, https://www.history.com/articles/2018-events, https://www.onthisday.com/date/2018
- q059: not found; answer "Carlo Balboni"; 7615 ms; urls: https://www.poetryfoundation.org/poets/dante-alighieri, https://www.britannica.com/biography/Dante-Alighieri, https://fr.wikipedia.org/wiki/Dante_Alighieri, https://en.wikipedia.org/wiki/Dante_Alighieri, https://www.britannica.com/biography/Dante-Alighieri/Dantes-intellectual-development-and-public-career
- q060: page 5; answer "Josh Souza"; 7185 ms; urls: https://jacksrealityremakes.miraheze.org/wiki/Big_Brother_1_(American_season), https://en.wikipedia.org/wiki/Big_Brother_1_(American_season), https://bigbrother.fandom.com/wiki/The_Saboteur, https://big-brother-fan.fandom.com/wiki/The_Saboteur, https://en.wikipedia.org/wiki/Big_Brother_(American_TV_series)
- q061: not found; answer "Two."; 6219 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q062: not found; answer "J.B.S. Haldane"; 6799 ms; urls: https://dictionary.cambridge.org/dictionary/english/awarded, https://dictionary.cambridge.org/us/dictionary/english/awarded, https://www.merriam-webster.com/thesaurus/awarded, https://www.merriam-webster.com/dictionary/awarded, https://www.awardedsoftware.com/
- q063: not found; answer "3"; 6399 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q064: not found; answer "1986"; 7618 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q065: not found; answer "March 1925"; 7468 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://simple.m.wikipedia.org/wiki/Month, https://en.m.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/
- q066: snippet 2; answer "New York City"; 6984 ms; urls: https://en.wikipedia.org/wiki/Shirin_Neshat, https://en.wikipedia.org/wiki/Sheida_Soleimani, https://signsjournal.org/shirin-neshat/, https://en.wikipedia.org/wiki/YARAT_Contemporary_Art_Space, https://drawingcenter.org/posts/inconversation-joanjonas-shirinneshat
- q067: not found; answer "4"; 7447 ms; urls: https://dictionary.cambridge.org/dictionary/english/much, https://dictionary.cambridge.org/us/dictionary/english/much, https://en.m.wiktionary.org/wiki/much, https://www.youtube.com/@much, https://www.merriam-webster.com/dictionary/much
- q068: not found; answer "February 24th, 1953"; 7468 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q069: not found; answer "Gilgit"; 8015 ms; urls: https://en.m.wikipedia.org/wiki/City, https://en.m.wikipedia.org/wiki/Holmes,_New_York, https://a836-citypay.nyc.gov/, https://www.merriam-webster.com/dictionary/city, https://www.city-data.com/
- q070: not found; answer "Sherrill"; 7424 ms; urls: https://en.m.wikipedia.org/wiki/Surname, https://www.familysearch.org/en/surname, https://www.surnameorigin.org/, https://one-name.org/surnames_a-z/, https://en.m.wikipedia.org/wiki/Category:Surnames
- q071: not found; answer "March 1958."; 6799 ms; urls: https://dictionary.cambridge.org/dictionary/english/month, https://simple.m.wikipedia.org/wiki/Month, https://en.m.wikipedia.org/wiki/Month, https://www.timeanddate.com/calendar/months/, https://www.calendarr.com/united-states/12-months-of-the-year-explained/
- q072: not found; answer "Nelson and Winnie."; 7414 ms; urls: https://en.wikipedia.org/wiki/Twin, https://en.wikipedia.org/wiki/Twins_(1988_film), https://www.mlb.com/twins?msockid=139bdc6ac4926327343ec44bc58462d6, https://www.imdb.com/title/tt0096320, https://www.mlb.com/twins/news?msockid=139bdc6ac4926327343ec44bc58462d6
- q073: not found; answer ""Clint Eastwood.""; 6992 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q074: not found; answer "GigaPOWERS"; 7416 ms; urls: https://www.merriam-webster.com/thesaurus/advanced, https://www.merriam-webster.com/dictionary/advanced, https://advanced.onlinelibrary.wiley.com/journal/21983844, https://dictionary.cambridge.org/dictionary/english/advanced, https://www.advanced-ip-scanner.com/
- q075: not found; answer "October 9, 1952"; 7463 ms; urls: https://dictionary.cambridge.org/dictionary/english/were, https://en.m.wiktionary.org/wiki/were, https://www.thoughtco.com/were-were-and-where-1692789, https://www.merriam-webster.com/dictionary/were, https://www.dictionary.com/articles/where-vs-were
- q076: not found; answer "2005"; 7720 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q077: snippet 2; answer "1786"; 6290 ms; urls: https://en.wikipedia.org/wiki/San_Carlos,_Antioquia, https://es.scribd.com/document/554313811/San-Carlos, https://www.emis.com/php/company-profile/CO/Municipality_of_San_Carlos_-_Antioquia_en_3046299.html, https://es.wikipedia.org/wiki/San_Carlos_(Antioquia), https://en-academic.com/dic.nsf/enwiki/1192541
- q078: not found; answer "24 August 1942"; 7489 ms; urls: https://en.wikipedia.org/wiki/Otto_Georg_Thierack, https://reference.org/facts/Otto_Georg_Thierack/Skn3TWEx, https://encyclopedia.ushmm.org/content/en/article/first-letter-to-all-judges, https://nuremberg.law.harvard.edu/documents/authors/780-otto-georg-thierack, https://grokipedia.com/page/Otto_Georg_Thierack
- q079: not found; answer "physics"; 6654 ms; urls: https://en.wikipedia.org/wiki/Kiyoshi, https://en.wikipedia.org/wiki/Kiyoshi_Kurosawa, https://kimetsu-no-yaiba.fandom.com/wiki/Kiyoshi, https://kiyoshibistro.com/, https://www.momjunction.com/baby-names/kiyoshi/
- q080: not found; answer "2010"; 7942 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q081: not found; answer "2022"; 7557 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q082: not found; answer "#blacklivesmatter"; 6157 ms; urls: https://badbotanist.wordpress.com/about/, https://badbotanist.wordpress.com/page/3/, https://badbotanist.wordpress.com/, https://badbotanist.wordpress.com/feed/, https://badbotanist.wordpress.com/plant-science-title/
- q083: not found; answer "5"; 6359 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q084: not found; answer "1902"; 7490 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q085: not found; answer "2001"; 7734 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q086: not found; answer "1816"; 7608 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q087: not found; answer "20 April 1922"; 7771 ms; urls: https://en.m.wikipedia.org/wiki/Day, https://dictionary.cambridge.org/dictionary/english/day, https://en.m.wikipedia.org/wiki/Day_(disambiguation), https://en.m.wiktionary.org/wiki/day, https://dictionary.cambridge.org/us/dictionary/english/day
- q088: not found; answer "P. Dhanapal"; 7009 ms; urls: https://www.deputy.com/, https://once.deputy.com/login, https://once.deputy.com/my/, https://www.deputy.com/login-splash-prod, https://en.wikipedia.org/wiki/Deputy
- q089: not found; answer "0"; 6269 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q090: not found; answer "Jawaharlal Nehru"; 6808 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q091: not found; answer "5"; 6626 ms; urls: https://dictionary.cambridge.org/dictionary/english/many, https://en.wikipedia.org/wiki/Many, https://www.merriam-webster.com/dictionary/many, https://www.merriam-webster.com/thesaurus/many, https://www.thefreedictionary.com/many
- q092: not found; answer "En Marche!"; 7436 ms; urls: https://dictionary.cambridge.org/dictionary/english/initial, https://dictionary.cambridge.org/us/dictionary/english/initial, https://en.m.wikipedia.org/wiki/Initial, https://en.m.wiktionary.org/wiki/initial, https://www.vocabulary.com/dictionary/initial
- q093: not found; answer "Pankaj Singh Pundir"; 7560 ms; urls: https://en.wikipedia.org/wiki/Birth, https://en.wikipedia.org/wiki/Childbirth, https://www.mayoclinic.org/healthy-lifestyle/labor-and-delivery/in-depth/stages-of-labor/art-20046545, https://www.cdc.gov/nchs/fastats/births.htm, https://www.youtube.com/watch?v=4FpMt06sYDY
- q094: not found; answer "Adelboden"; 6796 ms; urls: https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name, https://www.behindthename.com/, https://nameberry.com/
- q095: not found; answer "Columbia High School"; 6979 ms; urls: https://www.berkeleydailyplanet.com/issue/2007-04-13/full_text, https://en.wikipedia.org/wiki/New_Harmony%2C_Indiana, https://academiccommons.columbia.edu/doi/10.7916/d8-sjjj-6a90/download, https://dukespace.lib.duke.edu/server/api/core/bitstreams/d44bd795-20a3-4a49-a0cd-206012374199/content, https://en.m.wikipedia.org/wiki/High
- q096: snippet 1; answer "Pathankot"; 5631 ms; urls: https://en.wikipedia.org/wiki/Jamaat-e-Islami_Kashmir, https://www.first.org/
- q097: not found; answer "2014"; 7544 ms; urls: https://en.wikipedia.org/wiki/Year, https://en.wikipedia.org/wiki/Calendar_year, https://dictionary.cambridge.org/dictionary/english/year, https://en.wiktionary.org/wiki/year, https://dictionary.cambridge.org/us/dictionary/english/year
- q098: not found; answer "new work"; 6743 ms; urls: https://www.merriam-webster.com/dictionary/name, https://www.behindthename.com/, https://www.name.com/, https://www.names.org/, https://en.wikipedia.org/wiki/Name
- q099: page 2; answer "University of California, Berkeley"; 7456 ms; urls: https://cardinal.lib.iastate.edu/repositories/2/resources/314, https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes, https://handwiki.org/wiki/Biography:Allene_Jeanes, https://en.wikipedia.org/wiki/Allene_Jeanes, https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors-hall-of-fame/
- q100: snippet 1; answer "Benjamin Netanyahu"; 7526 ms; urls: https://israelpedia.org/article/prime-ministers-of-israel, https://www.wikiwand.com/en/List_of_prime_ministers_of_Israel, https://theisrael.foundation/prime-ministers, https://modeldiplomat.com/learn/glossary/benjamin-netanyahu, https://en.wikipedia.org/wiki/List_of_prime_ministers_of_Israel
