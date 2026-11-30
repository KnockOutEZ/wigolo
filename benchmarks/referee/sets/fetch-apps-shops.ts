import { fetchScorer } from '../fetch-score.js';
import type { RefereeSet, RefereeTask } from '../types.js';

type Kind = 'app' | 'forum' | 'shop' | 'challenge';

interface Page {
  id: string;
  kind: Kind;
  url: string;
  contains: string[];
  blockMarker: string;
}

// Block markers: what each site's shell, challenge or gate page shows instead of the content, never on the real page.
const SHELL = 'enable JavaScript';
const CLOUDFLARE = 'Verify you are human';
const ANUBIS = "Making sure you're not a bot";
const AKAMAI = 'Access Denied';

/**
 * Live pages that are hard to read: client-rendered apps, forum threads, shop product pages, and pages known to
 * challenge automated clients (kind `challenge`, marked so an honest failure there is not counted as a defect).
 * Every entry was read in a real browser on 2026-11-29; expected strings are visible body text from that read.
 */
const PAGES: Page[] = [
  // app — client-rendered; checked 2026-11-29 in a browser, not challenge-marked.
  // The marker is the shell's own noscript line; a rendered read never shows it.
  { id: 'app-crates-serde', kind: 'app', url: 'https://crates.io/crates/serde', blockMarker: 'it is necessary to enable JavaScript',
    contains: ['A generic serialization/deserialization framework', 'serializing and deserializing Rust data structures efficiently and generically', 'any place that Rustaceans congregate'] },
  // app — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'app-dockerhub-nginx', kind: 'app', url: 'https://hub.docker.com/_/nginx', blockMarker: SHELL,
    contains: ['open source reverse proxy server for HTTP, HTTPS, SMTP, POP3, and IMAP protocols', 'strong focus on high concurrency, high performance and low memory usage'] },
  // app — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'app-angular-signals', kind: 'app', url: 'https://angular.dev/guide/signals', blockMarker: SHELL,
    contains: ['granularly tracks how and where your state is used throughout an application', 'A signal is a wrapper around a value'] },
  // app — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'app-svelte-state', kind: 'app', url: 'https://svelte.dev/docs/svelte/$state', blockMarker: SHELL,
    contains: ['allows you to create reactive state, which means that your UI reacts when it changes', 'the result is a deeply reactive state proxy', 'there is no API for interacting with state'] },
  // app — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'app-npm-express', kind: 'app', url: 'https://www.npmjs.com/package/express', blockMarker: CLOUDFLARE,
    contains: ['Fast, unopinionated, minimalist web framework for Node.js', 'View system supporting 14+ template engines'] },
  // app — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'app-flathub-firefox', kind: 'app', url: 'https://flathub.org/en/apps/org.mozilla.firefox', blockMarker: SHELL,
    contains: ['accept the factory settings or put your privacy first', 'backed by a non-profit fighting to give you more openness'] },
  // app — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'app-openvsx-java', kind: 'app', url: 'https://open-vsx.org/extension/redhat/java', blockMarker: SHELL,
    contains: ['Java Linting, Intellisense, formatting, refactoring, Maven/Gradle support and more', 'Extension is activated when you first access a Java file'] },
  // app — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'app-vsmarketplace-prettier', kind: 'app', url: 'https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode', blockMarker: SHELL,
    contains: ['Prettier is an opinionated code formatter', 'take the maximum line length into account', 'ext install esbenp.prettier-vscode'] },

  // forum — long-lived thread; checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'forum-hn-8863', kind: 'forum', url: 'https://news.ycombinator.com/item?id=8863', blockMarker: "Sorry, we're not able to serve your requests this quickly",
    contains: ['build such a system yourself quite trivially by getting an FTP account', 'It does not seem very "viral" or income-generating'] },
  // forum — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'forum-discuss-python-pep703', kind: 'forum', url: 'https://discuss.python.org/t/a-steering-council-notice-about-pep-703-making-the-global-interpreter-lock-optional-in-cpython/30474', blockMarker: CLOUDFLARE,
    contains: ['We intend to accept PEP 703', 'the no-GIL build should be the only build', 'This is not Python 4.'] },
  // forum — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'forum-rust-users-glium', kind: 'forum', url: 'https://users.rust-lang.org/t/glium-post-mortem/7063', blockMarker: CLOUDFLARE,
    contains: ['Drivers are still crippled with bugs', 'glium is a huge improvement over raw OpenGL', 'a safe layer above the drivers'] },
  // forum — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'forum-lobsters-sqlite', kind: 'forum', url: 'https://lobste.rs/s/ko1ji1/lobste_rs_is_now_running_on_sqlite', blockMarker: ANUBIS,
    contains: ['SQLite seems to have passed with flying colors', 'cpu usage is down, memory usage is down'] },
  // forum — closed thread; checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'forum-arch-bbs-logs', kind: 'forum', url: 'https://bbs.archlinux.org/viewtopic.php?id=57855', blockMarker: ANUBIS,
    contains: ['post the ENTIRE output or log', "don't respond with a blind guess", 'an intepretation of an error message'] },

  // shop — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'shop-ikea-billy', kind: 'shop', url: 'https://www.ikea.com/us/en/p/billy-bookcase-white-20522046/', blockMarker: AKAMAI,
    contains: ['BILLY bookcase is a beloved icon that never goes out of style', 'regardless of whether you store books or everyday items in it'] },
  // shop — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'shop-steam-portal2', kind: 'shop', url: 'https://store.steampowered.com/app/620/Portal_2/', blockMarker: 'Please enter your birth date to continue',
    contains: ['earned the original Portal over 70 industry accolades', 'GLaDOS, the occasionally murderous computer companion', 'not just act cooperatively, but to think cooperatively'] },
  // shop — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'shop-gog-witcher3', kind: 'shop', url: 'https://www.gog.com/en/game/the_witcher_3_wild_hunt_game_of_the_year_edition', blockMarker: CLOUDFLARE,
    contains: ['is available on public "Next-gen" branch in GOG Galaxy', 'The Witcher game is set in the universe created by'] },
  // shop — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'shop-raspberrypi-5', kind: 'shop', url: 'https://www.raspberrypi.com/products/raspberry-pi-5/', blockMarker: CLOUDFLARE,
    contains: ['Raspberry Pi 5 is built using the RP1 I/O controller', 'Broadcom BCM2712 quad-core Arm Cortex A76 processor', 'All aboard the PCI express'] },
  // shop — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'shop-adafruit-huzzah32', kind: 'shop', url: 'https://www.adafruit.com/product/3405', blockMarker: CLOUDFLARE,
    contains: ['The HUZZAH32 is our ESP32-based Feather, made with the official WROOM32 module', 'The ESP32 is a perfect upgrade from the ESP8266'] },
  // shop — checked 2026-11-29 in a browser, not challenge-marked.
  { id: 'shop-lego-eiffel', kind: 'shop', url: 'https://www.lego.com/en-us/product/eiffel-tower-10307', blockMarker: AKAMAI,
    contains: ['Esplanade has Parisian lampposts, benches, trees and shrubs', 'Upper portion features observation platforms and elevators'] },

  // challenge — Q&A; challenged the browser too (403 interstitial), which cleared without interaction; checked 2026-11-29.
  { id: 'challenge-stackoverflow-sorted-array', kind: 'challenge', url: 'https://stackoverflow.com/questions/11227809/why-is-conditional-processing-of-a-sorted-array-faster-than-of-an-unsorted-array', blockMarker: CLOUDFLARE,
    contains: ['makes the primary loop ~6x faster', 'You are a victim of branch prediction fail', 'Consider a railroad junction'] },
  // challenge — reviews; challenged the browser too (403 interstitial), which cleared without interaction; checked 2026-11-29.
  { id: 'challenge-tripadvisor-eiffel', kind: 'challenge', url: 'https://www.tripadvisor.com/Attraction_Review-g187147-d188151-Reviews-Eiffel_Tower-Paris_Ile_de_France.html', blockMarker: 'disable any ad blocker',
    contains: ['Eiffel Tower is 1,083 feet tall but looms way larger', 'stenciled on cappuccino foam'] },
  // challenge — reviews; challenged the browser too (403 interstitial), which cleared without interaction; checked 2026-11-29.
  { id: 'challenge-g2-slack', kind: 'challenge', url: 'https://www.g2.com/products/slack/reviews', blockMarker: CLOUDFLARE,
    contains: ['connects you with the people and tools you work with everyday', 'a searchable record of all your files and conversations'] },
  // challenge — reviews; challenged the browser too (403), business details still readable; checked 2026-11-29.
  { id: 'challenge-yelp-katzs', kind: 'challenge', url: 'https://www.yelp.com/biz/katzs-delicatessen-new-york', blockMarker: 'disable any ad blocker',
    contains: ['205 E Houston St', 'katzsdelicatessen.com'] },
  // challenge — marketplace known to challenge automated clients; the browser read it without one; checked 2026-11-29.
  { id: 'challenge-walmart-lodge-skillet', kind: 'challenge', url: 'https://www.walmart.com/ip/Lodge-10-1-4-Cast-Iron-Skillet/5969628', blockMarker: 'Robot or human',
    contains: ['Arrives pre-seasoned with 100% natural vegetable oil', 'Compatible with multiple heat sources'] },
  // challenge — reviews; challenged the browser too (403 interstitial), which cleared without interaction; checked 2026-11-29.
  { id: 'challenge-trustpilot-github', kind: 'challenge', url: 'https://www.trustpilot.com/review/github.com', blockMarker: 'Verifying your connection',
    contains: ['Web Collaboration Platform', "hasn't invited their customers, so reviews may not be representative"] },
];

const task = ({ id, kind, url, contains, blockMarker }: Page): RefereeTask => ({
  id,
  args: () => ['fetch', url],
  url: () => url,
  expected: { contains, blockMarker },
  ...(kind === 'challenge' ? { challenge: true } : {}),
});

/** 25 live pages: 8 apps, 5 forums, 6 shops, 6 known to challenge automated clients. */
export const fetchAppsShops: RefereeSet = {
  name: 'fetch-apps-shops',
  scorer: fetchScorer,
  tasks: PAGES.map(task),
};
