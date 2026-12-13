import { pageReadPlan } from './page-read.js';
import { finalResults } from './bing-script.js';
import type { SearchInput, SearchOutput, SearchResultItem, StageResult } from '../types.js';
import { lexicalAlignment } from './core/lexical-alignment.js';

// Sort a copy so reads leave the keyword ranking intact for cache and fusion.
function objectiveOrder(items: SearchResultItem[], objective?: string): SearchResultItem[] {
  if (items.length < 2 || typeof objective !== 'string' || !objective.trim()) return items;
  return items
    .map(item => ({ item, alignment: lexicalAlignment(objective, item.title, item.snippet) }))
    .sort((a, b) => b.alignment - a.alignment)
    .map(({ item }) => item);
}

export function hasObjectiveRead(input: SearchInput): boolean {
  const plan = pageReadPlan(input);
  return plan.exact && plan.read && typeof input.objective === 'string' && !!input.objective.trim();
}

export function readTargets(input: SearchInput, items: SearchResultItem[], limit: number): SearchResultItem[] {
  const visible = hasObjectiveRead(input) ? objectiveOrder(finalResults(input.query, items), input.objective) : items;
  return visible.slice(0, limit);
}

export function orderByObjective(
  result: StageResult<SearchOutput>,
  objective?: string,
): StageResult<SearchOutput> {
  if (!result.ok) return result;
  const results = objectiveOrder(result.data.results, objective);
  if (results === result.data.results) return result;
  return { ...result, data: { ...result.data, results } };
}
