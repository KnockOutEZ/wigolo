import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectBlockedPage, isBlockPageAfterPass } from '../../../src/fetch/blocked-page.js';

const fixture = (dir: string, name: string) =>
  readFileSync(join(__dirname, '../../fixtures', dir, name), 'utf-8');
const blockPage = (name: string) => fixture('blocked-pages', name);
const spaShell = (name: string) => fixture('spa-shells', name);

describe('detectBlockedPage', () => {
  describe('block pages', () => {
    it('flags the Reddit "blocked by network security" 403 as block_page', () => {
      expect(detectBlockedPage(403, blockPage('reddit-403.html'))).toEqual({ reason: 'block_page' });
    });

    it('flags the Quora 404 "enable Javascript" stub as js_required', () => {
      expect(detectBlockedPage(404, blockPage('quora-404-enable-js.html'))).toEqual({ reason: 'js_required' });
    });

    it('flags the Cloudflare "Attention Required!" 403 as challenge', () => {
      expect(detectBlockedPage(403, blockPage('cloudflare-403-blocked.html'))).toEqual({ reason: 'challenge' });
    });

    it('flags a 200 response marked by the cf-mitigated header as challenge', () => {
      const html = blockPage('short-ok.html');
      expect(detectBlockedPage(200, html, { 'cf-mitigated': 'challenge' })).toEqual({ reason: 'challenge' });
    });

    it('flags a response with no body at all when the cf-mitigated header marks a challenge', () => {
      // a PDF served through the TLS tier has empty html but keeps its headers
      expect(detectBlockedPage(200, '', { 'cf-mitigated': 'challenge' })).toEqual({ reason: 'challenge' });
      expect(detectBlockedPage(200, undefined, { 'CF-Mitigated': 'challenge' })).toEqual({ reason: 'challenge' });
    });

    it('flags "enable JavaScript to continue" on an error status as js_required', () => {
      const html = '<html><body><p>Please enable JavaScript to continue.</p></body></html>';
      expect(detectBlockedPage(403, html)).toEqual({ reason: 'js_required' });
    });

    it('flags the same notice when inline markup splits it', () => {
      const html = '<html><body><p>Please enable <b>JavaScript</b> to continue.</p></body></html>';
      expect(detectBlockedPage(404, html)).toEqual({ reason: 'js_required' });
    });

    it('flags a block banner when the status is only a placeholder (stealth mode)', () => {
      const html = blockPage('reddit-403.html');
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toEqual({ reason: 'block_page' });
    });

    it('flags the 401 "enable JS" stub by DataDome\'s block flag as challenge', () => {
      // a 401 is not one of the anti-bot statuses the shared classifier trusts DataDome's headers on
      const headers = { 'x-dd-b': '1', 'x-datadome': 'protected' };
      expect(detectBlockedPage(401, blockPage('datadome-401.html'), headers)).toEqual({ reason: 'challenge' });
    });

    it('flags the same stub as js_required when the headers are gone', () => {
      expect(detectBlockedPage(401, blockPage('datadome-401.html'))).toEqual({ reason: 'js_required' });
    });
  });

  describe('normal pages (negative controls)', () => {
    it('does not flag a short ordinary 200 page', () => {
      expect(detectBlockedPage(200, blockPage('short-ok.html'))).toBeUndefined();
    });

    it('does not flag a short real 404 page', () => {
      expect(detectBlockedPage(404, blockPage('short-404.html'))).toBeUndefined();
    });

    it('does not flag a thin 200 page', () => {
      expect(detectBlockedPage(200, spaShell('thin-content.html'))).toBeUndefined();
    });

    it('does not flag a 200 SPA shell that asks for JavaScript', () => {
      expect(detectBlockedPage(200, spaShell('noscript-required.html'))).toBeUndefined();
    });

    it('does not flag a full article that quotes a block phrase', () => {
      const html = spaShell('normal-page.html').replace(
        '</article>',
        '<p>One reader reported seeing "blocked by network security" on another site.</p></article>',
      );
      expect(detectBlockedPage(200, html)).toBeUndefined();
    });

    it('does not flag a substantive 403 page', () => {
      expect(detectBlockedPage(403, spaShell('normal-page.html'))).toBeUndefined();
    });

    it('returns undefined for an empty body without a challenge header', () => {
      expect(detectBlockedPage(403, '')).toBeUndefined();
      expect(detectBlockedPage(200, '', {})).toBeUndefined();
    });

    it('does not flag a short 200 page that quotes a block phrase', () => {
      expect(detectBlockedPage(200, blockPage('short-quote.html'))).toBeUndefined();
    });

    it('still flags the same phrase as block_page on an error status', () => {
      expect(detectBlockedPage(403, blockPage('short-quote.html'))).toEqual({ reason: 'block_page' });
    });

    it('does not flag a short real 404 that has a generic noscript notice', () => {
      expect(detectBlockedPage(404, blockPage('short-404-noscript.html'))).toBeUndefined();
    });

    it('does not flag a short real 404 just because DataDome protects the site', () => {
      const html = blockPage('short-404.html');
      expect(detectBlockedPage(404, html, { 'x-datadome': 'protected' })).toBeUndefined();
      expect(detectBlockedPage(404, html, { 'x-dd-b': '0' })).toBeUndefined();
    });

    it('does not use DataDome\'s block flag on a 200', () => {
      expect(detectBlockedPage(200, blockPage('short-ok.html'), { 'x-dd-b': '1' })).toBeUndefined();
    });

    it('does not flag a substantive 401 page that carries the DataDome block flag', () => {
      // on a status the shared classifier does not cover, the flag only counts together with a near-empty body
      const html = `<html><body><p>${'The account page needs a sign-in. '.repeat(40)}</p></body></html>`;
      expect(detectBlockedPage(401, html, { 'x-dd-b': '1' })).toBeUndefined();
    });

    it('does not flag a short 403 from a sign-in gate, on purpose', () => {
      // "Access denied, sign in to view" is a login wall, not a bot check: the
      // page asks for credentials the caller can supply, so it is not a block page.
      expect(detectBlockedPage(403, blockPage('signin-403.html'))).toBeUndefined();
    });

    it('does not flag a block banner on a 200 the origin really returned', () => {
      expect(detectBlockedPage(200, blockPage('reddit-403.html'))).toBeUndefined();
    });

    it('does not flag a quoted block phrase when the status is only a placeholder', () => {
      const html = blockPage('short-quote.html');
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toBeUndefined();
    });

    it('does not flag a block banner inside a code sample when the status is only a placeholder', () => {
      const html = '<html><head><title>Help</title></head><body><pre>Access to this page has been denied</pre></body></html>';
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toBeUndefined();
    });

    it('does not join text across a removed code sample into a block banner', () => {
      const html = '<html><body><p>The server was blocked <code>on port 443</code> by network security.</p></body></html>';
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toBeUndefined();
    });

    it('still flags a block banner when scripts contain tag-like strings around it', () => {
      const html =
        "<html><head><script>var open = '<pre>';</script></head>" +
        '<body><h1>Access to this page has been denied</h1>' +
        "<script>var close = '</pre>';</script></body></html>";
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toEqual({ reason: 'block_page' });
    });

    it('still flags a block banner when sample tags sit in HTML comments around it', () => {
      const html = '<html><body><!-- <pre> --><h1>Access to this page has been denied</h1><!-- </pre> --></body></html>';
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toEqual({ reason: 'block_page' });
    });

    it('still flags a block banner when sample tags sit in attribute values around it', () => {
      const html =
        '<html><body><div data-example="<pre>"><h1>Access to this page has been denied</h1></div>' +
        '<span data-example="</pre>"></span></body></html>';
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toEqual({ reason: 'block_page' });
    });

    it('does not flag an ordinary short page when the status is only a placeholder', () => {
      const html = blockPage('short-ok.html');
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toBeUndefined();
    });

    it('does not flag a JavaScript-required shell when the status is only a placeholder', () => {
      const html = spaShell('noscript-required.html');
      expect(detectBlockedPage(200, html, undefined, { statusUnknown: true })).toBeUndefined();
    });
  });
});

