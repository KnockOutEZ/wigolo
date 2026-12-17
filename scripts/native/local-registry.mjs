#!/usr/bin/env node
/**
 * A throwaway npm registry for testing an install before the native packages
 * are published. Serves the packages listed in <dir>/index.json (written by
 * onnxruntime-packages.mjs build) and redirects every other request to the
 * public registry.
 *
 *   node scripts/native/local-registry.mjs <dir> [port]
 *
 * Prints the registry URL once listening; runs until killed.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const UPSTREAM = 'https://registry.npmjs.org';

function packuments(index, dir, base) {
  const out = new Map();
  for (const { manifest, tarball } of index.packages) {
    const bytes = readFileSync(join(dir, tarball));
    out.set(manifest.name, {
      name: manifest.name,
      'dist-tags': { latest: manifest.version },
      versions: {
        [manifest.version]: {
          ...manifest,
          _id: `${manifest.name}@${manifest.version}`,
          dist: {
            tarball: `${base}/-/tarballs/${encodeURIComponent(tarball)}`,
            integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
            shasum: createHash('sha1').update(bytes).digest('hex'),
          },
        },
      },
    });
  }
  return out;
}

const dir = resolve(process.argv[2] ?? '.');
const port = Number(process.argv[3] ?? 4873);
const base = `http://127.0.0.1:${port}`;
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const tarballs = new Set(index.packages.map((p) => p.tarball));
const docs = packuments(index, dir, base);

createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const doc = docs.get(path.slice(1));
  if (doc) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(doc));
    return;
  }
  const tarball = path.startsWith('/-/tarballs/') ? path.slice('/-/tarballs/'.length) : null;
  if (tarball && tarballs.has(tarball)) {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    createReadStream(join(dir, tarball)).pipe(res);
    return;
  }
  res.writeHead(302, { location: `${UPSTREAM}${req.url}` });
  res.end();
}).listen(port, '127.0.0.1', () => process.stdout.write(`${base}\n`));
