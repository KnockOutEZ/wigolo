// Cold-start engine health summary tests.
//
// WHY: doctor needs to surface the engine-pool state at a glance so users
// can see whether brave is gated, whether github-code needs a token, etc.
// The summary is REGISTRY-level (no live network) — these tests pin the
// shape and the key-availability branching.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getEngineHealthSummary,
  getRegisteredEngineEntries,
} from '../../../src/search/core/engine-health.js';
import {
  wrapWithRetryAndBreaker,
  _resetBreakersForTest,
} from '../../../src/search/core/engine-base.js';
import { _resetGeneralEnginesForTest } from '../../../src/search/core/verticals/general.js';
import { _resetImageEnginesForTest } from '../../../src/search/core/verticals/images.js';
import { _resetCodeEnginesForTest } from '../../../src/search/core/verticals/code.js';
import { resetConfig } from '../../../src/config.js';

describe('getEngineHealthSummary', () => {
  const origEnv = process.env;

  beforeEach(() => {
    process.env = { ...origEnv };
    delete process.env.BRAVE_API_KEY;
    delete process.env.WIGOLO_GITHUB_TOKEN;
    resetConfig();
    _resetGeneralEnginesForTest();
    _resetImageEnginesForTest();
    _resetCodeEnginesForTest();
  });

  afterEach(() => {
    process.env = origEnv;
    resetConfig();
    _resetGeneralEnginesForTest();
    _resetImageEnginesForTest();
    _resetCodeEnginesForTest();
  });

  it('lists at least one entry per vertical including images', () => {
    const summary = getEngineHealthSummary();
    const verticals = new Set(summary.map((e) => e.vertical));
    expect(verticals).toContain('general');
    expect(verticals).toContain('news');
    expect(verticals).toContain('code');
    expect(verticals).toContain('docs');
    expect(verticals).toContain('papers');
    // S11a: images vertical exists in the pool now.
    expect(verticals).toContain('images');
  });

  it('marks engines as ok when no key is required (e.g. duckduckgo, ddg-image, mojeek)', () => {
    const summary = getEngineHealthSummary();
    const ddg = summary.find((e) => e.name === 'duckduckgo');
    expect(ddg?.status).toBe('ok');
    const ddgImage = summary.find((e) => e.name === 'ddg-image');
    expect(ddgImage?.status).toBe('ok');
    const mojeek = summary.find((e) => e.name === 'mojeek');
    expect(mojeek?.status).toBe('ok');
  });

  // Mojeek's 403s are IP-reputation driven. The engine now rotates its
  // browser fingerprint on a blocked retry, which clears many transient
  // blocks; the ones that remain degrade gracefully behind the breaker. A
  // user seeing mojeek "ok" but absent from telemetry deserves to know WHY
  // and that the client already attempts a fresh fingerprint. The note is
  // informational — it does not change status or block dispatch.
  it('attaches an IP-reputation note to mojeek that reflects the fingerprint-rotation retry', () => {
    const summary = getEngineHealthSummary();
    const mojeek = summary.find((e) => e.name === 'mojeek');
    expect(mojeek?.note).toMatch(/IP reputation/i);
    // The reworded note is actionable: it states a rotated fingerprint is
    // attempted on a block rather than claiming the 403 is unfixable.
    expect(mojeek?.note).toMatch(/fingerprint|rotat/i);
    expect(mojeek?.note).not.toMatch(/not UA-fixable/i);
  });

  it('does not attach a note to engines without a known limitation', () => {
    const summary = getEngineHealthSummary();
    const ddg = summary.find((e) => e.name === 'duckduckgo');
    expect(ddg?.note).toBeUndefined();
  });

  it('does not register wiby in any vertical (removed)', () => {
    const summary = getEngineHealthSummary();
    expect(summary.find((e) => e.name === 'wiby')).toBeUndefined();
  });

  it('flags brave as disabled when BRAVE_API_KEY is missing (gated OUT of pool)', () => {
    const summary = getEngineHealthSummary();
    const brave = summary.find((e) => e.name === 'brave');
    expect(brave).toBeDefined();
    expect(brave!.status).toBe('disabled');
    expect(brave!.hint).toMatch(/BRAVE_API_KEY/);
  });

  it('flags brave-image as disabled when BRAVE_API_KEY is missing', () => {
    const summary = getEngineHealthSummary();
    const braveImg = summary.find((e) => e.name === 'brave-image');
    expect(braveImg).toBeDefined();
    expect(braveImg!.status).toBe('disabled');
    expect(braveImg!.hint).toMatch(/BRAVE_API_KEY/);
    expect(braveImg!.vertical).toBe('images');
  });

  it('flags github-code as disabled when WIGOLO_GITHUB_TOKEN is missing (gated out of the pool)', () => {
    const summary = getEngineHealthSummary();
    const gh = summary.filter((e) => e.name === 'github-code');
    expect(gh).toHaveLength(1);
    expect(gh[0].status).toBe('disabled');
    expect(gh[0].vertical).toBe('code');
    expect(gh[0].hint).toMatch(/WIGOLO_GITHUB_TOKEN/);
  });

  it('marks brave as ok when BRAVE_API_KEY is set', () => {
    process.env.BRAVE_API_KEY = 'test-key';
    resetConfig();
    _resetGeneralEnginesForTest();
    _resetImageEnginesForTest();
    _resetCodeEnginesForTest();
    const summary = getEngineHealthSummary();
    const brave = summary.find((e) => e.name === 'brave' && e.vertical === 'general');
    expect(brave?.status).toBe('ok');
    const braveImg = summary.find((e) => e.name === 'brave-image');
    expect(braveImg?.status).toBe('ok');
  });

  it('marks github-code as ok when WIGOLO_GITHUB_TOKEN is set', () => {
    process.env.WIGOLO_GITHUB_TOKEN = 'test-token';
    resetConfig();
    _resetCodeEnginesForTest();
    const summary = getEngineHealthSummary();
    const gh = summary.find((e) => e.name === 'github-code');
    expect(gh?.status).toBe('ok');
  });

  // Resting engines in doctor.
  // WHY: engines can sit out a whole run with zero user visibility — doctor
  // must show which engines are resting, why, and for how long. The rest comes
  // from the on-disk ledger, so a rest any process recorded shows up here.
  describe('ledger rest join', () => {
    beforeEach(() => {
      _resetBreakersForTest();
    });

    afterEach(() => {
      _resetBreakersForTest();
    });

    it('joins a resting engine with its reason and time left', async () => {
      // Rests are name-keyed, so a wrapper around a stub engine with the
      // pool engine's name rests the real pool entry.
      const failing = wrapWithRetryAndBreaker(
        {
          name: 'duckduckgo',
          search: async () => {
            throw new Error('DDG returned 202 captcha challenge');
          },
        },
        { retryAttempts: 1 },
      );
      await expect(failing.search('q')).rejects.toThrow('captcha');

      const ddg = getEngineHealthSummary().find((e) => e.name === 'duckduckgo');
      expect(ddg?.resting?.reason).toBe('challenge');
      expect(ddg?.resting?.remainingMs).toBeGreaterThan(9 * 60_000);
      expect(ddg?.resting?.remainingMs).toBeLessThanOrEqual(10 * 60_000);
    });

    it('omits rest fields for engines that are not resting', async () => {
      // One failure is a blip: recorded, but no rest.
      const once = wrapWithRetryAndBreaker(
        { name: 'bing', search: async () => { throw new Error('Bing returned 500'); } },
        { retryAttempts: 1 },
      );
      await expect(once.search('q')).rejects.toThrow();
      const summary = getEngineHealthSummary();
      expect(summary.find((e) => e.name === 'duckduckgo')?.resting).toBeUndefined();
      expect(summary.find((e) => e.name === 'bing')?.resting).toBeUndefined();
    });
  });
});

describe('getRegisteredEngineEntries (doctor --probe-engines source)', () => {
  it('returns the flattened engine entries across all verticals', () => {
    const entries = getRegisteredEngineEntries();
    expect(entries.length).toBeGreaterThan(0);
    const names = new Set(entries.map((e) => e.engine.name));
    expect(names.has('duckduckgo')).toBe(true);
  });
});