describe('isBlockPageAfterPass', () => {
  it('flags the "Request Blocked" page that came back after a reported pass', () => {
    expect(isBlockPageAfterPass(blockPage('request-blocked-after-pass.html'))).toBe(true);
  });

  it('flags the classic "Sorry, you have been blocked" page', () => {
    expect(isBlockPageAfterPass(blockPage('cloudflare-403-blocked.html'))).toBe(true);
  });

  it('flags the network-security block banner', () => {
    expect(isBlockPageAfterPass(blockPage('reddit-403.html'))).toBe(true);
  });

  it('flags a "Request Blocked" page that never says "you have been blocked"', () => {
    expect(isBlockPageAfterPass('<html><body><h1>Request Blocked</h1><p>The request was rejected by the security policy. Reference ID: 77f0</p></body></html>')).toBe(true);
  });

  it('flags a block headline written with a typographic apostrophe', () => {
    expect(isBlockPageAfterPass('<html><body><h1>You’ve been blocked</h1><p>Ray ID: 1a2b</p></body></html>')).toBe(true);
  });

  it.each([
    'whoa there, partner!',
    'Access to this page has been denied.',
    'Our CDN was unable to reach our servers.',
  ])('flags the catalog block banner "%s", which has no block headline', (banner) => {
    expect(isBlockPageAfterPass(`<html><body><h1>${banner}</h1><p>Reference ID: 77f0</p></body></html>`)).toBe(true);
  });

  it('measures the whole page, so a long article behind 31KB of head markup is not a block page', () => {
    // The headline and a Ray ID sit inside the first 32KB and the article body runs past it.
    const head = '<link rel="preload" href="/assets/chunk-0123456789abcdef.js" as="script">'.repeat(420);
    const article =
      `<html><head>${head}</head><body><article><h1>You've been blocked</h1><p>Ray ID: 8f9e7d6c</p>` +
      '<p>Firewalls block traffic for many reasons, and this long guide explains each one in turn. </p>'.repeat(40) +
      '</article></body></html>';
    expect(article.indexOf('<h1>')).toBeLessThan(32768);
    expect(article.indexOf('<h1>')).toBeGreaterThan(30000);
    expect(isBlockPageAfterPass(article)).toBe(false);
  });

  it('does not flag a short ordinary page', () => {
    expect(isBlockPageAfterPass(blockPage('short-ok.html'))).toBe(false);
  });

  it('does not flag a short page that quotes a block phrase', () => {
    expect(isBlockPageAfterPass(blockPage('short-quote.html'))).toBe(false);
  });

  it('does not flag a full article that uses block-page wording', () => {
    const article =
      '<html><body><article><h1>Why sites block scrapers</h1>' +
      ('<p>Many readers write in after a page told them "Request blocked" or that you have been blocked. ' +
        'This guide walks through why that happens and what an operator can change. </p>').repeat(12) +
      '</article></body></html>';
    expect(isBlockPageAfterPass(article)).toBe(false);
  });

  it('stays linear on hostile markup', () => {
    // 4,000 unclosed script tags: a strip that rescans the rest of the page once
    // per tag takes seconds on 4MB.
    const hostile = '<html><body><!-- blocked -->' + '<script>x'.repeat(4000) + 'a'.repeat(4_000_000) + '</body></html>';
    const started = performance.now();
    expect(isBlockPageAfterPass(hostile)).toBe(false);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('still drops script text when a later script tag is left open', () => {
    const html = `<html><body><h1>Request Blocked</h1><p>Ray ID: 8f9e7d6c</p><script>${'var a = 1; '.repeat(300)}</script><script>x</body></html>`;
    expect(isBlockPageAfterPass(html)).toBe(true);
  });

  it('reads a style tag inside a script as script text, not as an element', () => {
    const html = '<html><body><script>var s = "<style>";</script><h1>Request Blocked</h1><p>Ray ID: 8f9e7d6c</p><style>h1{}</style></body></html>';
    expect(isBlockPageAfterPass(html)).toBe(true);
  });

  it('leaves a word break where a script element was removed', () => {
    expect(isBlockPageAfterPass('<html><body><h1>Request<script>x()</script>blocked</h1><p>Ray ID: 8f9e7d6c</p></body></html>')).toBe(true);
  });

  it('does not flag a short article whose long quotation contains block wording', () => {
    const quote = 'Request Blocked. ' + 'The operator explained at length why the firewall rejected the traffic that morning, '.repeat(3);
    const html = `<html><body><article><h1>Incident review</h1><p>The status page read: "${quote}" Service was restored within the hour.</p></article></body></html>`;
    expect(quote.length).toBeGreaterThan(200);
    expect(isBlockPageAfterPass(html)).toBe(false);
  });

  // A real pass can land on a short page that talks about blocking. None of these is a block page:
  // the block wording sits in prose, a quotation block or a code block, never as a headline on its own.
  it.each([
    ['after-pass-help-article.html', 'a help article titled "How do I resolve the 403 Request blocked error"'],
    ['after-pass-cdn-troubleshooting.html', 'a troubleshooting page that mentions the headline, a Ray ID and "unable to access"'],
    ['after-pass-security-blog.html', 'a short security blog post'],
    ['after-pass-news-brief.html', 'a news brief about blocked accounts'],
    ['after-pass-social-profile.html', 'a social profile that says "You\'ve been blocked by @someone"'],
    ['after-pass-bot-docs.html', 'bot-protection docs that show the block page text'],
  ])('does not flag %s (%s)', (fixture) => {
    expect(isBlockPageAfterPass(blockPage(fixture))).toBe(false);
  });

  it('does not flag a headline on its own when nothing else on the page is a block-page sign', () => {
    expect(isBlockPageAfterPass('<html><body><h1>Request blocked</h1><p>Your order was held for review. We will email you.</p></body></html>')).toBe(false);
  });

  it('flags a reference ID written with a # before its value', () => {
    expect(
      isBlockPageAfterPass(
        '<html><body><h1>Access to this page has been denied</h1><p>Reference ID: #e5d8a4b0-1c2d-11ef-9a3b-0242ac120002</p></body></html>',
      ),
    ).toBe(true);
  });

  it('flags a headline with a trailing code element inside the same heading', () => {
    expect(isBlockPageAfterPass('<html><body><h1>Request blocked<code>details</code></h1><p>Ray ID: 1234</p></body></html>')).toBe(true);
  });

  it('flags a headline when sample tags sit in HTML comments around it', () => {
    expect(isBlockPageAfterPass('<html><body><!-- <pre> --><h1>Request blocked</h1><p>Ray ID: 1234</p><!-- </pre> --></body></html>')).toBe(true);
  });

  it('does not flag a block headline that sits in a quotation block, even next to a Ray ID', () => {
    expect(isBlockPageAfterPass('<html><body><h1>Support</h1><blockquote>Sorry, you have been blocked</blockquote><p>Ray ID: 8f9e7d6c</p></body></html>')).toBe(false);
  });

  it('does not let stray quotation marks in other elements hide the headline', () => {
    expect(isBlockPageAfterPass('<html><body><p>"Ref</p><h1>Request Blocked</h1><p>ID"</p><p>Ray ID: 8f9e7d6c5b4a</p></body></html>')).toBe(true);
  });

  it('does not flag a block headline inside an inline quotation, even next to a Ray ID', () => {
    expect(isBlockPageAfterPass('<html><body><p>The page said <q>Request blocked</q> and showed a Ray ID.</p></body></html>')).toBe(false);
  });

  it('flags a headline split by inline markup and a non-breaking space', () => {
    expect(isBlockPageAfterPass('<html><body><h1><span>Sorry,</span>&nbsp;you have been <b>blocked</b></h1><p>Ray ID: 8f9e7d6c</p></body></html>')).toBe(true);
  });

  it('drops a whole nested quotation, so a quoted line after the inner one is not the headline', () => {
    const html =
      '<html><body><h1>Support thread</h1><blockquote><blockquote>Earlier reply</blockquote><p>Request blocked</p></blockquote>' +
      '<p>Reference ID: 77f0a1</p></body></html>';
    expect(isBlockPageAfterPass(html)).toBe(false);
    const quotedFirst =
      '<html><body><h1>Support thread</h1><blockquote><p>Request blocked</p><blockquote>Earlier reply</blockquote></blockquote>' +
      '<p>Reference ID: 77f0a1</p></body></html>';
    expect(isBlockPageAfterPass(quotedFirst)).toBe(false);
  });

  it('stays linear on thousands of unclosed and stray quotation tags', () => {
    // About 500KB of tags and no text, so the size gate passes and the strip has to walk all of it. A strip
    // that rescans the rest of the page once per opener takes seconds here.
    const hostile =
      '<html><body><h1>Request blocked</h1><p>Ray ID: 8f9e7d6c</p>' +
      '<blockquote>'.repeat(25_000) + '</q>'.repeat(25_000) + '<code><code></code>'.repeat(6_000) + '</body></html>';
    const started = performance.now();
    expect(isBlockPageAfterPass(hostile)).toBe(true);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('does not read a longer tag name as a nested quotation opener', () => {
    const html =
      '<html><body><h1>Support thread</h1><blockquote><p>Request blocked</p><blockquote-note>Earlier reply</blockquote-note></blockquote>' +
      '<p>Reference ID: 77f0a1</p></body></html>';
    expect(isBlockPageAfterPass(html)).toBe(false);
  });

  it('still flags a headline followed by a line break and more text in the same element', () => {
    expect(isBlockPageAfterPass('<html><body><div>Request blocked<br>Reference ID: 77f0a1</div></body></html>')).toBe(true);
    expect(isBlockPageAfterPass('<html><body><div>Request<br>Blocked<br>Reference ID: 77f0a1</div></body></html>')).toBe(true);
    expect(isBlockPageAfterPass('<html><body><div>You have<br>been<br>blocked</div><p>Ray ID: 8f9e7d6c</p></body></html>')).toBe(true);
    expect(isBlockPageAfterPass('<html><body><h1>You<br>have<br>been<br>blocked</h1><p>Ray ID: 8f9e7d6c</p></body></html>')).toBe(true);
    const oneWordPerLine = 'Our CDN was unable to reach our servers.'.split(' ').join('<br>');
    expect(isBlockPageAfterPass(`<html><body><h1>${oneWordPerLine}</h1><p>Ray ID: 8f9e7d6c</p></body></html>`)).toBe(true);
  });

  it('flags a block headline split by a line break', () => {
    expect(isBlockPageAfterPass('<html><body><h1>Request<br>Blocked</h1><p>Reference ID: 77f0a1</p></body></html>')).toBe(true);
    expect(isBlockPageAfterPass('<html><body><h1>Sorry,<br/>you have been blocked</h1><p>Ray ID: 8f9e7d6c</p></body></html>')).toBe(true);
  });

  // A short real page whose heading is exactly a block phrase and that mentions a Ray ID or reference ID in
  // prose. Only an ID value shown on the page counts as the second sign.
  it.each([
    ['after-pass-help-heading.html', 'a help article headed "Request blocked"'],
    ['after-pass-forum-thread.html', 'a forum thread titled "Sorry, you have been blocked"'],
  ])('does not flag %s (%s)', (fixture) => {
    expect(isBlockPageAfterPass(blockPage(fixture))).toBe(false);
  });

  it('does not count a Ray ID mentioned in prose as the second sign', () => {
    expect(isBlockPageAfterPass('<html><body><h1>Request blocked</h1><p>Send us the Ray ID from the error page.</p></body></html>')).toBe(false);
    expect(isBlockPageAfterPass('<html><body><h1>Request blocked</h1><p>Ray ID: 8f9e7d6c</p></body></html>')).toBe(true);
  });

  it('does not flag an empty body', () => {
    expect(isBlockPageAfterPass('')).toBe(false);
    expect(isBlockPageAfterPass(undefined)).toBe(false);
  });
});
