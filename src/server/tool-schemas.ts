import type { ToolName } from '../instructions.js';

export type ToolSchema = {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
};

const TOKENS_OUT = { type: 'number', description: 'Cap on output tokens' };
const CITATIONS = { type: 'string', enum: ['numbered', 'anthropic_tags', 'json'], description: 'Citation style (default numbered)' };

export const FETCH_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    url: { type: 'string' },
    render_js: { type: 'string', enum: ['auto', 'always', 'never'], description: 'Run page scripts (default auto)' },
    use_auth: { type: 'boolean', description: 'Use the stored login session' },
    max_chars: { type: 'number', description: 'Hard cut at N characters' },
    max_content_chars: { type: 'number', description: 'Cut at a paragraph boundary near N characters' },
    section: { type: 'string', description: 'Return only the part under this heading' },
    section_index: { type: 'number', description: 'Which heading match (default 0)' },
    screenshot: { type: 'boolean' },
    headers: { type: 'object', description: 'Extra HTTP headers', additionalProperties: { type: 'string' } },
    force_refresh: { type: 'boolean', description: 'Skip the cache' },
    max_tokens_out: TOKENS_OUT,
    include_full_markdown: { type: 'boolean', description: 'Full body (default true); false gives an excerpt' },
    citation_format: CITATIONS,
    actions: {
      type: 'array',
      description: 'Browser steps run before reading',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['click', 'type', 'wait', 'wait_for', 'scroll', 'screenshot'] },
          selector: { type: 'string', description: 'CSS selector (click, type, wait_for)' },
          text: { type: 'string' },
          ms: { type: 'number' },
          timeout: { type: 'number' },
          direction: { type: 'string', enum: ['down', 'up'] },
          amount: { type: 'number' },
        },
        required: ['type'],
      },
    },
    mode: { type: 'string', enum: ['cache', 'default', 'stealth'], description: 'cache=stale cache ok; stealth=full browser' },
  },
  required: ['url'],
};

export const SEARCH_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    query: {
      oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
      description: 'Keywords, or 3-5 keyword variants',
    },
    objective: { type: 'string', description: 'One-sentence goal; reorders the kept results' },
    max_results: { type: 'number', description: 'Default 5, max 20' },
    read: { type: 'number', description: 'Read the top N pages (0-3) for cited excerpts' },
    max_fetches: { type: 'number', description: 'Page cap when read is unset' },
    include_content: { type: 'boolean', description: 'Deprecated: use read' },
    content_max_chars: { type: 'number', description: 'Max characters read per page' },
    max_content_chars: { type: 'number', description: 'Cut each result near N characters' },
    max_total_chars: { type: 'number', description: 'Max characters across results' },
    time_range: { type: 'string', enum: ['day', 'week', 'month', 'year'] },
    exact_match: { type: 'boolean', description: 'Match the query as a phrase' },
    search_engines: { type: 'array', items: { type: 'string' } },
    language: { type: 'string' },
    country: { type: 'string', description: 'Two-letter country code' },
    include_domains: { type: 'array', items: { type: 'string' } },
    exclude_domains: { type: 'array', items: { type: 'string' } },
    from_date: { type: 'string', description: 'YYYY-MM-DD' },
    to_date: { type: 'string', description: 'YYYY-MM-DD' },
    category: { type: 'string', enum: ['general', 'news', 'code', 'docs', 'papers', 'images'] },
    format: { type: 'string', enum: ['answer', 'stream_answer'], description: 'Ask for a written answer; omit for results' },
    max_highlights: { type: 'number' },
    force_refresh: { type: 'boolean', description: 'Skip the cache' },
    include_favicon: { type: 'boolean' },
    include_images: { type: 'boolean' },
    max_tokens_out: TOKENS_OUT,
    include_full_markdown: { type: 'boolean', description: 'Full page text; reads the pages unless read is 0' },
    citation_format: CITATIONS,
    mode: { type: 'string', enum: ['cache', 'default', 'stealth'] },
    search_depth: {
      type: 'string',
      enum: ['ultra-fast', 'fast', 'balanced', 'deep'],
      description: 'ultra-fast=cache only; balanced=default; deep=model rerank, reads result pages',
    },
    agent_context: {
      type: 'object',
      description: 'Task context for ranking; recent_urls are dropped',
      properties: {
        text: { type: 'string' },
        recent_urls: { type: 'array', items: { type: 'string' } },
        intent: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  required: ['query'],
};

export const CRAWL_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    url: { type: 'string', description: 'Start page' },
    max_depth: { type: 'number', description: 'Default 2' },
    max_pages: { type: 'number', description: 'Default 20' },
    strategy: { type: 'string', enum: ['bfs', 'dfs', 'sitemap', 'map'], description: 'map lists URLs only' },
    include_patterns: { type: 'array', items: { type: 'string' }, description: 'URL regexes to follow' },
    exclude_patterns: { type: 'array', items: { type: 'string' }, description: 'URL regexes to skip' },
    use_auth: { type: 'boolean', description: 'Use the stored login session' },
    extract_links: { type: 'boolean', description: 'Return the link graph' },
    max_total_chars: { type: 'number', description: 'Default 100000' },
    max_tokens_out: TOKENS_OUT,
    include_full_markdown: { type: 'boolean', description: 'Full pages (default true); false gives excerpts' },
    citation_format: CITATIONS,
  },
  required: ['url'],
};

