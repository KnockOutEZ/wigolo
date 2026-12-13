import { join } from 'node:path';

export const RERANK_MODEL_ID = 'Xenova/ms-marco-MiniLM-L-6-v2';

export function rerankCacheDir(dataDir: string): string {
  return join(dataDir, 'transformers');
}

/** The weights file the local reranker loads; present once warmup has downloaded the model. */
export function rerankModelFile(dataDir: string): string {
  return join(rerankCacheDir(dataDir), ...RERANK_MODEL_ID.split('/'), 'onnx', 'model.onnx');
}
