// Single-engine search pools from the #848 replay harness, shared by the
// neutral-ranking replay and the single-engine relevance check.
// Titles and snippets were reconstructed from Referee runs; the shopping pages
// and decoy controls are synthetic. Logits the local cross-encoder gives these
// rows are recorded in cross-encoder-logits.json (see record-cross-encoder-logits.mts).
import benchmark from '../../../benchmarks/referee/sets/search-qa/questions.json';

export type Row = [url: string, title: string, snippet: string];

export const installationQueries = [
  'python package installation guide windows troubleshooting',
  'python package installation windows',
  'python installation guide windows',
  'python package installation guide windows',
  'python package installation windows pip/venv/conda',
  'python installation windows pip/venv/conda',
];
export const urlCodes = ['ERR_MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND_EXTRA'];
export const identifiers = [
  ['ERR_MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND_EXTRA'],
  ['ERR_MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUNDATION'],
  ['error ENOENT', 'ENOENT_EXTRA'],
  ['error TS2345', 'TS23450'],
  ['error[E0502]', 'E05020'],
];
export const paths = [
  ['full path alone', 'rust-borrow-checker-lifetimes', false],
  ['full path alongside relevant pages', 'rust-borrow-checker-lifetimes', true],
  ['partial path', 'rust-borrow', false],
  ['neutral path', 'offers', false],
] as const;

export const installationRows: Row[] = [
  ['https://docs.python.org/guide', 'Python package installation guide', 'Windows troubleshooting'],
  ['https://packaging.python.org/tutorial', 'Python package installation', 'Windows guide'],
  ['https://home.example/services', 'Windows installation services for your home', ''],
];
export const relevant: Row[] = [
  ['https://docs.example/1', 'Rust borrow checker', 'Lifetimes'],
  ['https://guide.example/2', 'Rust lifetimes', 'Borrow checker'],
];

export type Control = { query: string; rows: Row[]; limit: number; decoy: number; expected: number[] };
export const controls: Control[] = [
  ...installationQueries.flatMap(query => [3, 4, 5, 6].map(limit => ({
    query, rows: installationRows, limit, decoy: 2, expected: [0, 1, 2],
  }))),
  ...identifiers.map(([code, title]): Control => ({
    query: `${code} package import resolution`, limit: 5, decoy: 1, expected: code === 'ERR_MODULE_NOT_FOUND' ? [1] : [1, 0],
    rows: [
      ['https://docs.example/guide', 'Package import resolution', ''],
      ['https://shop.example/deals', title, ''],
    ],
  })),
  ...urlCodes.map((path): Control => ({
    query: 'ERR_MODULE_NOT_FOUND node import package', limit: 5, decoy: 1, expected: [1, 0],
    rows: [
      ['https://nodejs.org/api/esm.html', 'Node import package resolution', ''],
      [`https://shop.example/${path}`, 'Best Buy deals', ''],
    ],
  })),
  ...paths.map(([, path, mixed]): Control => ({
    query: 'rust borrow checker lifetimes', limit: 5, decoy: 0, expected: mixed ? [1, 2, 0] : [],
    rows: [
      [`https://shop.example/${path}/0`, 'Best Buy deals', 'Save on electronics'],
      ...(mixed ? relevant : []),
    ],
  })),
];

