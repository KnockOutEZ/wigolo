// Set-level off-query check. Each clause is exercised by a test that fails if
// that clause is deleted; the must-not-fire cases are the main risk (a false
// drop hides correct results from the agent).
import { describe, it, expect } from 'vitest';
import type { RawSearchResult } from '../../../../src/types.js';
import type { EngineOutcome } from '../../../../src/search/core/engine-base.js';
import {
  isOffQuerySet,
  guardOffQuery,
  ownSnippets,
  queryTokens,
} from '../../../../src/search/core/off-query.js';
import { buildEngineWarnings } from '../../../../src/search/core/engine-warnings.js';

const r = (title: string, snippet: string, url: string): RawSearchResult => ({
  title,
  snippet,
  url,
  relevance_score: 1,
  engine: 'e',
});

const JUNK = [
  r('Best lasagna recipe', 'Layer pasta, ricotta and sauce.', 'https://food.test/lasagna'),
  r('Cheap flights to Lisbon', 'Compare fares and book today.', 'https://travel.test/lisbon'),
  r('Garden furniture sale', 'Patio sets up to half price.', 'https://shop.test/garden'),
  r('Celebrity gossip roundup', 'Who wore what this week.', 'https://gossip.test/week'),
];

describe('isOffQuerySet — fires', () => {
  it('flags a set unrelated to the query', () => {
    expect(isOffQuerySet('typescript generics tutorial', JUNK)).toBe(true);
  });

  it('flags a set when query stopwords are the only overlap', () => {
    const set = JUNK.map((x) => ({ ...x, snippet: `${x.snippet} the of and how` }));
    expect(isOffQuerySet('how the of rust', set)).toBe(true);
  });

  it('flags a larger set whose top three miss the query, even with a hit further down', () => {
    const set = [
      ...JUNK,
      r('Stamp collecting', 'x', 'https://b.test/2'),
      r('Bread baking', 'x', 'https://c.test/3'),
      r('Yoga basics', 'x', 'https://d.test/4'),
      r('Tax filing', 'x', 'https://e.test/5'),
      r('Rust notes', 'x', 'https://a.test/1'),
    ];
    expect(isOffQuerySet('rust', set)).toBe(true);
  });
});

describe('isOffQuerySet — must not fire', () => {
  it('passes correct English results', () => {
    const set = [
      r('TypeScript: Documentation', 'Generics let you write reusable code.', 'https://www.typescriptlang.org/docs/handbook/2/generics.html'),
      r('TypeScript generics tutorial', 'Learn generics.', 'https://blog.test/ts-generics'),
      r('Understanding generics', 'In TypeScript, a generic...', 'https://dev.test/generics'),
    ];
    expect(isOffQuerySet('typescript generics tutorial', set)).toBe(false);
  });

  it('passes Cyrillic results', () => {
    const set = [
      r('Погода в Москве', 'Прогноз погоды на неделю', 'https://p.test/1'),
      r('Погода Москва сегодня', 'Температура', 'https://p.test/2'),
      r('Москва: погода', 'Осадки', 'https://p.test/3'),
    ];
    expect(isOffQuerySet('погода москва', set)).toBe(false);
  });

  it('passes Arabic results', () => {
    const set = [
      r('الطقس في القاهرة', 'حالة الطقس', 'https://a.test/1'),
      r('طقس القاهرة اليوم', 'درجات الحرارة', 'https://a.test/2'),
      r('القاهرة', 'الطقس غدا', 'https://a.test/3'),
    ];
    expect(isOffQuerySet('طقس القاهرة', set)).toBe(false);
  });

  it('matches unspaced CJK through bigrams, not whole-run equality (issue #230 shape)', () => {
    const set = [
      r('東京の天気', '週間予報', 'https://j.test/1'),
      r('今日の東京の天気予報', '雨', 'https://j.test/2'),
      r('東京天気', '晴れ', 'https://j.test/3'),
    ];
    expect(isOffQuerySet('東京天気予報', set)).toBe(false);
    expect(isOffQuerySet('東京 天気', set)).toBe(false);
  });

  it('passes a one-word query', () => {
    const set = [
      r('Rust Programming Language', 'A language empowering everyone', 'https://www.rust-lang.org/'),
      r('Learn Rust', 'The Book', 'https://doc.rust-lang.org/book/'),
      r('Rust (programming language) - Wikipedia', 'Rust is...', 'https://en.wikipedia.org/wiki/Rust_(programming_language)'),
    ];
    expect(isOffQuerySet('rust', set)).toBe(false);
  });

  it.each([
    ['useEffect', 'React useEffect hook'],
    ['std::vector', 'std::vector - cppreference'],
    ['__init__', 'Python __init__ method'],
    ['Array.prototype.flatMap', 'Array.prototype.flatMap() - MDN'],
  ])('passes code-symbol query %s', (q, title) => {
    const set = [
      r(title, 'reference', 'https://docs.test/a'),
      r(title, 'guide', 'https://docs.test/b'),
      r(title, 'faq', 'https://docs.test/c'),
    ];
    expect(isOffQuerySet(q, set)).toBe(false);
  });

  it('counts a URL-only match as relevant (title and snippet never mention it)', () => {
    const set = [
      r('Home', 'Overview', 'https://github.com/acme/widgetron'),
      r('Issues', 'Open issues', 'https://github.com/acme/widgetron/issues'),
      r('Releases', 'Latest releases', 'https://github.com/acme/widgetron/releases'),
    ];
    expect(isOffQuerySet('widgetron', set)).toBe(false);
  });

  it('matches percent-encoded URLs', () => {
    const set = [1, 2, 3].map((i) =>
      r('大阪', '観光', `https://wiki.test/${encodeURIComponent('東京')}/${i}`),
    );
    expect(isOffQuerySet('東京', set)).toBe(false);
  });

  it('keeps a set whose top two hits are the answer even when the fuzzy tail is junk', () => {
    const set = [
      r('Std::vector', '', 'https://en.wikipedia.org/wiki/Std::vector'),
      r('std::vector - cppreference.com', '', 'https://en.cppreference.com/w/cpp/container/vector'),
      ...JUNK,
      r('Stamp collecting', 'x', 'https://b.test/2'),
    ];
    expect(isOffQuerySet('std::vector', set)).toBe(false);
  });

  it.each([
    ['서울에서 갈만한 곳', ['서울 가볼만한 곳', '서울 여행 추천', '서울 명소']],
    ['먹었습니다', ['밥을 먹었어요', '먹었다 활용', '동사 활용']],
  ])('passes Korean query %s whose results inflect it differently', (q, titles) => {
    expect(isOffQuerySet(q, titles.map((t, i) => r(t, 'x', `https://k.test/${i}`)))).toBe(false);
  });

  it.each([
    ['café', 'Cafe'],
    ['Zürich', 'Zurich'],
    ['phở', 'Pho'],
    ['résumé', 'Resume'],
    ['straße', 'Strasse'],
  ])('folds diacritics: %s matches %s', (q, title) => {
    const set = [1, 2, 3].map((i) => r(`${title} guide ${i}`, 'x', `https://d.test/${i}`));
    expect(isOffQuerySet(q, set)).toBe(false);
  });

  it('keeps symbol-bearing language names as signal (c++, c#, .net)', () => {
    const cpp = [1, 2, 3].map((i) => r('Move semantics in C++', 'x', `https://cpp.test/${i}`));
    expect(isOffQuerySet('C++ move', cpp)).toBe(false);
    expect(queryTokens('C++ move')).toContain('c++');
    expect(queryTokens('c# and .net')).toEqual(expect.arrayContaining(['c#', '.net']));
    // the symbol token alone still lets a junk set be judged and dropped
    expect(isOffQuerySet('C++', JUNK)).toBe(true);
  });


  it('does not let Latin URLs make a Latin query judgeable against a Japanese-only set', () => {
    const ja = [1, 2, 3].map((i) => r('東京の天気', '週間予報', `https://site.example.jp/${i}`));
    expect(isOffQuerySet('weather', ja)).toBe(false);
  });

  it('does not let the URL scheme or www. touch a query like "http 502"', () => {
    const set = JUNK.map((x) => ({ ...x, url: x.url.replace('https://', 'https://www.') }));
    expect(isOffQuerySet('HTTP 502', set)).toBe(true);
  });

  it('keeps Devanagari vowel signs: a different word is not touched', () => {
    const set = [1, 2, 3].map((i) => r('कुतुब मीनार', 'दिल्ली', `https://h.test/${i}`));
    expect(isOffQuerySet('किताब', set)).toBe(true);
    expect(isOffQuerySet('कुतुब', set)).toBe(false);
  });

  it('does not judge a set too small to be a set', () => {
    expect(isOffQuerySet('typescript generics', JUNK.slice(0, 2))).toBe(false);
  });

  it('does not judge a query with no meaningful token', () => {
    expect(isOffQuerySet('the of and', JUNK)).toBe(false);
    expect(isOffQuerySet('a', JUNK)).toBe(false);
    expect(isOffQuerySet('', JUNK)).toBe(false);
  });

  it('still judges the tokens it can read in a mixed-script query', () => {
    expect(isOffQuerySet('東京 weather', JUNK)).toBe(true);
  });
});

