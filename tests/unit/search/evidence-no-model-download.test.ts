import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * WHY: a page read (fetch, crawl, research sources) picks its evidence passage
 * from the page. With the ranking model on disk it scores passages with it;
 * without, loading it would download ~90 MB on the first fetch of a clean
 * install. That read must take the keyword path instead and still return
 * evidence, the way search already does.
 */

const rerank = vi.hoisted(() => vi.fn(async (_q: string, docs: Array<{ id: string }>) => docs.map((d, i) => ({ id: d.id, score: 1 - i / 10 }))));
const getRerankProvider = vi.hoisted(() => vi.fn(async () => ({ modelId: 'test', rerank })));
vi.mock('../../../src/providers/rerank-provider.js', () => ({ getRerankProvider }));

const { resetConfig } = await import('../../../src/config.js');
const { buildEvidenceFromMarkdown } = await import('../../../src/search/evidence.js');
const { rerankModelFiles } = await import('../../../src/providers/rerank-cache.js');

const PAGE = [
  '# Release notes',
  'The installer copies files into the application folder and records the version it wrote.',
  '## Caching',
  'The cache keeps each fetched page for a day and refreshes it when the server reports a newer copy.',
  '## Logging',
  'Logs go to standard error so the protocol stream on standard output stays clean for clients.',
].join('\n\n');

describe('page evidence without the ranking model on disk', () => {
  const env = process.env;
  let dataDir = '';

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'wigolo-evidence-'));
    process.env = { ...env, WIGOLO_DATA_DIR: dataDir, WIGOLO_RERANKER: 'onnx' };
    resetConfig();
    getRerankProvider.mockClear();
  });

  afterEach(() => {
    process.env = env;
    resetConfig();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('never loads the model, and still returns the passage that matches the query', async () => {
    const evidence = await buildEvidenceFromMarkdown('cache refresh newer copy', 'Notes', 'https://example.com/notes', PAGE);

    expect(getRerankProvider).not.toHaveBeenCalled();
    expect(evidence).toHaveLength(1);
    expect(evidence[0].excerpt).toContain('refreshes it when the server reports a newer copy');
  });

  it('uses the model once every file it needs is on disk', async () => {
    for (const file of rerankModelFiles(dataDir)) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '');
    }

    const evidence = await buildEvidenceFromMarkdown('cache refresh newer copy', 'Notes', 'https://example.com/notes', PAGE);

    expect(getRerankProvider).toHaveBeenCalledTimes(1);
    expect(evidence).toHaveLength(1);
  });
});
