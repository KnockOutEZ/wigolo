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

const { dropRejectedPages, rerankerReady } = await import('../../../../src/search/core/single-engine-judge.js');
const { rerankModelFile } = await import('../../../../src/providers/rerank-cache.js');

const page = (title: string, i = 0): RawSearchResult =>
  ({ title, url: `https://site${i}.example/`, snippet: '', relevance_score: 0.3, engine: 'bing' });

// A fake model that scores each page by its title, so a test states the verdict it relies on.
const judge = (logits: Record<string, number>) => vi.fn(async (_q: string, cands: { id: string; text: string }[]) =>
  new Map(cands.map(c => [c.id, logits[c.text.split('\n')[0]]])));

describe('dropRejectedPages', () => {
  it('removes pages the model rejects because they share only generic words with the question', async () => {
    const pages = [page('Cloud storage deals', 0), page('How backup encryption works', 1), page('2TB plans on sale', 2)];
    const rerank = judge({ 'Cloud storage deals': -8, 'How backup encryption works': 8, '2TB plans on sale': -6 });
    const kept = await dropRejectedPages(pages, ['How does Cloud Storage work for encrypted backups?'], { rerank });
    expect(kept.map(r => r.title)).toEqual(['How backup encryption works']);
  });

  it('keeps every page when the model finds none clearly relevant, so a weak pool is never emptied', async () => {
    const pages = [page('Valery Panov', 0), page('Ballet', 1)];
    const rerank = judge({ 'Valery Panov': 0.4, Ballet: -3 });
    expect(await dropRejectedPages(pages, ['Valery Panov ballet director'], { rerank })).toEqual(pages);
  });

  it('keeps a page the model is unsure about (score at or above zero) beside a clear answer', async () => {
    const pages = [page('Answer', 0), page('Related', 1), page('Ad', 2)];
    const rerank = judge({ Answer: 6, Related: 0, Ad: -0.01 });
    expect((await dropRejectedPages(pages, ['q'], { rerank })).map(r => r.title)).toEqual(['Answer', 'Related']);
  });

  it('keeps the input order and scores of the pages it keeps', async () => {
    const pages = [page('B', 0), page('Ad', 1), page('A', 2)];
    const rerank = judge({ A: 9, B: 1, Ad: -5 });
    expect(await dropRejectedPages(pages, ['q'], { rerank })).toEqual([pages[0], pages[2]]);
  });

  it('judges a page by its best score over all query variants, so one phrasing can vouch for it', async () => {
    const pages = [page('Answer', 0), page('Second', 1)];
    const rerank = vi.fn(async (q: string, cands: { id: string }[]) =>
      new Map(cands.map((c, i) => [c.id, q === 'first' ? [6, -4][i] : [6, 2][i]])));
    expect(await dropRejectedPages(pages, ['first', 'second'], { rerank })).toEqual(pages);
    expect(rerank).toHaveBeenCalledTimes(2);
  });

  it('scores only the ranking window, leaving the floor to the tail it already drops', async () => {
    const pages = Array.from({ length: 25 }, (_, i) => page(i === 0 ? 'Answer' : `Ad ${i}`, i));
    const rerank = vi.fn(async (_q: string, cands: { id: string; text: string }[]) =>
      new Map(cands.map(c => [c.id, c.text.startsWith('Answer') ? 5 : -5])));
    const kept = await dropRejectedPages(pages, ['q'], { rerank, maxResults: 5 });
    expect(rerank.mock.calls[0][1]).toHaveLength(20);
    expect(kept.map(r => r.title)).toEqual(['Answer', ...pages.slice(20).map(r => r.title)]);
  });

  it('returns the pool unchanged when the model fails, so search behaves as it does without one', async () => {
    const pages = [page('Answer', 0), page('Ad', 1)];
    const rerank = vi.fn(async () => { throw new Error('model failed to load'); });
    expect(await dropRejectedPages(pages, ['q'], { rerank })).toEqual(pages);
  });

  it('treats a page the model skipped as unjudged rather than rejected', async () => {
    const pages = [page('Answer', 0), page('Missing', 1)];
    const rerank = vi.fn(async () => new Map([['0', 6]]));
    expect(await dropRejectedPages(pages, ['q'], { rerank })).toEqual(pages);
  });

  it('leaves a single page alone because there is nothing to compare', async () => {
    const rerank = vi.fn();
    const pages = [page('Only', 0)];
    expect(await dropRejectedPages(pages, ['q'], { rerank })).toEqual(pages);
    expect(rerank).not.toHaveBeenCalled();
  });
});

describe('rerankerReady', () => {
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'judge-'));
    reranker = 'onnx';
  });
  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  const install = () => {
    const file = rerankModelFile(dataDir);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'onnx');
  };

  it('is false until the model is on disk, so a search never starts a download', async () => {
    expect(await rerankerReady()).toBe(false);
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
});
