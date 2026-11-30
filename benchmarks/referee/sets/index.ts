import type { RefereeSet } from '../types.js';
import { fetchFixture } from './fetch-fixture.js';
import { fetchAppsShops } from './fetch-apps-shops.js';
import { fetchDocsNews } from './fetch-docs-news.js';
import { toy } from './toy.js';
import { searchQa } from './search-qa.js';
import { offTopic } from './off-topic.js';

export const SETS: Record<string, RefereeSet> = {
  toy,
  'fetch-fixture': fetchFixture,
  'fetch-apps-shops': fetchAppsShops,
  'fetch-docs-news': fetchDocsNews,
  'search-qa': searchQa,
  'off-topic': offTopic,
};
