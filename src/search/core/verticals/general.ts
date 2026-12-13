import { BingEngine } from '../../engines/bing.js';
import { DuckDuckGoEngine } from '../../engines/duckduckgo.js';
import { WikipediaEngine } from '../../engines/wikipedia.js';
import { BraveEngine } from '../../engines/brave.js';
import { MojeekEngine } from '../../engines/mojeek.js';
import { MarginaliaEngine } from '../../engines/marginalia.js';
import { MwmblEngine } from '../../engines/mwmbl.js';
import { createBrowserLane } from '../../engines/bing-browser.js';
import {
  wrapWithRetryAndBreaker,
  registerEngineMinInterval,
  MARGINALIA_MIN_INTERVAL_MS,
  MWMBL_MIN_INTERVAL_MS,
  type EngineEntry,
} from '../engine-base.js';
import { getConfig } from '../../../config.js';
import { getPluginEngineEntries } from '../plugin-engines.js';

// Marginalia rate-limits (429) aggressively under a burst, so its requests get
// a longer gap than the default pacing. A request whose slot would not start
// before the pool deadline is skipped.
registerEngineMinInterval('marginalia', MARGINALIA_MIN_INTERVAL_MS);
registerEngineMinInterval('mwmbl', MWMBL_MIN_INTERVAL_MS);

// Pool diversity matters more than weight precision: every additional
// independent lexical signal dilutes single-engine brand collisions (Bing's
// "next" → next.co.uk) once RRF fuses across the pool. Wikipedia adds a free
// authoritative signal; Brave joins only when an API key is configured so
// users without one see no behavior change.
let cached: EngineEntry[] | null = null;

export function getGeneralEngines(): EngineEntry[] {
  const builtIn = getBuiltInGeneralEngines();
  const plugins = getPluginEngineEntries();
  return plugins.length === 0 ? builtIn : [...builtIn, ...plugins];
}

function getBuiltInGeneralEngines(): EngineEntry[] {
  if (cached) return cached;

  const entries: EngineEntry[] = [
    { engine: wrapWithRetryAndBreaker(new BingEngine()), weight: 1, supportsDateFilter: false, quality: 'medium' },
    { engine: wrapWithRetryAndBreaker(new DuckDuckGoEngine()), weight: 1, supportsDateFilter: false, quality: 'medium' },
    { engine: wrapWithRetryAndBreaker(new WikipediaEngine()), weight: 0.6, supportsDateFilter: false, quality: 'high', partialIndex: true },
    // Mojeek runs its own independent web index (no Bing/Google
    // reliance), adding a real lexical signal that dilutes brand-collision
    // outcomes from the existing major-engine pool. Weight stays low and the
    // engine is marked `secondary` so it cannot dominate consensus when its
    // alignment with the query is weak. Quality tier `low` matches the
    // long-tail role from the registry convention. Opt-in: it answers most
    // keyless callers with a challenge page, so it runs only when named.
    { engine: wrapWithRetryAndBreaker(new MojeekEngine()), weight: 0.8, supportsDateFilter: false, secondary: true, quality: 'low', optIn: true },
    // Marginalia indexes the long-tail small web that the major
    // engines deprioritize. Same `secondary` rule as Mojeek — adds a niche
    // signal without dominating consensus. Opt-in: the shared public key is
    // rate-limited for everyone; WIGOLO_MARGINALIA_API_KEY sends your own.
    { engine: wrapWithRetryAndBreaker(new MarginaliaEngine()), weight: 0.6, supportsDateFilter: false, secondary: true, quality: 'low', optIn: true },
    // mwmbl runs its own open index, a second index family beside the
    // default engines. Opt-in: it returned on-topic sets for 16 of 20 probe
    // queries, short of the bar for a default engine; its misses are thin
    // sets of one or two results. Same `secondary` rule as Marginalia.
    { engine: wrapWithRetryAndBreaker(new MwmblEngine()), weight: 0.6, supportsDateFilter: false, secondary: true, quality: 'low', optIn: true },
    // Bing through the installed browser, headless: asked only when no other
    // engine gave a usable set. Slow (a browser start per search) but answered
    // where plain requests get refused or decoyed.
    { engine: createBrowserLane(), weight: 1, supportsDateFilter: false, quality: 'medium', lastResort: true },
    // Wiby was removed here: it errored / opened its circuit breaker on every
    // run — a pure latency tax that contributed no results.
  ];

  if (getConfig().braveApiKey) {
    entries.push({ engine: wrapWithRetryAndBreaker(new BraveEngine()), weight: 1.1, supportsDateFilter: false, quality: 'medium' });
  }

  cached = entries;
  return cached;
}

export function _resetGeneralEnginesForTest(): void {
  cached = null;
}
