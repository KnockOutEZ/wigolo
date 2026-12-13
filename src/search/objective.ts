import type { SearchOutput, SearchResultItem, StageResult } from '../types.js';
import { lexicalAlignment } from './core/lexical-alignment.js';

export function hasObjective(objective: unknown): objective is string {
  return typeof objective === 'string' && objective.trim() !== '';
}

// Ties retain the query ranking.
export function objectiveOrder<T extends SearchResultItem>(items: T[], objective: string): T[] {
  return items
    .map(item => ({ item, alignment: lexicalAlignment(objective, item.title, item.snippet) }))
    .sort((a, b) => b.alignment - a.alignment)
    .map(({ item }) => item);
}

// Only the final response may change order.
export function orderByObjective(
  result: StageResult<SearchOutput>,
  objective?: string,
): StageResult<SearchOutput> {
  if (!result.ok || result.data.results.length < 2 || !hasObjective(objective)) {
    return result;
  }
  return { ...result, data: { ...result.data, results: objectiveOrder(result.data.results, objective) } };
}
