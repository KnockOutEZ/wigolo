import { createHash } from 'node:crypto';
import type { Citation } from '../types.js';

export function stableCitationId(url: string, start: number): string {
  return createHash('sha1').update(`${url}#${start}`).digest('hex').slice(0, 12);
}

export function renderCitationsXml(citations: Citation[]): string {
  return citations
    .map((c) => {
      const id = c.citation_id ?? stableCitationId(c.url, 0);
      const inner = escapeXml(`${c.title}\n${c.url}\n${c.snippet}`);
      return `<source id="${id}">${inner}</source>`;
    })
    .join('\n');
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
