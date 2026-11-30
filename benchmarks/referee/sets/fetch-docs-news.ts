import { fetchScorer } from '../fetch-score.js';
import type { RefereeSet, RefereeTask } from '../types.js';

type Kind = 'docs' | 'news' | 'code' | 'pdf';

interface Entry {
  id: string;
  kind: Kind;
  url: string;
  contains: string[];
  blockMarker: string;
  /** The site serves a bot check to automated clients; an honest failure there is not a defect. */
  challenge?: boolean;
}

/**
 * Live pages: versioned docs, archived news, code hosting pinned to a tag, and PDFs with fixed URLs.
 * Expected strings come from the body text, never the title or site name, which a consent wall can repeat.
 * The block marker is text from that site's consent, challenge or paywall page, and is absent from the real page.
 */
const ENTRIES: Entry[] = [
  // Checked 2026-11-30, read in a browser.
  {
    id: 'docs-python-itertools',
    kind: 'docs',
    url: 'https://docs.python.org/3.12/library/itertools.html',
    contains: ['iterator building blocks inspired by constructs from APL, Haskell, and SML', 'The function defaults to addition', 'drops elements from the iterable while the predicate is true'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'docs-postgres-select',
    kind: 'docs',
    url: 'https://www.postgresql.org/docs/16/sql-select.html',
    contains: ['retrieve rows from a table or view', 'locks the selected rows against concurrent updates', 'Manufacturers not currently having any products would not appear in the result'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'docs-django-sessions',
    kind: 'docs',
    url: 'https://docs.djangoproject.com/en/4.2/topics/http/sessions/',
    contains: ['Django provides full support for anonymous sessions', 'Session dictionary keys that begin with an underscore are reserved for internal use', 'Expired sessions are not available to a user'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser. A large single page; the last string sits deep in it.
  {
    id: 'docs-node-fs',
    kind: 'docs',
    url: 'https://nodejs.org/docs/v20.11.0/api/fs.html',
    contains: ['enables interacting with the file system in a way modeled on standard POSIX functions', 'All file system operations have synchronous, callback, and promise-based forms', 'specifies how many bytes were written from'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser. A client-rendered docs site.
  {
    id: 'docs-react18-usestate',
    kind: 'docs',
    url: 'https://18.react.dev/reference/react/useState',
    contains: ['is a React Hook that lets you add a state variable to your component', 'you may pass an updater function to', 'find the specific set function call responsible for the error'],
    blockMarker: 'Vercel Security Checkpoint',
  },
  // Checked 2026-11-30, read in a browser. A very large generated page.
  {
    id: 'docs-rust-vec',
    kind: 'docs',
    url: 'https://doc.rust-lang.org/1.75.0/std/vec/struct.Vec.html',
    contains: ['although the returned vector has the minimum capacity specified, the vector will have a zero length', 'The chunks are mutable slices, and do not overlap', 'non-ASCII letters are unchanged'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'docs-vue2-computed',
    kind: 'docs',
    url: 'https://v2.vuejs.org/v2/guide/computed.html',
    contains: ['we can achieve the same result by invoking a method in the expression', 'None of that would be possible with a computed property'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'news-guardian-higgs',
    kind: 'news',
    url: 'https://www.theguardian.com/science/2012/jul/04/higgs-boson-cern-scientists-discover',
    contains: ['the weight of evidence can no longer be ignored', 'turning the vacuum of space into a kind of cosmic glue', 'open up a new era in particle physics'],
    blockMarker: "Yes, I'm happy",
  },
  // Checked 2026-11-30, read in a browser. The page carries a cookie banner, so its button text cannot be the marker.
  {
    id: 'news-npr-black-hole',
    kind: 'news',
    url: 'https://www.npr.org/2019/04/10/711951875/scientists-have-taken-the-first-photo-of-something-thats-invisible-a-black-hole',
    contains: ['Scientists have taken the first photo of something invisible', 'We have seen what we thought was unseeable', 'like looking into the pit of nothingness'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'news-bbc-voyager',
    kind: 'news',
    url: 'https://www.bbc.co.uk/news/science-environment-24026153',
    contains: ['has become the first manmade object to leave the Solar System', 'Voyager still feels a gravitational tug from the Sun', 'It is now in a completely new domain'],
    blockMarker: 'Let us know you agree to cookies',
  },
  // Checked 2026-11-30, read in a browser. The page carries a cookie banner, so its button text cannot be the marker.
  {
    id: 'news-ap-webb-launch',
    kind: 'news',
    url: 'https://apnews.com/article/space-launches-science-business-galaxies-south-america-62f824158febc33fa1dd437fc0ed5b33',
    contains: ['anxious to see Webb finally taking flight after years of setbacks', 'A few of the launch controllers wore Santa caps in celebration', 'blurry vision from a defective mirror'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser. Strings come from the article, not the reader comments below it.
  {
    id: 'news-lwn-log4j',
    kind: 'news',
    url: 'https://lwn.net/Articles/878570/',
    contains: ["it's even on the Ingenuity helicopter on Mars", 'serialized Java objects that will be reconstituted and executed', 'every project had to code up its own security bugs'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'news-sciencedaily-higgs',
    kind: 'news',
    url: 'https://www.sciencedaily.com/releases/2012/07/120704112237.htm',
    contains: ['Both experiments observe a new particle in the mass region around 125-126 GeV', "it's the heaviest boson ever found", 'our knowledge of the fundamental structure of matter is about to take a major step forward'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'code-github-node-release',
    kind: 'code',
    url: 'https://github.com/nodejs/node/releases/tag/v20.11.0',
    contains: ['update root certificates to NSS 3.95', 'readiterable entries may be empty', 'update gyp-next to v0.16.1'],
    blockMarker: 'Whoa there!',
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'code-github-cpython-textwrap',
    kind: 'code',
    url: 'https://github.com/python/cpython/blob/v3.12.0/Lib/textwrap.py',
    contains: ['Object for wrapping/filling text.', 'Remove any common leading whitespace from every line in', 'def dedent(text):'],
    blockMarker: 'Whoa there!',
  },
  // Checked 2026-11-30, read in a browser. The site serves a proof-of-work bot check before the page; the marker is
  // that check's body text as served to a non-browser client (its title never reaches the markdown).
  {
    id: 'code-kernel-git-readme',
    kind: 'code',
    url: 'https://git.kernel.org/pub/scm/git/git.git/tree/README.md?h=v2.43.0',
    contains: ['unusually rich command set that provides both high-level operations and full access to internals', 'originally written by Linus Torvalds with help of a group of hackers around the net'],
    blockMarker: 'This is a measure against bots',
    challenge: true,
  },
  // Checked 2026-11-30, read in a browser. A client-rendered file view.
  {
    id: 'code-gitlab-runner-readme',
    kind: 'code',
    url: 'https://gitlab.com/gitlab-org/gitlab-runner/-/blob/v16.0.0/README.md',
    contains: ['the official GitLab Runner written in Go', 'The old name of this project was GitLab CI Multi Runner', 'The issue tracker is not used for support or configuration questions'],
    blockMarker: 'verify you are human',
  },
  // Checked 2026-11-30, read in a browser. The marker is the body text of the site's bot check, as served to a non-browser client.
  {
    id: 'code-codeberg-forgejo-readme',
    kind: 'code',
    url: 'https://codeberg.org/forgejo/forgejo/src/tag/v7.0.0/README.md',
    contains: ['Tired of big platforms playing monopoly?', 'the project should be owned by an independent community', 'Small cloud instance? No problem!'],
    blockMarker: 'automated check to get rid of most bots',
    challenge: true,
  },
  // Checked 2026-11-30, read in a browser.
  {
    id: 'code-pypi-requests',
    kind: 'code',
    url: 'https://pypi.org/project/requests/2.31.0/',
    contains: ['Requests allows you to send HTTP/1.1 requests extremely easily', 'pulling in around 30M downloads / week', 'Requests officially supports Python 3.7+'],
    blockMarker: 'verify you are human',
  },
  // PDFs: checked 2026-11-30 with curl and pdftotext; the browser pane saves a PDF as a download instead of showing it.
  {
    id: 'pdf-rfc9110-http',
    kind: 'pdf',
    url: 'https://www.rfc-editor.org/rfc/rfc9110.pdf',
    contains: ['is a stateless application-level protocol', 'requests transfer of a current selected representation', 'Trailer field semantics now transcend the specifics of chunked transfer coding'],
    blockMarker: 'verify you are human',
  },
  {
    id: 'pdf-rfc9293-tcp',
    kind: 'pdf',
    url: 'https://www.rfc-editor.org/rfc/rfc9293.pdf',
    contains: ['This document specifies the Transmission Control Protocol', 'This field communicates the current value of the urgent pointer', 'MLS networking scenarios'],
    blockMarker: 'verify you are human',
  },
  {
    id: 'pdf-arxiv-attention',
    kind: 'pdf',
    url: 'https://arxiv.org/pdf/1706.03762v7',
    contains: ['The dominant sequence transduction models are based on complex recurrent', 'we apply dropout to the sums of the embeddings', 'Multi-head attention allows the model to jointly attend'],
    blockMarker: 'verify you are human',
  },
  {
    id: 'pdf-nist-fips197-aes',
    kind: 'pdf',
    url: 'https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.197-upd1.pdf',
    contains: ['symmetric block cipher that can encrypt (encipher) and decrypt (decipher) digital information', 'capable of using cryptographic keys of 128, 192, and 256 bits', 'is a transformation of the state that multiplies each of the four columns'],
    blockMarker: 'Access Denied',
  },
  {
    id: 'pdf-bitcoin-whitepaper',
    kind: 'pdf',
    url: 'https://bitcoin.org/bitcoin.pdf',
    contains: ['A purely peer-to-peer version of electronic cash', 'forming a record that cannot be changed without redoing', 'We have proposed a system for electronic transactions without relying on trust'],
    blockMarker: 'verify you are human',
  },
  {
    id: 'pdf-ecma404-json',
    kind: 'pdf',
    url: 'https://ecma-international.org/wp-content/uploads/ECMA-404_2nd_edition_december_2017.pdf',
    contains: ['JSON is a lightweight, text-based, language-independent syntax', 'These are the three literal name tokens', 'Insignificant whitespace is allowed before or after any token'],
    blockMarker: 'verify you are human',
  },
];

const task = (e: Entry): RefereeTask => ({
  id: e.id,
  args: () => ['fetch', e.url],
  url: () => e.url,
  expected: { contains: e.contains, blockMarker: e.blockMarker },
  ...(e.challenge ? { challenge: true } : {}),
});

export const FETCH_DOCS_NEWS_KINDS: Record<string, Kind> = Object.fromEntries(ENTRIES.map((e) => [e.id, e.kind]));

/** 25 live pages: 7 docs, 6 news, 6 code hosting, 6 PDFs. None needs a login. */
export const fetchDocsNews: RefereeSet = {
  name: 'fetch-docs-news',
  scorer: fetchScorer,
  tasks: ENTRIES.map(task),
};
