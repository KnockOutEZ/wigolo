import { guardedRequest } from '../fetch/guarded-request.js';
import { abortRejection } from '../util/abort.js';
import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';

const log = createLogger('search');

export async function validateLinks<T extends { url: string }>(
  results: T[],
  options?: { maxConcurrent?: number },
): Promise<T[]> {
  const config = getConfig();

  if (!config.validateLinks) return results;

  const maxConcurrent = options?.maxConcurrent ?? 5;
  const timeoutMs = config.validateTimeoutMs;
  const valid: T[] = [];

  for (let i = 0; i < results.length; i += maxConcurrent) {
    const batch = results.slice(i, i + maxConcurrent);
    const checks = batch.map(async (result): Promise<{ result: T; ok: boolean }> => {
      try {
        const signal = AbortSignal.timeout(timeoutMs);
        const { response, release } = await Promise.race([
          guardedRequest(result.url, { method: 'HEAD', signal }, {
            label: 'result url',
            policy: { allowLoopback: false, allowPrivate: config.fetchAllowPrivate },
          }).then(async (response) => {
            if (signal.aborted) {
              await response.release();
              signal.throwIfAborted();
            }
            return response;
          }),
          abortRejection(signal),
        ]);
        try {
          return { result, ok: response.status < 400 };
        } finally {
          await release();
        }
      } catch {
        log.debug('link validation failed', { url: result.url });
        return { result, ok: false };
      }
    });

    const batchResults = await Promise.all(checks);
    for (const { result, ok } of batchResults) {
      if (ok) valid.push(result);
    }
  }

  return valid;
}