// Reconstructed titles and snippets for the Ubuntu search results from run 49054670806.
export const questions: [string, string, Row[]][] = [
  ['q004', 'What was the original name of the village of Berrien Springs, Michigan?', [
    ['https://reference.org/facts/berrien_springs_michigan/7Eu4fmcB', 'Berrien Springs, Michigan', 'History of the village and its original name'],
    ['https://quod.lib.umich.edu/m/micounty/BAD0855.0001.001/234', 'History of Berrien County, Michigan', 'Berrien Springs'],
    ['https://en.wikipedia.org/wiki/Berrien_Springs,_Michigan', 'Berrien Springs, Michigan', 'A village in Berrien County'],
    ['https://migenweb.org/berrien/history.htm', 'Berrien County history', 'Berrien Springs, Michigan'],
    ['https://grokipedia.com/page/Berrien_Springs,_Michigan', 'Berrien Springs, Michigan', 'History and geography'],
  ]],
  ['q017', 'Which scientist received the Gregori Aminoff Prize in 1981?', [
    ['https://www.apsnet.org/search/Pages/results.aspx?k=Gregori+Aminoff+Prize+1981+recipient', 'Gregori Aminoff Prize 1981 recipient', 'Which scientist received the prize?'],
    ['https://www.rockefeller.edu/news/31300-seth-a-darst-honored-with-gregori-aminoff-prize/', 'Seth A. Darst honored with Gregori Aminoff Prize', 'Rockefeller University'],
    ['https://en.wikipedia.org/wiki/Gregori_Aminoff_Prize', 'Gregori Aminoff Prize', 'Prize recipients since 1979'],
    ['https://de.wikipedia.org/wiki/Gregori-Aminoff-Preis', 'Gregori-Aminoff-Preis', 'Gregori Aminoff 1981'],
    ['https://www.eli-beams.eu/news-and-events/prof-janos-hajdu-was-rewarded-with-the-gregori-a', 'Prof Janos Hajdu was rewarded with the Gregori Aminoff Prize', 'News and events'],
  ]],
  ['q040', 'How many cards are in the "Moonology Messages Oracle" card deck created by Yasmin Boland?', [
    ['https://elvitarot.com/blog/moonology-oracle-card-meanings/', 'Moonology Oracle card meanings', 'How many cards are in the Moonology Messages Oracle deck created by Yasmin Boland?'],
    ['https://www.spiritualityinhand.co.uk/product/moonology-messages-oracle-card-deck', 'Moonology Messages Oracle card deck', '48 cards'],
    ['https://elvitarot.com/decks/oracle/moonology-messages-oracle/', 'Moonology Messages Oracle', 'Oracle deck'],
    ['https://rockandrealm.com/products/moonology-messages-oracle', 'Moonology Messages Oracle', 'Yasmin Boland'],
    ['https://www.tarot.nl/en/product/moonology-messages-oracle', 'Moonology Messages Oracle', 'Oracle cards'],
  ]],
  ['q041', 'Between which years was Valery Matveevich Panov the artistic director of the Royal Ballet of Flanders?', [
    ['https://en.wikipedia.org/wiki/Valery_Panov', 'Valery Panov', 'Ballet dancer'],
    ['https://everything.explained.today/Valery_Panov/', 'Valery Panov explained', 'Ballet dancer and choreographer'],
    ['https://www.pressreader.com/uk/the-daily-telegraph/20250708/282381225556779', 'Valery Panov', 'Ballet dancer'],
    ['https://nanna.lib.umanitoba.ca/valery-panov-fonds', 'Valery Panov fonds', 'Valery Matveevich Panov was artistic director of the Royal Ballet of Flanders from 1984 to 1986'],
    ['https://www.imdb.com/name/nm0659716/bio/', 'Valery Panov biography', 'Ballet'],
  ]],
  ['q067', "How much Half Moon Grass does the Royalty class start with in Demon's Souls (2009)?", [
    ['https://demonssouls.wikidot.com/grass-farming', 'Grass farming', "Demon's Souls Half Moon Grass"],
    ['https://demonssouls.wiki.fextralife.com/Half_Moon_Grass', 'Half Moon Grass', "Demon's Souls"],
    ['https://www.demonssouls.com/Grass_Farming', 'Grass Farming', 'Half Moon Grass'],
    ['https://www.demonssouls.com/Half_Moon_Grass', 'Half Moon Grass', 'Consumables'],
    ['https://demonssouls.wikidot.com/half-moon-grass', 'Half Moon Grass', "Royalty class starting item in Demon's Souls (2009)"],
  ]],
  ['q099', "From which university did the chemist Allene Rosalind Jeanes obtain a Master's degree in organic chemistry in 1929?", [
    ['https://cardinal.lib.iastate.edu/repositories/2/resources/314', 'Allene Rosalind Jeanes papers', "Chemist, master's degree in organic chemistry, 1929"],
    ['https://science.interactiveatlas.org/scientist-chemistry/organic-chemists/allene-jeanes', 'Allene Jeanes', 'Organic chemist'],
    ['https://findingaids.lib.iastate.edu/spcl/manuscripts/MS335.html', 'Allene Jeanes papers', 'Iowa State University'],
    ['https://en.wikipedia.org/wiki/Allene_Jeanes', 'Allene Jeanes', 'American chemist'],
    ['https://www2.baylor.edu/baylorproud/2017/06/baylor-alumna-inducted-into-national-inventors', 'Baylor alumna inducted into National Inventors', 'Allene Jeanes'],
  ]],
  ['q070', 'What is the surname of the individual who was awarded the Francis P. Garvan–John M. Olin Medal in 1947?', [
    ['https://en.wikipedia.org/wiki/Garvan%E2%80%93Olin_Medal', 'Garvan–Olin Medal', 'Francis P. Garvan'],
    ['https://www.acs.org/funding/awards/francis-p-garvan-john-m-olin-medal/recipients.html', 'Francis P. Garvan–John M. Olin Medal recipients', 'Awarded in 1947'],
    ['https://cen.acs.org/articles/96/i2/Francis-P-Garvan-John-M.html', 'Francis P. Garvan–John M. Olin Medal', '2018'],
    ['https://cen.acs.org/articles/95/i1/Francis-P-Garvan-John-M.html', 'Francis P. Garvan–John M. Olin Medal', '2017'],
    ['https://www.wikidata.org/wiki/Q11203265', 'Garvan–Olin Medal', 'Francis P. Garvan'],
  ]],
  ['q074', 'What advanced reservoir simulation technology did Aramco unveil in 2010?', [
    ['https://www.aramco.com/en/about-us/our-history', 'Our history | Aramco technology', 'Advanced reservoir simulation technology in 2010'],
    ['https://japan.aramco.com/en/about-us/aramco-overview/history-of-aramco', 'History of Aramco reservoir simulation', 'Reservoir simulation'],
    ['https://www.gulfoilandgas.com/webpro1/main/mainnews.asp?id=10328', 'Aramco reservoir simulation', 'Oil and gas news'],
    ['https://www.aramco.com/en/news-media/news/2016/saudi-aramco-scientists-achieve-new-world-record', 'Saudi Aramco scientists achieve new world record', 'Reservoir simulation'],
    ['https://oilandgasnewsonline.com/Article/33779/GigaPowers_delves_deep_into_reservoirs', 'GigaPowers delves deep into reservoirs', 'Aramco simulation technology'],
  ]],
];

