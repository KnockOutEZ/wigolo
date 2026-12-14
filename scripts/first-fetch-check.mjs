// First fetch of a script-rendered page on a clean machine that has Chrome or
// Edge but no bundled browser engine. Each run uses an empty data dir and an
// empty browser-engine folder, so every run is a first fetch. Fails when the
// page is not rendered by a browser, when anything was downloaded into either
// folder, or when a run takes longer than the budget.
//
//   node scripts/first-fetch-check.mjs [--runs N] [--budget-ms MS]

import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : Number(process.argv[i + 1]);
};
const runs = arg('--runs', 3);
const budgetMs = arg('--budget-ms', 3000);
const entry = join(process.cwd(), 'dist', 'index.js');

const MARKER = 'Rendered marker heading';
const para = 'This paragraph is written into the page by a script and is absent from the served HTML. '.repeat(12);
const html = `<!doctype html><html><head><title>Client app</title></head><body><div id="root"></div>
<noscript>You need to enable JavaScript to run this app.</noscript>
<script>setTimeout(() => { document.getElementById('root').innerHTML = '<main><h1>${MARKER}</h1><p>${para}</p><p>${para}</p></main>'; }, 150);</script>
</body></html>`;

const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(html);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

function fetchOnce(dataDir, browsersDir) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [entry, 'fetch', url, '--json'], {
      env: { ...process.env, WIGOLO_DATA_DIR: dataDir, PLAYWRIGHT_BROWSERS_PATH: browsersDir, WIGOLO_FETCH_ALLOW_PRIVATE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('close', (code) => resolve({ code, out, err, ms: Date.now() - started }));
  });
}

/** Every entry under `dir` that is not the cache database. */
function downloaded(dir) {
  return readdirSync(dir).filter((name) => !/^wigolo\.db(-wal|-shm|-journal)?$/.test(name))
    .map((name) => `${name}${statSync(join(dir, name)).isDirectory() ? '/' : ''}`);
}

const failures = [];
const times = [];
for (let i = 1; i <= runs; i++) {
  const dataDir = mkdtempSync(join(tmpdir(), 'wigolo-first-fetch-data-'));
  const browsersDir = mkdtempSync(join(tmpdir(), 'wigolo-first-fetch-engine-'));
  try {
    const r = await fetchOnce(dataDir, browsersDir);
    let result = {};
    try { result = JSON.parse(r.out); } catch { /* reported below */ }
    const rendered = String(result.markdown ?? '').includes(MARKER);
    const extraData = downloaded(dataDir);
    const extraEngine = readdirSync(browsersDir);
    times.push(r.ms);
    console.log(`run ${i}: ${r.ms} ms, exit ${r.code}, method ${result.fetch_method}, rendered ${rendered}, ` +
      `data dir extra [${extraData.join(', ')}], engine dir [${extraEngine.join(', ')}]` +
      (result.warning ? `, warning: ${result.warning}` : '') + (result.error ? `, error: ${result.error}` : ''));
    if (r.code !== 0 || !rendered || result.fetch_method !== 'browser') {
      failures.push(`run ${i}: page not rendered by a browser`);
      console.log(r.err.split('\n').slice(-20).join('\n'));
    }
    if (extraData.length > 0) failures.push(`run ${i}: data dir gained ${extraData.join(', ')}`);
    if (extraEngine.length > 0) failures.push(`run ${i}: a browser engine was downloaded`);
    if (r.ms > budgetMs) failures.push(`run ${i}: ${r.ms} ms is over the ${budgetMs} ms budget`);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(browsersDir, { recursive: true, force: true });
  }
}
server.close();

const sorted = [...times].sort((a, b) => a - b);
console.log(`first fetch: min ${sorted[0]} ms, median ${sorted[Math.floor(sorted.length / 2)]} ms, max ${sorted[sorted.length - 1]} ms, budget ${budgetMs} ms`);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
