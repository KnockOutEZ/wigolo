import type { RefereeSet } from '../types.js';

// Article-sized so the HTTP tier serves it; a thin page would escalate to the browser engine.
const page = (title: string, body: string): string =>
  `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1>${[1, 2, 3, 4].map((n) => `<p>${body} Paragraph ${n} adds enough ordinary prose that the page reads as a short article and not as a script shell.</p>`).join('')}</main></body></html>`;

/** Three offline tasks: a local page server, no live web, so the runner itself can be checked deterministically. */
export const toy: RefereeSet = {
  name: 'toy',
  fixtures: {
    '/alpha.html': page('Alpha', 'The first toy page.'),
    '/beta.html': page('Beta', 'The second toy page.'),
    '/gamma.html': page('Gamma', 'The third toy page.'),
  },
  tasks: ['alpha', 'beta', 'gamma'].map((id) => ({
    id: `fetch-${id}`,
    args: ({ baseUrl }) => ['fetch', `${baseUrl}/${id}.html`],
  })),
};
