import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { getConfig, resetConfig } from '../../../src/config.js';
import { runAgentPipeline } from '../../../src/agent/pipeline.js';
import type { SmartRouter } from '../../../src/fetch/router.js';
import { callAnthropicText, callGroqText, callOpenAIText } from '../../../src/integrations/cloud/llm/text-adapters.js';
import { runLlmText } from '../../../src/integrations/cloud/llm/run.js';
import { extractWithLocalLlm } from '../../../src/extraction/v1/local-llm.js';
import { synthesizeLocal } from '../../../src/research/synthesis-local.js';
import { runSynthesis } from '../../../src/search/answer-synthesis.js';

// WHY: a thinking model can spend a fixed token limit before it writes the
// answer, and a slow local model can miss a fixed deadline. Either way the user
// gets the fallback. These settings are the only way out, so each path that
// writes an answer has to honour them, and leaving them unset must change nothing.

let server: Server;
let base: string;
let delayMs: number;
let bodies: Array<Record<string, unknown>>;
let dir: string;
const originalEnv = process.env;

beforeEach(async () => {
  delayMs = 0;
  bodies = [];
  dir = mkdtempSync(join(tmpdir(), 'wigolo-llm-limits-'));
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      bodies.push(body);
      const reply = req.url?.includes('/v1/messages')
        ? { content: [{ type: 'text', text: 'ok [1].' }], model: 'm' }
        : { choices: [{ message: { content: 'ok [1].' } }], model: 'm' };
      setTimeout(() => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(reply));
      }, delayMs);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  process.env = {
    ...originalEnv,
    WIGOLO_CONFIG_PATH: join(dir, 'config.json'),
    WIGOLO_LLM_PROVIDER: base,
    WIGOLO_LLM_MODEL: 'm',
  };
  delete process.env.WIGOLO_LLM_MAX_TOKENS;
  delete process.env.WIGOLO_LLM_TIMEOUT_MS;
  resetConfig();
});

afterEach(async () => {
  process.env = originalEnv;
  resetConfig();
  vi.restoreAllMocks();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

const research = () => synthesizeLocal('q', [{ url: 'https://a.example', title: 't', markdown: 'm' }]);
const answer = () => runSynthesis({
  query: 'q',
  results: [{ title: 't', url: 'https://a.example', snippet: 's', relevance_score: 1, markdown_content: 'text' }],
  maxTotalChars: 10_000,
});
const agent = () => {
  const hit = { title: 'Widgets', url: 'https://a.example/widgets', snippet: 'widget prices', relevance_score: 0.9, engine: 'stub' };
  const html = '<html><body><h1>Widget prices</h1><p>The small widget costs $19 and the large one costs $25.</p></body></html>';
  const router = {
    fetch: async () => ({
      url: hit.url, finalUrl: hit.url, html, contentType: 'text/html', statusCode: 200, method: 'http', headers: {},
    }),
  } as unknown as SmartRouter;
  return runAgentPipeline({ prompt: 'find widget prices' }, [{ name: 'stub', search: async () => [hit] }], router);
};

describe('WIGOLO_LLM_MAX_TOKENS', () => {
  it('leaves the built-in limits alone when unset', async () => {
    await research();
    await answer();
    await agent();
    expect(bodies.map((b) => b.max_tokens)).toEqual([3000, 1500, 2000]);
  });

  it('replaces the limit for research, search answers and agent', async () => {
    process.env.WIGOLO_LLM_MAX_TOKENS = '12000';
    resetConfig();
    await research();
    await answer();
    await agent();
    expect(bodies.map((b) => b.max_tokens)).toEqual([12000, 12000, 12000]);
  });

  it('can be saved in config.json', async () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 2, settings: { llmMaxTokens: 9000, llmTimeoutMs: 1234 } }));
    resetConfig();
    await research();
    expect(bodies[0].max_tokens).toBe(9000);
    expect(getConfig().llmTimeoutMs).toBe(1234);
  });

  it.each(['0', '-5', 'lots', ''])('ignores the unusable value %j', (value) => {
    process.env.WIGOLO_LLM_MAX_TOKENS = value;
    resetConfig();
    expect(getConfig().llmMaxTokens).toBeNull();
  });
});

