// Starts a real wigolo server from the built dist, then prints READY and waits
// for a signal.
//   node signal-exit-server.mjs <distDir> mcp|serve <port> rerank|crawl|busy
// rerank: run one reranker inference in this process first.
// crawl:  as rerank, and load the embedding model too, as a warm server has it:
//         crawled pages are embedded in the background, and a first-run model
//         download started there would hold the stop open on its own.
// busy:   load no model, and keep a timer running, standing in for work still in
//         flight at stop time (a first-run model download).
// DRAINED is printed only when the process ends by an event-loop drain:
// `beforeExit` never fires on process.exit().
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , distDir, mode, port, load] = process.argv;
const importDist = (rel) => import(pathToFileURL(join(distDir, rel)).href);

process.once('beforeExit', () => process.stderr.write('DRAINED\n'));

if (mode === 'mcp') {
  const { startServer } = await importDist('server.js');
  await startServer();
} else {
  const { runDaemon } = await importDist('cli/daemon.js');
  runDaemon(['--port', port]);
}
// STOPPING <ms> marks when this process starts handling the signal, just before
// the server's own handler. On a loaded machine that can be well after the test
// sent it.
process.prependListener('SIGTERM', () => process.stderr.write(`STOPPING ${Date.now()}\n`));

let ready = [];
if (load === 'rerank' || load === 'crawl') {
  const { getRerankProvider } = await importDist('providers/rerank-provider.js');
  const reranker = await getRerankProvider();
  const scored = await reranker.rerank('how does the node.js event loop work', [
    { id: 'on-topic', text: 'The Node.js event loop processes timers, I/O callbacks and microtasks in phases.' },
    { id: 'off-topic', text: 'Bananas are a good source of potassium.' },
  ]);
  ready = scored.map((s) => s.id);
  if (load === 'crawl') {
    const { getEmbeddingService } = await importDist('embedding/embed.js');
    await getEmbeddingService().ensureProviderReady();
  }
} else {
  setInterval(() => {}, 1000);
}
process.stderr.write(`READY ${JSON.stringify(ready)}\n`);
