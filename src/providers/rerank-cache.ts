import { join } from 'node:path';

export function rerankCacheDir(dataDir: string): string {
  return join(dataDir, 'transformers');
}
