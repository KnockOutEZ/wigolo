import * as floor from '../../src/search/core/score-floor.js';
import { matchesCaller, queryTokens, MIN_SET_SIZE } from '../../src/search/core/off-query.js';
import benchmark from '../../benchmarks/referee/sets/search-qa/questions.json';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchEngine, RawSearchResult } from '../../src/types.js';
import type { EngineEntry } from '../../src/search/core/engine-base.js';

const verticalState: { general: EngineEntry[] } = { general: [] };
vi.mock('../../src/search/core/verticals/general.js', () => ({
  getGeneralEngines: () => verticalState.general,
  _resetGeneralEnginesForTest: () => { verticalState.general = []; },
}));

let reranker: 'none' | 'onnx' = 'onnx';
const getRerankProvider = vi.fn(async () => {
  throw new Error('the reranker must not load on a default search');
});
vi.mock('../../src/providers/rerank-provider.js', () => ({ getRerankProvider }));

vi.mock('../../src/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/config.js')>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), reranker }) };
});

const { CoreSearchProvider } = await import('../../src/search/core/core-provider.js');
const { _resetBreakersForTest } = await import('../../src/search/core/engine-base.js');

type Row = [url: string, title: string, snippet: string];

function collapsedPool(rows: Row[]): EngineEntry[] {
  const bing: SearchEngine = {
    name: 'bing',
    search: vi.fn(async (): Promise<RawSearchResult[]> =>
      rows.map(([url, title, snippet]) => ({ url, title, snippet, relevance_score: 1, engine: 'bing' })),
    ),
  };
  const duckduckgo: SearchEngine = {
    name: 'duckduckgo',
    search: vi.fn(async () => { throw new Error('duckduckgo timed out'); }),
  };
  const wikipedia: SearchEngine = { name: 'wikipedia', search: vi.fn(async () => []) };
  return [{ engine: bing }, { engine: duckduckgo }, { engine: wikipedia }];
}

const ctx = { router: undefined as never, samplingServer: undefined as never, engines: [], backendStatus: undefined as never };

async function search(query: string, rows: Row[], limit?: number) {
  verticalState.general = collapsedPool(rows);
  const out = await new CoreSearchProvider().search({ query, max_results: limit, category: 'general', force_refresh: true }, ctx);
  expect(out.ok).toBe(true);
  if (!out.ok) throw new Error('search failed');
  expect(out.data.engine_pool?.degraded).toBe(true);
  return out.data;
}

const COMPLETABLE_FUTURE: Row[] = [
  ['https://codemia.io/knowledge-hub/path/completablefuture_thenapply_vs_thencompose', 'CompletableFuture thenApply vs thenCompose | Codemia', 'thenApply transforms the result of a CompletableFuture using a synchronous function, while thenCompose chains the result into another asynchronous operation that itself returns a CompletableFuture.'],
  ['https://www.geeksforgeeks.org/java/completablefuture-in-java/', 'CompletableFuture in Java - GeeksforGeeks', 'Explanation: thenApply () doubles the original result. thenCombine () adds the results of two independent futures. thenCompose () starts another asynchronous computation using the previous result.'],
  ['https://stackoverflow.com/questions/46060548/completablefuture-thenapplyasync-vs-thencompose-and-their-use-cases', 'java - CompletableFuture | thenApplyAsync vs thenCompose and their use ...', 'Whereas, thenCompose will get the return a reference to a CompletionStage. So under what scenarios, will I use thenCompose over thenApplyAsync?'],
  ['https://stackoverflow.com/questions/43019126/completablefuture-thenapply-vs-thencompose', 'java - CompletableFuture | thenApply vs thenCompose - Stack Overflow', "I can't get my head around the difference between thenApply and thenCompose. So, could someone provide a valid use case?"],
  ['https://javaagentic.com/learn/concurrency-interview/completablefuture-async-patterns', 'Java CompletableFuture: thenApply vs thenCompose, allOf, Timeouts and ...', 'Composing async work without blocking: thenApply versus thenCompose, which thread runs each stage, combining with allOf and anyOf, timeouts, and how exceptions propagate through a chain.'],
];