describe('WIGOLO_LLM_TIMEOUT_MS', () => {
  it('ends research, search answers and local extraction at the configured time', async () => {
    process.env.WIGOLO_LLM_TIMEOUT_MS = '150';
    resetConfig();
    delayMs = 5000;
    const started = Date.now();
    const [r, a, e] = await Promise.all([
      research().then(() => 'answered', () => 'stopped'),
      answer().then((x) => (x.ok && x.data.fallback_level === 1 ? 'answered' : 'stopped')),
      extractWithLocalLlm({
        schema: { type: 'object', properties: { a: { type: 'string' } } },
        html: '<p>a</p>',
        url: 'https://a.example',
        tier: { available: true, endpoint: base, model: 'm', source: 'endpoint' },
      }),
    ]);
    expect([r, a, e]).toEqual(['stopped', 'stopped', null]);
    expect(bodies).toHaveLength(3);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('never exceeds the longest timer, which would otherwise fire at once', () => {
    process.env.WIGOLO_LLM_TIMEOUT_MS = '99999999999';
    resetConfig();
    expect(getConfig().llmTimeoutMs).toBe(2_147_483_647);
  });

  it('outlasts the connection limit for a local model set above 5 minutes', async () => {
    const before = getGlobalDispatcher();
    const impatient = new Agent({ headersTimeout: 200 });
    setGlobalDispatcher(impatient);
    delayMs = 2500;
    try {
      const [short, long] = await Promise.allSettled([
        runLlmText({ prompt: 'p', timeoutMs: 60_000 }),
        runLlmText({ prompt: 'p', timeoutMs: 600_000 }),
      ]);
      expect(short.status).toBe('rejected');
      expect(long.status).toBe('fulfilled');
    } finally {
      setGlobalDispatcher(before);
      await impatient.destroy();
    }
  }, 15_000);
});

describe('cloud clients', () => {
  it('lets a large token limit through instead of refusing the call', async () => {
    process.env.ANTHROPIC_BASE_URL = base;
    const r = await callAnthropicText({ prompt: 'p', model: 'm', maxTokens: 40_000, timeoutMs: 120_000 }, 'k');
    expect(r.text).toBe('ok [1].');
    expect(bodies[0].max_tokens).toBe(40_000);
  });

  // The clients answer a dropped connection by sending the request again, so a
  // long answer would be paid for three times and still never arrive.
  it.each([
    ['anthropic', callAnthropicText, 'ANTHROPIC_BASE_URL'],
    ['openai', callOpenAIText, 'OPENAI_BASE_URL'],
    ['groq', callGroqText, 'GROQ_BASE_URL'],
  ] as const)('%s waits past 5 minutes and asks once', async (_name, call, baseUrl) => {
    process.env[baseUrl] = base;
    const before = getGlobalDispatcher();
    const impatient = new Agent({ headersTimeout: 200 });
    setGlobalDispatcher(impatient);
    delayMs = 2500;
    try {
      const r = await call({ prompt: 'p', model: 'm', timeoutMs: 600_000 }, 'k');
      expect(r.text).toBe('ok [1].');
      expect(bodies).toHaveLength(1);
    } finally {
      setGlobalDispatcher(before);
      await impatient.destroy();
    }
  }, 15_000);

  it('applies the configured time to the client', async () => {
    process.env.GROQ_BASE_URL = base;
    delayMs = 5000;
    await expect(callGroqText({ prompt: 'p', model: 'm', timeoutMs: 50 }, 'k')).rejects.toThrow(/timed out/i);
  }, 10_000);
});
