import type { SearchInput } from '../types.js';

// Whether a search call asks for result-page text. An explicit include_content
// decides. Otherwise pages are read for an answer format (the answer is written
// from page text), include_full_markdown: true (it asks for the bodies) and
// deep depth (it promises the most enrichment). A default search reads none.
export function pageTextRequested(input: SearchInput): boolean {
  if (input.include_content !== undefined) return input.include_content;
  return (
    input.format === 'answer' ||
    input.format === 'stream_answer' ||
    input.include_full_markdown === true ||
    input.search_depth === 'deep'
  );
}
