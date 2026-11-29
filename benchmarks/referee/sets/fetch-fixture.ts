import { fetchScorer } from '../fetch-score.js';
import type { RefereeSet, RefereeTask } from '../types.js';

// Article-sized so the HTTP tier serves it; a thin page would escalate to the browser engine.
const page = (title: string, sentences: string[]): string =>
  `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1>${[1, 2, 3, 4].map((n) => `<p>${sentences.join(' ')} Paragraph ${n} adds enough ordinary prose that the page reads as a short article and not as a script shell.</p>`).join('')}</main></body></html>`;

// The link, the curly apostrophe, the underscore (escaped in markdown) and the emphasis guard against matching raw markdown.
const facts = ['<a href="/s">Heliotrope</a> Station\u2019s orbital ferry is running.', 'The next launch_window opens on Tuesday.', 'Tickets are sold by <em>lottery</em>.'];
const contains = ["Heliotrope Station's orbital ferry", 'launch_window opens on Tuesday', 'sold by lottery'];
const blockMarker = 'manage your cookie preferences';

const task = (id: string, path: string): RefereeTask => ({
  id,
  args: ({ baseUrl }) => ['fetch', `${baseUrl}${path}`],
  url: ({ baseUrl }) => `${baseUrl}${path}`,
  expected: { contains, blockMarker },
});

/** Five offline tasks, one per fetch outcome plus a dead URL, so the scorer is checked against the real build. */
export const fetchFixture: RefereeSet = {
  name: 'fetch-fixture',
  scorer: fetchScorer,
  fixtures: {
    '/correct.html': page('Ferry schedule', facts),
    '/partial.html': page('Ferry schedule', facts.slice(0, 1)),
    '/error.html': { status: 500, body: page('Server error', ['The server hit an internal error.']) },
    '/blocked.html': page('Before you continue', ['We value your privacy. Please accept all cookies or manage your cookie preferences to read this site.']),
  },
  tasks: [
    task('fetch-correct', '/correct.html'),
    task('fetch-partial', '/partial.html'),
    task('fetch-honest-failure', '/error.html'),
    task('fetch-wrong-as-success', '/blocked.html'),
    task('fetch-dead', '/gone.html'),
  ],
};