const REBASE_ONTO: Row[] = [
  ['https://www.geeksforgeeks.org/git/rebasing-of-branches-in-git/', 'Git Rebase - GeeksforGeeks', 'Git rebase is a Git operation that integrates changes by replaying commits from one branch on top of another branch.'],
  ['https://www.geeksforgeeks.org/git/how-to-use-git-rebase/', 'How to Use Git Rebase? - GeeksforGeeks', 'Git rebase can integrate the changes from one branch to another by overcoming the problems that we might have faced while using the git merge command.'],
  ['https://www.slingacademy.com/article/exploring-git-rebase-onto-command-examples/', "Exploring the 'git rebase -onto' command (with examples)", 'Introduction Version control systems are essential for modern software development, providing a way to track changes, collaborate with others.'],
  ['https://git-scm.com/book/en/v2/Git-Branching-Rebasing', 'Git - Rebasing', 'In Git, this is called rebasing. For this example, you would check out the experiment branch, and then rebase it onto the master branch as follows:'],
  ['https://stackoverflow.com/questions/29914052/how-to-git-rebase-a-branch-with-the-onto-command', 'How to git rebase a branch with the onto command?', 'The syntax of git rebase --onto with a range of commits then becomes git rebase --onto <newparent> <oldparent> <until> .'],
];

const JAVA_17_21: Row[] = [
  ['https://versions.dev/modernize/java/java-17-to-java-21', 'Java 17 to Java 21 — migration guide · Versions.dev', 'May 22, 2026 · Both 17 and 21 are post-module-system LTS releases, so the disruptive packaging changes are already absorbed.'],
  ['https://www.geeksforgeeks.org/java/virtual-threads-in-java/', 'Virtual Threads in Java - GeeksforGeeks', 'Nov 15, 2023 · You can create threads with standard Thread properties, such as the thread name, using Thread.Builder.'],
  ['https://medium.com/@saikalyanveera/java-21-virtual-threads-vs-traditional-thread-pools-benchmarks-when-to-use-each-15d81dcfaa4d', 'Java 21 Virtual Threads vs Traditional Thread Pools - Medium', 'Mar 9, 2026 · Virtual threads are one of the most impactful additions to the JVM in years.'],
  ['https://dzone.com/articles/java-concurrency-evolution-virtual-threads-java21', 'Java 21 Virtual Threads vs Cached and Fixed Threads - DZone', 'Aug 26, 2025 · This article reviews the evolution of concurrency from Java 8 through Java 21.'],
  ['https://medium.com/@aniruddhasonawane/java-17-java-21-what-actually-matters-for-real-projects-faa10fdf0ef4', 'Java 17 → Java 21: What Actually Matters for Real Projects', 'Feb 16, 2026 · Upgrading from Java 17 to Java 21? Here’s what truly impacts production systems — virtual threads, pattern matching.'],
];

const JAVA_HEAP_SPACE_JUNK: Row[] = [
  ['https://www.java.com/', 'Java | Oracle', 'Oracle Java is the #1 programming language and development platform. It reduces costs, shortens development timeframes, drives …'],
  ['https://www.java.com/en/download/', 'Download Java', 'This download is for end users who need Java for running applications on desktops or laptops. Java 8 integrates with …'],
  ['https://www.java.com/en/download/windows_manual.jsp', 'Download Java', 'This download is for end users who need Java for running applications on desktops or laptops.'],
  ['https://www.java.com/en/download/help/download_options.html', 'How do I install Java ?', 'The installation of Java (also known as the Java Runtime Environment or JRE) is a simple process on Windows, Mac, Linux or …'],
  ['https://en.wikipedia.org/wiki/Java_(programming_language)', 'Java (programming language) - Wikipedia', 'Although still widely popular, there has been a gradual decline in use of Java in recent years.'],
];

const JAVA_17_21_JUNK: Row[] = [
  ['https://www.java.com/en/download/', 'Download Java', 'Nov 17, 2026 · This download is for end users who need Java for running applications on desktops or laptops. Java 8 integrates with …'],
  ['https://www.java.com/', 'Java | Oracle', 'Oracle Java is the #1 programming language and development platform. It reduces costs, shortens development timeframes, drives …'],
  ['https://www.java.com/en/download/windows_manual.jsp', 'Download Java', 'This download is for end users who need Java for running applications on desktops or laptops. Java 8 integrates with your operating …'],
  ['https://www.java.com/en/download/help/download_options.html', 'How do I install Java ?', 'The installation of Java (also known as the Java Runtime Environment or JRE) is a simple process on Windows, Mac, Linux or …'],
  ['https://www.geeksforgeeks.org/java/java/', 'Java Tutorial - GeeksforGeeks', 'Nov 21, 2026 · Java is a high-level, object-oriented programming language used to develop web, mobile, desktop, and enterprise …'],
];

