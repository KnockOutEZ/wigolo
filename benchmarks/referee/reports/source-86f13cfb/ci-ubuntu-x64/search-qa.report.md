# Referee run search-qa-2026-12-07T16-23-38-465Z

- Set: search-qa
- Date: 2026-12-07T16:28:01.157Z
- Version: 0.3.5+86f13cf
- Machine: linux 7.0.0-1020-azure x64, node v22.23.5, 4 cpus
- Passed: 1/100
- searchqa.found: 0
- searchqa.foundUpperBound: 0
- searchqa.notFound: 100
- searchqa.failed: 0
- searchqa.noResults: 99
- searchqa.engineWarnings: 100
- searchqa.medianMs: 1424
- searchqa.p95Ms: 2672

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
| q001 | FAIL | 1 | 2331 | not_found |
| q002 | FAIL | 1 | 1680 | not_found |
| q003 | FAIL | 1 | 1663 | not_found |
| q004 | FAIL | 1 | 1688 | not_found |
| q005 | FAIL | 1 | 1805 | not_found |
| q006 | FAIL | 1 | 1661 | not_found |
| q007 | FAIL | 1 | 2126 | not_found |
| q008 | FAIL | 1 | 1771 | not_found |
| q009 | FAIL | 1 | 1626 | not_found |
| q010 | FAIL | 1 | 1628 | not_found |
| q011 | FAIL | 1 | 2039 | not_found |
| q012 | FAIL | 1 | 1679 | not_found |
| q013 | FAIL | 1 | 1653 | not_found |
| q014 | pass | 0 | 4165 | not_found |
| q015 | FAIL | 1 | 2196 | not_found |
| q016 | FAIL | 1 | 1681 | not_found |
| q017 | FAIL | 1 | 1726 | not_found |
| q018 | FAIL | 1 | 2178 | not_found |
| q019 | FAIL | 1 | 1665 | not_found |
| q020 | FAIL | 1 | 1707 | not_found |
| q021 | FAIL | 1 | 1708 | not_found |
| q022 | FAIL | 1 | 1689 | not_found |
| q023 | FAIL | 1 | 1659 | not_found |
| q024 | FAIL | 1 | 1672 | not_found |
| q025 | FAIL | 1 | 1715 | not_found |
| q026 | FAIL | 1 | 1751 | not_found |
| q027 | FAIL | 1 | 2023 | not_found |
| q028 | FAIL | 1 | 2391 | not_found |
| q029 | FAIL | 1 | 1623 | not_found |
| q030 | FAIL | 1 | 1664 | not_found |
| q031 | FAIL | 1 | 1638 | not_found |
| q032 | FAIL | 1 | 2767 | not_found |
| q033 | FAIL | 1 | 2766 | not_found |
| q034 | FAIL | 1 | 2804 | not_found |
| q035 | FAIL | 1 | 2763 | not_found |
| q036 | FAIL | 1 | 2761 | not_found |
| q037 | FAIL | 1 | 4151 | not_found |
| q038 | FAIL | 1 | 2752 | not_found |
| q039 | FAIL | 1 | 2761 | not_found |
| q040 | FAIL | 1 | 2755 | not_found |
| q041 | FAIL | 1 | 2817 | not_found |
| q042 | FAIL | 1 | 4019 | not_found |
| q043 | FAIL | 1 | 2718 | not_found |
| q044 | FAIL | 1 | 2770 | not_found |
| q045 | FAIL | 1 | 2763 | not_found |
| q046 | FAIL | 1 | 2786 | not_found |
| q047 | FAIL | 1 | 1679 | not_found |
| q048 | FAIL | 1 | 2764 | not_found |
| q049 | FAIL | 1 | 2762 | not_found |
| q050 | FAIL | 1 | 2757 | not_found |
| q051 | FAIL | 1 | 5919 | not_found |
| q052 | FAIL | 1 | 2757 | not_found |
| q053 | FAIL | 1 | 2748 | not_found |
| q054 | FAIL | 1 | 2746 | not_found |
| q055 | FAIL | 1 | 2754 | not_found |
| q056 | FAIL | 1 | 2754 | not_found |
| q057 | FAIL | 1 | 2765 | not_found |
| q058 | FAIL | 1 | 2779 | not_found |
| q059 | FAIL | 1 | 3329 | not_found |
| q060 | FAIL | 1 | 2734 | not_found |
| q061 | FAIL | 1 | 2805 | not_found |
| q062 | FAIL | 1 | 2768 | not_found |
| q063 | FAIL | 1 | 2723 | not_found |
| q064 | FAIL | 1 | 2754 | not_found |
| q065 | FAIL | 1 | 2745 | not_found |
| q066 | FAIL | 1 | 2736 | not_found |
| q067 | FAIL | 1 | 2743 | not_found |
| q068 | FAIL | 1 | 2743 | not_found |
| q069 | FAIL | 1 | 2755 | not_found |
| q070 | FAIL | 1 | 2740 | not_found |
| q071 | FAIL | 1 | 2751 | not_found |
| q072 | FAIL | 1 | 2769 | not_found |
| q073 | FAIL | 1 | 3502 | not_found |
| q074 | FAIL | 1 | 4005 | not_found |
| q075 | FAIL | 1 | 2781 | not_found |
| q076 | FAIL | 1 | 2771 | not_found |
| q077 | FAIL | 1 | 2742 | not_found |
| q078 | FAIL | 1 | 2742 | not_found |
| q079 | FAIL | 1 | 2758 | not_found |
| q080 | FAIL | 1 | 2771 | not_found |
| q081 | FAIL | 1 | 2780 | not_found |
| q082 | FAIL | 1 | 2796 | not_found |
| q083 | FAIL | 1 | 2740 | not_found |
| q084 | FAIL | 1 | 2745 | not_found |
| q085 | FAIL | 1 | 2738 | not_found |
| q086 | FAIL | 1 | 2744 | not_found |
| q087 | FAIL | 1 | 4025 | not_found |
| q088 | FAIL | 1 | 2759 | not_found |
| q089 | FAIL | 1 | 2771 | not_found |
| q090 | FAIL | 1 | 2766 | not_found |
| q091 | FAIL | 1 | 2756 | not_found |
| q092 | FAIL | 1 | 2760 | not_found |
| q093 | FAIL | 1 | 2756 | not_found |
| q094 | FAIL | 1 | 2742 | not_found |
| q095 | FAIL | 1 | 2736 | not_found |
| q096 | FAIL | 1 | 2741 | not_found |
| q097 | FAIL | 1 | 2758 | not_found |
| q098 | FAIL | 1 | 4024 | not_found |
| q099 | FAIL | 1 | 2746 | not_found |
| q100 | FAIL | 1 | 3660 | not_found |