describe('isOffQuerySet — recall (#766): corrected, reordered and variant-spelled sets are kept', () => {
  const set3 = (titles: string[]) => titles.map((t, i) => r(t, 'x', `https://v.test/${i}`));

  it.each([
    ['pyhton', ['Python (programming language) - Wikipedia', 'Welcome to Python.org', 'Python Tutorial']],
    ['javascirpt', ['JavaScript | MDN', 'JavaScript Guide', 'JavaScript reference']],
    ['reqeusts', ['Requests: HTTP for Humans', 'Requests quickstart', 'Requests API']],
    ['djnago', ['Django documentation', 'The web framework for perfectionists', 'Django tutorial']],
    ['kubernetis', ['Kubernetes', 'Production-Grade Container Orchestration', 'Kubernetes Documentation']],
    ['k8s', ['Kubernetes', 'Production-Grade Container Orchestration', 'Kubernetes Documentation']],
    ['k8s cheatsheet', ['kubectl Quick Reference | Kubernetes', 'kubectl commands', 'Kubernetes docs']],
  ])('keeps an engine-corrected spelling: %s', (q, titles) => {
    expect(isOffQuerySet(q, set3(titles))).toBe(false);
  });

  it.each([1, 2])('keeps a set whose second correct hit sits at index %i ahead of a junk tail', (at) => {
    const set = [r('Rust book', 'x', 'https://rust.test/book'), ...JUNK, r('Stamp collecting', 'x', 'https://b.test/2')];
    set.splice(at, 0, r('Rust programming language', 'x', 'https://rust.test/'));
    expect(isOffQuerySet('rust', set)).toBe(false);
  });

  it.each([0, 1, 2])('drops a set whose only correct hit in the top three sits at index %i (#788)', (at) => {
    // One answer among three is how a one-keyword decoy set looks; two are needed.
    const set = [...JUNK, r('Stamp collecting', 'x', 'https://b.test/2')];
    set.splice(at, 0, r('Rust programming language', 'x', 'https://rust.test/'));
    expect(isOffQuerySet('rust', set)).toBe(true);
  });

  it.each([
    ['مَدْرَسَة', 'مدرسة'],
    ['اسعار', 'أسعار'],
    ['احمد', 'أحمد'],
    ['שָׁלוֹם', 'שלום'],
    ['kirmizi', 'Kırmızı'],
    ['KIRMIZI', 'İstanbul kırmızı'],
    ['rechtsschutzversicherung', 'Rechtsschutz-Versicherung'],
  ])('folds spelling variants: %s matches %s', (q, title) => {
    expect(isOffQuerySet(q, set3([1, 2, 3].map((i) => `${title} ${i}`)))).toBe(false);
  });
});

