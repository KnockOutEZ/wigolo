// Symbols survive object spreads but stay out of public JSON.
export const dispatchQuery = Symbol('dispatchQuery');

type Sources = string | readonly string[];

export interface Dispatched {
  [dispatchQuery]?: Sources;
}

export function dispatches(sources?: Sources): readonly string[] {
  return typeof sources === 'string' ? [sources] : sources ?? [];
}

export function mergeDispatches(left?: Sources, right?: Sources): Sources | undefined {
  if (!left || left === right) return right;
  if (!right) return left;
  return [...new Set([...dispatches(left), ...dispatches(right)])];
}
