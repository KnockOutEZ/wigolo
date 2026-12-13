import type { SearchOutput, StageResult } from '../types.js';
import { lexicalAlignment } from './core/lexical-alignment.js';

// Only the final response may change order. Ties retain the query ranking.
export function orderByObjective(
  result: StageResult<SearchOutput>,
  objective?: string,
): StageResult<SearchOutput> {
  if (!result.ok || result.data.results.length < 2 || typeof objective !== 'string' || !objective.trim()) {
    return result;
  }
  const results = result.data.results
    .map(item => ({ item, alignment: lexicalAlignment(objective, item.title, item.snippet) }))
    .sort((a, b) => b.alignment - a.alignment)
    .map(({ item }) => item);
  return { ...result, data: { ...result.data, results } };
}
