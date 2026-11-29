// Mojeek and Marginalia are opt-in: registered, but out of every default
// search. WHY: both refused every keyless call in recent runs (a challenge
// page and a rate-limited shared key), so each default dispatch only added
// latency. The orchestrator gates every wave on this roster flag; naming the
// engine in search_engines still dispatches it.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resetConfig } from '../../../src/config.js';
import {
  getGeneralEngines,
  _resetGeneralEnginesForTest,
} from '../../../src/search/core/verticals/general.js';
import {
  getNewsEngines,
  _resetNewsEnginesForTest,
} from '../../../src/search/core/verticals/news.js';

const OPT_IN = ['marginalia', 'mojeek'];

function reset(): void {
  resetConfig();
  _resetGeneralEnginesForTest();
  _resetNewsEnginesForTest();
}

describe('opt-in engine roster', () => {
  beforeEach(reset);
  afterEach(reset);

  it('marks mojeek and marginalia opt-in in the general roster', () => {
    const optIn = getGeneralEngines().filter((e) => e.optIn).map((e) => e.engine.name);
    expect(optIn.sort()).toEqual(OPT_IN);
  });

  it('marks mojeek opt-in in the news roster', () => {
    const optIn = getNewsEngines().filter((e) => e.optIn).map((e) => e.engine.name);
    expect(optIn).toEqual(['mojeek']);
  });

  it('keeps bing, duckduckgo and wikipedia in the default general roster', () => {
    const defaults = getGeneralEngines().filter((e) => !e.optIn).map((e) => e.engine.name);
    expect(defaults).toEqual(expect.arrayContaining(['bing', 'duckduckgo', 'wikipedia']));
  });
});