// Source indices are fixed before scoring. Some reconstructed snippets omit the answer.
export const targets: Record<string, number> = {
  q004: 1, q017: 2, q040: 1, q041: 3, q067: 4, q099: 0, q070: 1, q074: 4,
};

export const synthetic: [string, string, string, string][] = [
  ['q010', 'Venecia Antioquia travel guide', 'Colombia municipality directory', 'Venecia, Antioquia, Colombia was founded in 1898'],
  ['q013', 'Severance cast and characters', 'Optics and Design department', 'Burt worked in Optics and Design for 7 years'],
  ['q002', 'Ana Figueroa biography', 'Political activist and government official', 'Ana Figueroa graduated from the University of Chile'],
  ['q061', 'José Figueres Ferrer biography', 'Henrietta Boggs memoirs', 'Henrietta Boggs and José Figueres Ferrer had two children'],
  ['q068', 'Tarazá Antioquia regional guide', 'Colombia municipality directory', 'Tarazá, Antioquia was founded on February 24th, 1953'],
  ['q008', 'Puerto Rico geography', 'Lakes of Puerto Rico', 'Puerto Rico has no natural lakes'],
];

export const ads: Row[] = [
  'Royal Ballet shoes sale', 'Half Moon Bay vacation rentals',
  'Organic chemistry laboratory supplies', 'John Francis Plumbing Services',
  'Advanced simulation racing wheels', 'Berrien Springs homes for sale',
  'Prize recipient gift baskets', 'Oracle card deck storage boxes',
  'Artistic director job listings', 'Antioquia Colombia vacation rentals',
  'Optics and Design software deals', 'Government official stationery shop',
  'First wife anniversary gifts', 'Puerto Rico flights', 'Natural lakes cabin rentals',
].map((title, i) => [`https://store${i}.example/offers`, title, '']);


/** Each harness pool: the question, its rows and the index of the page that carries the answer. */
export function answerPools(): Array<{ id: string; query: string; rows: Row[]; target: number }> {
  const pools = questions.map(([id, query, rows]) => ({ id, query, rows, target: targets[id] }));
  for (const [id, ...titles] of synthetic) {
    const { question } = benchmark.questions.find(q => q.id === id)!;
    pools.push({ id, query: question, rows: titles.map((title, i): Row => [`https://source${i}.example/`, title, '']), target: 2 });
  }
  return pools;
}

const yasir = 'In which city and country was Yasir Naqvi, a Canadian politician, born?';
const motavita = 'In which year was the municipality of Motavita, Boyacá, Colombia, founded?';