describe('isOffQuerySet — precision (#766): junk sets are dropped', () => {
  const titled = (titles: string[]) => titles.map((t, i) => r(t, 'x', `https://j.test/${i}`));

  it.each([
    ['k3s', ['Kings of Leon tour', 'Kids crafts', 'Kitchen gadgets']],
    ['e2e', ['Microsoft Edge download', 'What else to do', 'Edge of tomorrow']],
    ['b2b', ['Bob the builder', 'Bulb shop', 'Blob storage pricing']],
    ['c4d', ['Who called me', 'Closed on Sunday', 'Cloud weather']],
  ])('does not expand a low-number letter-digit-letter token as a numeronym: %s', (q, titles) => {
    expect(isOffQuerySet(q, titled(titles))).toBe(true);
  });

  it.each([
    ['0x80070005', ['Fix error 0x80070057', 'Error 0x80070057 parameter is incorrect', '0x80070057 in Windows Update']],
    ['ticket 123456', ['Order 123465 shipped', 'Invoice 123465', 'Order 123465 tracking']],
  ])('never fuzzes a token with digits: %s', (q, titles) => {
    expect(isOffQuerySet(q, titled(titles))).toBe(true);
  });

  it.each([
    ['react', ['How to reach us', 'Reach your goals', 'Out of reach']],
    ['flask', ['Flash sale today', 'Camera flash tips', 'Flash flood warning']],
    ['spring', ['String instruments', 'Guitar string gauge', 'String theory']],
    ['internet', ['Internal medicine', 'Internal audit jobs', 'Internal revenue']],
    ['password', ['Passport renewal', 'Passport photo size', 'Lost passport']],
    ['checker', ['Checked baggage fees', 'Checked luggage rules', 'Checked out books']],
  ])('does not fuzz a mid-length word by a letter substitution: %s', (q, titles) => {
    expect(isOffQuerySet(q, titled(titles))).toBe(true);
  });

  it('does not fuzz away the first letter (shell is not hell, trusts is not rusts)', () => {
    expect(isOffQuerySet('shell', titled(['Hell or high water', 'Hell week', 'Highway to hell']))).toBe(true);
    expect(isOffQuerySet('trusts', titled(['Rusts on cars', 'Rusts and fungi', 'Iron rusts fast']))).toBe(true);
  });

  // These sets passed before #788 and were kept by the recall tests above; one
  // carrier in the top three is no longer enough.
  it.each([
    ['한국어', ['한국의 언어', 'x', 'x']],
    ['i18n', ['Internationalization guide', 'Locale formats', 'Translations']],
  ])('known limit (#788): %s is dropped when only its top result carries the query', (q, titles) => {
    expect(isOffQuerySet(q, titled(titles))).toBe(true);
  });

  it.each([
    ['먹었습니다', ['먹다 활용', '먹다 변형', '동사 활용']],
    ['moskva', ['Moscow - Wikipedia', 'Moscow travel guide', 'Moscow weather']],
  ])('known limit: %s no longer matches its stem or transliteration and is dropped', (q, titles) => {
    expect(isOffQuerySet(q, titled(titles))).toBe(true);
  });

  const PRINTER = [
    r('HP LaserJet driver download', 'Install the latest printer driver.', 'https://support.test/1'),
    r('Canon printer drivers', 'Download drivers for Windows.', 'https://canon.test/2'),
    r('Fix printer offline error', 'Troubleshooting steps.', 'https://help.test/3'),
  ];

  it.each(['서울 날씨', 'كيفية تثبيت بايثون', '東京 天気', 'Погода в Москве', 'ອາກາດ'])(
    'drops a set with none of the script of an all-%s query',
    (q) => {
      expect(isOffQuerySet(q, PRINTER)).toBe(true);
    },
  );

  it.each([
    ['new rust release notes', ['Breaking news today', 'World news roundup', 'Local news and weather']],
    ['macos os version check', ['Latest posts', 'Hidden costs of owning a car', 'Popular posts this week']],
  ])('matches short tokens as whole words only: %s', (q, titles) => {
    expect(isOffQuerySet(q, titles.map((t, i) => r(t, 'x', `https://n.test/${i}`)))).toBe(true);
  });

  it('drops two-letter words when the query has longer ones', () => {
    const titles = ['Go karting near you', 'Where to go this summer', 'Go big or go home'];
    expect(isOffQuerySet('go struct tags', titles.map((t, i) => r(t, 'x', `https://g.test/${i}`)))).toBe(true);
  });

  it.each([
    ['https://github.com/vercel/next.js/issues/48748', '.com'],
    ['https://www.python.org/downloads/release/python-3120/', '.org'],
  ])('ignores URL parts in a pasted URL query: %s', (q, tld) => {
    const set = JUNK.map((x) => ({ ...x, url: x.url.replace('.test', tld) }));
    expect(isOffQuerySet(q, set)).toBe(true);
  });

  it.each([
    'comment configurer le pare-feu de linux',
    'configurer le pare-feu pour les serveurs linux',
    'como instalar el controlador de la impresora',
    'can you tell me if my rust code is safe',
    'wie installiere ich docker auf ubuntu',
    'onde comprar notebook barato',
    'come configurare il router wifi',
  ])('does not let function words carry the set: %s', (q) => {
    // ("Compare fares" is left out: a 4-letter token like "pare" still matches inside "compare".)
    const set = JUNK.filter((_, i) => i !== 1).map((x) => ({
      ...x,
      snippet: `${x.snippet} Pour les vacances avec des amis. Cómo llegar: los mejores precios para la ciudad. You can tell me if my order is late. Wie ich auf Reisen Geld behalte. Onde ficar. Come arrivare.`,
    }));
    expect(isOffQuerySet(q, set)).toBe(true);
  });

  it('does not let Russian function words carry a Russian set', () => {
    const set = [
      r('Как приготовить борщ', 'Рецепт на каждый день', 'https://ru.test/1'),
      r('Погода на неделю', 'Прогноз и осадки', 'https://ru.test/2'),
      r('Купить диван в рассрочку', 'Скидки на мебель', 'https://ru.test/3'),
    ];
    expect(isOffQuerySet('как установить и настроить nginx на ubuntu', set)).toBe(true);
  });

  it.each([
    ['서울 오류 해결', ['서비스 이용 안내', '오늘의 운세', '해외 여행 정보', '서비스 요금', '오늘 뉴스', '서울에서 맛집']],
    ['리액트 상태 관리', ['상승 종목 분석', '리그 순위', '관광 명소']],
  ])('does not match a Korean query on a shared first syllable: %s', (q, titles) => {
    expect(isOffQuerySet(q, titles.map((t, i) => r(t, 'x', `https://k.test/${i}`)))).toBe(true);
  });

  it('does not let a one-syllable Korean word match inside a longer word', () => {
    const titles = ['주식 시장 동향', '부동산 투자 전략', '연예 소식', '스포츠 결과'];
    expect(isOffQuerySet('서울 시 날씨', titles.map((t, i) => r(t, 'x', `https://k.test/${i}`)))).toBe(true);
  });

  it('applies accented stopwords after folding (für folds to fur)', () => {
    const set = [
      r('Fur coats on sale', 'Winter fashion deals.', 'https://shop.test/fur'),
      r('Garden furniture sale', 'Patio sets up to half price.', 'https://shop.test/garden'),
      r('Cheap flights to Lisbon', 'Compare fares and book today.', 'https://travel.test/lisbon'),
    ];
    expect(isOffQuerySet('für kubernetes', set)).toBe(true);
  });

  it('does not join hyphens inside URLs (en-US is not "enus", a slip of "enums")', () => {
    const set = [
      r('Array.prototype.map()', 'Creates a new array from the results.', 'https://developer.mozilla.org/en-US/docs/a'),
      r('Promise', 'Represents the eventual completion of an async operation.', 'https://developer.mozilla.org/en-US/docs/b'),
      r('Fetch API', 'An interface for fetching resources.', 'https://developer.mozilla.org/en-US/docs/c'),
    ];
    expect(isOffQuerySet('typescript enums', set)).toBe(true);
  });
});