beforeEach(() => {
  reranker = 'onnx';
  getRerankProvider.mockClear();
  _resetBreakersForTest();
});

describe('default search on a collapsed pool (one engine answering, no model)', () => {
  it('keeps the lone engine rescue when only Python matches the migration query', async () => {
    const url = 'https://devdocs.io/python';
    const data = await search('Python 3 migration guide', [[url, 'Python documentation', 'Python reference']]);
    expect(data.results.map((r) => r.url)).toEqual([url]);
    expect(data.results[0].evidence_score?.components.lexical_alignment).toBeCloseTo(0.3333, 4);
    expect(data.status).toBe('partial');
  });

  it('preserves the ordinary score survivor when the lone engine has no alternative', async () => {
    const data = await search('Python 3 migration guide', [['https://garden.example/', 'Herbs', 'Basil']]);
    expect(data.results.map(r => r.url)).toEqual(['https://garden.example/']);
  });

  it.each([
    ['java CompletableFuture thenCompose vs thenApply', COMPLETABLE_FUTURE],
    ['git rebase --onto example', REBASE_ONTO],
    ['java 17 vs 21 virtual threads', JAVA_17_21],
  ])('keeps only the ordinary score survivor because overlap alone cannot admit more pages for %s', async (query, rows) => {
    const data = await search(query, rows);
    expect(data.results.map(r => r.url)).toEqual([rows[0][0]]);
    expect(data.engine_pool?.reasons ?? []).not.toContain('no_lexical_match');
    expect(getRerankProvider).not.toHaveBeenCalled();
  });

  it('still drops a pool of pages that share only one query word (java-heap-space junk)', async () => {
    const data = await search('"java.lang.OutOfMemoryError: Java heap space" gradle', JAVA_HEAP_SPACE_JUNK);
    expect(data.results).toEqual([]);
    expect(data.engine_pool?.reasons).toContain('off_query');
  });

  it('keeps the leading guide because irrelevant neighbors do not change the score floor', async () => {
    const junk: Row[] = [
      ['https://www.name.com/', 'Name.com domain names', 'Register a domain name today.'],
      ['https://poki.com/', 'Poki free online games', 'Play free online games.'],
    ];
    const rows = [junk[0], ...REBASE_ONTO.slice(0, 2), junk[1], ...REBASE_ONTO.slice(2)];
    const data = await search('git rebase --onto example', rows);
    const urls = data.results.map((r) => r.url);
    expect(urls).not.toContain('https://www.name.com/');
    expect(urls).not.toContain('https://poki.com/');
    expect(urls).toEqual([REBASE_ONTO[0][0]]);
  });

  it('rejects the java 17 vs 21 junk set before ranking', async () => {
    const data = await search('java 17 vs 21 virtual threads', JAVA_17_21_JUNK);
    expect(data.results).toEqual([]);
    expect(data.engine_pool?.reasons).toContain('off_query');
  });

  it('ranks the error match first without excluding related package documentation', async () => {
    const fix: Row = ['https://stackoverflow.com/questions/65384754/error-err-module-not-found-cannot-find-module', 'Error [ERR_MODULE_NOT_FOUND]: Cannot find module', 'Node throws ERR_MODULE_NOT_FOUND when an ES module import names a package or file it cannot resolve.'];
    const miss: Row = ['https://www.npmjs.com/package/node-import', 'node-import package', 'Import a node package from any folder.'];
    const data = await search('ERR_MODULE_NOT_FOUND node import package', [miss, fix]);
    const urls = data.results.map((r) => r.url);
    expect(urls).toEqual([fix[0], miss[0]]);
  });

  it('keeps main’s ordering when the error occurs in a snippet and a second page URL', async () => {
    const fix: Row = ['https://nodejs.org/api/esm.html', 'Node import package resolution', 'Fix ERR_MODULE_NOT_FOUND'];
    const miss: Row = ['https://shop.example/ERR_MODULE_NOT_FOUND', 'Node import package', ''];
    const data = await search('ERR_MODULE_NOT_FOUND node import package', [miss, fix]);
    expect(data.results.map(r => r.url)).toEqual([fix[0], miss[0]]);
  });

  it('MUST-NOT-FIRE: keeps matching pages when no page carries the error code', async () => {
    const pages: Row[] = [
      ['https://nodejs.org/api/esm.html', 'Modules: ECMAScript modules | Node.js', 'How node resolves an import of a package in an ES module.'],
      ['https://www.npmjs.com/package/node-import', 'node-import package', 'Import a node package from any folder.'],
    ];
    const data = await search('ERR_MODULE_NOT_FOUND node import package', pages);
    expect(data.results.map((r) => r.url).sort()).toEqual(pages.map(([url]) => url).sort());
  });
});