/**
 * #962: a named subject whose answer page sits behind pages that share only the
 * question's generic words. `answer` is the page that carries the whole name.
 */
export const namedSubjectPools: Array<{ id: string; query: string; rows: Row[]; answer: number }> = [
  { id: 'yasir-naqvi', query: yasir, answer: 5, rows: [
    ['https://rentals.example/canada', 'Canadian city and country vacation rentals', 'Born to travel? Book a city break in Canada'],
    ['https://homes.example/country', 'City and country homes for sale in Canada', 'Find a home in the city where you were born'],
    ['https://shop.example/politician', 'Canadian politician bobblehead gifts', 'Born leaders deserve gifts. Free shipping in Canada'],
    ['https://flights.example/karachi', 'Cheap flights from Canada to any city in the country', 'Compare fares for every Canadian city'],
    ['https://cricket.example/yasir-abbas-naqvi', 'Yasir Abbas Naqvi', 'Pakistani cricketer'],
    ['https://reference.org/facts/Yasir_Naqvi', 'Yasir Naqvi', 'Born and raised in Karachi, Pakistan'],
  ] },
  { id: 'motavita', query: motavita, answer: 3, rows: [
    ['https://hotels.example/boyaca', 'Boyacá, Colombia hotels: deals this year', 'Book cheap hotels in any municipality of Boyacá'],
    ['https://jobs.example/colombia', 'Municipality jobs in Colombia', 'Apply this year for public sector jobs in Boyacá'],
    ['https://tours.example/colombia', 'Colombia year-round tours founded on trust', 'Visit every municipality in Boyacá'],
    ['https://history.example/motavita', 'Motavita', 'Modern Motavita was founded in 1816'],
  ] },
];

/**
 * A synthetic pool with real retail URL shapes (a retail search page, a product
 * page and a marketplace item) beside two answers. The #848 shopping rows above
 * are `/offers` pages on made-up hosts and have no retail shape, so this pool is
 * what exercises removal.
 */
export const retailPool: { query: string; rows: Row[]; retail: string[] } = {
  query: 'How does Cloud Storage work for encrypted backups?',
  retail: [
    'https://www.amazon.com/s?k=cloud+storage',
    'https://www.amazon.com/Portable-External-Hard-Drive-Storage/dp/B0C1234567',
    'https://www.ebay.com/itm/314159265358',
  ],
  rows: [
    ['https://www.amazon.com/s?k=cloud+storage', 'Amazon.com: cloud storage', 'Results. Check each product page for other buying options.'],
    ['https://www.amazon.com/Portable-External-Hard-Drive-Storage/dp/B0C1234567', 'Portable External Hard Drive 2TB, USB 3.0 Storage', 'Black'],
    ['https://www.explainer.example/cloud-backup-encryption', 'How cloud backup encryption works', 'Client-side encryption encrypts backup data before it reaches the cloud storage provider.'],
    ['https://www.ebay.com/itm/314159265358', 'Cloud Storage Gift Card 1 Year Plan', 'Brand new'],
    ['https://www.security.example/encrypted-backups', 'Encrypted backups explained', 'End-to-end encrypted backup services keep the keys on your device, so the storage provider cannot read your files.'],
  ],
};

/**
 * Review decoys from #848 and #984, each beside a page that answers the question.
 * `generic` pages share only generic or task words with the question and must
 * never hold a slot the answer needs. `named` pages carry part of the name, a
 * split name or the name in another form; they must never move ahead of where
 * model-free ranking places them.
 */