// Unless a test builds its own set, the sets below are the top three results of
// real searches, copied from the referee's CI traces for 0.3.5 (runs
// 46784195246 and 46784159699).
describe('isOffQuerySet — a set matched on one query word is off-topic (#788)', () => {
  const top3 = (rows: Array<[string, string]>) => rows.map(([title, url]) => r(title, '', url));

  it('refuses the dictionary set for a Postgres error message', () => {
    const set = top3([
      ['Error - Wikipedia', 'https://en.wikipedia.org/wiki/Error'],
      ['Error - Simple English Wikipedia, the free encyclopedia', 'https://simple.wikipedia.org/wiki/Error'],
      ['Percent Error Calculator', 'https://www.calculatorsoup.com/calculators/algebra/percent-error-calculator.php'],
    ]);
    expect(isOffQuerySet('ERROR: permission denied for schema public', set)).toBe(true);
  });

  it('refuses the "Download Java" set for a CompletableFuture question', () => {
    const set = top3([
      ['Java | Oracle', 'https://www.java.com/'],
      ['Download Java', 'https://www.java.com/en/download/'],
      ['Java Documentation - Get Started - Oracle Help Center', 'https://docs.oracle.com/en/java/'],
    ]);
    expect(isOffQuerySet('java CompletableFuture thenCompose vs thenApply', set)).toBe(true);
  });

  it('needs two of the top three to carry the query, not one', () => {
    // One real answer on top of two one-word decoys is still a decoy set.
    const set = top3([
      ['Spawn vs spawn_blocking tokio - The Rust Programming Language', 'https://users.rust-lang.org/t/spawn-vs-spawn-blocking-tokio/128174'],
      ['Rust - Wikipedia', 'https://en.wikipedia.org/wiki/Rust'],
      ['Rust (video game)', 'https://rust.facepunch.com/'],
    ]);
    expect(isOffQuerySet('rust tokio spawn_blocking vs spawn', set)).toBe(true);
  });

  it('cannot judge a set when the query consists of stopwords', () => {
    expect(isOffQuerySet('The Who', JUNK)).toBe(false);
  });

  it('ignores even a full query echo in snippets because engines can insert it', () => {
    const pages = JUNK.map(page => ({ ...page, snippet: 'A guide to database migration.' }));
    expect(isOffQuerySet('database migration', pages)).toBe(true);
    expect(isOffQuerySet('migrate database schema', pages)).toBe(true);
  });

  it('refuses a partial query echo in every snippet', () => {
    // Engines echo the query into snippets; the issue's reading counts what the page is titled.
    const set = [1, 2, 3].map((i) =>
      r('Error - Wikipedia', 'permission denied for schema public in postgres', `https://wiki.test/error/${i}`),
    );
    expect(isOffQuerySet('ERROR: permission denied for schema public', set)).toBe(true);
  });

  it.each([
    ['rust tokio spawn_blocking vs spawn', [
      ['Spawn vs spawn_blocking tokio - The Rust Programming Language …', 'https://users.rust-lang.org/t/spawn-vs-spawn-blocking-tokio/128174'],
      ['spawn_blocking in tokio::task - Rust - Docs.rs', 'https://docs.rs/tokio/latest/tokio/task/fn.spawn_blocking.html'],
      ['spawn_blocking in tokio::task - Rust', 'https://cseweb.ucsd.edu/classes/sp22/cse223B-a/tribbler/tokio/task/fn.spawn_blocking.html'],
    ]],
    ['react useEffect cleanup function', [
      ['useEffect – React', 'https://react.dev/reference/react/useEffect'],
      ['Cleanup Functions in React’s UseEffect Hook - HackerNoon', 'https://hackernoon.com/cleanup-functions-in-reacts-useeffect-hook-explained'],
      ['Understanding React’s useEffect cleanup function - LogRocket Blog', 'https://blog.logrocket.com/understanding-react-useeffect-cleanup-function/'],
    ]],
    ['python asyncio gather return_exceptions', [
      ['Python asyncio: handling exceptions in gather () - documentation ...', 'https://stackoverflow.com/questions/54987361/python-asyncio-handling-exceptions-in-gather-documentation-unclear'],
      ['Collect exceptions with gather - Python asyncio Cheat Sheet', 'https://cheatsheet.today/cmd/python-asyncio/asyncio-gather-return-exceptions'],
      ['Coroutines and tasks — Python 3.15.2 documentation', 'https://docs.python.org/3/library/asyncio-task.html'],
    ]],
    ['"fatal: refusing to merge unrelated histories"', [
      ['How to Fix Git “Refusing to Merge Unrelated Histories”?', 'https://www.geeksforgeeks.org/git/how-to-fix-git-refusing-to-merge-unrelated-histories/'],
      ['Git refusing to merge unrelated histories on rebase', 'https://stackoverflow.com/questions/37937984/git-refusing-to-merge-unrelated-histories-on-rebase'],
      ['How to Fix "fatal: refusing to merge unrelated histories" in Git', 'https://www.git-tower.com/learn/git/faq/fatal-refusing-to-merge-unrelated-histories'],
    ]],
  ] as Array<[string, Array<[string, string]>]>)('keeps a real on-topic set for the short query %s', (q, rows) => {
    expect(isOffQuerySet(q, top3(rows))).toBe(false);
  });

  it('keeps a one-word query whose pages carry that word', () => {
    const install = [1, 2, 3].map((i) => r(`Install Postgres ${i}`, '', `https://pg${i}.example/install-postgres`));
    expect(isOffQuerySet('postgres', install)).toBe(false);
  });

  it('keeps a two-word query whose pages carry one word and reword the other', () => {
    // The recorded engine set in tests/fixtures/search/searxng-response.json:
    // the Handbook is the tutorial, but only one title says "tutorial".
    const set = top3([
      ['TypeScript: Handbook', 'https://www.typescriptlang.org/docs/handbook/'],
      ['Learn TypeScript - Free Tutorial', 'https://www.learn-ts.org/'],
      ['TypeScript for JavaScript Developers', 'https://www.typescriptlang.org/docs/handbook/typescript-in-5-minutes.html'],
    ]);
    expect(isOffQuerySet('typescript tutorial', set)).toBe(false);
  });

  it('needs two words from a four-word query', () => {
    const install = [1, 2, 3].map((i) => r(`Install Postgres ${i}`, '', `https://pg${i}.example/install-postgres`));
    expect(isOffQuerySet('postgres jsonb nested query', install)).toBe(true);
  });

  // #788's must-not-fire list: answer pages that use different wording still
  // pass. A three-word query needs one of its words per page, so pages that
  // keep the subject and reword the rest are kept.
  it.each([
    ['seoul places to visit', ['Seoul attractions', 'Seoul travel guide', 'Things to do in Seoul']],
    ['서울 가볼만한 관광지', ['서울 명소', '서울 여행 추천', '서울 맛집']],
  ])('keeps a three-word query whose pages share one word and reword the rest: %s', (q, titles) => {
    expect(isOffQuerySet(q, titles.map((t, i) => r(t, 'x', `https://j.test/${i}`)))).toBe(false);
  });

  it('known limit: a three-word query lets a one-word decoy set through', () => {
    // The cost of keeping reworded three-word sets: lexically the two look the same.
    const install = [1, 2, 3].map((i) => r(`Install Postgres ${i}`, '', `https://pg${i}.example/install-postgres`));
    expect(isOffQuerySet('postgres jsonb nested', install)).toBe(false);
  });

  // Live top three for "eslint 8 vs 9 flat config migration" (2026-12-08): the
  // official pages say "Migrate" and "Configuration", not "migration" and "config".
  it('keeps pages that use another form of the query words', () => {
    const set = top3([
      ['Migrate to v9.x - ESLint - Pluggable JavaScript Linter', 'https://eslint.org/docs/latest/use/migrate-to-9.0.0'],
      ['Configuration Migration Guide - ESLint - Pluggable JavaScript Linter', 'https://eslint.org/docs/latest/use/configure/migration-guide'],
      ['eslint/docs/src/use/migrate-to-9.0.0.md at main', 'https://github.com/eslint/eslint/blob/main/docs/src/use/migrate-to-9.0.0.md'],
    ]);
    expect(isOffQuerySet('eslint 8 vs 9 flat config migration', set)).toBe(false);
  });

  it.each([
    ['database schema migration tool', ['Migrate a database', 'Database migrate command', 'Schema tools']],
    ['nginx reverse proxy configuration', ['Configure nginx', 'nginx: configure a server', 'Proxy setup']],
    ['docker engine installation steps', ['Install Docker', 'Install Docker on Ubuntu', 'Docker docs']],
  ])('matches word forms that share a stem: %s', (q, titles) => {
    // Each page holds the query's first word plus one other in another form;
    // without word forms each holds one of four terms and the set is refused.
    expect(isOffQuerySet(q, titles.map((t, i) => r(t, '', `https://f.test/${i}`)))).toBe(false);
  });

  it('matches config inside configuration; a bare config title does not carry configuration', () => {
    const titled3 = (titles: string[]) => titles.map((t, i) => r(t, '', `https://f.test/${i}`));
    expect(isOffQuerySet('webpack config tutorial guide', titled3(['Webpack configuration', 'Webpack configuration options', 'Concepts']))).toBe(false);
    // Known limit: "config" is no form of "configuration" once a suffix is cut.
    expect(isOffQuerySet('webpack configuration tutorial guide', titled3(['Webpack config', 'Webpack config options', 'Concepts']))).toBe(true);
  });

  it.each([
    ['database schema migration tool', ['Database migraine study', 'Database of migrants', 'Schema tools']],
    ['docker engine installation steps', ['Docker on Instagram', 'Docker instant setup', 'Docker docs']],
    ['eslint plugin configuration guide', ['ESLint conference talks', 'ESLint confirmed bugs', 'Rules']],
    ['flight booking api docs', ['Flight books for pilots', 'Books about flight', 'Pilot training']],
  ])('does not match a word that shares only a short stem: %s', (q, titles) => {
    // Only the start is shared (migra-, insta-, conf-), or the stem left after
    // cutting a suffix is under five letters (book- in booking and books).
    expect(isOffQuerySet(q, titles.map((t, i) => r(t, '', `https://f.test/${i}`)))).toBe(true);
  });

  it('counts a two-letter language name beside a longer query word', () => {
    // CI trace from main on 2026-12-04 (run 47300180990, macOS): the Go
    // package docs are the answer, and "Go" is the second word each title holds.
    const set = top3([
      ['context package - context - Go Packages', 'https://pkg.go.dev/context'],
      ['Canceling in-progress operations - The Go Programming Language', 'https://go.dev/doc/database/cancel-operations'],
      ['context package - golang.org/x/net/context - Go Packages', 'https://pkg.go.dev/golang.org/x/net/context'],
    ]);
    expect(isOffQuerySet('go context.WithTimeout cancel function', set)).toBe(false);
  });

  it('counts a symbol-bearing name once, not again as its bare word', () => {
    // "clang++" must not also count as "clang": that would let one matched name
    // meet the two-term bar.
    const q = 'clang++ template instantiation depth';
    const decoy = [1, 2, 3].map((i) => r(`clang++ guide ${i}`, '', `https://c.test/${i}`));
    expect(isOffQuerySet(q, decoy)).toBe(true);
    const good = [1, 2, 3].map((i) => r(`clang++ template instantiation errors ${i}`, '', `https://c.test/${i}`));
    expect(isOffQuerySet(q, good)).toBe(false);
  });

  it('does not let a two-letter word carry a result alone', () => {
    const titles = ['Go karting near you', 'Where to go this summer', 'Go big or go home'];
    expect(isOffQuerySet('go generics', titles.map((t, i) => r(t, 'x', `https://g.test/${i}`)))).toBe(true);
  });

  // A long question is answered by a page titled with its subject, which holds
  // two or three of the question's words, not half of them. Each of these sets
  // is the right answer page; the reading "half of the query's terms" refuses
  // all three, so the bar is two terms.
  it.each([
    ['In which city and country was Yasir Naqvi, a Canadian politician, born?', [
      ['Yasir Naqvi - Wikipedia', 'https://en.wikipedia.org/wiki/Yasir_Naqvi'],
      ['Yasir Naqvi - Reference.org', 'https://reference.org/facts/Yasir_Naqvi/fCeluNEV'],
      ['Yasir Naqvi, MP for Ottawa Centre – canmps.com', 'https://canmps.com/ontario/yasir-naqvi/'],
    ]],
    ['What day, month, and year did over 500,000 people gather at the Black Star Square in Ghana to welcome former U.S. President Bill Clinton and his wife, Hillary Clinton?', [
      ['Black Star Square - Wikipedia', 'https://en.wikipedia.org/wiki/Black_Star_Square'],
      ['Black Star Square - reference.org', 'https://reference.org/facts/black_star_square/Pq2INJNz'],
      ['The iconic Black Star Square - GhanaRemembers', 'https://ghanaremembers.com/stories/places/the-iconic-black-star-square.html'],
    ]],
    ['How many children did Admiral Charles Philip Snyder and Cornelia Lee Wolcott have?', [
      ['Charles P. Snyder (admiral) - Wikipedia', 'https://en.wikipedia.org/wiki/Charles_P._Snyder_(admiral)'],
      ['Charles P. Snyder (admiral) - reference.org', 'https://reference.org/facts/charles_p_snyder_admiral/eQpezcH7'],
      ['Collection: Charles P. Snyder papers | U.S. Naval War College ...', 'https://www.usnwcarchives.org/repositories/2/resources/212'],
    ]],
  ] as Array<[string, Array<[string, string]>]>)('keeps an answer page worded differently from the question: %s', (q, rows) => {
    expect(isOffQuerySet(q, top3(rows))).toBe(false);
  });
});

