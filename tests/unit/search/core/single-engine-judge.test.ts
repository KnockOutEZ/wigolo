import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RawSearchResult } from '../../../../src/types.js';

let reranker = 'onnx';
let dataDir = '';
vi.mock('../../../../src/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../src/config.js')>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), reranker, dataDir }) };
});

const {
  dropRejectedPages, rerankerReady, judgeableQuery, looksEnglish, commercialSignal, REJECT_LOGIT, _resetSingleEngineJudgeForTest,
} = await import('../../../../src/search/core/single-engine-judge.js');
const { rerankModelFiles } = await import('../../../../src/providers/rerank-cache.js');

// Pages are product pages unless a test says otherwise: only those can be removed.
const page = (title: string, i = 0, host = `site${i}.example`, path = '/products/1'): RawSearchResult =>
  ({ title, url: `https://${host}${path}`, snippet: '', relevance_score: 0.3, engine: 'bing' });

// A fake model that scores each page by its title, so a test states the verdict it relies on.
const judge = (logits: Record<string, number>) => vi.fn(async (_q: string, cands: { id: string; text: string }[]) =>
  new Map(cands.map(c => [c.id, logits[c.text.split('\n')[0]]])));

beforeEach(() => _resetSingleEngineJudgeForTest());

describe('dropRejectedPages', () => {
  it('removes pages the model rejects because they share only generic words with the question', async () => {
    const pages = [page('Cloud storage deals', 0), page('How backup encryption works', 1), page('2TB plans on sale', 2)];
    const rerank = judge({ 'Cloud storage deals': -8, 'How backup encryption works': 8, '2TB plans on sale': -6 });
    const kept = await dropRejectedPages(pages, 'How does Cloud Storage work for encrypted backups?', { rerank });
    expect(kept.map(r => r.title)).toEqual(['How backup encryption works']);
  });

  it('keeps every page when the model finds none clearly relevant, so a weak pool is never emptied', async () => {
    const pages = [page('Valery Panov', 0), page('Ballet', 1)];
    const rerank = judge({ 'Valery Panov': 0.4, Ballet: -3 });
    expect(await dropRejectedPages(pages, 'Valery Panov ballet director', { rerank })).toEqual(pages);
  });

  it('keeps a mildly negative page, because docs and tutorials with generic snippets score just below zero', async () => {
    const pages = [page('Answer', 0), page('Tutorial', 1), page('Ad', 2)];
    const rerank = judge({ Answer: 6, Tutorial: REJECT_LOGIT, Ad: REJECT_LOGIT - 0.01 });
    expect((await dropRejectedPages(pages, 'q', { rerank })).map(r => r.title)).toEqual(['Answer', 'Tutorial']);
  });

  it('never removes a page whose host is named after a query word: that is the subject’s own site', async () => {
    const pages = [
      page('Timeout answer', 0),
      page('Advanced Usage', 1, 'requests.readthedocs.io'),
      page('Download', 2, 'nodejs.org'),
      page('Releases', 3, 'www.python-releases.org'),
      page('Deals', 4, 'shop.example'),
    ];
    const rerank = judge({ 'Timeout answer': 8, 'Advanced Usage': -9, Download: -9, Releases: -9, Deals: -9 });
    const kept = await dropRejectedPages(pages, 'python requests timeout for node.js', { rerank });
    expect(kept.map(r => r.title)).toEqual(['Timeout answer', 'Advanced Usage', 'Download', 'Releases']);
  });

  it('does not count a stopword or a two-letter word in the host as the subject', async () => {
    const pages = [page('Answer', 0), page('Ad', 1, 'the-go.example')];
    const rerank = judge({ Answer: 8, Ad: -9 });
    expect((await dropRejectedPages(pages, 'how does the go scheduler work', { rerank })).map(r => r.title)).toEqual(['Answer']);
  });

  it('never removes a forum, issue or community page, however low the model scores it, because those paraphrase questions', async () => {
    const pages = [
      page('Answer', 0),
      page('Is it just me?', 1, 'www.reddit.com', '/r/Windows11/comments/x/'),
      page('rewrite-target annotation', 2, 'github.com', '/kubernetes/ingress-nginx/issues/9999'),
      page('XPS 15 fan noise', 3, 'www.dell.com', '/community/fan'),
      page('Deals', 4),
    ];
    const rerank = judge({ Answer: 9, 'Is it just me?': -10.6, 'rewrite-target annotation': -9.9, 'XPS 15 fan noise': -4, Deals: -9 });
    const kept = await dropRejectedPages(pages, 'laptop fan loud after windows update', { rerank });
    expect(kept.map(r => r.title)).toEqual(['Answer', 'Is it just me?', 'rewrite-target annotation', 'XPS 15 fan noise']);
  });

  it('keeps the input order and scores of the pages it keeps', async () => {
    const pages = [page('B', 0), page('Ad', 1), page('A', 2)];
    const rerank = judge({ A: 9, B: 1, Ad: -5 });
    expect(await dropRejectedPages(pages, 'q', { rerank })).toEqual([pages[0], pages[2]]);
  });

  it('scores the pool once, in a single call', async () => {
    const rerank = judge({ Answer: 6, Ad: -6 });
    await dropRejectedPages([page('Answer', 0), page('Ad', 1)], 'q', { rerank });
    expect(rerank).toHaveBeenCalledTimes(1);
  });

  it('scores only the ranking window, leaving the floor to the tail it already drops', async () => {
    const pages = Array.from({ length: 25 }, (_, i) => page(i === 0 ? 'Answer' : `Ad ${i}`, i));
    const rerank = vi.fn(async (_q: string, cands: { id: string; text: string }[]) =>
      new Map(cands.map(c => [c.id, c.text.startsWith('Answer') ? 5 : -5])));
    const kept = await dropRejectedPages(pages, 'q', { rerank, maxResults: 5 });
    expect(rerank.mock.calls[0][1]).toHaveLength(20);
    expect(kept.map(r => r.title)).toEqual(['Answer', ...pages.slice(20).map(r => r.title)]);
  });

  it('returns the pool unchanged when the model fails, so search behaves as it does without one', async () => {
    const pages = [page('Answer', 0), page('Ad', 1)];
    const rerank = vi.fn(async () => { throw new Error('model failed to load'); });
    expect(await dropRejectedPages(pages, 'q', { rerank })).toEqual(pages);
  });

  it('treats a page the model skipped as unjudged rather than rejected', async () => {
    const pages = [page('Answer', 0), page('Missing', 1)];
    const rerank = vi.fn(async () => new Map([['0', 6]]));
    expect(await dropRejectedPages(pages, 'q', { rerank })).toEqual(pages);
  });

  it('leaves a single page alone because there is nothing to compare', async () => {
    const rerank = vi.fn();
    const pages = [page('Only', 0)];
    expect(await dropRejectedPages(pages, 'q', { rerank })).toEqual(pages);
    expect(rerank).not.toHaveBeenCalled();
  });
});

