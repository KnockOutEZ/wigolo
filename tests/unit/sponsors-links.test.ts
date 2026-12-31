import { describe, it, expect } from 'vitest';
// The sponsor registry lives in the site package (it is rendered by the site
// and mirrored into the README). It is deliberately framework-free so the
// tracked-link contract can be tested here, in the repo's only test runner.
import {
  PLACEMENTS,
  SPONSORS,
  UNKNOWN_PLACEMENT,
  getSponsor,
  normalizePlacement,
  sponsorLink,
  legacyHopScript,
  sponsorReleaseLine,
  sponsorsOn,
  sponsorTargetUrl,
  type Sponsor,
} from '../../site/src/lib/sponsors';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const testmu = (): Sponsor => {
  const s = getSponsor('testmu');
  if (!s) throw new Error('testmu sponsor missing from the registry');
  return s;
};

const agentapigate = (): Sponsor => {
  const s = getSponsor('agentapigate');
  if (!s) throw new Error('agentapigate sponsor missing from the registry');
  return s;
};

const byteful = (): Sponsor => {
  const s = getSponsor('byteful');
  if (!s) throw new Error('byteful sponsor missing from the registry');
  return s;
};

describe('sponsor registry', () => {
  it('keeps the Byteful destination exactly as the sponsor supplied it', () => {
    // Byteful reports on utm_source=github and their own medium/campaign; the
    // hop must forward those untouched and only add utm_content.
    const s = byteful();
    expect(s.url).toBe(
      'https://byteful.com/?utm_source=github&utm_medium=github-sponsor&utm_campaign=wigolo_github_sponsorship',
    );
    const tagged = new URL(sponsorTargetUrl(s, 'readme-top'));
    expect(tagged.origin + tagged.pathname).toBe('https://byteful.com/');
    expect(tagged.searchParams.get('utm_source')).toBe('github');
    expect(tagged.searchParams.get('utm_medium')).toBe('github-sponsor');
    expect(tagged.searchParams.get('utm_campaign')).toBe('wigolo_github_sponsorship');
    expect(tagged.searchParams.get('utm_content')).toBe('readme-top');
  });

  it('carries the Byteful discount code users were promised', () => {
    // WIGOLO10 is part of the agreed copy; dropping it breaks the offer.
    expect(byteful().description).toContain('WIGOLO10');
  });

  it('keeps the destination the sponsor actually contracted for', () => {
    // These two UTMs were specified by the sponsor and their reporting keys on
    // them. If a future edit rewrites the URL, their attribution silently goes
    // to zero and we would only find out at renewal.
    const url = new URL(testmu().url);
    expect(url.origin + url.pathname).toBe('https://www.testmuai.com/');
    expect(url.searchParams.get('utm_source')).toBe('wigolo');
    expect(url.searchParams.get('utm_medium')).toBe('opensourcecollab');
  });

  it('keeps the AgentAPIGate destination exactly as the sponsor supplied it', () => {
    // Their reporting keys on all three UTMs, campaign included; the hop only
    // adds utm_content on top.
    const s = agentapigate();
    expect(s.url).toBe(
      'https://agentapigate.ai/?utm_source=wigolo&utm_medium=sponsor&utm_campaign=strat029',
    );
    const tagged = new URL(sponsorTargetUrl(s, 'readme'));
    expect(tagged.origin + tagged.pathname).toBe('https://agentapigate.ai/');
    expect(tagged.searchParams.get('utm_source')).toBe('wigolo');
    expect(tagged.searchParams.get('utm_medium')).toBe('sponsor');
    expect(tagged.searchParams.get('utm_campaign')).toBe('strat029');
    expect(tagged.searchParams.get('utm_content')).toBe('readme');
  });

  it('pins the AgentAPIGate slug and logo files the README and site reference', () => {
    // The slug is the published /go/agentapigate/ path in every placement; the
    // README points at the assets/ copies and the site at the public/ copies.
    const s = agentapigate();
    expect(s.slug).toBe('agentapigate');
    expect(s.logo).toEqual({
      light: '/sponsors/agentapigate.svg',
      dark: '/sponsors/agentapigate-dark.svg',
      width: 212,
      height: 38,
    });
    for (const dir of ['assets/sponsors', 'site/public/sponsors']) {
      for (const file of ['agentapigate.svg', 'agentapigate-dark.svg']) {
        expect(existsSync(join(process.cwd(), dir, file)), `${dir}/${file}`).toBe(true);
      }
    }
  });

  it('gives every sponsor a slug usable as a path segment and both logo themes', () => {
    for (const s of SPONSORS) {
      // The slug becomes /go/<slug>/ on a static host and an analytics path.
      expect(s.slug).toMatch(/^[a-z0-9-]+$/);
      // A single-theme logo goes invisible on one of GitHub's two themes.
      expect(s.logo.light).not.toBe(s.logo.dark);
      expect(s.description.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('sponsorTargetUrl', () => {
  it('tags the placement so README and site clicks are separable', () => {
    // This is the whole point of the hop: at renewal we need to say which
    // surface produced the traffic, not just that traffic happened.
    const readme = new URL(sponsorTargetUrl(testmu(), 'readme'));
    const home = new URL(sponsorTargetUrl(testmu(), 'site-home'));
    expect(readme.searchParams.get('utm_content')).toBe('readme');
    expect(home.searchParams.get('utm_content')).toBe('site-home');
  });

  it("preserves the sponsor's own UTMs while tagging", () => {
    const url = new URL(sponsorTargetUrl(testmu(), 'readme'));
    expect(url.searchParams.get('utm_source')).toBe('wigolo');
    expect(url.searchParams.get('utm_medium')).toBe('opensourcecollab');
  });

  it('adds utm_content exactly once, never duplicating a param', () => {
    const query = new URL(sponsorTargetUrl(testmu(), 'readme')).searchParams;
    expect(query.getAll('utm_content')).toHaveLength(1);
  });

  it('defers to a utm_content the sponsor set themselves', () => {
    // If a sponsor ships a URL that already carries utm_content, that value is
    // load-bearing in their funnel; overwriting it would corrupt their data.
    const withContent: Sponsor = {
      ...testmu(),
      url: 'https://example.com/?utm_source=wigolo&utm_content=their-own-campaign',
    };
    const url = new URL(sponsorTargetUrl(withContent, 'readme'));
    expect(url.searchParams.get('utm_content')).toBe('their-own-campaign');
  });
});

describe('normalizePlacement', () => {
  it('accepts every placement we actually publish', () => {
    // Guards against a link being tagged with a ref the normalizer rejects,
    // which would silently collapse that surface into "unknown".
    for (const p of PLACEMENTS) {
      expect(normalizePlacement(p)).toBe(p);
    }
  });

  it('refuses an unpublished ref instead of reflecting it', () => {
    // `ref` comes from the query string, so it is attacker-supplied. It flows
    // into an outbound URL and into our analytics path; reflecting it verbatim
    // would let anyone forge placements, pollute the sponsor's reporting, and
    // smuggle arbitrary text into both.
    for (const hostile of [
      'evil',
      '../../etc/passwd',
      'readme&utm_source=attacker',
      'readme ',
      'README',
      '<script>alert(1)</script>',
      'https://attacker.example',
      '',
      null,
      undefined,
    ]) {
      expect(normalizePlacement(hostile)).toBe(UNKNOWN_PLACEMENT);
    }
  });

  it('cannot inject extra query params into the sponsor destination', () => {
    const placement = normalizePlacement('readme&utm_medium=hijacked');
    const url = new URL(sponsorTargetUrl(testmu(), placement));
    expect(url.searchParams.get('utm_medium')).toBe('opensourcecollab');
    expect(url.searchParams.get('utm_content')).toBe(UNKNOWN_PLACEMENT);
  });
});

describe('sponsor links', () => {
  it('point at the one-hop redirect, tagged with the placement', () => {
    // go.wigolo.app answers with a single redirect to the sponsor. The link
    // is absolute so it works on GitHub-served surfaces as well as the site.
    expect(sponsorLink('testmu', 'readme')).toBe('https://go.wigolo.app/testmu?ref=readme');
  });
});

describe('published sponsor links', () => {
  it('tag every README and SPONSORS.md hop with a known sponsor and a published placement', () => {
    // A typo'd ref would pass the redirect but collapse that surface into
    // "unknown" — its clicks would vanish from the sponsor's report.
    const hops = ['README.md', 'SPONSORS.md'].flatMap((f) =>
      [...readFileSync(join(process.cwd(), f), 'utf8').matchAll(/go\.wigolo\.app\/([a-z0-9-]+)\?ref=([a-z0-9-]+)/g)].map(
        (m) => ({ file: f, slug: m[1], ref: m[2] }),
      ),
    );
    expect(hops.length).toBeGreaterThan(0);
    for (const h of hops) {
      expect(getSponsor(h.slug), `${h.file}: ${h.slug}`).toBeDefined();
      expect(normalizePlacement(h.ref), `${h.file}: ${h.ref}`).toBe(h.ref);
    }
  });

  it('puts the README top strip above the fold, before the first section', () => {
    // The strip is only worth selling if it sits in the header block, not
    // below the demo where most visitors never scroll.
    const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');
    const firstSection = readme.indexOf('\n## ');
    for (const s of sponsorsOn('readme-header')) {
      const strip = readme.indexOf(sponsorLink(s.slug, 'readme-top'));
      expect(strip, s.slug).toBeGreaterThan(-1);
      expect(strip, s.slug).toBeLessThan(firstSection);
    }
  });

  it('tag every hop anywhere in the repo with a published placement', () => {
    // Docs and examples link sponsors too. A ref outside PLACEMENTS (or none
    // at all) still forwards, but its clicks land in "unknown".
    const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
      .split('\0')
      // tests/ is skipped: this file names bare hop paths in its own prose.
      .filter((f) => /\.(md|mdx|tsx?|json|sh|html)$/.test(f) && !f.startsWith('tests/') && existsSync(join(process.cwd(), f)));
    const hop = new RegExp(`go\\.wigolo\\.app/(${SPONSORS.map((s) => s.slug).join('|')})(\\?ref=([a-z0-9-]+))?`, 'g');
    const hops = files.flatMap((f) =>
      [...readFileSync(join(process.cwd(), f), 'utf8').matchAll(hop)].map(
        (m) => ({ file: f, slug: m[1], ref: m[3] }),
      ),
    );
    expect(hops.some((h) => h.slug === 'agentapigate' && h.file.startsWith('docs/'))).toBe(true);
    for (const h of hops) {
      expect(h.ref, `${h.file}: ${h.slug} link without a ref`).toBeDefined();
      expect(normalizePlacement(h.ref), `${h.file}: ${h.ref}`).toBe(h.ref);
    }
  });

  it('never send a visitor through the old two-hop interstitial', () => {
    // wigolo.app/go/<slug>/ is a page that loads, waits on analytics and then
    // forwards. It stays up only so old links keep working; nothing we publish
    // may point at it.
    const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
      .split('\0')
      .filter((f) => /\.(md|mdx|tsx?|json|sh|html)$/.test(f) && !f.startsWith('tests/') && existsSync(join(process.cwd(), f)));
    const old = new RegExp(`wigolo\\.app/go/(${SPONSORS.map((s) => s.slug).join('|')})`);
    for (const f of files) {
      expect(readFileSync(join(process.cwd(), f), 'utf8'), f).not.toMatch(old);
    }
    expect(sponsorReleaseLine()).not.toMatch(old);
  });
});

describe('legacyHopScript', () => {
  // Runs the inline script the old wigolo.app/go/<slug>/ page ships, against a
  // fake location, and returns where it sent the visitor.
  const forward = (slug: string, search: string): string => {
    let to = '';
    const location = { search, replace: (url: string) => { to = url; } };
    new Function('location', legacyHopScript(slug))(location);
    return to;
  };

  it('sends an old link straight on to the one-hop redirect, placement intact', () => {
    // Old links live in past release notes and wherever sponsors copied them.
    // They must forward at once (no waiting on analytics) and keep their
    // placement, which go.wigolo.app counts.
    expect(forward('byteful', '?ref=release')).toBe('https://go.wigolo.app/byteful?ref=release');
  });

  it('forwards an old link that has no ref', () => {
    expect(forward('testmu', '')).toBe('https://go.wigolo.app/testmu');
  });

  it('cannot be steered off go.wigolo.app by the query string', () => {
    // The query is passed through for the redirect to validate; it must never
    // change the host or the sponsor.
    const to = new URL(forward('testmu', '?ref=x@evil.example/'));
    expect(to.origin).toBe('https://go.wigolo.app');
    expect(to.pathname).toBe('/testmu');
  });
});

describe('sponsorReleaseLine', () => {
  it('links each sponsor through the one-hop redirect tagged as a release placement', () => {
    const line = sponsorReleaseLine();
    for (const s of sponsorsOn('release')) {
      expect(line).toContain(`[${s.name}](https://go.wigolo.app/${s.slug}?ref=release)`);
    }
  });
});

describe('sponsor logos', () => {
  // Intrinsic size from the file itself: PNG IHDR, or an SVG's width/height.
  const sizeOf = (file: string): { width: number; height: number } => {
    const buf = readFileSync(file);
    if (buf.subarray(1, 4).toString() === 'PNG') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    const svg = buf.toString('utf8');
    const w = svg.match(/<svg[^>]*\bwidth="(\d+(?:\.\d+)?)"/);
    const h = svg.match(/<svg[^>]*\bheight="(\d+(?:\.\d+)?)"/);
    return { width: Number(w?.[1]), height: Number(h?.[1]) };
  };

  it('ship both themes in both the README assets and the site, at the declared size', () => {
    // A missing file is a broken image on GitHub or the site; a wrong size
    // squashes the logo or shifts the page while it loads.
    for (const s of SPONSORS) {
      for (const path of [s.logo.light, s.logo.dark]) {
        const file = path.replace(/^\/sponsors\//, '');
        for (const dir of ['assets/sponsors', 'site/public/sponsors']) {
          const size = sizeOf(join(process.cwd(), dir, file));
          expect(size.width / size.height, `${dir}/${file}`).toBeCloseTo(s.logo.width / s.logo.height, 2);
        }
      }
    }
  });
});