// A page titled with the name a question is about holds one of the two terms
// a long question needs. The answer sets below are live results from `main` on
// 2026-12-04; the decoy sets are from main's referee CI traces that day (runs
// 47302172612 and 47300180990).
describe('isOffQuerySet — a page titled with the question\'s subject (#788)', () => {
  const top3 = (rows: Array<[string, string]>) => rows.map(([title, url]) => r(title, '', url));
  const CHIGORODO = 'What year was the municipality of Chigorodó, Antioquia, Colombia, founded?';
  const MOTAVITA = 'In which year was the municipality of Motavita, Boyacá, Colombia, founded?';
  const DOWNLOAD_JAVA = top3([
    ['Download Java', 'https://www.java.com/en/download/'],
    ['Java | Oracle', 'https://www.java.com/'],
    ['Java Documentation - Get Started - Oracle Help Center', 'https://docs.oracle.com/en/java/'],
  ]);

  it.each([
    [CHIGORODO, [
      ['Municipality of Chigorodó - Vexillology Wiki', 'https://vexillology.miraheze.org/wiki/Municipality_of_Chigorod%C3%B3'],
      ['Chigorodó Facts for Kids', 'https://kids.kiddle.co/Chigorod%C3%B3'],
      ['Chigorodó (Town/city) • Mapy.com', 'https://mapy.com/en/?source=osm&id=13197207'],
    ]],
    [MOTAVITA, [
      ['Motavita - Wikipedia', 'https://en.wikipedia.org/wiki/Motavita'],
      ['Motavita - Wikidata', 'https://www.wikidata.org/wiki/Q1577790'],
      ['Motavita - Reference.org', 'https://reference.org/facts/Motavita/AAk3ge9b'],
    ]],
  ] as Array<[string, Array<[string, string]>]>)('keeps the pages named after the town: %s', (q, rows) => {
    expect(isOffQuerySet(q, top3(rows))).toBe(false);
  });

  it.each([
    ['What is the name of the tennis player who faced a disciplinary probe and was fined for walking off the court during the ATP 500 event at Acapulco, Mexico in March 2021?', [
      ['What Does My Name Mean? The Meaning Of Names', 'https://www.names.org/'],
      ['Baby Names and Meanings - BabyNames.com', 'https://babynames.com/'],
      ['Name - Wikipedia', 'https://en.m.wikipedia.org/wiki/Name'],
    ]],
    ['What was the 2014 Word of the Year according to the American Dialect Society?', [
      ['2014 - Simple English Wikipedia, the free encyclopedia', 'https://simple.wikipedia.org/wiki/2014'],
      ['2014 - Wikipedia', 'https://en.wikipedia.org/wiki/2014'],
      ['2014 in the United States - Wikipedia', 'https://en.wikipedia.org/wiki/2014_in_the_United_States'],
    ]],
    ['What is the initial name of the political party that Emmanuel Macron founded?', [
      ['INITIAL | English meaning - Cambridge Dictionary', 'https://dictionary.cambridge.org/dictionary/english/initial'],
      ['INITIAL | definition in the Cambridge English Dictionary', 'https://dictionary.cambridge.org/us/dictionary/english/initial'],
      ['Initial - Wikipedia', 'https://en.wikipedia.org/wiki/Initial'],
    ]],
    ['java 17 vs 21 virtual threads', [
      ['Download Java', 'https://www.java.com/en/download/'],
      ['Java | Oracle', 'https://www.java.com/'],
      ['Java Documentation - Get Started - Oracle Help Center', 'https://docs.oracle.com/en/java/'],
    ]],
    ['java 17 vs 21 virtual threads', [
      ['Download Java', 'https://www.java.com/en/download/'],
      ['Java | Oracle', 'https://www.java.com/'],
      ['Download Java', 'https://www.java.com/en/download/windows_manual.jsp'],
    ]],
  ] as Array<[string, Array<[string, string]>]>)('still refuses a one-word decoy set: %s', (q, rows) => {
    expect(isOffQuerySet(q, top3(rows))).toBe(true);
  });

  // From the 0.3.5 CI traces (run 46784159699): pages for a first name.
  it.each([
    ['What was James Zwerg\'s father\'s profession?', [
      ['James (band) - Wikipedia', 'https://en.wikipedia.org/wiki/James_(band)'],
      ['James (given name) - Wikipedia', 'https://en.wikipedia.org/wiki/James_(given_name)'],
      ['James 1 NIV - James, a servant of God and of the Lord - Bible Gateway', 'https://www.biblegateway.com/passage/?search=James%201&version=NIV'],
    ]],
    ['Who was Carlos Menem\'s first Minister of Social Assistance and Public Health?', [
      ['Carlos (given name) - Wikipedia', 'https://en.wikipedia.org/wiki/Carlos_(given_name)'],
      ['Carlos - Wikipedia', 'https://en.wikipedia.org/wiki/Carlos'],
      ['Carlos - Wikipedia, la enciclopedia libre', 'https://es.wikipedia.org/wiki/Carlos'],
    ]],
  ] as Array<[string, Array<[string, string]>]>)('needs every word of the subject\'s name: %s', (q, rows) => {
    expect(isOffQuerySet(q, top3(rows))).toBe(true);
  });

  it('gives no credit when the query holds a one-digit number', () => {
    const mark = top3([
      ['Mark - Wikipedia', 'https://en.m.wikipedia.org/wiki/Mark'],
      ['Gospel of Mark - Wikipedia', 'https://en.m.wikipedia.org/wiki/Gospel_of_Mark'],
      ['Mark 1 NIV - John the Baptist Prepares the Way - The - Bible ...', 'https://www.biblegateway.com/passage/?search=mark%201&version=NIV'],
    ]);
    expect(isOffQuerySet('Who is Mark\'s pregnant sister in Season 1 of Severance?', mark)).toBe(true);
  });

  it('credits the first name the question gives, not a place named after it', () => {
    const country = top3([
      ['Colombia - Wikipedia', 'https://en.wikipedia.org/wiki/Colombia'],
      ['Colombia Travel Guide', 'https://travel.test/colombia'],
      ['Colombia | Britannica', 'https://www.britannica.com/place/Colombia'],
    ]);
    expect(isOffQuerySet(CHIGORODO, country)).toBe(true);
  });

  it('gives no credit when the query holds a number; without one, a page named after the subject is credited', () => {
    // A page that shows the name and the number already holds two terms.
    expect(isOffQuerySet('What changed between Java 17 and Java 21 for virtual threads?', DOWNLOAD_JAVA)).toBe(true);
    expect(isOffQuerySet('What changed between Java and Kotlin for virtual threads?', DOWNLOAD_JAVA)).toBe(false);
  });

  it('reads a capitalised word after an error code as message text, not a name', () => {
    expect(isOffQuerySet('"java.lang.OutOfMemoryError: Java heap space" gradle', DOWNLOAD_JAVA)).toBe(true);
  });

  it('gives no credit to the first word of the query', () => {
    expect(isOffQuerySet('Java virtual threads pinning carrier', DOWNLOAD_JAVA)).toBe(true);
  });

  it('gives no credit when every content word is capitalised', () => {
    const municipality = top3([
      ['Municipality - Wikipedia', 'https://en.wikipedia.org/wiki/Municipality'],
      ['MUNICIPALITY | English meaning - Cambridge Dictionary', 'https://dictionary.cambridge.org/dictionary/english/municipality'],
      ['Municipality Definition & Meaning - Merriam-Webster', 'https://www.merriam-webster.com/dictionary/municipality'],
    ]);
    expect(isOffQuerySet('What Year Was the Municipality of Chigorodó Founded', municipality)).toBe(true);
    // The same words in sentence case make "Municipality" read as a name.
    expect(isOffQuerySet('What year was the Municipality of Chigorodó founded', municipality)).toBe(false);
  });
});

