import type { RefereeSet } from '../types.js';
import { toy } from './toy.js';
import { searchQa } from './search-qa.js';

export const SETS: Record<string, RefereeSet> = { toy, 'search-qa': searchQa };
