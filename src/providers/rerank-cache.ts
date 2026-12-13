import { join } from 'node:path';

export const RERANK_MODEL_ID = 'Xenova/ms-marco-MiniLM-L-6-v2';

export function rerankCacheDir(dataDir: string): string {
  return join(dataDir, 'transformers');
}

/** Every file the local reranker reads at load; all present once warmup has downloaded the model. */
export function rerankModelFiles(dataDir: string): string[] {
  const root = join(rerankCacheDir(dataDir), ...RERANK_MODEL_ID.split('/'));
  return ['config.json', 'tokenizer.json', 'tokenizer_config.json', join('onnx', 'model.onnx')].map((f) => join(root, f));
}