describe('queryTokens', () => {
  it('drops stopwords and single letters but keeps code identifiers split on punctuation', () => {
    expect(queryTokens('the C std::vector')).toEqual(['std', 'vector']);
  });
  it('emits bigrams for unspaced scripts and a single char as itself', () => {
    expect(queryTokens('東京天')).toEqual(['東京', '京天']);
    expect(queryTokens('猫')).toEqual(['猫']);
  });
});

describe('ranked results', () => {
  it('accepts the fused top three because different caller variants explain two pages', () => {
    const pages = ['Puma habitat', 'Brioche', 'Cougar diet', 'Focaccia', 'Sourdough'].map((title, i) =>
      r(title, '', `https://example.test/${i}`),
    );
    expect(isOffQuerySet('cougar', pages)).toBe(true);
    expect(isOffQuerySet('puma', pages)).toBe(true);
    expect(isOffQuerySet(['cougar', 'puma'], pages)).toBe(false);
  });
});

describe('ownSnippets (#947)', () => {
  it.each([
    'https://forum.test/search?page=2',
    'https://docs.test/search.html',
    'https://shop.test/results/42',
    'https://blog.test/tag/frontend',
    'https://blog.test/tags/javascript/',
    'https://site.test/?s=frontend',
    'https://site.test/find?q=anything',
    'https://site.test/list?query=x&page=3',
  ])('blanks an echo on %s because a search or tag page wraps the query in its own wording', url => {
    const [page] = ownSnippets([r('Listing', 'Results 1-10 of 200 for vue › Page 2', url)], ['vue']);
    expect(page).toMatchObject({ title: 'Listing', url, snippet: '' });
  });

  it('keeps content on a search or tag page because the page says something beyond the query', () => {
    const page = r('URL: search property', 'The search property of the URL interface is a query string.',
      'https://developer.mozilla.org/en-US/docs/Web/API/URL/search');
    expect(ownSnippets([page], ['url query string javascript'])).toEqual([page]);
  });

  it.each([
    'https://docs.test/research/methods',
    'https://docs.test/elasticsearch/searching-tips',
    'https://docs.test/search-engine-optimization',
    'https://docs.test/api?sq=1&qs=2',
    'not a url',
  ])('keeps a lone echo on %s because nothing marks it as a results page', url => {
    const page = r('Article', 'Search results for rust', url);
    expect(ownSnippets([page], ['rust'])).toEqual([page]);
  });

  it('blanks an echo another top page repeats, ignoring case, spacing and punctuation', () => {
    const pages = [
      r('A', 'Search results for: Rust', 'https://a.test/1'),
      r('B', 'search  results for "rust"', 'https://b.test/2'),
      r('C', 'Rust: ownership prevents data races.', 'https://c.test/3'),
    ];
    expect(ownSnippets(pages, ['rust']).map(p => p.snippet)).toEqual(['', '', 'Rust: ownership prevents data races.']);
  });

  it('keeps a repeated snippet with content of its own because mirrors and wire copies are answers', () => {
    const lead = 'The cougar, also called the mountain lion, is a large cat native to the Americas.';
    const pages = [r('Cougar', lead, 'https://en.wikipedia.test/Cougar'), r('Cougar', lead, 'https://wikiwand.test/Cougar')];
    expect(ownSnippets(pages, ['mountain lion'])).toEqual(pages);
  });

  it('only compares the top three pages because those are the pages the ranked check reads', () => {
    const pages = ['a', 'b', 'c', 'd'].map(k => r(k, k === 'a' || k === 'd' ? 'Search results for rust' : `${k} text`, `https://${k}.test/`));
    expect(ownSnippets(pages, ['rust'])[0].snippet).toBe('Search results for rust');
  });

  it('treats generated-query words as part of the echo because the rewrite was dispatched too', () => {
    const pages = [1, 2].map(i => r('Fishing', 'Search results for usestate React hook', `https://f${i}.test/`));
    expect(ownSnippets(pages, ['useState']).map(p => p.snippet)).toEqual(pages.map(p => p.snippet));
    expect(ownSnippets(pages, ['useState', 'usestate React hook']).map(p => p.snippet)).toEqual(['', '']);
  });

  it('keeps one page seen twice under the same URL because it is still that page\'s text', () => {
    const page = r('A', 'Search results for rust', 'https://a.test/1');
    expect(ownSnippets([page, { ...page }], ['rust'])[0].snippet).toBe('Search results for rust');
  });

  it('judges scripts on the shown pages because a blanked echo must not change which query words count', () => {
    const query = 'rust cargo ржавчина груз';
    const shown = ['Rust intro', 'Rust book', 'Bread'].map((t, i) => r(t, 'ржавчина груз', `https://s${i}.test/`));
    const blanked = shown.map(p => ({ ...p, snippet: '' }));
    // Cyrillic is on the page, so all four words count and one title word is not enough.
    expect(isOffQuerySet(query, blanked, shown)).toBe(true);
    expect(isOffQuerySet(query, blanked)).toBe(false);
  });
});

