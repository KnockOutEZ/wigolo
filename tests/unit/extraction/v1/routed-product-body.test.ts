import { describe, it, expect } from 'vitest';
import { routedExtract } from '../../../../src/extraction/v1/routed.js';

// Real extractors, no mocks: a shop page that ships a Product JSON-LD summary
// AND a rendered description with feature bullets (the shape of the LEGO
// product page in referee case shop-lego-eiffel). The fetch must return the
// description, not only the title/price/SKU summary.
const URL = 'https://shop.example.com/en-us/product/eiffel-tower-10307';

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'Eiffel tower',
  description: 'Build the ultimate version of one of the best-loved landmarks with this 10,001-piece model set for adults.',
  brand: { '@type': 'Brand', name: 'Bricks' },
  sku: '6379792',
  offers: { '@type': 'Offer', price: '629.99', priceCurrency: 'USD' },
};

function page(body: string): string {
  return `<!doctype html><html><head><title>Eiffel tower 10307</title>
<meta property="og:type" content="product">
<script type="application/ld+json">${JSON.stringify(JSON_LD)}</script></head>
<body><header><nav><a href="/">Home</a><a href="/themes">Themes</a></nav></header>
${body}
<footer><p>Copyright notice and legal links.</p></footer></body></html>`;
}

const RENDERED_BODY = `<main><h1>Eiffel tower</h1><p>$629.99</p>
<section><h2>Product details</h2>
<p>Take on the ultimate building project with this tall replica of the iron tower, built from more than ten thousand pieces over many relaxing evenings.</p>
<p>The model reproduces the lattice ironwork, the arches at its base and the antenna at its peak, and stands taller than any set before it.</p>
<ul>
<li>Esplanade has Parisian lampposts, benches, trees and shrubs</li>
<li>Upper portion features observation platforms and elevators</li>
<li>Includes a display plaque with facts about the landmark</li>
</ul>
<p>A rewarding project for adults who love architecture, travel and history, and a striking display piece for any room.</p>
</section></main>`;

describe('routedExtract — product page with a rendered body', () => {
  it('returns the description and feature text, not only the product summary', async () => {
    const result = await routedExtract({ html: page(RENDERED_BODY), url: URL });

    expect(result.markdown).toContain('Esplanade has Parisian lampposts, benches, trees and shrubs');
    expect(result.markdown).toContain('Upper portion features observation platforms and elevators');
    // The structured facts the summary carries are kept.
    expect(result.markdown).toContain('**SKU:** 6379792');
    expect(result.markdown).toContain('**Price:** USD 629.99');
  });

  it('returns just the summary when the page has no rendered body', async () => {
    const result = await routedExtract({ html: page('<div id="root"></div>'), url: URL });

    expect(result.markdown).toContain('**SKU:** 6379792');
    expect(result.markdown).not.toContain('Copyright notice');
    expect(result.markdown.length).toBeLessThan(300);
  });
});
