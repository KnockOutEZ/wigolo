import { describe, it, expect } from 'vitest';
import { lexicalAlignment } from '../../../../src/search/core/lexical-alignment.js';

describe('lexicalAlignment', () => {
  it('counts a product named only in the hostname', () => {
    expect(lexicalAlignment('widget', 'Guide', 'Overview', 'https://widget.example/start')).toBe(1);
  });

  it('returns 0 when title and snippet share no query tokens', () => {
    const a = lexicalAlignment('next.js server actions caching', "Women's Clothing", 'Shop dresses');
    expect(a).toBe(0);
  });

  it('returns 1 when title fully covers the query tokens', () => {
    const a = lexicalAlignment(
      'pgvector hnsw ef_search',
      'pgvector hnsw ef_search tuning guide',
      '',
    );
    expect(a).toBe(1);
  });

  it('returns a partial fraction when only some tokens match', () => {
    const a = lexicalAlignment(
      'next.js 15 app router server actions',
      'Next.js 15 App Router release notes',
      '',
    );
    expect(a).toBeGreaterThan(0.5);
    expect(a).toBeLessThan(1);
  });

  it('ignores stopwords in the query', () => {
    // Query stopwords-only after filtering => alignment 0 (empty query set).
    const a = lexicalAlignment('what is the best', 'doc title', 'snippet');
    expect(a).toBe(0);
  });

  it('handles empty title and snippet', () => {
    const a = lexicalAlignment('pgvector', '', '');
    expect(a).toBe(0);
  });

  it('handles empty query', () => {
    const a = lexicalAlignment('', 'pgvector docs', 'lorem ipsum');
    expect(a).toBe(0);
  });

  it('combines title + snippet for token coverage', () => {
    const a = lexicalAlignment(
      'pgvector hnsw',
      'database tuning',
      'pgvector hnsw index configuration',
    );
    expect(a).toBe(1);
  });

  it('treats tokens case-insensitively and strips punctuation', () => {
    const a = lexicalAlignment('Next.js', 'NEXT-JS Docs', '');
    expect(a).toBe(1);
  });

  it('scores a topically aligned CJK result above unrelated fresh content', () => {
    const query = '北京人工智能大会最新消息';
    const relevant = lexicalAlignment(query, '北京人工智能大会发布最新成果', '大模型产业动态');
    const irrelevant = lexicalAlignment(query, '今日黄历与北京天气预报', '出行和生活指数');

    expect(relevant).toBeGreaterThan(0);
    expect(relevant).toBeGreaterThan(irrelevant);
  });

  // Why: a page's address often names its topic when the title and snippet do
  // not (a repository named after the library, a docs path naming the API).
  // The default ranking has no model to read meaning, so the URL is evidence.
  describe('with a URL', () => {
    it('counts query words found in the host and path', () => {
      expect(lexicalAlignment('sqlite vec extension', 'Overview', '', 'https://github.com/asg017/sqlite-vec')).toBeCloseTo(2 / 3);
    });

    it('decodes percent-escapes in the path', () => {
      expect(lexicalAlignment('sqlite vec', 'Overview', '', 'https://x.dev/sqlite%20vec')).toBe(1);
    });

    it('a malformed percent-escape still counts the words around it', () => {
      expect(lexicalAlignment('sqlite', 'Overview', '', 'https://x.dev/sqlite%E0%A4%A')).toBe(1);
    });

    it('MUST-NOT-FIRE: the scheme, www, the top-level domain and the query string add nothing', () => {
      expect(lexicalAlignment('https www org utm', 'Overview', '', 'https://www.example.org/page?utm=https')).toBe(0);
    });

    it('MUST-NOT-FIRE: an unparseable URL adds nothing and does not throw', () => {
      expect(lexicalAlignment('rank fusion', 'Overview', '', 'rank fusion')).toBe(0);
    });

    it('MUST-NOT-FIRE: omitting the URL scores exactly as before', () => {
      expect(lexicalAlignment('rank fusion', 'Rank fusion', 'about rank fusion')).toBe(1);
      expect(lexicalAlignment('rank fusion', 'Overview', 'nothing')).toBe(0);
    });
  });
});
