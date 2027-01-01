import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initDatabase, closeDatabase } from '../../../src/cache/db.js';
import { resetConfig } from '../../../src/config.js';
import { _resetShutdownForTest, beginShutdown } from '../../../src/util/shutdown.js';

vi.mock('../../../src/integrations/cloud/llm/anthropic.js', () => ({
  callAnthropic: vi.fn(),
}));
vi.mock('../../../src/integrations/cloud/llm/openai.js', () => ({
  callOpenAI: vi.fn(),
}));
vi.mock('../../../src/integrations/cloud/llm/gemini.js', () => ({
  callGemini: vi.fn(),
}));
vi.mock('../../../src/integrations/cloud/llm/groq.js', () => ({
  callGroq: vi.fn(),
}));

import { extractWithLLM } from '../../../src/extraction/llm-fallback.js';
import { callAnthropic } from '../../../src/integrations/cloud/llm/anthropic.js';
import { callOpenAI } from '../../../src/integrations/cloud/llm/openai.js';

const schema = {
  type: 'object',
  required: ['price'],
  properties: { price: { type: 'string' } },
};

describe('extractWithLLM', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.WIGOLO_LLM_PROVIDER;
    delete process.env.WIGOLO_LLM_MODEL;
    delete process.env.WIGOLO_LLM_MODEL_OPENAI;
    delete process.env.WIGOLO_LLM_MODEL_ANTHROPIC;
    resetConfig();
    initDatabase(':memory:');
    vi.mocked(callAnthropic).mockReset();
    vi.mocked(callOpenAI).mockReset();
  });

  afterEach(() => {
    closeDatabase();
    process.env = originalEnv;
    resetConfig();
  });

  it('empty missing returns partial unchanged with no warnings', async () => {
    const out = await extractWithLLM({
      html: '<p/>',
      jsonSchema: schema,
      partial: { price: '$1' },
      missing: [],
    });
    expect(out.values).toEqual({ price: '$1' });
    expect(out.warnings).toEqual([]);
    expect(out.cached).toBe(false);
    expect(callAnthropic).not.toHaveBeenCalled();
  });

  it('no provider → returns partial + actionable warning', async () => {
    const out = await extractWithLLM({
      html: '<p>x</p>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
    });
    expect(out.values).toEqual({});
    expect(out.warnings.join(' ')).toMatch(/ANTHROPIC_API_KEY/);
    expect(out.warnings.join(' ')).toMatch(/OPENAI_API_KEY/);
    expect(out.provider).toBe('anthropic');
  });

  it('cache miss → call provider → cache hit on second invocation', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    vi.mocked(callAnthropic).mockResolvedValue({
      values: { price: '$10' },
      provider: 'anthropic',
      model: 'claude-haiku-4-5',
      cached: false,
      latencyMs: 5,
    });
    const first = await extractWithLLM({
      html: '<p>x</p>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
    });
    expect(first.values).toEqual({ price: '$10' });
    expect(first.cached).toBe(false);

    const second = await extractWithLLM({
      html: '<p>x</p>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
    });
    expect(second.values).toEqual({ price: '$10' });
    expect(second.cached).toBe(true);
    expect(callAnthropic).toHaveBeenCalledTimes(1);
  });

  it('only fills missing keys, never overrides existing partial values', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    vi.mocked(callAnthropic).mockResolvedValue({
      values: { price: '$99', name: 'override-attempt' },
      provider: 'anthropic',
      model: 'm',
      cached: false,
      latencyMs: 1,
    });
    const out = await extractWithLLM({
      html: '<p/>',
      jsonSchema: {
        type: 'object',
        properties: { price: { type: 'string' }, name: { type: 'string' } },
      },
      partial: { name: 'kept' },
      missing: ['price'],
    });
    expect(out.values).toEqual({ name: 'kept', price: '$99' });
  });

  it('budget exhaustion returns warning without calling provider', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    const out = await extractWithLLM({
      html: '<p/>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
      budget: { remaining: 0 },
    });
    expect(out.warnings.join(' ')).toMatch(/budget|cap/i);
    expect(callAnthropic).not.toHaveBeenCalled();
  });

  it('decrements budget on a successful call', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    vi.mocked(callAnthropic).mockResolvedValue({
      values: { price: '$1' },
      provider: 'anthropic',
      model: 'm',
      cached: false,
      latencyMs: 1,
    });
    const budget = { remaining: 1 };
    await extractWithLLM({
      html: '<p/>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
      budget,
    });
    expect(budget.remaining).toBe(0);
  });

  it('validation failure surfaces warning and returns partial', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    vi.mocked(callAnthropic).mockResolvedValue({
      values: { price: 42 } as unknown as Record<string, unknown>,
      provider: 'anthropic',
      model: 'm',
      cached: false,
      latencyMs: 1,
    });
    const out = await extractWithLLM({
      html: '<p/>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
    });
    expect(out.values).toEqual({});
    expect(out.warnings.join(' ')).toMatch(/schema|validation/i);
  });

  it('WIGOLO_LLM_PROVIDER=openai routes to openai', async () => {
    process.env.ANTHROPIC_API_KEY = 'a';
    process.env.OPENAI_API_KEY = 'b';
    process.env.WIGOLO_LLM_PROVIDER = 'openai';
    vi.mocked(callOpenAI).mockResolvedValue({
      values: { price: '$5' },
      provider: 'openai',
      model: 'm',
      cached: false,
      latencyMs: 1,
    });
    const out = await extractWithLLM({
      html: '<p/>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
    });
    expect(out.provider).toBe('openai');
    expect(callAnthropic).not.toHaveBeenCalled();
    expect(callOpenAI).toHaveBeenCalledTimes(1);
  });

  it('passes the configured model to the provider adapter (not the adapter default)', async () => {
    // WHY: with WIGOLO_LLM_PROVIDER=openai + OPENAI_BASE_URL pointing at a
    // compatible server, extraction always sent gpt-4o-mini because the
    // configured model never reached the adapter.
    process.env.OPENAI_API_KEY = 'b';
    process.env.WIGOLO_LLM_PROVIDER = 'openai';
    process.env.WIGOLO_LLM_MODEL = 'qwen2.5-7b-instruct';
    vi.mocked(callOpenAI).mockResolvedValue({
      values: { price: '$5' },
      provider: 'openai',
      model: 'qwen2.5-7b-instruct',
      cached: false,
      latencyMs: 1,
    });
    await extractWithLLM({
      html: '<p/>',
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
    });
    expect(vi.mocked(callOpenAI).mock.calls[0][0].modelOverride).toBe('qwen2.5-7b-instruct');
  });

  it('truncates HTML body in prompt to ≤ 50KB', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    vi.mocked(callAnthropic).mockResolvedValue({
      values: { price: '$1' },
      provider: 'anthropic',
      model: 'm',
      cached: false,
      latencyMs: 1,
    });
    const huge = 'a'.repeat(80_000);
    await extractWithLLM({
      html: huge,
      jsonSchema: schema,
      partial: {},
      missing: ['price'],
    });
    const promptArg = vi.mocked(callAnthropic).mock.calls[0][0].prompt;
    expect(promptArg.length).toBeLessThanOrEqual(60_000);
  });
  // A cloud model request in flight holds the server's stop open. The stop must
  // end it, and the extract must report the stop, not a model failure with a
  // partial result that looks like the model found nothing.
  it('a server stop aborts the provider request and the call reports the stop', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    _resetShutdownForTest();
    try {
      vi.mocked(callAnthropic).mockImplementation((opts) => new Promise((_, reject) => {
        opts.signal?.addEventListener('abort', () => reject(opts.signal!.reason), { once: true });
      }));
      const caller = new AbortController();
      const pending = extractWithLLM({
        html: '<p>x</p>',
        jsonSchema: schema,
        partial: {},
        missing: ['price'],
        signal: caller.signal,
      });
      await vi.waitFor(() => expect(callAnthropic).toHaveBeenCalledTimes(1));
      beginShutdown();
      await expect(pending).rejects.toThrow('server is shutting down');
      expect(caller.signal.aborted).toBe(false);
    } finally {
      _resetShutdownForTest();
    }
  });

  it('WIGOLO_LLM_TIMEOUT_MS ends a slow provider request and keeps the partial result', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    process.env.WIGOLO_LLM_TIMEOUT_MS = '100';
    resetConfig();
    vi.mocked(callAnthropic).mockImplementation((opts) => new Promise((_, reject) => {
      opts.signal?.addEventListener('abort', () => reject(opts.signal!.reason), { once: true });
    }));
    const out = await extractWithLLM({ html: '<p>x</p>', jsonSchema: schema, partial: { name: 'a' }, missing: ['price'] });
    expect(out.values).toEqual({ name: 'a' });
    expect(out.warnings.join()).toMatch(/failed.*timeout/i);
  }, 3000);
});