describe('commercialSignal', () => {
  const at = (url: string, title = 'Page', snippet = '') => commercialSignal({ url, title, snippet });

  it('recognises product, cart, search and listing URLs', () => {
    for (const url of [
      'https://www.amazon.com/dp/B0ABC', 'https://www.amazon.com/gp/product/B0ABC', 'https://www.amazon.com/s?k=mechanical+keyboard',
      'https://www.ebay.com/itm/123', 'https://www.ebay.com/sch/i.html?_nkw=fan', 'https://brand.example/products/fan',
      'https://brand.example/p/12345', 'https://brand.example/shop/fans', 'https://brand.example/cart',
      'https://www.etsy.com/listing/1/mug', 'https://www.facebook.com/marketplace/item/1', 'https://store3.example/offers',
      'https://www.zillow.com/homes-for-sale/berrien-springs-mi/', 'https://board.example/jobs/42', 'https://shop.example/x',
    ]) expect(at(url), url).toBe(true);
  });

  it('recognises prices and sales wording in the title or snippet', () => {
    expect(at('https://a.example/x', 'Fan replacement kit', 'Only $19.99')).toBe(true);
    expect(at('https://a.example/x', 'Cloud storage', 'Save 50% off 2TB plans')).toBe(true);
    expect(at('https://a.example/x', 'Laptop fans on sale', '')).toBe(true);
    expect(at('https://a.example/x', 'Cooling pad', 'Free shipping. In stock.')).toBe(true);
  });

  it('does not flag forums, issue trackers, docs, encyclopedias or news', () => {
    for (const [url, title, snippet] of [
      ['https://www.reddit.com/r/Windows11/comments/x/', 'Is it just me?', 'Since the last patch my fans spin up constantly while doing nothing.'],
      ['https://www.dell.com/community/XPS/XPS-15-fan-noise/td-p/1', 'XPS 15 fan noise', 'My XPS 15 is very noisy since Tuesday, the fans never stop. Any ideas?'],
      ['https://forums.tomshardware.com/threads/fan.123/', 'Laptop fan constantly running', 'Solved'],
      ['https://github.com/kubernetes/ingress-nginx/issues/9999', 'rewrite-target annotation', 'Open'],
      ['https://stackoverflow.com/questions/1/x', 'Workshop scheduling in Photoshop', 'Wholesale import of layers'],
      ['https://en.wikipedia.org/wiki/Year', 'Year - Wikipedia', 'A year is the time a planet takes to orbit its star.'],
      ['https://substack.example/p/why-fans-get-loud', 'Why laptop fans get loud', ''],
      ['https://news.example/2024/05/products-recall', 'Product recall announced', ''],
    ]) expect(at(url, title, snippet), url).toBe(false);
  });
});

