const LATIN_OR_DIGIT_RE = /[\p{Script=Latin}\p{N}]/u;
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// Include the prolonged sound mark explicitly so it stays inside Katakana runs,
// while punctuation such as 、, 。, and ・ still separates CJK token parts.
const CJK_RUN = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u30FC]+`;
const TOKEN_PART_RE = new RegExp(String.raw`[\p{Script=Latin}\p{N}]+|${CJK_RUN}`, 'gu');
const MAX_INPUT_CODE_UNITS = 4096;
const MAX_TOKENS = 256;

/**
 * Tokenize ranking text with Unicode awareness so CJK characters are not discarded.
 * Preserve lowercase word semantics for Latin/digits and emit overlapping bigrams for contiguous CJK text.
 */
export function tokenizeRankingText(text: string): string[] {
  const tokens: string[] = [];
  // Bound input before lowercasing, regex matching, or Array.from so an oversized query
  // cannot allocate complete intermediate arrays or overflow the RegExp stack before the token cap applies.
  const boundedText = text.slice(0, MAX_INPUT_CODE_UNITS).toLowerCase();
  const parts = boundedText.match(TOKEN_PART_RE) ?? [];

  for (const part of parts) {
    if (tokens.length >= MAX_TOKENS) break;
    if (LATIN_OR_DIGIT_RE.test(part)) {
      tokens.push(part);
      continue;
    }
    if (!CJK_RE.test(part)) continue;

    const chars = Array.from(part);
    if (chars.length === 1) {
      tokens.push(chars[0]);
      continue;
    }
    for (let i = 0; i < chars.length - 1; i++) {
      tokens.push(chars[i] + chars[i + 1]);
      if (tokens.length >= MAX_TOKENS) break;
    }
  }

  return tokens;
}

const SITE_WORD = String.raw`[\p{Script=Latin}\p{N}]+`;
const VERSION_SUFFIX = String.raw`[\w-]+(?:\.[\w-]+)*`;
// Restrict dotted labels so a file extension such as .html stays outside the version.
const RELEASE_LABEL = String.raw`(?:a|b|c|rc|alpha|beta|dev|post|pre|preview|final|build|rev|r)(?![a-z])`;
const NUMERIC_PART = String.raw`\d[\p{Script=Latin}\p{N}_]*`;
const DOTTED_VERSION = String.raw`v?\d+\.${NUMERIC_PART}(?:\.(?:${NUMERIC_PART}|${RELEASE_LABEL}\d*))*(?:-${VERSION_SUFFIX})?(?:\+${VERSION_SUFFIX})?`;
const SITE_TERM_RE = new RegExp(
  String.raw`${DOTTED_VERSION}|${SITE_WORD}(?:(?:[-_]|\.(?=\d))${SITE_WORD})*|${CJK_RUN}`,
  'giu',
);
const DOCUMENT_TOKEN_RE = /[\p{Script=Latin}\p{N}]+(?:[-_/.][\p{Script=Latin}\p{N}]+)*/gu;
const BOUNDARY_RE = /[-_]|(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;
const CODE_LIKE_RE = /[\p{N}_]|^\p{Lu}+(?:-\p{Lu}+)+$/u;

function* siteTokens(text: string) {
  for (const token of text.slice(0, MAX_INPUT_CODE_UNITS).match(SITE_TERM_RE) ?? []) {
    if (CJK_RE.test(token)) yield* tokenizeRankingText(token);
    else yield token;
  }
}

export function siteDocumentForms(text: string) {
  const whole = new Set<string>();
  const all = new Set<string>();
  for (const token of siteTokens(text)) {
    whole.add(token.toLowerCase());
    all.add(token.toLowerCase());
    for (const word of token.split(BOUNDARY_RE)) all.add(word.toLowerCase());
  }
  // Keep joined paths too, while allowing exact identifiers within path segments.
  for (const token of text.slice(0, MAX_INPUT_CODE_UNITS).match(DOCUMENT_TOKEN_RE) ?? []) {
    all.add(token.toLowerCase());
  }
  return { whole, all };
}

export function siteQueryTerms(text: string) {
  const terms = new Map<string, 'whole' | 'all'>();
  for (const token of siteTokens(text)) {
    if (CODE_LIKE_RE.test(token)) {
      terms.set(token.toLowerCase(), 'whole');
    } else {
      for (const word of token.split(BOUNDARY_RE)) {
        const key = word.toLowerCase();
        if (!terms.has(key)) terms.set(key, 'all');
      }
    }
  }
  return terms;
}
