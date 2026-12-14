// drop passages that are too short to be useful evidence.
const MIN_EVIDENCE_EXCERPT_CHARS = 40;
// drop passages where markdown-link markup dominates the body.
const MAX_LINK_MARKUP_RATIO = 0.5;

// Returns true when the excerpt is genuine prose worth surfacing as evidence.
// Filters out (a) too-short snippets and (b) chunks that are mostly markdown
// link markup `[text](url)` — both common when extraction lands on
// nav/footer/sidebar blocks instead of real content.
export function isUsefulEvidenceExcerpt(excerpt: string): boolean {
  const trimmed = excerpt.trim();
  if (trimmed.length < MIN_EVIDENCE_EXCERPT_CHARS) return false;
  // Match both markdown links `[text](url)` and bare URLs.
  const linkChars = (trimmed.match(/\[[^\]]*\]\([^)]*\)|https?:\/\/\S+/g) ?? [])
    .reduce((acc, match) => acc + match.length, 0);
  if (linkChars / trimmed.length > MAX_LINK_MARKUP_RATIO) return false;
  return true;
}
