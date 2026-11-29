import type { RefereeSet } from '../types.js';

const page = (title: string, body: string): string =>
  `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;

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