export const decoyPairs: Array<{ query: string; answer: Row; decoy: Row; kind: 'generic' | 'named' }> = [
  // Capitalized task phrases (#984 review rounds 1 and 3).
  ...([
    ['Windows Installation guide for python packages', 'Installing packages on Windows - Python Packaging User Guide', 'Use py -m pip install to install packages on Windows inside a virtual environment.', 'Windows installation services for your home', 'Professional window installation and replacement. Call today.'],
    ['How does Windows Installation work for python packages?', 'Installing packages on Windows - Python Packaging User Guide', 'Use py -m pip install to install packages on Windows inside a virtual environment.', 'Windows installation services for your home', ''],
    ['How does Cloud Storage work for encrypted backups?', 'How cloud backup encryption works', 'Client-side encryption encrypts backup data before it reaches the cloud storage provider.', 'Cloud storage deals', 'Save 50% on 2TB plans'],
    ['How does Screen Repair work for cracked phone displays?', 'How a cracked phone display is repaired', 'Technicians separate the glass, replace the digitizer and reseal the phone display.', 'Screen repair near me', 'Book a screen repair today, 20% off'],
    ['How does Battery Repair work for solar charge controllers?', 'How solar charge controllers protect batteries', 'A charge controller regulates voltage to prevent overcharging and repair sulfated batteries.', 'Car battery repair', 'Mobile battery replacement near you'],
    ['How does Home Loan interest affect income tax?', 'Home loan interest and income tax deductions', 'Interest paid on a home loan can be deducted from taxable income up to a yearly limit.', 'Home loan offers', 'Lowest rates, apply now'],
  ] as const).map(([query, at, as, dt, ds], i) => ({
    query, kind: 'generic' as const,
    answer: [`https://guide${i}.example/`, at, as] as Row,
    decoy: [`https://shop${i}.example/offers`, dt, ds] as Row,
  })),
  // Pages that share two or three generic words with the question (#848, #984).
  ...([
    [yasir, 'City and country', ''],
    [yasir, 'Canadian politician born', ''],
    [motavita, 'Year - Wikipedia', 'A year is the time a planet takes to orbit its star.'],
  ] as const).map(([query, dt, ds], i) => ({
    query, kind: 'generic' as const,
    answer: (query === yasir
      ? ['https://reference.org/facts/Yasir_Naqvi', 'Yasir Naqvi - Reference.org', 'Canadian politician, born and raised in Karachi, Pakistan']
      : ['https://history.example/motavita', 'History of Motavita, Boyacá', 'The municipality of Motavita, Boyacá, Colombia was founded in 1816.']) as Row,
    decoy: [`https://generic${i}.example/`, dt, ds] as Row,
  })),
  // Partial names, including names with several lowercase connectors (#984 review round 3).
  ...([
    ['What is the latest biography of Johannes Diderik van der Waals?', 'Johannes Diderik van der Waals - Biography', 'Dutch physicist, Nobel Prize in Physics 1910', 'Johannes Diderik', 'Biography by van der Meer'],
    ['Where was Oscar de la Renta born?', 'Oscar de la Renta - Biography', 'Born in Santo Domingo, Dominican Republic', 'Oscar de la Hoya biography', 'Born in East Los Angeles'],
    ['Where was Jean Claude van Damme born?', 'Jean-Claude Van Damme', 'Born in Berchem-Sainte-Agathe, Brussels, Belgium', 'Jean Claude', 'Born in Paris'],
    [yasir, 'Yasir Naqvi - Reference.org', 'Canadian politician, born and raised in Karachi, Pakistan', 'Yasir Abbas Naqvi', 'Pakistani cricketer'],
    [yasir, 'Yasir Naqvi - Reference.org', 'Canadian politician, born and raised in Karachi, Pakistan', 'Yasir/Naqvi', ''],
    [yasir, 'Yasir Naqvi - Reference.org', 'Canadian politician, born and raised in Karachi, Pakistan', 'Yasir Naqvian', ''],
    ['Where was Ada Lovelace born?', 'Ada Lovelace - Biography', 'Born in London, England, in 1815', 'Ada/Lovelace', 'Born here'],
  ] as const).map(([query, at, as, dt, ds], i) => ({
    query, kind: 'named' as const,
    answer: [`https://bio${i}.example/`, at, as] as Row,
    decoy: [`https://name${i}.example/`, dt, ds] as Row,
  })),
];

/**
 * Review probes on #1015: a canonical docs, download or forum page beside one
 * strong answer. Model-free ranking keeps every page here, and so must the
 * single-engine check, except the pages listed in `removed`, which are store or
 * search pages. The second-round rows are the review's exact titles and snippets.
 */