## Details

- q001: not found; answer "Nine"; 925 ms; urls: none
- q002: not found; answer "University of Chile"; 378 ms; urls: none
- q003: not found; answer "four times"; 320 ms; urls: none
- q004: not found; answer "Wolf's Prairie"; 322 ms; urls: none
- q005: not found; answer "John Skelton"; 456 ms; urls: none
- q006: not found; answer "Karachi, Pakistan"; 333 ms; urls: none
- q007: not found; answer "20 May 1992"; 812 ms; urls: none
- q008: not found; answer "none"; 477 ms; urls: none
- q009: not found; answer "Electronics Engineer"; 311 ms; urls: none
- q010: not found; answer "1898"; 295 ms; urls: none
- q011: not found; answer "Brian T. Burgess"; 717 ms; urls: none
- q012: not found; answer "A crab and Heracles"; 342 ms; urls: none
- q013: not found; answer "7"; 328 ms; urls: none
- q014: not found; answer "1948"; 2589 ms; urls: https://doi.org/10.4171/owr/2024/53, https://doi.org/10.3934/jgm.2021013, http://arxiv.org/abs/1906.04773, https://doi.org/10.1307/mmj/1242071682, https://arxiv.org/abs/2607.26190
- q015: not found; answer "1270 mm"; 869 ms; urls: none
- q016: not found; answer "Edward Teller"; 328 ms; urls: none
- q017: not found; answer "Charles Frank"; 378 ms; urls: none
- q018: not found; answer "Ovidiu Savin"; 847 ms; urls: none
- q019: not found; answer ""Saint-Gral Labyrinth""; 322 ms; urls: none
- q020: not found; answer "1985"; 320 ms; urls: none
- q021: not found; answer "Norberto Raffo"; 385 ms; urls: none
- q022: not found; answer "1954"; 363 ms; urls: none
- q023: not found; answer "Carl Preser"; 297 ms; urls: none
- q024: not found; answer "Covid"; 318 ms; urls: none
- q025: not found; answer "Damir Dzumhur"; 353 ms; urls: none
- q026: not found; answer "78"; 449 ms; urls: none
- q027: not found; answer "Dentist"; 680 ms; urls: none
- q028: not found; answer "$250,000"; 1058 ms; urls: none
- q029: not found; answer "March 24, 1998"; 315 ms; urls: none
- q030: not found; answer "1 year and 24 days"; 338 ms; urls: none
- q031: not found; answer "Finn-Dorset"; 304 ms; urls: none
- q032: not found; answer "Ghiyas-ud-din Balban."; 1427 ms; urls: none
- q033: not found; answer "Julio Corzo"; 1423 ms; urls: none
- q034: not found; answer "Lahore"; 1451 ms; urls: none
- q035: not found; answer "Rajiv Gandhi"; 1439 ms; urls: none
- q036: not found; answer "15"; 1433 ms; urls: none
- q037: not found; answer "221"; 2841 ms; urls: none
- q038: not found; answer "1878"; 1442 ms; urls: none
- q039: not found; answer "Devon Scout-Hale."; 1430 ms; urls: none
- q040: not found; answer "48"; 1426 ms; urls: none
- q041: not found; answer "1984 to 1986"; 1421 ms; urls: none
- q042: not found; answer "MACHINE GIRL VS MACHINE GIRL"; 2696 ms; urls: none
- q043: not found; answer "219"; 1419 ms; urls: none
- q044: not found; answer "Eagle"; 1454 ms; urls: none
- q045: not found; answer "1.3"; 1436 ms; urls: none
- q046: not found; answer "2015"; 1418 ms; urls: none
- q047: not found; answer "Hans Bohn"; 318 ms; urls: none
- q048: not found; answer "1996"; 1435 ms; urls: none
- q049: not found; answer "10 years 3 months"; 1442 ms; urls: none
- q050: not found; answer "Now, my son"; 1429 ms; urls: none
- q051: not found; answer "Marcelo Viana"; 4563 ms; urls: none
- q052: not found; answer "31 December 1998"; 1424 ms; urls: none
- q053: not found; answer "Kate Stoneman"; 1420 ms; urls: none
- q054: not found; answer "Rajendra Achyut Badwe"; 1432 ms; urls: none
- q055: not found; answer "Francisco de las Carreras"; 1438 ms; urls: none
- q056: not found; answer "13 March 2021"; 1439 ms; urls: none
- q057: not found; answer "Liverpool 2 - 1 Leicester"; 1427 ms; urls: none
- q058: not found; answer "Meenakshi Balakrishnan"; 1445 ms; urls: none
- q059: not found; answer "Carlo Balboni"; 2034 ms; urls: none
- q060: not found; answer "Josh Souza"; 1411 ms; urls: none
- q061: not found; answer "Two."; 1447 ms; urls: none
- q062: not found; answer "J.B.S. Haldane"; 1427 ms; urls: none
- q063: not found; answer "3"; 1416 ms; urls: none
- q064: not found; answer "1986"; 1430 ms; urls: none
- q065: not found; answer "March 1925"; 1429 ms; urls: none
- q066: not found; answer "New York City"; 1416 ms; urls: none
- q067: not found; answer "4"; 1422 ms; urls: none
- q068: not found; answer "February 24th, 1953"; 1424 ms; urls: none
- q069: not found; answer "Gilgit"; 1427 ms; urls: none
- q070: not found; answer "Sherrill"; 1429 ms; urls: none
- q071: not found; answer "March 1958."; 1420 ms; urls: none
- q072: not found; answer "Nelson and Winnie."; 1422 ms; urls: none
- q073: not found; answer ""Clint Eastwood.""; 2133 ms; urls: none
- q074: not found; answer "GigaPOWERS"; 2699 ms; urls: none
- q075: not found; answer "October 9, 1952"; 1464 ms; urls: none
- q076: not found; answer "2005"; 1438 ms; urls: none
- q077: not found; answer "1786"; 1431 ms; urls: none
- q078: not found; answer "24 August 1942"; 1434 ms; urls: none
- q079: not found; answer "physics"; 1432 ms; urls: none
- q080: not found; answer "2010"; 1438 ms; urls: none
- q081: not found; answer "2022"; 1464 ms; urls: none
- q082: not found; answer "#blacklivesmatter"; 1433 ms; urls: none
- q083: not found; answer "5"; 1422 ms; urls: none
- q084: not found; answer "1902"; 1446 ms; urls: none
- q085: not found; answer "2001"; 1423 ms; urls: none
- q086: not found; answer "1816"; 1422 ms; urls: none
- q087: not found; answer "20 April 1922"; 2672 ms; urls: none
- q088: not found; answer "P. Dhanapal"; 1438 ms; urls: none
- q089: not found; answer "0"; 1423 ms; urls: none
- q090: not found; answer "Jawaharlal Nehru"; 1423 ms; urls: none
- q091: not found; answer "5"; 1424 ms; urls: none
- q092: not found; answer "En Marche!"; 1441 ms; urls: none
- q093: not found; answer "Pankaj Singh Pundir"; 1418 ms; urls: none
- q094: not found; answer "Adelboden"; 1444 ms; urls: none
- q095: not found; answer "Columbia High School"; 1419 ms; urls: none
- q096: not found; answer "Pathankot"; 1432 ms; urls: none
- q097: not found; answer "2014"; 1439 ms; urls: none
- q098: not found; answer "new work"; 2696 ms; urls: none
- q099: not found; answer "University of California, Berkeley"; 1429 ms; urls: none
- q100: not found; answer "Benjamin Netanyahu"; 2296 ms; urls: none