describe('guardOffQuery', () => {
  const outcome = (engine: string, results: RawSearchResult[]): EngineOutcome => ({
    engine,
    ok: true,
    results,
    latencyMs: 5,
  });

  it('drops only the off-query set and records the engine as failed with the reason', () => {
    const good = [1, 2, 3].map((i) => r('Rust book', 'x', `https://r.test/${i}`));
    const out = guardOffQuery('rust', [outcome('a', good), outcome('b', JUNK)]);
    expect(out[0].ok).toBe(true);
    expect(out[0].results).toHaveLength(3);
    expect(out[1]).toMatchObject({ engine: 'b', ok: false, results: [], offQuery: true });
    expect(out[1].error).toMatch(/^off_query/);
  });

  it('surfaces the drop as an engine warning coded off_query', () => {
    const out = guardOffQuery('rust', [outcome('b', JUNK)]);
    const warnings = buildEngineWarnings(
      out.map((o) => ({
        name: o.engine,
        latency_ms: o.latencyMs,
        result_count: o.results.length,
        outcome: o.ok ? 'ok' : 'error',
        dedup_kept: 0,
        error: o.error,
      })),
    );
    expect(warnings).toEqual([expect.objectContaining({ engine: 'b', code: 'off_query' })]);
  });

  it('leaves failed and empty outcomes alone', () => {
    const failed: EngineOutcome = { engine: 'x', ok: false, results: [], error: 'boom', latencyMs: 1 };
    const out = guardOffQuery('rust', [failed, outcome('y', [])]);
    expect(out[0]).toBe(failed);
    expect(out[1].offQuery).toBeUndefined();
  });
});