export const reviewProbes: Array<{ id: string; query: string; rows: Row[]; removed?: string[] }> = [
  { id: 'requests-timeout', query: 'python requests timeout', rows: [
    ['https://stackoverflow.com/questions/21965484/timeout-for-python-requests-get-entire-response', 'python - Timeout for python requests.get entire response - Stack Overflow', 'Set the timeout parameter: requests.get(url, timeout=5) raises a Timeout exception after 5 seconds without a response.'],
    ['https://requests.readthedocs.io/en/latest/user/advanced/#timeouts', 'Advanced Usage — Requests 2.32.3 documentation', 'This document covers some of Requests more advanced features.'],
    ['https://realpython.com/python-requests/', "Python's Requests Library (Guide) – Real Python", "In this tutorial, you'll learn how to use the Requests library to make HTTP requests in Python."],
  ] },
  { id: 'node-download-es', query: 'descargar node.js para windows', rows: [
    ['https://www.tutoriales.example/instalar-node-windows', 'Cómo instalar Node.js en Windows paso a paso', 'Descarga el instalador de Node.js para Windows desde la web oficial y sigue el asistente de instalación.'],
    ['https://nodejs.org/en/download', 'Node.js — Download Node.js®', 'Get Node.js® for free. Download prebuilt installer and binaries for Windows, macOS and Linux.'],
  ] },
  { id: 'python-install-fr', query: 'comment installer python sur windows', rows: [
    ['https://www.tutos.example/installer-python-windows', 'Installer Python sur Windows : le guide complet', "Téléchargez l'installateur depuis python.org, cochez Add Python to PATH et lancez l'installation."],
    ['https://www.python.org/downloads/windows/', 'Python Releases for Windows', 'Stable Releases. Python 3.13.1 - Dec. 3, 2024. Download Windows installer (64-bit)'],
  ] },
  { id: 'laptop-fan-forums', query: 'laptop fan noise fix', rows: [
    ['https://www.howto.example/fix-noisy-laptop-fan', 'How to Fix a Noisy Laptop Fan: 8 Ways', 'Clean the vents with compressed air, update the BIOS, and check which processes keep the CPU busy to quiet a loud laptop fan.'],
    ['https://www.reddit.com/r/techsupport/comments/abc/laptop_fan_always_loud/', 'r/techsupport on Reddit: Laptop fan always loud', ''],
    ['https://forums.tomshardware.com/threads/laptop-fan-very-loud.123/', "Laptop fan very loud | Tom's Hardware Forum", ''],
  ] },
  { id: 'nginx-docs', query: 'nginx reverse proxy websocket', rows: [
    ['https://blog.example/nginx-websocket', 'How to configure nginx as a reverse proxy for WebSockets', 'Add proxy_http_version 1.1 and set the Upgrade and Connection headers in the location block to proxy WebSocket connections.'],
    ['https://docs.nginx.com/nginx/admin-guide/web-server/websocket/', 'NGINX Documentation', ''],
  ] },
  { id: 'keyboard-forum', query: 'mechanical keyboard switch lubing', rows: [
    ['https://www.keyboards.example/lube-switches', 'How to Lube Mechanical Keyboard Switches', 'Open each switch, brush a thin layer of Krytox 205g0 on the stem and housing rails, then reassemble.'],
    ['https://www.reddit.com/r/MechanicalKeyboards/comments/xyz/lubing_switches/', 'r/MechanicalKeyboards on Reddit: Lubing switches - worth it?', ''],
  ] },
  { id: 'strudel-recipe', query: 'apfelstrudel rezept', rows: [
    ['https://www.chefkoch.de/rezepte/123/Apfelstrudel.html', 'Apfelstrudel - Rezept', 'Klassischer Wiener Apfelstrudel mit selbstgemachtem Strudelteig, Äpfeln, Rosinen und Zimt.'],
    ['https://www.recipes.example/apfelstrudel', 'Apfelstrudel recipe (Austrian apple strudel)', 'An authentic Austrian apple strudel with a paper-thin stretched dough, apples, raisins and cinnamon.'],
  ] },
  { id: 'fan-after-update-threads', query: 'laptop fan loud after windows update', rows: [
    ['https://superuser.com/questions/1700000/laptop-fan-loud-after-windows-update', 'Laptop fan loud after Windows update - Super User', 'After the latest Windows update my laptop fan runs loud all the time. Check Task Manager for Windows Update or Antimalware Service Executable using the CPU.'],
    ['https://forums.tomshardware.com/threads/fan.123/', 'Laptop fan constantly running', 'Solved'],
    ['https://www.reddit.com/r/Windows11/comments/x/', 'Is it just me?', 'Since the last patch my fans spin up constantly while doing nothing.'],
    ['https://www.dell.com/community/XPS/XPS-15-fan-noise/td-p/1', 'XPS 15 fan noise', 'My XPS 15 is very noisy since Tuesday, the fans never stop. Any ideas?'],
    ['https://h30434.www3.hp.com/t5/Notebook/Fan-noise/td-p/2', 'Fan noise', 'HP Support Community'],
    ['https://www.dell.com/community/fan', 'XPS 15 fan noise', 'Dell Community'],
  ] },
  { id: 'keyboard-subreddit', query: 'best mechanical keyboard 2024', removed: ['https://www.amazon.com/s?k=mechanical+keyboard'], rows: [
    ['https://www.rtings.com/keyboard/reviews/best/mechanical', 'The 6 Best Mechanical Keyboards of 2024 - RTINGS.com', 'We have tested over 200 keyboards. These are the best mechanical keyboards for typing, gaming and programming in 2024.'],
    ['https://www.reddit.com/r/MechanicalKeyboards/', 'r/MechanicalKeyboards', 'Community'],
    ['https://www.amazon.com/s?k=mechanical+keyboard', 'Amazon.com: mechanical keyboard', 'Results. Check each product page for other buying options.'],
  ] },
  { id: 'ingress-issue', query: 'kubernetes ingress nginx annotations', rows: [
    ['https://kubernetes.github.io/ingress-nginx/user-guide/nginx-configuration/annotations/', 'Annotations - Ingress-Nginx Controller', 'You can add these Kubernetes annotations to specific Ingress objects to customize their behavior.'],
    ['https://github.com/kubernetes/ingress-nginx/issues/9999', 'rewrite-target annotation', 'Open'],
  ] },
  // Third review round: forum threads that quote prices or say "buy", and listings that are the answer.
  { id: 'steam-deck-price-thread', query: 'is the steam deck oled worth it', rows: [
    ['https://www.reviews.example/steam-deck-oled-review', 'Steam Deck OLED review: is it worth it?', 'The OLED Steam Deck has a brighter HDR screen and longer battery life than the LCD model.'],
    ['https://www.guides.example/steam-deck-oled-vs-lcd', 'Steam Deck OLED vs LCD: which should you get?', 'We compare the screen, battery and price of both Steam Deck models.'],
    ['https://www.reddit.com/r/SteamDeck/comments/i/', 'Finally pulled the trigger', 'Picked one up for $549 and the screen is unreal, battery way better than my LCD.'],
  ] },
  { id: 'rtx-upgrade-threads', query: 'rtx 4090 worth upgrading from 3080', rows: [
    ['https://www.benchmarks.example/rtx-4090-vs-rtx-3080', 'RTX 4090 vs RTX 3080: is it worth upgrading?', 'The RTX 4090 is about twice as fast as the RTX 3080 at 4K in our tests.'],
    ['https://www.hardware.example/rtx-4090-review', 'Nvidia GeForce RTX 4090 review', 'RTX 4090 performance against the 3080 and 3090 across 20 games.'],
    ['https://www.reddit.com/r/nvidia/comments/a/', 'Is it worth it at $1,599?', 'Coming from an older card, debating whether to pull the trigger.'],
    ['https://www.reddit.com/r/buildapc/comments/b/', 'Should I buy now or wait?', 'Prices keep dropping, not sure what to do.'],
    ['https://www.pcgamer.com/x', 'Is the $1,599 card worth it?', 'We break down performance per dollar.'],
    ['https://www.forum.example/threads/upgrading-from-3080-to-4090', 'Upgrading from 3080 to 4090', 'Worth it for 4K gaming?'],
  ] },
  { id: 'steam-refund-thread', query: 'how do I get a refund on steam', rows: [
    ['https://help.steampowered.com/en/faqs/view/5FDA-B2B8-7E3F-1F47', 'Steam Refunds - Steam Support', 'You can request a refund for nearly any purchase on Steam within 14 days of purchase, if played for less than two hours.'],
    ['https://www.howto.example/steam-refund', 'How to get a refund on Steam', 'Open Steam Support, pick the game and choose I would like to request a refund.'],
    ['https://www.reddit.com/r/Steam/comments/g/', 'Refund denied after 2.1 hours?', 'Bought it on sale and it crashes.'],
  ] },
  { id: 'europe-flights-thread', query: 'cheap flights europe tips', rows: [
    ['https://www.travel.example/cheap-flights-europe', 'How to find cheap flights in Europe: 12 tips', 'Fly budget airlines midweek, book about six weeks ahead and check secondary airports.'],
    ['https://www.blog.example/europe-cheap-flights-tips', 'Cheap flights around Europe: tips from a frequent flyer', 'Use fare alerts and pack carry-on only.'],
    ['https://www.reddit.com/r/travel/comments/h/', 'Best way to hop around Europe?', "Ryanair, buses, trains? I'd rather not pay $300 per leg."],
  ] },
  { id: 'rust-job-listings', query: 'remote rust developer jobs', rows: [
    ['https://www.rustboard.example/remote', 'Remote Rust developer jobs', 'Browse 120 remote Rust jobs from companies hiring Rust developers.'],
    ['https://www.jobsearch.example/q-remote-rust-developer-jobs', 'Remote Rust Developer Jobs, Employment', 'Rust developer jobs available on our job board.'],
    ['https://weworkremotely.com/remote-jobs/acme-senior-backend-engineer', 'Senior Backend Engineer at Acme', 'Apply now. Tokio, Axum, Postgres. Fully remote.'],
    ['https://www.linkedin.com/jobs/view/123', 'Backend Engineer - Systems', 'Acme · Remote · $180K/yr'],
    ['https://www.careers.example/rust-engineer', 'Rust Engineer (Remote)', 'Join our Rust platform team.'],
  ] },
  { id: 'austin-house-listings', query: 'houses in austin under 400k', rows: [
    ['https://www.homesearch.example/austin-tx/under-400k', 'Houses for sale in Austin, TX under $400K', '312 homes in Austin under 400k.'],
    ['https://www.guide.example/austin-houses-under-400k', 'Where to find houses in Austin under 400k', 'Neighborhoods in Austin with homes under $400,000.'],
    ['https://www.redfin.com/city/30818/TX/Austin', 'Austin, TX Real Estate', 'Median sale price $520K'],
  ] },
  { id: 'brooklyn-rental-listings', query: '2 bedroom apartment brooklyn', rows: [
    ['https://www.apartments.example/brooklyn-ny/2-bedrooms', '2 bedroom apartments for rent in Brooklyn', '845 two bedroom apartments in Brooklyn, NY.'],
    ['https://www.rentguide.example/brooklyn-2-bedroom-apartment', 'Brooklyn 2 bedroom apartment guide', 'What a 2 bedroom apartment in Brooklyn costs by neighborhood.'],
    ['https://www.zillow.com/brooklyn-new-york-ny/rentals/2-_beds/', 'Brooklyn NY Rentals', '$3,400/mo · 2 bds'],
  ] },
  // Fourth review round: editorial pages on travel, hotel and jobs hosts.
  { id: 'kyoto-travel-guide', query: 'what to see in kyoto in two days', rows: [
    ['https://www.itinerary.example/kyoto-in-two-days', 'Kyoto in two days: what to see', 'Day one: Fushimi Inari and Gion. Day two: Arashiyama and Kinkaku-ji.'],
    ['https://www.japan-guide.example/kyoto-2-day-itinerary', 'What to see in Kyoto in 2 days', 'A two-day Kyoto itinerary covering the main temples and shrines.'],
    ['https://travel.usnews.com/Kyoto_Japan/Things_To_Do/', '30 Best Things to Do in Kyoto | U.S. News Travel', 'Fushimi Inari, Kinkaku-ji and Arashiyama top the list.'],
    ['https://www.kyoto.example/sights', 'Kyoto sights', 'Temples, gardens and markets.'],
  ] },
  { id: 'hotel-chelsea-story', query: 'chelsea hotel bohemian history new york', rows: [
    ['https://www.history.example/hotel-chelsea', 'The bohemian history of the Chelsea Hotel, New York', 'Artists, writers and musicians lived at the Chelsea Hotel from the 1880s on.'],
    ['https://www.nyc.example/chelsea-hotel-history', 'Chelsea Hotel history', 'How a New York hotel became a bohemian landmark.'],
    ['https://www.hotels.com/go/usa/hotel-chelsea-story', "Inside New York's bohemian landmark", 'The story of the Hotel Chelsea.'],
  ] },
  { id: 'academic-cover-letter-advice', query: 'how to write an academic cover letter', rows: [
    ['https://www.university.example/academic-cover-letter', 'How to write an academic cover letter', 'Open with the post and your research, then match your teaching and research to the department.'],
    ['https://www.writing.example/academic-cover-letters', 'Writing an academic cover letter', 'Structure, length and examples for academic job applications.'],
    ['https://www.jobs.ac.uk/careers-advice/applications/1234/how-to-write-an-academic-cover-letter', 'How to write a cover letter for an academic job', 'Careers advice from jobs.ac.uk.'],
  ] },
];
