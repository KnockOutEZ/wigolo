import type { SearchResultItem, Citation, Highlight } from '../types.js';
import { getRerankProvider } from '../providers/rerank-provider.js';
import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { parseHeadings, lineStartCharOffsets } from '../extraction/markdown.js';
import { tokenizeRankingText } from './core/text-tokenizer.js';

const log = createLogger('search');

const MAX_PASSAGE_LENGTH = 500;
const MIN_PASSAGE_LENGTH = 50;
const DEFAULT_MAX_HIGHLIGHTS = 10;
// The cross-encoder costs 10 to 25 ms a passage; a long reference page yields over 1,000.
// Past this many, a lexical first pass picks which passages of a page reach the model.
export const MAX_RERANK_PASSAGES_PER_PAGE = 64;
// A search of 20 long pages would otherwise send 1,280. Pages with fewer passages than their
// share leave the rest to the others.
export const MAX_RERANK_PASSAGES_PER_SEARCH = 256;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

export interface HighlightSynthesisResult {
  highlights: Highlight[];
  citations: Citation[];
  reranker_used: boolean;
}

export interface Passage {
  text: string;
  charStart: number;
  charEnd: number;
}

interface PassageCandidate {
  text: string;
  sourceIndex: number;
  sourceUrl: string;
  sourceTitle: string;
  charStart: number;
  charEnd: number;
  sectionHeading: string | null;
}

function shouldKeep(trimmed: string): boolean {
  if (trimmed.length < MIN_PASSAGE_LENGTH) return false;
  if (trimmed.startsWith('#')) return false;
  if (trimmed.startsWith('|')) return false;
  if (trimmed.startsWith('```')) return false;
  if (trimmed.startsWith('- ') && trimmed.length <= 120) return false;
  return true;
}

// Walk the source markdown block-by-block (separated by blank lines) tracking
// char offsets so each surviving passage carries an accurate {charStart,
// charEnd} range pointing back into the original markdown.
export function splitIntoPassages(markdown: string): Passage[] {
  if (!markdown) return [];
  const out: Passage[] = [];
  const re = /\n\n+/g;
  let blockStart = 0;
  let m: RegExpExecArray | null;
  const consider = (rawStart: number, rawEnd: number) => {
    // raw block is markdown.slice(rawStart, rawEnd); compute trimmed range.
    const raw = markdown.slice(rawStart, rawEnd);
    if (!raw) return;
    let leading = 0;
    while (leading < raw.length && /\s/.test(raw[leading])) leading++;
    let trailing = raw.length;
    while (trailing > leading && /\s/.test(raw[trailing - 1])) trailing--;
    if (trailing <= leading) return;
    const trimmedStart = rawStart + leading;
    const trimmedEnd = rawStart + trailing;
    const trimmed = markdown.slice(trimmedStart, trimmedEnd);
    if (!shouldKeep(trimmed)) return;
    const text = trimmed.length > MAX_PASSAGE_LENGTH ? trimmed.slice(0, MAX_PASSAGE_LENGTH) : trimmed;
    const charEnd = trimmedStart + text.length;
    out.push({ text, charStart: trimmedStart, charEnd });
  };
  while ((m = re.exec(markdown)) !== null) {
    consider(blockStart, m.index);
    blockStart = m.index + m[0].length;
  }
  consider(blockStart, markdown.length);
  return out;
}

// Internal helper preserved for callers that only need the text strings.
function splitIntoPassageStrings(markdown: string): string[] {
  return splitIntoPassages(markdown).map((p) => p.text);
}

export interface AnnotatedPassage extends Passage {
  sectionHeading: string | null;
}

// Annotate each passage with the nearest preceding markdown heading. Uses
// `parseHeadings` and a char-offset prefix sum so the lookup is O(passages
// * headings) without re-parsing markdown for every passage.
export function mapPassageHeadings(
  markdown: string,
  passages: Passage[],
): AnnotatedPassage[] {
  const lines = markdown.split('\n');
  const headings = parseHeadings(lines);
  const offsets = lineStartCharOffsets(lines);
  const headingOffsets = headings.map((h) => ({ text: h.text, charStart: offsets[h.lineIndex] }));
  return passages.map((p) => {
    let nearest: string | null = null;
    for (const h of headingOffsets) {
      if (h.charStart <= p.charStart) nearest = h.text;
      else break;
    }
    return { ...p, sectionHeading: nearest };
  });
}

const WORD_RE = /[\p{L}\p{M}\p{N}]+/gu;
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// Words in any script. CJK runs, written without spaces, become the ranking tokenizer's bigrams
// plus one term per character, so a one-character query such as 猫 still matches 猫が.
function lexicalTerms(text: string): string[] {
  const out: string[] = [];
  for (const word of text.toLowerCase().match(WORD_RE) ?? []) {
    if (!CJK_RE.test(word)) {
      out.push(word);
      continue;
    }
    out.push(...tokenizeRankingText(word));
    for (const ch of word) if (CJK_RE.test(ch)) out.push(ch);
  }
  return out;
}

