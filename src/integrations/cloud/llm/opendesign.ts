import OpenAI from 'openai';
import { OPENDESIGN_BASE_URL, type LLMCallOpts, type LLMExtractResult } from './types.js';

export { OPENDESIGN_BASE_URL };
const DEFAULT_MODEL = 'deepseek-v4.1-flash';

export async function callOpenDesign(
  opts: LLMCallOpts,
  apiKey: string,
): Promise<LLMExtractResult> {
  const client = new OpenAI({
    apiKey,
    baseURL: process.env.OPENDESIGN_BASE_URL || OPENDESIGN_BASE_URL,
  });
  const model = opts.modelOverride ?? DEFAULT_MODEL;
  const start = Date.now();

  const response = await client.chat.completions.create(
    {
      model,
      messages: [{ role: 'user', content: opts.prompt }],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'extract',
          schema: opts.jsonSchema,
          strict: true,
        },
      },
    },
    { signal: opts.signal },
  );

  const content = response.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('opendesign: empty content in response');
  }

  let values: Record<string, unknown>;
  try {
    values = JSON.parse(content);
  } catch (e) {
    throw new Error(`opendesign: invalid JSON in response: ${(e as Error).message}`);
  }

  return {
    values,
    provider: 'opendesign',
    model: response.model ?? model,
    cached: false,
    latencyMs: Date.now() - start,
  };
}