export const CACHE_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    query: { type: 'string', description: 'Full-text search over cached content' },
    url_pattern: {
      type: 'string',
      description: 'Filter by URL glob pattern (e.g., "*example.com*")',
    },
    since: {
      type: 'string',
      description: 'ISO date — only results cached after this date',
    },
    clear: {
      type: 'boolean',
      description: 'Clear matching cache entries (requires at least one filter: query, url_pattern, or since)',
    },
    stats: {
      type: 'boolean',
      description: 'Return cache statistics (total URLs, size, date range)',
    },
    check_changes: {
      type: 'boolean',
      description:
        'Re-fetch all matching cached URLs and report which ones have changed. ' +
        'Returns a list of URLs with changed/unchanged status and diff summaries. ' +
        'Use with query or url_pattern to scope which cached entries to check.',
    },
    mode: {
      type: 'string',
      enum: ['fts', 'hybrid'],
      description:
        'Search strategy when query is provided. "fts" (default) runs keyword-only BM25 over the FTS5 index. ' +
        '"hybrid" additionally runs semantic vector search and fuses both rankings with reciprocal rank fusion ' +
        'for higher-recall lookups; falls back to FTS when the embedding index is empty or unavailable.',
    },
    limit: {
      type: 'number',
      description: 'Maximum number of results to return (default 20).',
    },
    max_tokens_out: {
      type: 'number',
      description: "Token-budget cap on total output (cl100k-base BPE). Caps the aggregate size of all returned markdown bodies; bodies past the budget are truncated or dropped.",
    },
  },
};

export const EXTRACT_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    url: { type: 'string' },
    html: { type: 'string', description: 'Raw HTML when there is no url' },
    mode: { type: 'string', enum: ['selector', 'tables', 'metadata', 'schema', 'structured', 'brand'] },
    css_selector: { type: 'string', description: 'For mode=selector' },
    multiple: { type: 'boolean', description: 'All matches (mode=selector)' },
    schema: { type: 'object', description: 'JSON Schema for mode=schema' },
    named_schema: {
      type: 'string',
      enum: ['Article', 'Recipe', 'Product', 'CodeSnippet', 'Paper', 'EventListing', 'JobPosting'],
      description: 'Built-in schema instead of schema',
    },
    max_tokens_out: TOKENS_OUT,
  },
};

