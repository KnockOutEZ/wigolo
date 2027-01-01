import type { BlockedInfo } from '../types.js';
import { isChallengeResponse, isNearEmptyBody } from './tls-tier.js';
import { detectAntiBotBlock } from '../extraction/site-extractors/reddit.js';

// "enable JavaScript and refresh" / "enable JS to continue" / "enable JS and disable any ad blocker": the
// page says it cannot go on without JavaScript. A generic <noscript> notice ("for the best experience")
// does not say that.
const JS_WALL = /\b(?:javascript|js)\b[^.]{0,60}(?:\band\s+(?:(?:re)?(?:fresh|load)|disable)\b|\bto\s+(?:continue|proceed)\b)/i;

export interface BlockedPageOptions {
  /** The status code is a placeholder: the fetch tier never saw the origin's status. */
  statusUnknown?: boolean;
}

/**
 * DataDome's explicit block flag. Only `x-dd-b` counts here, so a near-empty real 404 from a site that
 * DataDome protects stays unflagged.
 */
function hasDataDomeBlockFlag(headers: Record<string, string> | undefined): boolean {
  if (!headers) return false;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'x-dd-b') continue;
    const v = (value ?? '').trim();
    if (v !== '' && v !== '0') return true;
  }
  return false;
}

/**
 * A same-length copy of the HTML with HTML comments and quoted attribute values blanked out, so
 * tag-like text inside them (`<!-- <pre> -->`, `<div title="<pre>">`) is not read as an element.
 * Raw text of script and style elements is left as it is, not scanned for tags or comments.
 */
function blankNonMarkup(html: string): string {
  // Nothing to blank without comments or quoted attribute values.
  if (!html.includes('<!--') && !html.includes('"') && !html.includes("'")) return html;
  let out = '';
  let kept = 0;
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    i = lt;
    if (html.startsWith('<!--', i)) {
      const close = html.indexOf('-->', i + 4);
      const end = close < 0 ? n : close + 3;
      out += html.slice(kept, i) + ' '.repeat(end - i);
      kept = end;
      i = end;
      continue;
    }
    let j = i + 1;
    if (html[j] === '/') j++;
    const nameStart = j;
    for (; j < n; j++) {
      const c = html.charCodeAt(j);
      const isName = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45;
      if (!isName) break;
    }
    if (j === nameStart) {
      i++;
      continue;
    }
    const name = html.slice(nameStart, j).toLowerCase();
    // Walk to the end of the tag, blanking the contents of quoted attribute values.
    let k = j;
    let quote = '';
    let attrStart = 0;
    const quoted: Array<[number, number]> = [];
    while (k < n) {
      const c = html[k];
      if (quote !== '') {
        if (c === quote) {
          quoted.push([attrStart, k]);
          quote = '';
        }
      } else if (c === '"' || c === "'") {
        quote = c;
        attrStart = k + 1;
      } else if (c === '>') {
        break;
      }
      k++;
    }
    if (k >= n) break;
    if (quote !== '') quoted.push([attrStart, k]);
    let pos = kept;
    for (const [a, b] of quoted) {
      out += html.slice(pos, a) + ' '.repeat(b - a);
      pos = b;
    }
    out += html.slice(pos, k + 1);
    kept = k + 1;
    i = k + 1;
    if ((name === 'script' || name === 'style') && html[i - 2] !== '/') {
      const closer = new RegExp(`</${name}\\s*>`, 'gi');
      closer.lastIndex = i;
      const m = closer.exec(html);
      if (!m) break; // unclosed: the rest is left as it is
      i = m.index + m[0].length;
    }
  }
  return out + html.slice(kept);
}

/** Drop HTML comments, so tag-like text inside them is neither a tag nor page text. */
function withoutComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, ' ');
}

/**
 * Drop each element of the given kinds, opener to its nearest closing tag; an element with no closing tag
 * is left as it is. Once a closing tag is missing, every later opener of that kind lacks one too, so it is
 * looked for once: a page with thousands of unclosed script tags costs one pass, not one pass per tag.
 */
function withoutElements(html: string, tags: readonly string[]): string {
  const masked = blankNonMarkup(html);
  const opener = new RegExp(`<(${tags.join('|')})\\b`, 'gi');
  const unclosed = new Set<string>();
  let out = '';
  let kept = 0;
  for (let m = opener.exec(masked); m; m = opener.exec(masked)) {
    const tag = m[1].toLowerCase();
    if (unclosed.has(tag)) continue;
    const closer = new RegExp(`</${tag}>`, 'gi');
    closer.lastIndex = m.index;
    const end = closer.exec(masked);
    if (!end) {
      unclosed.add(tag);
      continue;
    }
    out += html.slice(kept, m.index) + ' ';
    kept = end.index + end[0].length;
    opener.lastIndex = kept;
  }
  return out + html.slice(kept);
}

