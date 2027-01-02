import type { SearchEngine, SearchEngineOptions, RawSearchResult } from '../../types.js';
import { createLogger } from '../../logger.js';
import { engineHttpError, engineJson } from '../core/engine-base.js';

const log = createLogger('search');

export class NpmRegistryEngine implements SearchEngine {
  name = 'npm-registry';

  async search(query: string, options: SearchEngineOptions = {}): Promise<RawSearchResult[]> {
    const params = new URLSearchParams({ text: query, size: String(options.maxResults ?? 10) });
    log.debug('npm registry search', { query });

    const response = await fetch(`https://registry.npmjs.org/-/v1/search?${params}`, {
      signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw engineHttpError('npm registry', response);

    const data = await engineJson(response);
    if (!data || typeof data !== 'object' || !('objects' in data) || !Array.isArray(data.objects)) return [];

    const results: RawSearchResult[] = [];
    const hits: unknown[] = data.objects;
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (!hit || typeof hit !== 'object' || !('package' in hit)) continue;
      const pkg = hit.package;
      if (!pkg || typeof pkg !== 'object' || !('name' in pkg) || typeof pkg.name !== 'string' || !pkg.name) continue;
      const description = 'description' in pkg && typeof pkg.description === 'string' ? pkg.description : '';
      results.push({
        title: pkg.name,
        url: `https://www.npmjs.com/package/${pkg.name}`,
        snippet: description,
        relevance_score: 1 - i / hits.length,
        engine: this.name,
      });
    }
    return results;
  }
}