export const FIND_SIMILAR_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    url: {
      type: 'string',
      description: 'Find pages similar to this URL. The page is fetched (or read from cache) and its content analyzed for key terms.',
    },
    concept: {
      type: 'string',
      description: 'Find pages related to this concept or topic description. Use when you don\'t have a specific URL.',
    },
    max_results: {
      type: 'number',
      description: 'Maximum results to return (default 10, max 50)',
    },
    include_domains: {
      type: 'array',
      items: { type: 'string' },
      description: 'Only return results from these domains',
    },
    exclude_domains: {
      type: 'array',
      items: { type: 'string' },
      description: 'Never return results from these domains',
    },
    include_cache: {
      type: 'boolean',
      description: 'Search local cache for similar pages (default: true)',
    },
    include_web: {
      type: 'boolean',
      description: 'Supplement with web search if needed (default: true)',
    },
    mode: {
      type: 'string',
      enum: ['auto', 'cache', 'web-expansion', 'crawl-rank'],
      default: 'auto',
      description: "Retrieval strategy: cache (local hybrid), web-expansion (key terms + web search), crawl-rank (1-hop crawl from seed URL + embed + cosine rank), or auto.",
    },
    max_tokens_out: {
      type: 'number',
      description: "Token-budget cap on total output. Uses cl100k-base BPE; non-OpenAI tokenizer counts may drift ~5-15%. When both max_tokens_out and max_chars are set, max_tokens_out wins.",
    },
    include_full_markdown: {
      type: 'boolean',
      description: 'Include each result\'s full markdown. Default false: evidence excerpts only.',
    },
    citation_format: {
      type: 'string',
      enum: ['numbered', 'anthropic_tags', 'json'],
      description: "Citation rendering style. 'numbered' (default) inline [N] markers; 'json' returns a citations[] array; 'anthropic_tags' wraps sources in <source id='...'> tags.",
    },
    threshold: {
      type: 'number',
      description: 'Hard post-filter on match_signals.fused_score. Results below this raw fused score are dropped (empty array is correct when nothing qualifies). Default 0 (no filtering). Note: filters on the raw RRF/embedding score, not the normalized relevance_score.',
    },
    include_ranking_debug: {
      type: 'boolean',
      description: "Attach per-result ranking_debug { fts5_rank, embedding_rank, web_rank, rrf_score } so callers can audit disagreement between the three ranking sources. Off by default. Concept-mode results improve materially with a warm cache — run wigolo_crawl on the relevant docs before relying on concept-only retrieval.",
    },
  },
};

export const RESEARCH_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    question: { type: 'string', description: 'The research question to investigate' },
    depth: {
      type: 'string',
      enum: ['quick', 'standard', 'comprehensive'],
      description: 'Research depth: quick (~15s), standard (~40s, default), comprehensive (~80s)',
    },
    max_sources: {
      type: 'number',
      description: 'Override the default source count for the chosen depth (max 50)',
    },
    include_domains: {
      type: 'array',
      items: { type: 'string' },
      description: 'Only search results from these domains',
    },
    exclude_domains: {
      type: 'array',
      items: { type: 'string' },
      description: 'Exclude results from these domains',
    },
    schema: {
      type: 'object',
      description: 'Optional JSON Schema -- structure the report to extract these fields',
    },
    stream: {
      type: 'boolean',
      description: 'Send progress notifications as each research phase completes',
    },
    max_tokens_out: {
      type: 'number',
      description: "Token-budget cap on total output. Uses cl100k-base BPE; non-OpenAI tokenizer counts may drift ~5-15%. When both max_tokens_out and max_chars are set, max_tokens_out wins.",
    },
    include_full_markdown: {
      type: 'boolean',
      description: 'Include each source\'s full markdown. Default false: evidence excerpts only.',
    },
    citation_format: {
      type: 'string',
      enum: ['numbered', 'anthropic_tags', 'json'],
      description: "Citation rendering style. 'numbered' (default) inline [N] markers; 'json' returns a citations[] array; 'anthropic_tags' wraps sources in <source id='...'> tags.",
    },
  },
  required: ['question'],
};

export const AGENT_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    prompt: {
      type: 'string',
      description: 'Natural-language description of what data to gather',
    },
    urls: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific URLs to include in the data gathering',
    },
    schema: {
      type: 'object',
      description: 'Optional JSON Schema -- extract structured data matching this schema from each page',
    },
    max_pages: {
      type: 'number',
      description: 'Maximum pages to fetch (default 10, max 100)',
    },
    max_time_ms: {
      type: 'number',
      description: 'Maximum execution time in milliseconds (default 60000)',
    },
    stream: {
      type: 'boolean',
      description: 'Send progress notifications as each step completes',
    },
    max_tokens_out: {
      type: 'number',
      description: "Token-budget cap on total output. Uses cl100k-base BPE; non-OpenAI tokenizer counts may drift ~5-15%. When both max_tokens_out and max_chars are set, max_tokens_out wins.",
    },
    include_full_markdown: {
      type: 'boolean',
      description: 'Include each source\'s full markdown. Default false: evidence excerpts only.',
    },
    citation_format: {
      type: 'string',
      enum: ['numbered', 'anthropic_tags', 'json'],
      description: "Citation rendering style. 'numbered' (default) inline [N] markers; 'json' returns a citations[] array; 'anthropic_tags' wraps sources in <source id='...'> tags.",
    },
  },
  required: ['prompt'],
};

