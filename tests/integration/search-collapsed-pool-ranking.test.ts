import * as floor from '../../src/search/core/score-floor.js';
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

const fold = await import('../../src/search/core/rerank-fold.js');
const { CoreSearchProvider } = await import('../../src/search/core/core-provider.js');
const { _resetBreakersForTest } = await import('../../src/search/core/engine-base.js');

import { ads, controls, questions, synthetic, targets, type Row } from '../fixtures/search/single-engine-pools.js';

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

describe.each([undefined, 'fast'] as const)('collapsed pool with search_depth %s', (search_depth) => {
  it.each([
    { title: 'Jaguar', snippet: 'Panthera onca is a spotted feline', objective: 'Find facts about the big cat.', keep: true },
    { title: 'Sloth', snippet: 'Rainforest habitat and diet', objective: 'Find rainforest habitat and diet.', keep: false },
  ])('uses query overlap alone to decide whether $title survives the floor', async ({ title, snippet, objective, keep }) => {
    const url = 'https://example.com/item';
    verticalState.general = collapsedPool([[url, title, snippet]]);
    const out = await new CoreSearchProvider().search({
      query: 'jaguar', objective, search_depth, force_refresh: true,
    }, ctx);
    if (!out.ok) throw new Error(out.error_reason);
    expect(out.data.engine_pool?.degraded).toBe(true);
    expect(out.data.results.map(r => r.url)).toEqual(keep ? [url] : []);
    expect(out.data.engine_pool?.reasons?.includes('no_lexical_match')).toBe(!keep);
  });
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
  ])('retains alternatives because balanced scoring normalizes the collapsed pool for %s', async (query, rows) => {
    const data = await search(query, rows);
    expect(data.results.map(r => r.url).sort()).toEqual(rows.map(([url]) => url).sort());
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
    expect(urls[0]).toBe(REBASE_ONTO[0][0]);
    expect(urls.sort()).toEqual(REBASE_ONTO.map(([url]) => url).sort());
  });

  it('rejects the java 17 vs 21 junk set before ranking', async () => {
    const data = await search('java 17 vs 21 virtual threads', JAVA_17_21_JUNK);
    expect(data.results).toEqual([]);
    expect(data.engine_pool?.reasons).toContain('off_query');
  });

  it('drops the weaker page because error-token damping follows normalization', async () => {
    const fix: Row = ['https://stackoverflow.com/questions/65384754/error-err-module-not-found-cannot-find-module', 'Error [ERR_MODULE_NOT_FOUND]: Cannot find module', 'Node throws ERR_MODULE_NOT_FOUND when an ES module import names a package or file it cannot resolve.'];
    const miss: Row = ['https://www.npmjs.com/package/node-import', 'node-import package', 'Import a node package from any folder.'];
    const data = await search('ERR_MODULE_NOT_FOUND node import package', [miss, fix]);
    const urls = data.results.map((r) => r.url);
    expect(urls).toEqual([fix[0]]);
  });

  it('keeps main’s ordering when the error occurs in a snippet and a second page URL', async () => {
    const fix: Row = ['https://nodejs.org/api/esm.html', 'Node import package resolution', 'Fix ERR_MODULE_NOT_FOUND'];
    const miss: Row = ['https://shop.example/ERR_MODULE_NOT_FOUND', 'Node import package', ''];
    const data = await search('ERR_MODULE_NOT_FOUND node import package', [miss, fix]);
    expect(data.results.map(r => r.url)).toEqual([fix[0], miss[0]]);
  });

  it('rescues the best page when error-token damping pushes both below the floor', async () => {
    const pages: Row[] = [
      ['https://nodejs.org/api/esm.html', 'Modules: ECMAScript modules | Node.js', 'How node resolves an import of a package in an ES module.'],
      ['https://www.npmjs.com/package/node-import', 'node-import package', 'Import a node package from any folder.'],
    ];
    const data = await search('ERR_MODULE_NOT_FOUND node import package', pages);
    expect(data.results.map(r => r.url)).toEqual([pages[0][0]]);
  });
});

