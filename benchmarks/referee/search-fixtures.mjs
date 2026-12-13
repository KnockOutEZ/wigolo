// Preload with node --import ./benchmarks/referee/search-fixtures.mjs <build>/index.js search 'node.js readable streams' --json
// Use a fresh data directory per run so the CLI must fuse and rank the overlapping lists.
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const general = join(dirname(process.argv[1]), 'search/core/verticals/general.js');
const { getGeneralEngines } = await import(pathToFileURL(general).href);
const topics = ['backpressure', 'piping', 'async iteration', 'buffers', 'object mode', 'events', 'error handling', 'encoding'];

for (const [offset, { engine }] of getGeneralEngines().entries()) {
  engine.search = async () => Array.from({ length: 6 }, (_, rank) => {
    const id = (rank + offset) % topics.length;
    return {
      engine: engine.name,
      title: `Node.js readable streams and ${topics[id]}`,
      snippet: `A guide to ${topics[id]} in Node.js readable streams with code examples.`,
      url: `https://guide${id}.example/streams/${id}`,
      relevance_score: 1 - rank / 10,
    };
  });
}
