import { cacheSearchResults } from '../cache/store.js';
import { createLogger } from '../logger.js';
import type { SearchContext } from '../providers/search-provider.js';

const log = createLogger('search');

export function writeSearchResults(ctx: SearchContext, ...args: Parameters<typeof cacheSearchResults>): void {
  const write = () => {
    try {
      cacheSearchResults(...args);
    } catch (err) {
      log.warn('search cache write failed', { error: String(err) });
    }
  };
  if (ctx.pendingSearchWrites) ctx.pendingSearchWrites.push(write);
  else write();
}
