// Fills the README's sponsor banner slot from the registry
// (site/src/lib/sponsors.ts). Run it after adding, ending or removing a banner.
import { readFileSync, writeFileSync } from 'node:fs';
import { README_BANNER_END, README_BANNER_START, readmeBannerBlock } from '../site/src/lib/sponsors';

const file = new URL('../README.md', import.meta.url);
const readme = readFileSync(file, 'utf8');
const start = readme.indexOf(README_BANNER_START);
const end = readme.indexOf(README_BANNER_END);
if (start < 0 || end < start) throw new Error('README.md has no sponsor banner slot');

const block = readmeBannerBlock();
writeFileSync(
  file,
  `${readme.slice(0, start + README_BANNER_START.length)}\n${block && `\n${block}\n\n`}${readme.slice(end)}`,
);