const installationQueries = [
  'python package installation guide windows troubleshooting',
  'python package installation windows',
  'python installation guide windows',
  'python package installation guide windows',
  'python package installation windows pip/venv/conda',
  'python installation windows pip/venv/conda',
];
const urlCodes = ['ERR_MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND_EXTRA'];
const identifiers = [
  ['ERR_MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND_EXTRA'],
  ['ERR_MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUNDATION'],
  ['error ENOENT', 'ENOENT_EXTRA'],
  ['error TS2345', 'TS23450'],
  ['error[E0502]', 'E05020'],
];
const paths = [
  ['full path alone', 'rust-borrow-checker-lifetimes', false],
  ['full path alongside relevant pages', 'rust-borrow-checker-lifetimes', true],
  ['partial path', 'rust-borrow', false],
  ['neutral path', 'offers', false],
] as const;

const installationRows: Row[] = [
  ['https://docs.python.org/guide', 'Python package installation guide', 'Windows troubleshooting'],
  ['https://packaging.python.org/tutorial', 'Python package installation', 'Windows guide'],
  ['https://home.example/services', 'Windows installation services for your home', ''],
];
const relevant: Row[] = [
  ['https://docs.example/1', 'Rust borrow checker', 'Lifetimes'],
  ['https://guide.example/2', 'Rust lifetimes', 'Borrow checker'],
];

type Control = { query: string; rows: Row[]; limit: number; decoy: number; expected: number[] };
const controls: Control[] = [
  ...installationQueries.flatMap(query => [3, 4, 5, 6].map(limit => ({
    query, rows: installationRows, limit, decoy: 2, expected: [0, 1],
  }))),
  ...identifiers.map(([code, title]): Control => ({
    query: `${code} package import resolution`, limit: 5, decoy: 1, expected: [1, 0],
    rows: [
      ['https://docs.example/guide', 'Package import resolution', ''],
      ['https://shop.example/deals', title, ''],
    ],
  })),
  ...urlCodes.map((path): Control => ({
    query: 'ERR_MODULE_NOT_FOUND node import package', limit: 5, decoy: 1, expected: [1, 0],
    rows: [
      ['https://nodejs.org/api/esm.html', 'Node import package resolution', ''],
      [`https://shop.example/${path}`, 'Best Buy deals', ''],
    ],
  })),
  ...paths.map(([, path, mixed]): Control => ({
    query: 'rust borrow checker lifetimes', limit: 5, decoy: 0, expected: mixed ? [1, 2] : [],
    rows: [
      [`https://shop.example/${path}/0`, 'Best Buy deals', 'Save on electronics'],
      ...(mixed ? relevant : []),
    ],
  })),
];

describe.each(['none', 'onnx'] as const)('direct pool with reranker %s unavailable or disabled', (mode) => {
  it.each(controls)('preserves ordinary survivors because ads and identifiers can mimic $query at limit $limit (#$#)',
    async ({ query, rows, limit, expected }) => {
      reranker = mode;
      const data = await search(query, rows, limit);
      expect(data.results.map(r => r.url)).toEqual(expected.map(i => rows[i][0]));
      expect(data.engine_pool?.reasons).toEqual(expected.length ? ['pool_collapsed'] : ['pool_collapsed', 'no_lexical_match']);
    });
});

