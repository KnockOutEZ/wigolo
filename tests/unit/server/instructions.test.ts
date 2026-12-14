import { describe, it, expect } from 'vitest';
import {
  WIGOLO_INSTRUCTIONS,
  WIGOLO_INSTRUCTIONS_FULL,
  TOOL_DESCRIPTIONS,
  buildInstructions,
} from '../../../src/instructions.js';
import { TOOL_SCHEMAS } from '../../../src/server/tool-schemas.js';
import { resolveMcpTools } from '../../../src/server/tool-surface.js';

function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

describe('WIGOLO_INSTRUCTIONS (Layer 1 — per-session strategy)', () => {
  it('is a non-empty string', () => {
    expect(typeof WIGOLO_INSTRUCTIONS).toBe('string');
    expect(WIGOLO_INSTRUCTIONS.trim().length).toBeGreaterThan(0);
  });

  it('is within 150–500 words so it stays cheap to inject every session', () => {
    const count = wordCount(WIGOLO_INSTRUCTIONS);
    expect(count).toBeGreaterThanOrEqual(150);
    expect(count).toBeLessThanOrEqual(500);
  });

  it('mentions every tool by name at least once (tool selection guidance)', () => {
    for (const tool of ['search', 'fetch', 'crawl', 'cache', 'extract', 'find_similar', 'research', 'agent']) {
      expect(WIGOLO_INSTRUCTIONS).toContain(tool);
    }
  });

  it('teaches the cache-first workflow when the cache tool is on', () => {
    expect(buildInstructions(resolveMcpTools('all')).toLowerCase()).toMatch(/before.*going to the network/);
  });

  it('names how to turn on the tools that are off', () => {
    // WHY: an agent asked for research on a default server should be able to
    // tell its user which setting turns the tool on.
    expect(WIGOLO_INSTRUCTIONS).toContain('WIGOLO_TOOLS');
    expect(buildInstructions(resolveMcpTools('default'))).toBe(WIGOLO_INSTRUCTIONS);
  });

  it('does not say the extra tools are off once they are turned on', () => {
    // WHY: telling an agent a listed tool is off makes it avoid that tool.
    for (const setting of ['all', 'research']) {
      expect(buildInstructions(resolveMcpTools(setting))).not.toMatch(/are off unless/);
    }
  });

  it('teaches sitemap strategy for documentation sites', () => {
    expect(WIGOLO_INSTRUCTIONS).toMatch(/sitemap/);
  });

  it('teaches the map strategy for URL discovery', () => {
    expect(WIGOLO_INSTRUCTIONS.toLowerCase()).toContain('map');
  });

  it('teaches the schema mode for structured extraction', () => {
    expect(WIGOLO_INSTRUCTIONS).toMatch(/schema/);
  });

  it('does not use marketing filler', () => {
    const filler = /\b(powerful|seamlessly|leverage|cutting[- ]edge|revolutionary|world[- ]class)\b/i;
    expect(WIGOLO_INSTRUCTIONS).not.toMatch(filler);
  });

  it('does not advertise features that are not implemented', () => {
    // change detection (changed: true/false) is v2 — must not appear
    expect(WIGOLO_INSTRUCTIONS).not.toMatch(/changed:\s*true/);
  });

  it('does not duplicate Layer 2 parameter-schema details (strategy teaches STRATEGY)', () => {
    // Parameter descriptions live on the JSON schema / tool descriptions, not here.
    // Heuristic: Layer 1 should not read like a field list — no "Key parameters:" header.
    expect(WIGOLO_INSTRUCTIONS).not.toMatch(/^\s*Key parameters:/m);
  });

  it('points readers to the wigolo://docs/usage resource for the long guide', () => {
    expect(WIGOLO_INSTRUCTIONS).toContain('wigolo://docs/usage');
  });
});

describe('WIGOLO_INSTRUCTIONS_FULL (resource long form)', () => {
  it('surfaces the less-obvious localhost capability', () => {
    expect(WIGOLO_INSTRUCTIONS_FULL.toLowerCase()).toContain('localhost');
  });

  it('surfaces the less-obvious use_auth capability', () => {
    expect(WIGOLO_INSTRUCTIONS_FULL).toContain('use_auth');
  });
});

describe('TOOL_DESCRIPTIONS (Layer 2 — per-tool tactics)', () => {
  const REQUIRED_TOOLS = ['fetch', 'search', 'crawl', 'cache', 'extract', 'find_similar', 'research', 'agent'] as const;

  it('has an entry for each of the 8 tools', () => {
    for (const tool of REQUIRED_TOOLS) {
      expect(TOOL_DESCRIPTIONS[tool]).toBeTypeOf('string');
      expect((TOOL_DESCRIPTIONS[tool] as string).trim().length).toBeGreaterThan(0);
    }
  });

  it('keeps each description within 20–80 words', () => {
    // WHY: every listed description is paid in the agent's context on every
    // session; parameter detail belongs on the schema.
    for (const tool of REQUIRED_TOOLS) {
      const count = wordCount(TOOL_DESCRIPTIONS[tool]);
      expect(count, `${tool} description word count`).toBeGreaterThanOrEqual(20);
      expect(count, `${tool} description word count`).toBeLessThanOrEqual(80);
    }
  });

  describe('fetch description', () => {
    const d = () => TOOL_DESCRIPTIONS.fetch;
    it('names the key parameters', () => {
      expect(d()).toContain('section');
      expect(d()).toContain('use_auth');
    });
    it('mentions caching and localhost capability', () => {
      expect(d().toLowerCase()).toMatch(/cache/);
      expect(d().toLowerCase()).toContain('localhost');
    });
    it('describes the output shape', () => {
      expect(d().toLowerCase()).toMatch(/markdown/);
    });
  });

  describe('search description', () => {
    const d = () => TOOL_DESCRIPTIONS.search;
    it('names the key parameters', () => {
      expect(d()).toContain('include_domains');
      expect(d()).toContain('read: N');
    });
    it('describes the default output and the answer format', () => {
      expect(d()).toMatch(/title, URL and snippet/);
      expect(d()).toContain("format: 'answer'");
    });
  });

  describe('crawl description', () => {
    const d = () => TOOL_DESCRIPTIONS.crawl;
    it('names every strategy', () => {
      for (const s of ['bfs', 'dfs', 'sitemap', 'map']) {
        expect(d()).toContain(s);
      }
    });
    it('leaves depth, page and pattern limits to the schema, where they stay documented', () => {
      const props = TOOL_SCHEMAS.crawl.properties as Record<string, { description?: string }>;
      for (const p of ['max_depth', 'max_pages', 'include_patterns', 'exclude_patterns']) {
        expect(props[p]?.description, p).toBeTruthy();
      }
    });
  });

  describe('cache description', () => {
    const d = () => TOOL_DESCRIPTIONS.cache;
    it('names the key parameters', () => {
      expect(d()).toContain('query');
      expect(d()).toContain('url_pattern');
      expect(d()).toContain('since');
      expect(d()).toContain('stats');
      expect(d()).toContain('clear');
    });
    it('mentions supported query operators (real capability of the cache)', () => {
      expect(d()).toMatch(/AND, OR, NOT/);
    });
  });

  describe('extract description', () => {
    const d = () => TOOL_DESCRIPTIONS.extract;
    it('names every mode', () => {
      for (const m of ['selector', 'tables', 'metadata', 'schema']) {
        expect(d()).toContain(m);
      }
    });
    it('names the key parameters', () => {
      expect(d()).toContain('css_selector');
      expect(d()).toContain('schema');
    });
  });
});
