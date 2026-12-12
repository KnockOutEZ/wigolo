// Object spreads preserve the winning page's dispatch through ranking and
// hybrid fusion. JSON responses omit symbol keys.
export const dispatchQuery = Symbol('dispatchQuery');

export interface Dispatched {
  [dispatchQuery]?: string;
}
