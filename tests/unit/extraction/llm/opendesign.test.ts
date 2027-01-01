import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const create = vi.fn();
const ctorArgs: Array<Record<string, unknown>> = [];

vi.mock('openai', () => ({
  default: class {
    chat = { completions: { create } };
    constructor(opts: Record<string, unknown>) {
      ctorArgs.push(opts);
    }
  },
}));

import {
  callOpenDesign,
  OPENDESIGN_BASE_URL,
} from '../../../../src/integrations/cloud/llm/opendesign.js';
import { callOpenDesignText } from '../../../../src/integrations/cloud/llm/text-adapters.js';

describe('callOpenDesign', () => {
  const originalBaseUrl = process.env.OPENDESIGN_BASE_URL;

  beforeEach(() => {
    create.mockReset();
    ctorArgs.length = 0;
    delete process.env.OPENDESIGN_BASE_URL;
  });

  afterEach(() => {
    if (originalBaseUrl === undefined) {
      delete process.env.OPENDESIGN_BASE_URL;
    } else {
      process.env.OPENDESIGN_BASE_URL = originalBaseUrl;
    }
  });

  it('uses OpenDesign Go default baseURL and parses json content', async () => {
    create.mockResolvedValue({
      choices: [{ message: { content: '{"price":"$10"}' } }],
      model: 'deepseek-v4.1-flash',
    });
    const out = await callOpenDesign(
      {
        prompt: 'p',
        jsonSchema: {
          type: 'object',
          properties: { price: { type: 'string' } },
        },
      },
      'od-key',
    );
    expect(ctorArgs[0]).toEqual({
      apiKey: 'od-key',
      baseURL: OPENDESIGN_BASE_URL,
    });
    expect(out.values).toEqual({ price: '$10' });
    expect(out.provider).toBe('opendesign');
    expect(out.model).toBe('deepseek-v4.1-flash');
  });

  it('honors OPENDESIGN_BASE_URL env override', async () => {
    process.env.OPENDESIGN_BASE_URL = 'https://proxy.example.com/v1';
    create.mockResolvedValue({
      choices: [{ message: { content: '{}' } }],
      model: 'deepseek-v4.1-flash',
    });
    await callOpenDesign(
      { prompt: 'p', jsonSchema: { type: 'object', properties: {} } },
      'od-key',
    );
    expect(ctorArgs[0]).toEqual({
      apiKey: 'od-key',
      baseURL: 'https://proxy.example.com/v1',
    });
  });

  it('uses json_schema response_format with strict schema', async () => {
    create.mockResolvedValue({
      choices: [{ message: { content: '{}' } }],
      model: 'deepseek-v4.1-flash',
    });
    await callOpenDesign(
      { prompt: 'p', jsonSchema: { type: 'object', properties: {} } },
      'od-key',
    );
    const req = create.mock.calls[0][0];
    expect(req.model).toBe('deepseek-v4.1-flash');
    expect(req.response_format.type).toBe('json_schema');
    expect(req.response_format.json_schema.name).toBe('extract');
    expect(req.response_format.json_schema.strict).toBe(true);
    expect(req.response_format.json_schema.schema).toEqual({
      type: 'object',
      properties: {},
    });
  });

  it('throws on missing content', async () => {
    create.mockResolvedValue({ choices: [{ message: {} }], model: 'm' });
    await expect(
      callOpenDesign({ prompt: 'p', jsonSchema: {} }, 'od-key'),
    ).rejects.toThrow('opendesign: empty content');
  });

  it('throws on malformed json content', async () => {
    create.mockResolvedValue({
      choices: [{ message: { content: 'not json' } }],
      model: 'm',
    });
    await expect(
      callOpenDesign({ prompt: 'p', jsonSchema: {} }, 'od-key'),
    ).rejects.toThrow('opendesign: invalid JSON');
  });
});

describe('callOpenDesignText', () => {
  beforeEach(() => {
    create.mockReset();
    ctorArgs.length = 0;
    delete process.env.OPENDESIGN_BASE_URL;
  });

  it('calls OpenDesign Go endpoint for text completions', async () => {
    create.mockResolvedValue({
      choices: [{ message: { content: 'hello world' } }],
      model: 'deepseek-v4.1-flash',
    });
    const out = await callOpenDesignText(
      { prompt: 'say hi', model: 'deepseek-v4.1-flash', maxTokens: 128 },
      'od-key',
    );
    expect(ctorArgs[0]).toEqual({
      apiKey: 'od-key',
      baseURL: OPENDESIGN_BASE_URL,
    });
    expect(out.text).toBe('hello world');
    expect(out.provider).toBe('opendesign');
    expect(out.model).toBe('deepseek-v4.1-flash');
  });

  it('throws on empty text content', async () => {
    create.mockResolvedValue({ choices: [{ message: { content: '   ' } }], model: 'm' });
    await expect(
      callOpenDesignText({ prompt: 'hi', model: 'deepseek-v4.1-flash' }, 'od-key'),
    ).rejects.toThrow('opendesign: empty content');
  });
});
