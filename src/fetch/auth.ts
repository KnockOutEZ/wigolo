import { existsSync } from 'node:fs';
import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { discoverSessions, isCDPReachable } from './cdp-client.js';
import type { CDPSession } from '../types.js';

export interface AuthOptions {
  storageStatePath?: string;
  cdpUrl?: string;
}

let chromeProfileDeprecationWarned = false;

export async function getAuthOptions(): Promise<AuthOptions | null> {
  const config = getConfig();
  const logger = createLogger('fetch');

  if (!chromeProfileDeprecationWarned && process.env.WIGOLO_CHROME_PROFILE_PATH) {
    chromeProfileDeprecationWarned = true;
    logger.warn('WIGOLO_CHROME_PROFILE_PATH is no longer supported; set WIGOLO_AUTH_STATE_PATH to use a saved session');
  }

  if (config.authStatePath) {
    if (!existsSync(config.authStatePath)) {
      throw new Error(`Auth state file not found: ${config.authStatePath}`);
    }
    return { storageStatePath: config.authStatePath };
  }

  if (config.cdpUrl) {
    try {
      const reachable = await isCDPReachable(config.cdpUrl);
      if (reachable) {
        logger.info('CDP endpoint reachable, using for auth', { cdpUrl: config.cdpUrl });
        return { cdpUrl: config.cdpUrl };
      }
      logger.debug('CDP endpoint not reachable', { cdpUrl: config.cdpUrl });
    } catch (err) {
      logger.warn('CDP reachability check failed', {
        cdpUrl: config.cdpUrl,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return null;
}

export async function listSessions(): Promise<CDPSession[]> {
  const config = getConfig();

  if (!config.cdpUrl) {
    return [];
  }

  try {
    return await discoverSessions(config.cdpUrl);
  } catch (err) {
    const logger = createLogger('fetch');
    logger.warn('listSessions failed', { error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}
