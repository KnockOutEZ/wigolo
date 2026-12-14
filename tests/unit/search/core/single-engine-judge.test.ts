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
  dropRejectedPages, rerankerReady, judgeableQuery, looksEnglish, removalCandidate, listingIntent, REJECT_LOGIT, _resetSingleEngineJudgeForTest,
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

  it('does not call the model when no page in the window has a retail URL, since nothing could be removed', async () => {
    const rerank = vi.fn();
    const pages = [page('Answer', 0, 'a.example', '/guide'), page('Thread', 1, 'www.reddit.com', '/r/x/comments/1/')];
    expect(await dropRejectedPages(pages, 'q', { rerank })).toEqual(pages);
    expect(rerank).not.toHaveBeenCalled();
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

describe('removalCandidate', () => {
  const at = (url: string, title = 'Page', snippet = '') => removalCandidate({ url, title, snippet });

  it('accepts retail URLs, shop hosts, shop paths and selling calls to action', () => {
    for (const url of [
      'https://www.amazon.com/dp/B0ABC', 'https://www.amazon.com/Some-Headphones/dp/B0ABC', 'https://www.amazon.com/gp/product/B0ABC',
      'https://www.amazon.com/s?k=mechanical+keyboard', 'https://www.ebay.com/itm/123', 'https://www.ebay.com/sch/i.html?_nkw=fan',
      'https://brand.example/products/quiet-fan', 'https://www.target.example/p/12345', 'https://brand.example/cart',
      'https://brand.example/checkout/step-1', 'https://brand.example/store/item/fan',
      'https://shop.example/politician', 'https://deals.example/x', 'https://my-store.example/x', 'https://mall.example/x',
      'https://store3.example/offers', 'https://hotels.example/boyaca', 'https://jobs.example/x', 'https://tours.example/x',
      'https://www.booking.com/hotel/x', 'https://brand.example/sale', 'https://brand.example/promo/summer', 'https://brand.example/coupons',
    ]) expect(at(url), url).toBe(true);
    for (const snippet of ['Add to cart', 'Buy now', 'Free shipping on orders', 'In stock', '20% off today', 'From $19.99', 'Order now']) {
      expect(at('https://brand.example/fans', 'Quiet fan', snippet), snippet).toBe(true);
    }
  });

  it('keeps publisher articles under deals and store paths unless there is other retail evidence', () => {
    expect(at('https://www.cnet.com/deals/how-to-choose-headphones')).toBe(false);
    expect(at('https://www.cnet.com/deals/headphones', 'Headphones', 'Buy now')).toBe(true);
    expect(at('https://www.engadget.com/store/best-headphones-2026')).toBe(false);
    expect(at('https://brand.example/store/12345')).toBe(true);
    expect(at('https://www.engadget.com/store/product/headphones')).toBe(true);
  });

  it('does not take a price, a bare "buy" or "sale", or a listing as commercial evidence', () => {
    expect(at('https://www.pcgamer.com/x', 'Is the $1,599 card worth it?', 'We break down performance per dollar.')).toBe(false);
    expect(at('https://a.example/x', 'Should I buy it or wait?', 'Prices keep dropping.')).toBe(false);
    expect(at('https://a.example/x', 'Refund denied', 'Bought it on sale and it crashes.')).toBe(false);
    for (const url of [
      'https://weworkremotely.com/remote-jobs/acme-senior-backend-engineer', 'https://www.linkedin.com/jobs/view/123',
      'https://www.redfin.com/city/30818/TX/Austin', 'https://www.zillow.com/brooklyn-new-york-ny/rentals/2-_beds/',
      'https://home.example/services', 'https://www.example/hotels/boyaca', 'https://travel.usnews.com/Kyoto_Japan/',
      'https://travel.state.gov/x', 'https://travel.gc.ca/x', 'https://careers.example/x', 'https://en.wikipedia.org/wiki/Year',
      'not a url',
    ]) expect(at(url), url).toBe(false);
  });

  it('never makes a discussion or editorial page a candidate, whatever commercial words it carries', () => {
    for (const url of [
      'https://www.reddit.com/r/deals/', 'https://www.reddit.com/r/SteamDeck/comments/i/', 'https://forums.example/threads/fan.123/',
      'https://shop.example/thread/9', 'https://shop.example/t/fan-noise', 'https://store.example/topic/1',
      'https://shop.example/forum/x', 'https://store.example/community/x', 'https://store.example/discussions/1',
      'https://superuser.com/questions/1/x', 'https://shop.example/answers/1', 'https://github.com/org/shop/issues/9',
      'https://github.com/org/shop/pull/9', 'https://store.example/blog/sale', 'https://store.example/news/x',
      'https://store.example/articles/x', 'https://store.example/reviews/fan', 'https://store.example/wiki/x',
      'https://store.example/docs/cart', 'https://support.store.example/x', 'https://help.shop.example/x',
      'https://www.quora.com/x', 'https://cooking.stackexchange.com/q/1', 'https://stackoverflow.com/q/1',
      'https://www.hotels.com/go/usa/hotel-chelsea-story', 'https://www.jobs.ac.uk/careers-advice/applications/1/x',
      'https://tours.example/Things_To_Do/', 'https://store.example/things-to-do/x', 'https://hotels.example/advice/x',
      'https://hotels.example/guide/x', 'https://tours.example/guides/x', 'https://tours.example/travel-guide/x',
      'https://hotels.example/stories/x', 'https://jobs.example/magazine/x',
    ]) expect(at(url, 'Deal', 'Add to cart. Free shipping.'), url).toBe(false);
  });
});

describe('listingIntent', () => {
  it('turns the check off for queries that ask for listings or offers, whose answers are listing pages', () => {
    for (const q of [
      'remote rust developer jobs', 'houses in austin under 400k', '2 bedroom apartment brooklyn', 'cheap flights europe tips',
      'apartments for rent in austin', 'real estate in lisbon', 'concert tickets berlin', 'cloud storage deals',
      'where to buy a steam deck', 'rtx 4090 best price', 'hotels near the louvre', 'nike coupons',
    ]) {
      expect(listingIntent(q), q).toBe(true);
      expect(judgeableQuery([q]), q).toBe(false);
    }
  });

  it('keeps the check for questions that only share a generic word', () => {
    for (const q of [
      'How does Cloud Storage work for encrypted backups?', 'In which year was the municipality of Motavita, Boyacá, Colombia, founded?',
      'is the steam deck oled worth it', 'how do I get a refund on steam', 'job control in bash',
    ]) expect(listingIntent(q), q).toBe(q === 'job control in bash');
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
