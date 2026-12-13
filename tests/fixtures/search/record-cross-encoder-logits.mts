// Records the local cross-encoder's logits for every single-engine fixture row,
// so tests replay real model judgements without loading the model.
// Run after `wigolo warmup`: npx tsx tests/fixtures/search/record-cross-encoder-logits.mts
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TransformersRerankProvider } from '../../../src/search/reranker/transformers-rerank-provider.js';
import { rerankInputText } from '../../../src/search/core/rerank-fold.js';
import { ads, answerPools, controls, decoyPairs, namedSubjectPools, retailPool, reviewProbes, type Row } from './single-engine-pools.js';

const pools = new Map<string, Row[]>();
const add = (query: string, rows: Row[]) => pools.set(query, [...(pools.get(query) ?? []), ...rows]);
for (const { query, rows } of answerPools()) add(query, [...rows, ...ads]);
for (const { query, rows } of controls) add(query, rows);
for (const { query, rows } of namedSubjectPools) add(query, rows);
for (const { query, answer, decoy } of decoyPairs) add(query, [answer, decoy]);
for (const { query, rows } of reviewProbes) add(query, rows);
add(retailPool.query, retailPool.rows);

const provider = new TransformersRerankProvider();
const out: Record<string, Record<string, number>> = {};
for (const [query, rows] of [...pools].sort(([a], [b]) => a.localeCompare(b))) {
  const texts = [...new Set(rows.map(([url, title, snippet]) => rerankInputText(title, snippet, url)))].sort();
  const scored = await provider.rerank(query, texts.map((text, i) => ({ id: String(i), text })));
  out[query] = Object.fromEntries(scored.map(({ id, score }) => [texts[Number(id)], Math.round(score * 1000) / 1000])
    .sort(([a], [b]) => String(a).localeCompare(String(b))));
}
await provider.dispose();
writeFileSync(fileURLToPath(new URL('./cross-encoder-logits.json', import.meta.url)), JSON.stringify(out, null, 1) + '\n');
