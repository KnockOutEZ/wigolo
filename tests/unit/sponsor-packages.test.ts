import { describe, it, expect } from 'vitest';
// A sponsor pays for a package, not for "everything": each surface shows only
// the sponsors whose package includes it, and stops when the package ends.
import {
  MAX_README_BANNERS,
  README_BANNER_END,
  README_BANNER_START,
  SPONSORS,
  SPONSOR_SURFACES,
  getSponsor,
  readmeBannerBlock,
  sponsorLink,
  sponsorReleaseLine,
  sponsorsOn,
  type Sponsor,
} from '../../site/src/lib/sponsors';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file: string): string => readFileSync(join(process.cwd(), file), 'utf8');
const DAY = new Date('2030-06-15T12:00:00Z');

const example = (over: Partial<Sponsor> = {}): Sponsor => ({
  slug: 'example-co',
  name: 'Example Co',
  description: 'A placeholder company.',
  url: 'https://example.com/?utm_source=wigolo',
  logo: { light: '/sponsors/x.svg', dark: '/sponsors/x-dark.svg', width: 10, height: 10 },
  since: '2030',
  surfaces: ['readme-header', 'readme-banner'],
  banner: { light: '/sponsors/x-banner.png', dark: '/sponsors/x-banner-dark.png', width: 1600, height: 320 },
  ...over,
});

describe('sponsorsOn', () => {
  it('lists a sponsor only on the surfaces its package includes', () => {
    const s = example({ surfaces: ['readme-header'] });
    expect(sponsorsOn('readme-header', DAY, [s])).toEqual([s]);
    expect(sponsorsOn('release', DAY, [s])).toEqual([]);
  });

  it('shows a sponsor through its whole last day and not after', () => {
    // The end date is the last day paid for. Dropping it a day early breaks the
    // agreement; keeping it longer gives a placement away.
    const s = example({ ends: '2030-06-15' });
    expect(sponsorsOn('readme-header', new Date('2030-06-15T23:59:59Z'), [s])).toEqual([s]);
    expect(sponsorsOn('readme-header', new Date('2030-06-16T00:00:00Z'), [s])).toEqual([]);
  });

  it('rejects an end date it cannot read instead of running the package forever', () => {
    for (const ends of ['June 15', '2030-02-31', '15/06/2030']) {
      expect(() => sponsorsOn('readme-header', DAY, [example({ ends })]), ends).toThrow(/end date/);
    }
  });

  it('keeps the current sponsors on the placements they already had, in the same order', () => {
    // These three agreed their placements before packages existed.
    for (const surface of ['readme-header', 'readme-section', 'website', 'sponsors-page', 'release'] as const) {
      expect(sponsorsOn(surface, new Date('2027-01-01T00:00:00Z')).map((s) => s.slug), surface).toEqual([
        'testmu',
        'agentapigate',
        'byteful',
      ]);
    }
  });

  it('credits only sponsors with a running release placement in release notes', () => {
    const on = example({ slug: 'on', name: 'On', surfaces: ['release'] });
    const ended = example({ slug: 'ended', name: 'Ended', surfaces: ['release'], ends: '2030-06-14' });
    const other = example({ slug: 'other', name: 'Other', surfaces: ['website'] });
    const line = sponsorReleaseLine(DAY, [on, ended, other]);
    expect(line).toContain('[On](https://go.wigolo.app/on?ref=release)');
    expect(line).not.toMatch(/Ended|Other/);
    expect(sponsorReleaseLine(DAY, [ended, other])).toBe('');
  });
});

describe('README banner', () => {
  it('renders nothing when nobody has a banner', () => {
    expect(readmeBannerBlock(DAY, [example({ surfaces: ['readme-header'] })])).toBe('');
    expect(readmeBannerBlock(DAY, [example({ ends: '2030-06-14' })])).toBe('');
  });

  it('renders both themes, a "sponsored" label and the tracked link', () => {
    const html = readmeBannerBlock(DAY, [example()]);
    expect(html).toContain('<sub>sponsored</sub>');
    expect(html).toContain('href="https://go.wigolo.app/example-co?ref=readme-banner"');
    expect(html).toContain('srcset="assets/sponsors/x-banner-dark.png"');
    expect(html).toContain('src="assets/sponsors/x-banner.png"');
    expect(html).toContain('alt="Example Co"');
  });

  it('refuses more banners than the README has room for', () => {
    const many = Array.from({ length: MAX_README_BANNERS + 1 }, (_, i) => example({ slug: `s${i}` }));
    expect(() => readmeBannerBlock(DAY, many)).toThrow(/at most 2/);
    expect(readmeBannerBlock(DAY, many.slice(1)).match(/ref=readme-banner/g)).toHaveLength(2);
  });

  it('refuses a banner placement that has no artwork', () => {
    expect(() => readmeBannerBlock(DAY, [example({ banner: undefined })])).toThrow(/example-co/);
  });

  it('escapes a sponsor name so it cannot break the README markup', () => {
    expect(readmeBannerBlock(DAY, [example({ name: 'A "B" <C> & D' })])).toContain('alt="A &quot;B&quot; &lt;C&gt; &amp; D"');
  });
});

describe('published pages match the registry', () => {
  const readme = read('README.md');

  it('README has one banner slot, filled exactly as the registry says', () => {
    const start = readme.indexOf(README_BANNER_START);
    const end = readme.indexOf(README_BANNER_END);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(readme.indexOf(README_BANNER_START, start + 1)).toBe(-1);
    const slot = readme.slice(start + README_BANNER_START.length, end).trim();
    // A banner that ended but is not removed yet is also accepted, so an end
    // date passing never turns CI red for an unrelated change.
    const shown = SPONSORS.filter((s) => slot.includes(sponsorLink(s.slug, 'readme-banner')));
    expect(slot).toBe(readmeBannerBlock(new Date(0), shown));
    for (const s of sponsorsOn('readme-banner')) expect(shown, s.slug).toContain(s);
  });

  it('README and SPONSORS.md show no one a placement they do not have', () => {
    for (const s of SPONSORS) {
      const expected = [
        ['readme-header', readme.includes(sponsorLink(s.slug, 'readme-top'))],
        ['readme-section', readme.includes(`${sponsorLink(s.slug, 'readme')}"`)],
        ['sponsors-page', read('SPONSORS.md').includes(sponsorLink(s.slug, 'sponsors-page'))],
      ] as const;
      for (const [surface, shown] of expected) {
        const active = sponsorsOn(surface, new Date(), [s]).length === 1;
        // A placement that ended may still be on the page, or already be gone.
        if (s.surfaces.includes(surface) && !active) continue;
        expect(shown, `${s.slug} on ${surface}`).toBe(active);
      }
    }
  });

  it('every sponsor has a readable end date, known surfaces and banner files when sold one', () => {
    for (const s of SPONSORS) {
      expect(() => sponsorsOn('website', new Date(), [s])).not.toThrow();
      for (const surface of s.surfaces) expect(SPONSOR_SURFACES).toContain(surface);
      if (!s.surfaces.includes('readme-banner')) continue;
      expect(s.banner, s.slug).toBeDefined();
      for (const path of [s.banner!.light, s.banner!.dark]) {
        expect(existsSync(join(process.cwd(), 'assets', path)), path).toBe(true);
      }
    }
  });

  it('an ended sponsor still resolves, so links in old release notes keep working', () => {
    for (const s of SPONSORS) expect(getSponsor(s.slug)).toBe(s);
  });
});