describe.each(['none', 'onnx'] as const)('direct pool with reranker %s unavailable or disabled', (mode) => {
  it.each(controls)('preserves neutral fold ordering because ads and identifiers can mimic $query at limit $limit (#$#)',
    async ({ query, rows, limit, expected }) => {
      reranker = mode;
      const data = await search(query, rows, limit);
      expect(data.results.map(r => r.url)).toEqual(expected.map(i => rows[i][0]));
      expect(data.engine_pool?.reasons).toEqual(expected.length ? ['pool_collapsed'] : ['pool_collapsed', 'no_lexical_match']);
    });
});

async function searchWithNeutralProvider(query: string, rows: Row[], limit?: number) {
  const original = fold.foldRerankIntoOrdering;
  const spy = vi.spyOn(fold, 'foldRerankIntoOrdering').mockImplementation((results, opts) =>
    original(results, {
      ...opts,
      rerank: async (_, candidates) => new Map(candidates.map(({ id }) => [id, 0])),
    }),
  );
  try {
    const data = await search(query, rows, limit);
    expect(spy).toHaveBeenCalledOnce();
    return data;
  } finally {
    spy.mockRestore();
  }
}

it.each(questions)('%s keeps the neutral fold result set because raw scores can hide answers', async (id, query, rows) => {
  const data = await search(query, rows);
  const reference = await searchWithNeutralProvider(query, rows);
  expect(data.results).toHaveLength(rows.length);
  expect(data.results.map(r => [r.url, r.relevance_score])).toEqual(
    reference.results.map(r => [r.url, r.relevance_score]),
  );
  if (id === 'q040') {
    expect(data.results).toContainEqual(expect.objectContaining({ url: rows[1][0], snippet: '48 cards' }));
  }
  expect(getRerankProvider).not.toHaveBeenCalled();
});

it('reports normalized scores without claiming model evidence on weak matches', async () => {
  const rows: Row[] = [
    ['https://one.example/history', 'Valery Panov', 'Ballet director'],
    ['https://two.example/dance', 'Valery Panov', 'Ballet dancer'],
    ['https://shop.example/valery-panov-ballet', 'Ballet shoes', 'Buy online'],
    ['https://shop.example/valery-panov', 'Winter sale', 'Save today'],
  ];
  const data = await search('When did Valery Panov direct the ballet', rows);
  expect(data.results.map(r => r.url).sort()).toEqual(rows.map(([url]) => url).sort());
  for (const row of data.results) {
    expect(row.evidence_score?.final).toBe(row.relevance_score);
    expect(row.evidence_score?.components.cross_encoder).toBeUndefined();
  }
});

it('matches neutral admissions before the limit so truncation cannot hide ads or decoys', async () => {
  const spy = vi.spyOn(floor, 'applyScoreFloor');
  const actual = [0, 0, 0];
  const reference = [0, 0, 0];

  async function measure(query: string, rows: Row[], column: 0 | 1 | 2, targets: Row[], limit = rows.length) {
    const urls = new Set(targets.map(([url]) => url));
    async function admitted(run: typeof search) {
      spy.mockClear();
      await run(query, rows, limit);
      expect(spy).toHaveBeenCalledOnce();
      expect(spy.mock.calls[0][0].filter(r => urls.has(r.url))).toHaveLength(urls.size);
      const { kept } = spy.mock.results[0].value as { kept: RawSearchResult[] };
      return kept.map(r => r.url).filter(url => urls.has(url));
    }
    const kept = await admitted(search);
    const baseline = await admitted(searchWithNeutralProvider);
    expect(kept).toEqual(baseline);
    actual[column] += kept.length;
    reference[column] += baseline.length;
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
    expect(reference).toEqual([14, 210, 32]);
    expect(actual).toEqual(reference);
    expect(getRerankProvider).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});