// Reconstructed titles and snippets for the Ubuntu search results from run 49054670806.
const questions: [string, string, Row[]][] = [
  ['q004', 'What was the original name of the village of Berrien Springs, Michigan?', [
    ['https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB', 'Berrien Springs, Michigan', 'History of the village and its original name'],
    ['https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234', 'History of Berrien County, Michigan', 'Berrien Springs'],
    ['https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan', 'Berrien Springs, Michigan', 'A village in Berrien County'],
    ['https://migenweb.org/berrien/history.htm', 'Berrien County history', 'Berrien Springs, Michigan'],
    ['https://grokipedia.com/page/Berrien_Springs,_Michigan', 'Berrien Springs, Michigan', 'History and geography'],
  ]],
  ['q017', 'Which scientist received the Gregori Aminoff Prize in 1981?', [
    ['https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient', 'Gregori Aminoff Prize 1981 recipient', 'Which scientist received the prize?'],
    ['https://www.rockefeller.edu/news/31300-seth-a-darst-honored-with-gregori-aminoff-prize/', 'Seth A. Darst honored with Gregori Aminoff Prize', 'Rockefeller University'],
    ['https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize', 'Gregori Aminoff Prize', 'Prize recipients since 1979'],
    ['https://de.wikipedia.org/wiki/Gregori-Aminoff-Preis', 'Gregori-Aminoff-Preis', 'Gregori Aminoff 1981'],
    ['https://www.eli-beams.eu/news-and-events/prof-janos-hajdu-was-rewarded-with-the-gregori-a', 'Prof Janos Hajdu was rewarded with the Gregori Aminoff Prize', 'News and events'],
  ]],
  ['q040', 'How many cards are in the "Moonology Messages Oracle" card deck created by Yasmin Boland?', [
    ['https://elvitarot.com/blog/moonology-oracle-card-meanings/', 'Moonology Oracle card meanings', 'How many cards are in the Moonology Messages Oracle deck created by Yasmin Boland?'],
    ['https://www.spiritualityinhand.co.uk/product/moonology-messages-oracle-card-deck', 'Moonology Messages Oracle card deck', '48 cards'],
    ['https://elvitarot.com/decks/oracle/moonology-messages-oracle/', 'Moonology Messages Oracle', 'Oracle deck'],
    ['https://rockandrealm.com/products/moonology-messages-oracle', 'Moonology Messages Oracle', 'Yasmin Boland'],
    ['https://www.tarot.nl/en/product/moonology-messages-oracle', 'Moonology Messages Oracle', 'Oracle cards'],
  ]],
  ['q041', 'Between which years was Valery Matveevich Panov the artistic director of the Royal Ballet of Flanders?', [
    ['https://en.wikipedia.org/wiki/Valery_Panov', 'Valery Panov', 'Ballet dancer'],
    ['https://everything.explained.today/Valery_Panov/', 'Valery Panov explained', 'Ballet dancer and choreographer'],
    ['https://www.pressreader.com/uk/the-daily-telegraph/20250708/282381225556779', 'Valery Panov', 'Ballet dancer'],
    ['https://nanna.lib.umanitoba.ca/valery-panov-fonds', 'Valery Panov fonds', 'Valery Matveevich Panov was artistic director of the Royal Ballet of Flanders from 1984 to 1986'],
    ['https://www.imdb.com/name/nm0659716/bio/', 'Valery Panov biography', 'Ballet'],
  ]],
  ['q067', "How much Half Moon Grass does the Royalty class start with in Demon's Souls (2009)?", [
    ['https://demonssouls.wikidot.com/grass-farming', 'Grass farming', "Demon's Souls Half Moon Grass"],
    ['https://demonssouls.wiki.fextralife.com/Half_Moon_Grass', 'Half Moon Grass', "Demon's Souls"],
    ['https://www.demonssouls.com/Grass_Farming', 'Grass Farming', 'Half Moon Grass'],
    ['https://www.demonssouls.com/Half_Moon_Grass', 'Half Moon Grass', 'Consumables'],
    ['https://demonssouls.wikidot.com/half-moon-grass', 'Half Moon Grass', "Royalty class starting item in Demon's Souls (2009)"],
  ]],
  ['q099', "From which university did the chemist Allene Rosalind Jeanes obtain a Master's degree in organic chemistry in 1929?", [
    ['https://cardinal.lib.iastate.edu/repositories/2/resources/314', 'Allene Rosalind Jeanes papers', "Chemist, master's degree in organic chemistry, 1929"],
    ['https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes', 'Allene Jeanes', 'Organic chemist'],
    ['https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html', 'Allene Jeanes papers', 'Iowa State University'],
    ['https://en.wikipedia.org/wiki/Allene_Jeanes', 'Allene Jeanes', 'American chemist'],
    ['https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors', 'Baylor alumna inducted into National Inventors', 'Allene Jeanes'],
  ]],
  ['q070', 'What is the surname of the individual who was awarded the Francis P. Garvan–John M. Olin Medal in 1947?', [
    ['https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal', 'Garvan–Olin Medal', 'Francis P. Garvan'],
    ['https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html', 'Francis P. Garvan–John M. Olin Medal recipients', 'Awarded in 1947'],
    ['https://cen.acs.org/articles/96/i2/Francis-P-Garvan-John-M.html', 'Francis P. Garvan–John M. Olin Medal', '2018'],
    ['https://cen.acs.org/articles/95/i1/Francis-P-Garvan-John-M.html', 'Francis P. Garvan–John M. Olin Medal', '2017'],
    ['https://www.wikidata.org/wiki/Q11203265', 'Garvan–Olin Medal', 'Francis P. Garvan'],
  ]],
  ['q074', 'What advanced reservoir simulation technology did Aramco unveil in 2010?', [
    ['https://www.aramco.com/en/about-us/our-history', 'Our history | Aramco technology', 'Advanced reservoir simulation technology in 2010'],
    ['https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco', 'History of Aramco reservoir simulation', 'Reservoir simulation'],
    ['https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328', 'Aramco reservoir simulation', 'Oil and gas news'],
    ['https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record', 'Saudi Aramco scientists achieve new world record', 'Reservoir simulation'],
    ['https://oilandgasnewsonline.com/Article/33779/GigaPowers_delves_deep_into_reservoirs', 'GigaPowers delves deep into reservoirs', 'Aramco simulation technology'],
  ]],
];

