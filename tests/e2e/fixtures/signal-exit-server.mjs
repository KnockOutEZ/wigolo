// Starts a real wigolo server from the built dist, then prints READY and waits
// for a signal.
//   node signal-exit-server.mjs <distDir> mcp|serve <port> rerank|crawl|busy [stallPort]
// rerank: run one reranker inference in this process first.
// crawl:  as rerank, and load the embedding model too, as a warm server has it:
//         crawled pages are embedded in the background, and a first-run model
//         download started there would hold the stop open on its own.
// busy:   load no model, and keep a timer running, standing in for work still in
//         flight at stop time (a first-run model download).
// stallPort: also start an engine warm-up against a local server that accepts
//         the connection and never answers the TLS handshake, so the warm-up is
//         still connecting at stop time, as when an engine host is slow to
//         answer from a loaded machine.
// SIGNAL_EXIT_SEARCH_URL (env): see below.
// DRAINED is printed only when the process ends by an event-loop drain:
// `beforeExit` never fires on process.exit().
import fs from 'node:fs';
import { finished } from 'node:stream/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , distDir, mode, port, load, stallPort] = process.argv;
const importDist = (rel) => import(pathToFileURL(join(distDir, rel)).href);

process.once('beforeExit', () => process.stderr.write('DRAINED\n'));

// SIGNAL_EXIT_SEARCH_URL: the server's search engines return that one page
// instead of querying the web, so a research or agent call reaches its page
// fetch with no live request.
if (process.env.SIGNAL_EXIT_SEARCH_URL) {
  const url = process.env.SIGNAL_EXIT_SEARCH_URL;
  const results = async () => [{
    title: 'Acme Anvils',
    url,
    snippet: 'Acme makes anvils for the shutdown test.',
    relevance_score: 1,
    engine: 'stand-in',
  }];
  const { BingEngine } = await importDist('search/engines/bing.js');
  const { DuckDuckGoEngine } = await importDist('search/engines/duckduckgo.js');
  BingEngine.prototype.search = results;
  DuckDuckGoEngine.prototype.search = results;
}

// The real entry point does this before it starts a server.
if (process.env.USE_PROXY === '1') {
  const { installProxyDispatcher } = await importDist('fetch/proxy-dispatcher.js');
  installProxyDispatcher();
}

if (mode === 'mcp') {
  const { startServer } = await importDist('server.js');
  await startServer();
} else {
  const { runDaemon } = await importDist('cli/daemon.js');
  runDaemon(['--port', port]);
}
process.prependListener('SIGTERM', () => process.stderr.write('STOPPING\n'));

// Windows child.kill('SIGTERM') forcibly terminates Node without running handlers.
if (process.platform === 'win32') {
  process.once('message', (message) => {
    if (message !== 'SIGTERM') throw new Error('Unexpected stop message');
    process.disconnect();
    process.emit('SIGTERM', 'SIGTERM');
  });
}

async function loadReranker(getProvider) {
  if (process.platform !== 'win32') return getProvider();

  // A native path open can fail with access denied on a freshly cached model.
  // Read the same bytes with shared file access before starting inference.
  const { InferenceSession } = await import('onnxruntime-node');
  const create = InferenceSession.create;
  try {
    InferenceSession.create = async (source, ...options) => {
      const model = typeof source === 'string' ? await fs.promises.readFile(source) : source;
      return create.call(InferenceSession, model, ...options);
    };
    return await getProvider();
  } finally {
    InferenceSession.create = create;
  }
}

let ready = [];
if (load === 'rerank' || load === 'crawl') {
  // Inference can finish while the cache is still streaming the same model.
  // Wait for those reads before READY so shutdown only races the intended work.
  const reads = [];
  const open = fs.createReadStream;
  fs.createReadStream = (path, options) => {
    if (!String(path).endsWith('.onnx')) return open(path, options);
    const stream = open(path, { highWaterMark: 1024 * 1024, ...options });
    reads.push(finished(stream, { cleanup: true }));
    return stream;
  };
  try {
    const { getRerankProvider } = await importDist('providers/rerank-provider.js');
    const reranker = await loadReranker(getRerankProvider);
    const scored = await reranker.rerank('how does the node.js event loop work', [
      { id: 'on-topic', text: 'The Node.js event loop processes timers, I/O callbacks and microtasks in phases.' },
      { id: 'off-topic', text: 'Bananas are a good source of potassium.' },
    ]);
    ready = scored.map((s) => s.id);
    if (load === 'crawl') {
      const { getEmbeddingService } = await importDist('embedding/embed.js');
      await getEmbeddingService().ensureProviderReady();
    }
    await Promise.all(reads);
  } finally {
    fs.createReadStream = open;
  }
} else {
  setInterval(() => {}, 1000);
}
if (stallPort) {
  const { warmEngines, _getEngineWarmPendingForTest } = await importDist('server/warmup-on-start.js');
  // Hold the handshake until shutdown cancels it, even if the parent is descheduled.
  const timeout = AbortSignal.timeout;
  try {
    AbortSignal.timeout = () => new AbortController().signal;
    warmEngines([`https://127.0.0.1:${stallPort}`], []);
  } finally {
    AbortSignal.timeout = timeout;
  }
  const pending = _getEngineWarmPendingForTest();
  if (!pending) throw new Error('Expected a pending engine warm-up');
  pending.then(() => process.stderr.write('WARM_ENDED\n'));
}
process.stderr.write(`READY ${JSON.stringify(ready)}\n`);