describe('judgeableQuery', () => {
  it('accepts one English question, including names with lowercase particles', () => {
    for (const q of [
      'python requests timeout', 'Where was Oscar de la Renta born?', 'Johannes Diderik van der Waals biography',
      'In which year was the municipality of Motavita, Boyacá, Colombia, founded?', 'Los Angeles to Las Vegas drive',
    ]) expect(looksEnglish(q), q).toBe(true);
    expect(judgeableQuery(['python requests timeout'])).toBe(true);
  });

  it('skips queries in other languages, because the model only reads English', () => {
    for (const q of [
      'descargar node.js para windows', 'comment installer python sur windows', 'wie installiere ich python unter windows',
      'hoe installeer ik python op windows het snelst', 'python 설치 방법', 'установка python windows',
    ]) expect(judgeableQuery([q]), q).toBe(false);
  });

  it('skips an array of phrasings, so a pool is scored once and never against one sibling alone', () => {
    expect(judgeableQuery(['python requests timeout', 'requests timeout parameter'])).toBe(false);
  });
});

describe('rerankerReady', () => {
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'judge-'));
    reranker = 'onnx';
  });
  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  const install = (files = rerankModelFiles(dataDir)) => {
    for (const file of files) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '{}');
    }
  };

  it('is false until every file the loader reads is on disk, so a search never starts a download', async () => {
    const files = rerankModelFiles(dataDir);
    expect(files.map(f => f.slice(f.indexOf('ms-marco')))).toEqual([
      join('ms-marco-MiniLM-L-6-v2', 'config.json'),
      join('ms-marco-MiniLM-L-6-v2', 'tokenizer.json'),
      join('ms-marco-MiniLM-L-6-v2', 'tokenizer_config.json'),
      join('ms-marco-MiniLM-L-6-v2', 'onnx', 'model.onnx'),
    ]);
    expect(await rerankerReady()).toBe(false);
    for (const missing of files) {
      install(files.filter(f => f !== missing));
      expect(await rerankerReady(), missing).toBe(false);
      rmSync(join(dataDir, 'transformers'), { recursive: true, force: true });
    }
    install();
    expect(await rerankerReady()).toBe(true);
  });

  it('is false for any setting other than the local reranker, so remote calls and disabled setups behave as before', async () => {
    install();
    for (const mode of ['none', 'remote', 'custom']) {
      reranker = mode;
      expect(await rerankerReady()).toBe(false);
    }
  });

  it('stays false for the process after a failed load, so a broken model is not retried on every search', async () => {
    install();
    await dropRejectedPages([page('A', 0), page('B', 1)], 'q', { rerank: vi.fn(async () => { throw new Error('bad model'); }) });
    expect(await rerankerReady()).toBe(false);
    _resetSingleEngineJudgeForTest();
    expect(await rerankerReady()).toBe(true);
  });
});
