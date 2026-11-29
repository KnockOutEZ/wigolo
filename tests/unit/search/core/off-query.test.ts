// Set-level off-query check. Each clause is exercised by a test that fails if
// that clause is deleted; the must-not-fire cases are the main risk (a false
// drop hides correct results from the agent).
import { describe, it, expect } from 'vitest';
import type { RawSearchResult } from '../../../../src/types.js';
import type { EngineOutcome } from '../../../../src/search/core/engine-base.js';
import {
  isOffQuerySet,
  guardOffQuery,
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

  it('flags when only a minority (<20%) of a larger set touches the query', () => {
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

  it('keeps a set whose top hit is the answer even when the fuzzy tail is junk', () => {
    const set = [
      r('Std::vector', '', 'https://en.wikipedia.org/wiki/Std::vector'),
      ...JUNK,
      r('Stamp collecting', 'x', 'https://b.test/2'),
      r('Bread baking', 'x', 'https://c.test/3'),
    ];
    expect(isOffQuerySet('std::vector', set)).toBe(false);
  });

  it.each([
    ['한국어', ['한국의 언어', 'x', 'x']],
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
    ['i18n', ['Internationalization guide', 'Locale formats', 'Translations']],
  ])('keeps an engine-corrected spelling: %s', (q, titles) => {
    expect(isOffQuerySet(q, set3(titles))).toBe(false);
  });

  it.each([1, 2])('keeps a set whose correct hit sits at index %i ahead of a junk tail', (at) => {
    const set = [...JUNK, r('Stamp collecting', 'x', 'https://b.test/2'), r('Bread baking', 'x', 'https://c.test/3')];
    set.splice(at, 0, r('Rust programming language', 'x', 'https://rust.test/'));
    expect(isOffQuerySet('rust', set)).toBe(false);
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

describe('queryTokens', () => {
  it('drops stopwords and single letters but keeps code identifiers split on punctuation', () => {
    expect(queryTokens('the C std::vector')).toEqual(['std', 'vector']);
  });
  it('emits bigrams for unspaced scripts and a single char as itself', () => {
    expect(queryTokens('東京天')).toEqual(['東京', '京天']);
    expect(queryTokens('猫')).toEqual(['猫']);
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
