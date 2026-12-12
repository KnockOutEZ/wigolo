import type { EngineOutcome } from './engine-base.js';
import { isOffQuerySet, isStrictOnTopicSet } from './off-query.js';

// Engines that serve results from another engine's upstream index. Two of them
// agreeing is one index agreeing with itself. Every engine not listed,
// plugins included, runs its own index and is a family of its own.
const SHARED_INDEX: Readonly<Record<string, string>> = {
  bing: 'bing',
  bing_news: 'bing',
  duckduckgo: 'bing',
  'ddg-image': 'bing',
  brave: 'brave',
  'brave-image': 'brave',
};

export function engineFamily(engine: string): string {
  const name = engine.toLowerCase();
  return SHARED_INDEX[name] ?? name;
}

/** True when engines from at least two index families returned strictly
 * on-topic sets for the query. A set the off-query guard will drop never
 * counts, so agreement only rests on results the search keeps. */
export function independentAgreement(
  query: string,
  settled: readonly EngineOutcome[],
  { topicChecked = false } = {},
): boolean {
  const families = new Set<string>();
  for (const o of settled) {
    if (o.ok && isStrictOnTopicSet(query, o.results) && (topicChecked || !isOffQuerySet(query, o.results))) {
      families.add(engineFamily(o.engine));
    }
  }
  return families.size >= 2;
}
