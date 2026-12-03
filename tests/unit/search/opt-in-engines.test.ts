// Mojeek, Marginalia and mwmbl are opt-in: registered, but out of every
// default search. WHY: Mojeek and Marginalia refused every keyless call in
// recent runs (a challenge page and a rate-limited shared key), so each
// default dispatch only added latency. mwmbl answers, but returned on-topic
// sets for 16 of 20 probe queries, short of the 18 a default engine needs. The orchestrator gates every wave on this roster flag; naming the
// engine in search_engines still dispatches it.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { resetConfig } from '../../../src/config.js';
import {
  getGeneralEngines,
  _resetGeneralEnginesForTest,
} from '../../../src/search/core/verticals/general.js';
import {
  getNewsEngines,
  _resetNewsEnginesForTest,
} from '../../../src/search/core/verticals/news.js';
import { resetBreakers } from '../../../src/search/core/engine-base.js';
import { _setTlsBackendForTests } from '../../../src/fetch/tls-tier.js';
import { _resetEngineTransports } from '../../../src/fetch/tls-session.js';
import { _resetMwmblSessionForTests } from '../../../src/search/engines/mwmbl.js';
import { makeFakeBackend } from '../../helpers/fake-tls-session.js';

const OPT_IN = ['marginalia', 'mojeek', 'mwmbl'];

function reset(): void {
  resetConfig();
  _resetGeneralEnginesForTest();
  _resetNewsEnginesForTest();
}

describe('opt-in engine roster', () => {
  beforeEach(reset);
  afterEach(reset);

  it('marks mojeek, marginalia and mwmbl opt-in in the general roster', () => {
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

  it('paces mwmbl at one request every 2 s', async () => {
    // WHY: mwmbl is a donated public API. Back-to-back queries from one search
    // (or from searches run in a row) must not reach it as a burst.
    vi.useFakeTimers();
    try {
      await _resetMwmblSessionForTests();
      resetBreakers();
      const sentAt: number[] = [];
      const fake = makeFakeBackend(() => {
        sentAt.push(Date.now());
        return { status: 200, body: '[]' };
      });
      _setTlsBackendForTests(fake.backend);
      const mwmbl = getGeneralEngines().find((e) => e.engine.name === 'mwmbl')!.engine;
      const both = Promise.all([mwmbl.search('a'), mwmbl.search('b')]);
      await vi.runAllTimersAsync();
      await both;
      expect(sentAt).toHaveLength(2);
      expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(2_000);
    } finally {
      await _resetMwmblSessionForTests();
      _setTlsBackendForTests(null);
      _resetEngineTransports();
      resetBreakers();
      vi.useRealTimers();
    }
  });
});