// A removed element leaves this marker instead of a plain space, so the text on either side of it is not
// joined back into one phrase ("blocked <code>on port 443</code> by network security" must not read as
// "blocked by network security").
const REMOVED_ELEMENT = '\uFFFC';

/**
 * Drop each outermost element of the given kinds, pairing nested openers and closers, so a quotation
 * inside a quotation does not end the outer one early. An opener with no closing tag is left as text.
 * One pass per tag kind.
 */
function withoutNestedElements(html: string, tags: readonly string[], replacement = REMOVED_ELEMENT): string {
  let out = html;
  for (const tag of tags) {
    const masked = blankNonMarkup(out);
    const token = new RegExp(`<${tag}(?=[\\s/>])|</${tag}>`, 'gi');
    const open: number[] = [];
    const dropped: Array<[number, number]> = [];
    for (let m = token.exec(masked); m; m = token.exec(masked)) {
      if (m[0][1] !== '/') {
        open.push(m.index);
        continue;
      }
      const start = open.pop();
      if (start === undefined) continue;
      // Pairs closed earlier that start after this opener sit inside it.
      while (dropped.length > 0 && dropped[dropped.length - 1][0] > start) dropped.pop();
      dropped.push([start, m.index + m[0].length]);
    }
    let next = '';
    let kept = 0;
    for (const [start, end] of dropped) {
      next += out.slice(kept, start) + replacement;
      kept = end;
    }
    out = next + out.slice(kept);
  }
  return out;
}

