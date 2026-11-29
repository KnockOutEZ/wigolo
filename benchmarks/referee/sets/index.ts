import type { RefereeSet } from '../types.js';
import { fetchFixture } from './fetch-fixture.js';
import { toy } from './toy.js';

export const SETS: Record<string, RefereeSet> = { toy, 'fetch-fixture': fetchFixture };
