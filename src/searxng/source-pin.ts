import { createHash } from 'node:crypto';

export const SEARXNG_REF = '66aa12c6f5fa1a76d4be1918c6c1cd296f18a749';
export const SEARXNG_SHA256 = '6cb1407a76e1e05b6925beb2eaf35d72bf5bde331360947282b720fd9dff1411';

interface SourcePin {
  ref: string;
  sha256: string;
}

function validateDigest(sha256: string): void {
  if (sha256.length !== 64 || !/^[a-f0-9]+$/i.test(sha256)) {
    throw new Error('WIGOLO_SEARXNG_SHA256 must be a 64-character hex SHA-256 digest');
  }
}

export function resolveSourcePin(env: Readonly<Record<string, string | undefined>> = {}): SourcePin {
  const ref = env.WIGOLO_SEARXNG_REF ?? SEARXNG_REF;
  const sha256 = env.WIGOLO_SEARXNG_SHA256 ?? SEARXNG_SHA256;
  if (ref.length !== 40 || !/^[a-f0-9]+$/i.test(ref)) {
    throw new Error('WIGOLO_SEARXNG_REF must be a 40-character hex commit');
  }
  if (env.WIGOLO_SEARXNG_REF !== undefined && env.WIGOLO_SEARXNG_SHA256 === undefined) {
    throw new Error('WIGOLO_SEARXNG_SHA256 is required when WIGOLO_SEARXNG_REF is overridden');
  }
  validateDigest(sha256);
  return { ref, sha256 };
}

export function verifySourceArchive(archive: Uint8Array, sha256: string): void {
  validateDigest(sha256);
  if (createHash('sha256').update(archive).digest('hex') !== sha256.toLowerCase()) {
    throw new Error('search engine source archive SHA-256 mismatch');
  }
}