// `old` / `new` are unconstrained objects so the wire shape can carry any of
// the accepted side keys; the handler validates the required combination.
export const DIFF_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    old: {
      type: 'object',
      description: 'Left-hand side of the diff. Requires one of { url, markdown, content_hash }.',
      additionalProperties: true,
    },
    new: {
      type: 'object',
      description: 'Right-hand side of the diff. Requires one of { url, markdown }.',
      additionalProperties: true,
    },
    output: {
      type: 'string',
      enum: ['unified', 'hunks', 'summary'],
      description: 'Diff output shape. unified=git-style patch, hunks=structured per-section, summary=counts only (added_lines / removed_lines / modified_lines / total_changed_chars where total_changed_chars = sum of added_line_chars + removed_line_chars across the LCS edit script). Default: unified.',
    },
    granularity: {
      type: 'string',
      enum: ['line', 'word', 'section'],
      description: 'Diff granularity. line=per-line LCS (default). word=token-level LCS — hunks contain only the changed tokens, tighter than line for intra-line edits. section walks H1/H2/H3 boundaries.',
    },
  },
};

// Lazy-execution model — there is no background daemon; checks happen when
// the tool is called or when another tool runs and the job is overdue.
export const WATCH_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    action: {
      type: 'string',
      enum: ['create', 'list', 'check', 'pause', 'resume', 'delete'],
      description: 'Watch-job action.',
    },
    url: {
      type: 'string',
      description: 'Single-URL create: the URL to watch. Response carries `job` (singular) and `jobs:[job]` (legacy). Mutually exclusive with `urls`.',
    },
    urls: {
      type: 'array',
      items: { type: 'string' },
      description: 'Batch create: register multiple jobs in one call. Response carries `jobs[]` only (no `job`). Mutually exclusive with `url`.',
    },
    interval_seconds: {
      type: 'number',
      description: 'Required for action=create. Minimum check interval (min 60).',
    },
    selector: {
      type: 'string',
      description: 'Optional CSS selector, stored with the job (create-only). Checks still compare the whole page.',
    },
    notification: {
      type: 'string',
      description: '"inline" (return on next check) or a webhook URL. Default: inline.',
    },
    job_id: {
      type: 'string',
      description: 'Required for action=check|pause|resume|delete.',
    },
  },
  required: ['action'],
};

export const TOOL_SCHEMAS: Record<ToolName, ToolSchema> = {
  fetch: FETCH_TOOL_SCHEMA,
  search: SEARCH_TOOL_SCHEMA,
  crawl: CRAWL_TOOL_SCHEMA,
  cache: CACHE_TOOL_SCHEMA,
  extract: EXTRACT_TOOL_SCHEMA,
  find_similar: FIND_SIMILAR_TOOL_SCHEMA,
  research: RESEARCH_TOOL_SCHEMA,
  agent: AGENT_TOOL_SCHEMA,
  diff: DIFF_TOOL_SCHEMA,
  watch: WATCH_TOOL_SCHEMA,
};

// Tuning knobs left out of the MCP tool list to keep it small. The tools still
// accept them, and the command line and HTTP API list them.
const MCP_UNLISTED_PARAMS: Partial<Record<ToolName, readonly string[]>> = {
  fetch: ['max_chars', 'section_index', 'screenshot', 'mode'],
  search: [
    'include_content', 'max_fetches', 'content_max_chars', 'max_total_chars', 'search_engines',
    'language', 'max_highlights', 'mode', 'include_favicon', 'include_images',
  ],
  crawl: ['extract_links', 'max_total_chars'],
};

/** The input schema the MCP server lists for `tool`. */
export function mcpInputSchema(tool: ToolName): ToolSchema {
  const schema = TOOL_SCHEMAS[tool];
  const unlisted = MCP_UNLISTED_PARAMS[tool];
  if (!unlisted) return schema;
  const properties = Object.fromEntries(Object.entries(schema.properties).filter(([k]) => !unlisted.includes(k)));
  return { ...schema, properties };
}