// Keep the `max` passages with the highest BM25 score against the query. The sort is stable,
// so ties (including a query that shares no word with the page) keep the earlier passage.
function keepLexicalTop<T extends Passage>(query: string, passages: T[], max: number): T[] {
  if (passages.length <= max) return passages;
  const terms = new Set(lexicalTerms(query));
  const docs = passages.map((p) => lexicalTerms(p.text));
  const avgLen = docs.reduce((sum, d) => sum + d.length, 0) / docs.length;
  const tfs = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const t of d) if (terms.has(t)) tf.set(t, (tf.get(t) ?? 0) + 1);
    return tf;
  });
  const df = new Map<string, number>();
  for (const tf of tfs) for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const n = passages.length;
  const scores = tfs.map((tf, i) => {
    let s = 0;
    for (const [t, f] of tf) {
      const d = df.get(t) ?? 0;
      const idf = Math.log(1 + (n - d + 0.5) / (d + 0.5));
      s += (idf * f * (BM25_K1 + 1)) / (f + BM25_K1 * (1 - BM25_B + (BM25_B * docs[i].length) / avgLen));
    }
    return s;
  });
  return passages
    .map((_, i) => i)
    .sort((a, b) => scores[b] - scores[a])
    .slice(0, max)
    .map((i) => passages[i]);
}

// Score passages across all results and return the top N using the
// cross-encoder rerank provider, with a graceful first-paragraph fallback
// when reranking is disabled or fails. Each Highlight carries a
// source_index suitable for citing.
export async function extractHighlights(
  query: string,
  results: SearchResultItem[],
  maxHighlights: number = DEFAULT_MAX_HIGHLIGHTS,
): Promise<HighlightSynthesisResult> {
  const citations: Citation[] = results.map((r, i) => ({
    index: i + 1,
    url: r.url,
    title: r.title,
    snippet: r.snippet,
  }));

  // The passages below only feed the model; without it the first paragraph of each page is used.
  const cfg = getConfig();
  if (cfg.reranker !== 'onnx' && cfg.reranker !== 'remote') {
    return { highlights: fallbackHighlights(results, maxHighlights), citations, reranker_used: false };
  }

  const pages = results.map((r) => {
    const source = r.markdown_content ?? r.snippet ?? '';
    return mapPassageHeadings(source, splitIntoPassages(source));
  });
  const quota = new Array<number>(pages.length).fill(0);
  let remaining = MAX_RERANK_PASSAGES_PER_SEARCH;
  const bySize = pages.map((_, i) => i).sort((a, b) => pages[a].length - pages[b].length);
  bySize.forEach((page, k) => {
    const share = Math.floor(remaining / (bySize.length - k));
    quota[page] = Math.min(pages[page].length, share, MAX_RERANK_PASSAGES_PER_PAGE);
    remaining -= quota[page];
  });

  const candidates: PassageCandidate[] = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    for (const p of keepLexicalTop(query, pages[i], quota[i])) {
      candidates.push({
        text: p.text,
        sourceIndex: i + 1,
        sourceUrl: r.url,
        sourceTitle: r.title,
        charStart: p.charStart,
        charEnd: p.charEnd,
        sectionHeading: p.sectionHeading,
      });
    }
  }

  if (candidates.length === 0) {
    return {
      highlights: fallbackHighlights(results, maxHighlights),
      citations,
      reranker_used: false,
    };
  }

  try {
    const provider = await getRerankProvider();
    const scored = await provider.rerank(
      query,
      candidates.map((c, i) => ({ id: String(i), text: c.text })),
    );
    if (scored.length > 0) {
      const ranked = scored.slice(0, maxHighlights);
      const highlights = ranked.map<Highlight>((s) => {
        const cand = candidates[Number(s.id)];
        return {
          text: cand.text,
          source_index: cand.sourceIndex,
          relevance_score: s.score,
          source_url: cand.sourceUrl,
          source_title: cand.sourceTitle,
          section_heading: cand.sectionHeading,
          source_span: { start: cand.charStart, end: cand.charEnd },
        };
      });
      return { highlights, citations, reranker_used: true };
    }
  } catch (err) {
    log.debug('rerank provider failed, using fallback passages', { error: String(err) });
  }

  return { highlights: fallbackHighlights(results, maxHighlights), citations, reranker_used: false };
}

// Fallback when the cross-encoder reranker is unavailable: take the first substantive paragraph
// from each source (ordered by engine relevance). Preserves citation indices
// so host LLMs can still cite [N] correctly.
export function fallbackHighlights(
  results: SearchResultItem[],
  maxHighlights: number,
): Highlight[] {
  const out: Highlight[] = [];
  for (let i = 0; i < results.length && out.length < maxHighlights; i++) {
    const r = results[i];
    const source = r.markdown_content ?? '';
    const passages = source ? splitIntoPassages(source) : [];
    if (passages.length > 0) {
      const annotated = mapPassageHeadings(source, [passages[0]])[0];
      const text = annotated.text.slice(0, MAX_PASSAGE_LENGTH);
      out.push({
        text,
        source_index: i + 1,
        relevance_score: r.relevance_score,
        source_url: r.url,
        source_title: r.title,
        section_heading: annotated.sectionHeading,
        source_span: { start: annotated.charStart, end: annotated.charStart + text.length },
      });
      continue;
    }
    const snippet = r.snippet ?? '';
    if (!snippet) continue;
    const text = snippet.slice(0, MAX_PASSAGE_LENGTH);
    out.push({
      text,
      source_index: i + 1,
      relevance_score: r.relevance_score,
      source_url: r.url,
      source_title: r.title,
      section_heading: null,
      source_span: { start: 0, end: text.length },
    });
  }
  return out;
}
