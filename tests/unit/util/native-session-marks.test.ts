import { describe, it, expect, vi, beforeEach } from 'vitest';

// Both model loaders must report a native session the moment it exists: the
// server's signal handler drains instead of calling process.exit() only when it
// was told, and process.exit() with a live session aborts on macOS. A session
// that never came into being (a download still in flight, a failed load) must
// not be reported, or a stop during a first-run download waits out the whole
// grace period.
const h = vi.hoisted(() => ({
  mark: vi.fn(),
  embedGate: null as null | { resolve: () => void; promise: Promise<void> },
  rerankGate: null as null | { resolve: () => void; promise: Promise<void> },
  failLoads: false,
  failTokenizer: false,
}));

function gate(): { resolve: () => void; promise: Promise<void> } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { resolve, promise };
}

vi.mock('../../../src/util/native-exit.js', () => ({ markNativeSessionCreated: h.mark }));

vi.mock('../../../src/config.js', () => ({
  getConfig: () => ({ dataDir: '/tmp/wigolo-native-session-marks-test' }),
}));

vi.mock('fastembed', () => ({
  FlagEmbedding: {
    init: vi.fn(async () => {
      if (h.embedGate) await h.embedGate.promise;
      if (h.failLoads) throw new RangeError('model load failed');
      return {
        session: { release: async () => {} },
        async *embed(texts: string[]) { yield texts.map(() => new Array(384).fill(0.5)); },
      };
    }),
  },
  EmbeddingModel: { BGESmallENV15: 'BGESmallENV15' },
}));

vi.mock('@huggingface/transformers', () => ({
  AutoTokenizer: {
    from_pretrained: vi.fn(async () => {
      if (h.failTokenizer) throw new RangeError('tokenizer load failed');
      return {};
    }),
  },
  AutoModelForSequenceClassification: {
    // The model load is what creates the inference session.
    from_pretrained: vi.fn(async () => {
      if (h.rerankGate) await h.rerankGate.promise;
      if (h.failLoads) throw new RangeError('model load failed');
      return {};
    }),
  },
  env: { cacheDir: '' },
}));

import { FastembedEmbedProvider } from '../../../src/embedding/fastembed-provider.js';
import { TransformersRerankProvider } from '../../../src/search/reranker/transformers-rerank-provider.js';

const loaders = [
  { name: 'embedding model', load: () => new FastembedEmbedProvider().warmup(), hold: (g: ReturnType<typeof gate>) => { h.embedGate = g; } },
  { name: 'reranker model', load: () => new TransformersRerankProvider().warmup(), hold: (g: ReturnType<typeof gate>) => { h.rerankGate = g; } },
];

describe.each(loaders)('$name load reports its native session', ({ load, hold }) => {
  beforeEach(() => {
    h.mark.mockReset();
    h.embedGate = null;
    h.rerankGate = null;
    h.failLoads = false;
    h.failTokenizer = false;
  });

  it('marks once the load has produced a session, not while it is in flight', async () => {
    const download = gate();
    hold(download);
    const loading = load();
    await new Promise((r) => setTimeout(r, 0));
    expect(h.mark).not.toHaveBeenCalled();

    download.resolve();
    await loading;
    expect(h.mark).toHaveBeenCalled();
  });

  it('does not mark when the load fails', async () => {
    h.failLoads = true;
    await expect(load()).rejects.toThrow();
    expect(h.mark).not.toHaveBeenCalled();
  });
});

describe('reranker load with a failed tokenizer', () => {
  it('still marks the session the loaded model created', async () => {
    h.mark.mockReset();
    h.rerankGate = null;
    h.failLoads = false;
    h.failTokenizer = true;
    try {
      await expect(new TransformersRerankProvider().warmup()).rejects.toThrow();
      expect(h.mark).toHaveBeenCalled();
    } finally {
      h.failTokenizer = false;
    }
  });
});
