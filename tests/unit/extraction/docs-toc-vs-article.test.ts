import { describe, it, expect } from 'vitest';
import { extractContent } from '../../../src/extraction/pipeline.js';

// Fumadocs-style page: the article's utility classes mention "sidebar" in a
// state variant, and a TOC column sits beside <main>.
const para = (s: string) => `<p>${s} ${'detail '.repeat(30)}</p>`;
const tocLinks = Array.from(
  { length: 25 },
  (_, i) => `<a href="#s${i}">Symptom ${i}: a component failed during setup, is it broken?</a>`,
).join('');
const html =
  `<html><head><title>Troubleshooting</title></head><body>` +
  `<div id="layout"><div data-toc-popover>${tocLinks}</div><main><article id="nd-page" class="flex min-w-0 xl:pt-14 md:in-data-[sidebar-collapsed=true]:pt-16"><h1>Troubleshooting</h1>` +
  `<div class="prose"><h2 id="first">First problem</h2>${para('First body text.')}` +
  `<h2 id="perm">Your agent keeps asking permission</h2>${para('Approve the tool once.')}` +
  `</div></article></main>` +
  `<div id="nd-toc">${tocLinks}</div></div>` +
  `<script>self.__next_f.push([1,"${'x'.repeat(70000)}"])</script>` +
  `</body></html>`;

describe('docs pages with a TOC column and sidebar-variant utility classes', () => {
  it('returns the article body rather than the table of contents', async () => {
    const r = await extractContent(html, 'https://docs.example.com/troubleshooting/');
    expect(r.markdown).toContain('Approve the tool once.');
  });

  it('matches the named section', async () => {
    const r = await extractContent(html, 'https://docs.example.com/troubleshooting/', {
      section: 'Your agent keeps asking permission',
    });
    expect(r.markdown).toContain('Approve the tool once.');
    expect(r.markdown).not.toContain('First body text.');
  });
});
