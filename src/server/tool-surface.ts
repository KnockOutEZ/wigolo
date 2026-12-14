import { TOOL_DESCRIPTIONS, type ToolName } from '../instructions.js';
import { createLogger } from '../logger.js';

const log = createLogger('server');

/** Tools the MCP server lists when nothing turns others on. */
export const DEFAULT_MCP_TOOLS: readonly ToolName[] = ['search', 'fetch', 'crawl', 'extract'];

const ALL_TOOLS = Object.keys(TOOL_DESCRIPTIONS) as ToolName[];

const isToolName = (s: string): s is ToolName => (ALL_TOOLS as string[]).includes(s);

/**
 * Parse the `WIGOLO_TOOLS` setting. Unset or `default` gives the four default
 * tools; `all` gives every tool; a comma-separated list of names adds those
 * tools to the default four. Unknown names are ignored with a warning, so a
 * typo never takes the default tools away.
 */
export function resolveMcpTools(raw: string | null | undefined): ReadonlySet<ToolName> {
  const tools = new Set<ToolName>(DEFAULT_MCP_TOOLS);
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '' || value === 'default') return tools;
  if (value === 'all') return new Set(ALL_TOOLS);
  for (const part of value.split(/[\s,]+/).filter(Boolean)) {
    const name = part.replace(/-/g, '_');
    if (isToolName(name)) tools.add(name);
    else log.warn('unknown tool name in WIGOLO_TOOLS ignored', { name: part, valid: ALL_TOOLS });
  }
  return tools;
}

/** The error a call to a tool that is off on this server returns. */
export function hiddenToolMessage(name: string): string {
  return `The ${name} tool is off on this server. Turn it on with the setting WIGOLO_TOOLS=${name} ` +
    `(or WIGOLO_TOOLS=all), or start the server with \`wigolo mcp --tools ${name}\`, then restart the MCP client.`;
}

export function isKnownTool(name: string): name is ToolName {
  return isToolName(name);
}
