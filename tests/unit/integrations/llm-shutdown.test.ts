import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';

// A model request in flight holds the server's stop open: research, agent,
// search answers and extract all wait on it. A stop must end it at once, the
// way a caller deadline does, or the process is forced out at the 10 s grace.

vi.mock('../../../src/integrations/cloud/llm/text-adapters.js', () => ({
  TEXT_ADAPTERS: { anthropic: vi.fn(), openai: vi.fn(), gemini: vi.fn(), groq: vi.fn() },
}));

import { TEXT_ADAPTERS } from '../../../src/integrations/cloud/llm/text-adapters.js';
import { runLlmJson, runLlmText } from '../../../src/integrations/cloud/llm/run.js';
import { extractWithLocalLlm } from '../../../src/extraction/v1/local-llm.js';
import { synthesizeLocal } from '../../../src/research/synthesis-local.js';
import { runSynthesis } from '../../../src/search/answer-synthesis.js';
import { _resetShutdownForTest, beginShutdown } from '../../../src/util/shutdown.js';

interface SilentModel {
  url: string;
  requests: number;
  closed: number;
  server: Server;
}

// An OpenAI-compatible server that takes the completion request and never answers.
function startSilentModel(): Promise<SilentModel> {
  const model = { url: '', requests: 0, closed: 0, server: undefined as unknown as Server };
  model.server = createServer((req, res) => {
    model.requests += 1;
    res.on('close', () => { model.closed += 1; });
  });
  return new Promise((resolve) => {
    model.server.listen(0, '127.0.0.1', () => {
      const addr = model.server.address();
      model.url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve(model);
    });
  });
}

async function untilRequested(model: SilentModel): Promise<void> {
  const deadline = Date.now() + 5000;
  while (model.requests === 0) {
    if (Date.now() > deadline) throw new Error('model request never arrived');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('model requests at server stop', () => {
  const originalEnv = process.env;
  let model: SilentModel;

  beforeEach(async () => {
    process.env = { ...originalEnv };
    delete process.env.WIGOLO_LLM_PROVIDER;
    delete process.env.WIGOLO_LLM_MODEL;
    delete process.env.WIGOLO_LLM_BASE_URL;
    vi.clearAllMocks();
    _resetShutdownForTest();
    model = await startSilentModel();
  });

  afterEach(async () => {
    _resetShutdownForTest();
    process.env = originalEnv;
    model.server.closeAllConnections();
    await new Promise((r) => model.server.close(r));
  });

  it('a stop ends a local-model request in flight at once and closes its connection', async () => {
    const started = Date.now();
    const pending = runLlmText({ prompt: 'q', backend: { url: model.url, model: 'm' }, timeoutMs: 30_000 });
    await untilRequested(model);
    beginShutdown();
    await expect(pending).rejects.toThrow('server is shutting down');
    expect(Date.now() - started).toBeLessThan(2000);
    await vi.waitFor(() => expect(model.closed).toBe(1));
  });

  it('a stop ends the request when the caller passed its own signal too', async () => {
    const caller = new AbortController();
    const pending = runLlmJson({ prompt: 'q', backend: { url: model.url, model: 'm' }, signal: caller.signal });
    await untilRequested(model);
    beginShutdown();
    await expect(pending).rejects.toThrow('server is shutting down');
    expect(caller.signal.aborted).toBe(false);
  });

  it('a model request started after the stop is never sent', async () => {
    beginShutdown();
    await expect(runLlmText({ prompt: 'q', backend: { url: model.url, model: 'm' } })).rejects.toThrow('server is shutting down');
    expect(model.requests).toBe(0);
  });

  it('a cloud provider request gets a signal that a stop aborts', async () => {
    process.env.WIGOLO_LLM_PROVIDER = 'gemini';
    process.env.GOOGLE_API_KEY = 'test-key';
    const adapter = TEXT_ADAPTERS.gemini as ReturnType<typeof vi.fn>;
    adapter.mockImplementation((opts: { signal?: AbortSignal }) => new Promise((_, reject) => {
      opts.signal?.addEventListener('abort', () => reject(opts.signal!.reason), { once: true });
    }));
    const pending = runLlmText({ prompt: 'q' });
    await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(1));
    beginShutdown();
    await expect(pending).rejects.toThrow('server is shutting down');
  });

  it('a stop during a retry backoff ends the call without another attempt', async () => {
    process.env.WIGOLO_LLM_PROVIDER = 'gemini';
    process.env.GOOGLE_API_KEY = 'test-key';
    const adapter = TEXT_ADAPTERS.gemini as ReturnType<typeof vi.fn>;
    adapter.mockImplementation(() => {
      const err = new Error('503 Service Unavailable') as Error & { status?: number };
      err.status = 503;
      return Promise.reject(err);
    });
    const started = Date.now();
    const pending = runLlmText({ prompt: 'q' });
    await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(1));
    beginShutdown();
    await expect(pending).rejects.toThrow();
    // The first backoff is 500 ms and the second 1500 ms; neither is waited out.
    expect(Date.now() - started).toBeLessThan(400);
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it('extract with a local model reports the stop instead of a deterministic result', async () => {
    const pending = extractWithLocalLlm({
      schema: { type: 'object', properties: { ceo: { type: 'string' } } },
      html: '<html><body><h1>Acme</h1><p>We make anvils.</p></body></html>',
      url: 'http://example.test/',
      tier: { available: true, endpoint: model.url, model: 'm', source: 'endpoint' },
    });
    await untilRequested(model);
    beginShutdown();
    await expect(pending).rejects.toThrow('server is shutting down');
  });
  it('research synthesis on a local model ends at the stop', async () => {
    const pending = synthesizeLocal(
      'what does acme make?',
      [{ url: 'http://example.test/', title: 'Acme', markdown: 'Acme makes anvils.' }],
      { tier: { endpoint: model.url, model: 'm' } },
    );
    await untilRequested(model);
    beginShutdown();
    await expect(pending).rejects.toThrow('server is shutting down');
    await vi.waitFor(() => expect(model.closed).toBe(1));
  });

  it('a search answer on a configured model stops waiting at the stop and falls back', async () => {
    process.env.WIGOLO_LLM_PROVIDER = model.url;
    const started = Date.now();
    const pending = runSynthesis({
      query: 'what does acme make?',
      results: [{ title: 'Acme', url: 'http://example.test/', snippet: 'anvils', relevance_score: 0.9, markdown_content: 'Acme makes anvils.' }],
      maxTotalChars: 10_000,
    });
    await untilRequested(model);
    beginShutdown();
    const out = await pending;
    expect(Date.now() - started).toBeLessThan(2000);
    // The search still answers: the stop drops the model step, not the reply.
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.fallback_level).not.toBe(1);
    await vi.waitFor(() => expect(model.closed).toBe(1));
  });
});