/** The visible text of a page, so a notice split by inline markup (`enable <b>JavaScript</b>`) still reads as one. */
function visibleText(html: string, maxChars = 32768): string {
  return withoutComments(withoutElements(html.slice(0, maxChars), ['script', 'style']))
    .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Text with the passages inside double quotation marks removed: someone quoting a block message is not blocked. */
function withoutQuotedPassages(text: string): string {
  return text.replace(/["“][^"“”]{1,200}["”]/g, ' ');
}

// A block headline is the whole text of one element ("Request Blocked", "Sorry, you have been blocked",
// the banners in the shared catalog), not a phrase inside a sentence.
const BLOCK_HEADLINE =
  /^(?:sorry,?\s+)?(?:request blocked|you(?:\s+have|'ve|’ve)\s+been\s+blocked|(?:you(?:\s+have|'ve|’ve)\s+been\s+)?blocked by network security|whoa there,\s*partner|access to this page has been denied|our cdn was unable to reach our servers)[.!]*$/i;
// The second sign a block page carries beside its headline: a Ray ID or reference ID value to quote to
// support ("Ray ID: 8f9e7d6c"), or the "blocked by mistake, file a ticket" line. Prose that only names
// the ID ("include the Ray ID shown at the bottom") does not count.
const BLOCK_PAGE_SIGN = /\b(?:ray|reference) id(?:\s*[:#]\s*#?|\s+#?)(?=[a-z0-9-]*\d)[a-z0-9][a-z0-9-]{3,}\b|\bblocked by mistake\b/i;
// Elements whose text is someone else's words or sample output, not the page's own message.
const QUOTING_ELEMENTS = ['blockquote', 'q', 'pre', 'code'] as const;

/** Like visibleText, but with sample and quotation elements dropped, so a page showing a block message as an example is not blocked. */
function visibleTextWithoutQuotingElements(html: string, maxChars = 32768): string {
  // Strip scripts and styles first: tag-like strings inside them are not elements and must not pair with real ones.
  const withoutScripts = withoutComments(withoutElements(html.slice(0, maxChars), ['script', 'style']));
  return visibleText(withoutNestedElements(withoutScripts, QUOTING_ELEMENTS), maxChars);
}
// Inline tags join their text to the element around them; every other tag ends one block of text.
const INLINE_TAG = /<\/?(?:a|abbr|b|bdi|bdo|cite|data|dfn|em|font|i|kbd|mark|s|small|span|strong|sub|sup|time|u|var|wbr)\b[^>]*>/gi;
// The reported block page has 730 characters of text. A page with more than this is not checked.
const BLOCK_PAGE_MAX_TEXT = 2000;

// The most lines a headline split by line breaks spans: one word per line of the longest headline,
// "Our CDN was unable to reach our servers".
const HEADLINE_MAX_LINES = 8;

/** The lines of text of each block-level element, inline markup joined; a line break starts a new line. */
function textBlocks(html: string): string[][] {
  // A plain space here: a headline like "Request blocked<code>details</code>" must still read as the
  // headline once the trailing element is dropped.
  return withoutNestedElements(withoutComments(withoutElements(html, ['script', 'style'])), QUOTING_ELEMENTS, ' ')
    .replace(INLINE_TAG, '')
    .replace(/&nbsp;/gi, ' ')
    .split(/<(?!br\b)[^>]*>/i)
    .map((block) =>
      block
        .split(/<br\b[^>]*>/i)
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter((line) => line !== ''),
    )
    .filter((lines) => lines.length > 0);
}

/** Do up to HEADLINE_MAX_LINES consecutive lines of one element, joined, read as a block headline? */
function hasHeadline(lines: string[]): boolean {
  for (let start = 0; start < lines.length; start++) {
    let text = '';
    for (let end = start; end < Math.min(lines.length, start + HEADLINE_MAX_LINES); end++) {
      text = text === '' ? lines[end] : `${text} ${lines[end]}`;
      if (BLOCK_HEADLINE.test(text)) return true;
    }
  }
  return false;
}

/**
 * After a challenge was reported as passed, is the page a block page rather than the real content?
 * The clear-check looks for challenge markers, and a block page has none, so it reads as a pass
 * (issue #853). A short page whose own headline is block wording and that carries a second block-page sign.
 */
export function isBlockPageAfterPass(html: string | null | undefined): boolean {
  if (!html) return false;
  // The whole document: a large real page can open with 32KB of head markup and almost no text.
  if (visibleText(html, html.length).length >= BLOCK_PAGE_MAX_TEXT) return false;
  const blocks = textBlocks(html);
  if (!blocks.some(hasHeadline)) return false;
  return BLOCK_PAGE_SIGN.test(blocks.flat().join(' '));
}

/**
 * Flag a body that came back as a block page instead of the real content, so
 * the fetch result can say so without turning into an error (issue #650).
 *
 * Reuses the existing detectors rather than adding markers:
 *   - 'challenge'   : the shared challenge classifier fires (vendor markers,
 *                     `cf-mitigated`, low-density wall at an anti-bot status).
 *                     This is checked first because a result with no body at
 *                     all, such as a PDF through the TLS tier, still has headers.
 *   - 'block_page'  : a near-empty body that carries a known block banner
 *                     ("blocked by network security", "whoa there, partner").
 *   - 'js_required' : a near-empty body that says the page cannot continue
 *                     without JavaScript. At 2xx the same stub is an ordinary
 *                     SPA shell (already reported as `js_required`), not a block.
 *
 * The text checks need a near-empty body, and a status that makes sense of it:
 *   - An error status: both checks run.
 *   - A 2xx status the origin really returned: neither runs, so a short page
 *     that merely quotes a block phrase keeps its content unflagged.
 *   - A placeholder status (`statusUnknown`, as in stealth mode): only the
 *     banner check runs, and a banner inside quotation marks or sample and
 *     quotation elements (`pre`, `code`, `blockquote`, `q`) is ignored. The
 *     JavaScript check stays off because it cannot tell a SPA shell from a block.
 */
export function detectBlockedPage(
  statusCode: number,
  html: string | null | undefined,
  headers?: Record<string, string>,
  options?: BlockedPageOptions,
): BlockedInfo | undefined {
  if (isChallengeResponse(statusCode, html, headers)) return { reason: 'challenge' };
  if (!html || !isNearEmptyBody(html)) return undefined;

  const text = visibleText(html);
  if (statusCode >= 400) {
    // The shared classifier trusts DataDome's headers only on 403, 429 and 503, but it also answers
    // with a 401 and a near-empty "enable JS" stub.
    if (hasDataDomeBlockFlag(headers)) return { reason: 'challenge' };
    if (detectAntiBotBlock(html)) return { reason: 'block_page' };
    if (JS_WALL.test(text)) return { reason: 'js_required' };
    return undefined;
  }
  if (
    options?.statusUnknown &&
    detectAntiBotBlock(withoutQuotedPassages(visibleTextWithoutQuotingElements(html)))
  ) {
    return { reason: 'block_page' };
  }
  return undefined;
}