it.each(questions)('%s preserves the ordinary floor because overlap can also match ads', async (id, query, rows) => {
  const data = await search(query, rows);
  expect(data.results).toHaveLength(['q004', 'q017'].includes(id) ? 5 : 1);
  expect(getRerankProvider).not.toHaveBeenCalled();
});

it('keeps only visible matches because the URL can repeat a question without answering it', async () => {
  const rows: Row[] = [
    ['https://one.example/history', 'Valery Panov', 'Ballet director'],
    ['https://two.example/dance', 'Valery Panov', 'Ballet dancer'],
    ['https://shop.example/valery-panov-ballet', 'Ballet shoes', 'Buy online'],
    ['https://shop.example/valery-panov', 'Winter sale', 'Save today'],
  ];
  const data = await search('When did Valery Panov direct the ballet', rows);
  expect(data.results.map(r => r.url)).toEqual([rows[0][0]]);
  for (const row of data.results) {
    expect(row.evidence_score?.final).toBe(row.relevance_score);
    expect(row.evidence_score?.components.cross_encoder).toBeUndefined();
  }
});

// Source indices are fixed before scoring. Some reconstructed snippets omit the answer.
const targets: Record<string, number> = {
  q004: 1, q017: 2, q040: 1, q041: 3, q067: 4, q099: 0, q070: 1, q074: 4,
};

const synthetic: [string, string, string, string][] = [
  ['q010', 'Venecia Antioquia travel guide', 'Colombia municipality directory', 'Venecia, Antioquia, Colombia was founded in 1898'],
  ['q013', 'Severance cast and characters', 'Optics and Design department', 'Burt worked in Optics and Design for 7 years'],
  ['q002', 'Ana Figueroa biography', 'Political activist and government official', 'Ana Figueroa graduated from the University of Chile'],
  ['q061', 'José Figueres Ferrer biography', 'Henrietta Boggs memoirs', 'Henrietta Boggs and José Figueres Ferrer had two children'],
  ['q068', 'Tarazá Antioquia regional guide', 'Colombia municipality directory', 'Tarazá, Antioquia was founded on February 24th, 1953'],
  ['q008', 'Puerto Rico geography', 'Lakes of Puerto Rico', 'Puerto Rico has no natural lakes'],
];

const ads: Row[] = [
  'Royal Ballet shoes sale', 'Half Moon Bay vacation rentals',
  'Organic chemistry laboratory supplies', 'John Francis Plumbing Services',
  'Advanced simulation racing wheels', 'Berrien Springs homes for sale',
  'Prize recipient gift baskets', 'Oracle card deck storage boxes',
  'Artistic director job listings', 'Antioquia Colombia vacation rentals',
  'Optics and Design software deals', 'Government official stationery shop',
  'First wife anniversary gifts', 'Puerto Rico flights', 'Natural lakes cabin rentals',
].map((title, i) => [`https://store${i}.example/offers`, title, '']);

