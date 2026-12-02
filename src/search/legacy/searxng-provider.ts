import type { SearchProvider, SearchContext } from '../../providers/search-provider.js';
import type { SearchInput, SearchOutput, StageResult } from '../../types.js';
import { noteIncludeContentDeprecated, readRefusal } from '../page-read.js';
import { runSearxngSearch } from './searxng-orchestrator.js';

export class LegacySearxngProvider implements SearchProvider {
  readonly name = 'searxng' as const;

  async search(input: SearchInput, ctx: SearchContext): Promise<StageResult<SearchOutput>> {
    const refusal = readRefusal(input);
    if (refusal) return { ok: false, error: 'invalid_input', error_reason: refusal, stage: 'search' };
    const result = await runSearxngSearch(input, ctx);
    if (result.ok) noteIncludeContentDeprecated(input, result.data);
    return result;
  }
}