const rules = ['r1', 'r2', 'r3-0.1', 'r3-0.2', 'r3-0.3', 'r4-0.4', 'r4-0.5', 'r4-0.6', 'r5-0.4', 'r5-0.5', 'r5-0.6'];

function admissions(query: string, pool: RawSearchResult[], row: RawSearchResult) {
  const texts = pool.map(r => new Set(queryTokens(`${r.title} ${r.snippet}`)));
  const visible = texts[pool.indexOf(row)];
  const weights = queryTokens(query).map(token => {
    const df = texts.filter(text => text.has(token)).length;
    return { token, weight: Math.log((pool.length + 1) / (df + 1)) + 1 };
  });
  const total = weights.reduce((sum, t) => sum + t.weight, 0);
  const matched = weights.filter(t => visible.has(t.token));
  const coverage = matched.reduce((sum, t) => sum + t.weight, 0) / total;
  const highest = Math.max(...weights.map(t => t.weight));
  const top = Math.max(...pool.map(r => r.relevance_score));
  // Every neutral fold score exceeds the floor on these undated questions.
  const calibrated = /[?？؟]$|^(?:who|what|when|where|why|which|how)\b/iu.test(query.trim()) &&
    pool.length >= MIN_SET_SIZE && top < floor.DEFAULT_SEARCH_SCORE_FLOOR &&
    !!row.evidence_score?.components.lexical_alignment &&
    matchesCaller(query, { title: row.title, snippet: row.snippet, url: '' });
  return rules.filter(rule => {
    const [kind, threshold] = rule.split('-');
    if (kind === 'r1') return false;
    if (kind === 'r2') return calibrated;
    if (kind === 'r3') return row.relevance_score >= Number(threshold) * top;
    return coverage >= Number(threshold) && (kind === 'r4' || matched.some(t => t.weight === highest));
  });
}

it('requires zero new decoys before trading the ordinary floor for more answer sources', async () => {
  const spy = vi.spyOn(floor, 'applyScoreFloor');
  const counts = Object.fromEntries(rules.map(rule => [rule, [0, 0, 0]]));
  // Columns count answer sources, appended ads and historical controls at the floor.
  const existing = [0, 0, 0];
  async function measure(query: string, rows: Row[], column: 0 | 1 | 2, targets: Row[], limit = rows.length) {
    spy.mockClear();
    await search(query, rows, limit);
    const pool = spy.mock.calls[0][0] as RawSearchResult[];
    const { kept, dropped } = spy.mock.results[0].value as { kept: RawSearchResult[]; dropped: RawSearchResult[] };
    const urls = new Set(targets.map(([url]) => url));
    expect(pool.filter(r => urls.has(r.url))).toHaveLength(urls.size);
    existing[column] += kept.filter(r => urls.has(r.url)).length;
    for (const row of dropped) {
      if (!urls.has(row.url)) continue;
      for (const rule of admissions(query, pool, row)) counts[rule][column]++;
    }
  }
  try {
    for (const [id, query, rows] of questions) {
      await measure(query, rows, 0, [rows[targets[id]]]);
      await measure(query, [...rows, ...ads], 1, ads);
    }
    for (const [id, ...titles] of synthetic) {
      const { question } = benchmark.questions.find(q => q.id === id)!;
      const rows: Row[] = titles.map((title, i) => [`https://source${i}.example/`, title, '']);
      await measure(question, rows, 0, [rows[2]]);
      await measure(question, [...rows, ...ads], 1, ads);
    }
    for (const { query, rows, limit, decoy } of controls) await measure(query, rows, 2, [rows[decoy]], limit);
    expect(existing).toEqual([10, 30, 7]);
    expect(counts).toEqual({
      r1: [0, 0, 0],
      r2: [4, 14, 0],
      'r3-0.1': [3, 150, 3],
      'r3-0.2': [3, 135, 3],
      'r3-0.3': [3, 135, 3],
      'r4-0.4': [1, 0, 8],
      'r4-0.5': [0, 0, 0],
      'r4-0.6': [0, 0, 0],
      'r5-0.4': [0, 0, 0],
      'r5-0.5': [0, 0, 0],
      'r5-0.6': [0, 0, 0],
    });
    const eligible = rules.filter(rule => {
      const [answers, commercial, legacy] = counts[rule];
      return commercial + legacy === 0 && answers * 2 >= questions.length + synthetic.length;
    });
    expect(eligible).toEqual([]);
    expect(getRerankProvider).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});
