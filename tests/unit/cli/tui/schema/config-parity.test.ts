import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CATALOG } from '../../../../../src/cli/tui/schema/catalog.js';
import type { FieldDef } from '../../../../../src/cli/tui/schema/types.js';
import { getConfig, resetConfig } from '../../../../../src/config.js';
import { selectProvider } from '../../../../../src/integrations/cloud/llm/select.js';
import { resolveMcpTools } from '../../../../../src/server/tool-surface.js';

// WHY: the settings screen names a variable for each setting, prints its
// default, and writes that variable into agent configs. A name nothing reads is
// a setting that silently does nothing, and a wrong default misleads the user.

const FIELDS = CATALOG.flatMap((c) => c.fields);

/** Settings the runtime config does not hold. Each needs its own check below. */
const NOT_IN_CONFIG = new Set(['WIGOLO_AGENTS', 'WIGOLO_LLM_API_KEY']);

/** Defaults the config leaves null and a later step fills in. */
const DEFAULT_WHEN_NULL: Record<string, unknown> = {
  // src/providers/search-provider.ts treats null as core.
  WIGOLO_SEARCH: 'core',
  // Checked against resolveMcpTools below.
  WIGOLO_TOOLS: 'default',
  // The wizard preselects a provider; without one, wigolo looks for a key.
  WIGOLO_LLM_PROVIDER: 'anthropic',
};

const configFields = FIELDS.filter((f) => !NOT_IN_CONFIG.has(f.key));

function readSetting(field: FieldDef): unknown {
  resetConfig();
  const config: Record<string, unknown> = { ...getConfig() };
  expect(config, `config has no "${field.settingsPath}"`).toHaveProperty(field.settingsPath);
  const value = config[field.settingsPath];
  return Array.isArray(value) ? value.join(',') : value;
}

/** A valid value that differs from the default. */
function otherValue(field: FieldDef): string | number | boolean {
  if (field.key === 'WIGOLO_BROWSER_TYPES') return 'firefox';
  if (field.kind === 'number') return Number(field.default) + 1;
  if (field.kind === 'toggle') return !field.default;
  if (field.kind === 'select') return field.options!.find((o) => o.value !== field.default)!.value;
  // The inline login keeps URL settings from asking the OS keychain for one.
  return 'http://user:pass@other.example';
}

describe('settings schema matches the config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, WIGOLO_CONFIG_PATH: join(tmpdir(), 'wigolo-no-such-config.json') };
    for (const f of FIELDS) delete process.env[f.key];
    delete process.env.WIGOLO_HARDCORE;
  });

  afterEach(() => {
    process.env = originalEnv;
    resetConfig();
  });

  it.each(configFields.map((f) => [f.key, f] as const))('%s is a variable the config reads', (key, field) => {
    const value = otherValue(field);
    expect(readSetting(field)).not.toEqual(value);
    process.env[key] = String(value);
    expect(readSetting(field)).toEqual(value);
  });

  it.each(configFields.map((f) => [f.key, f] as const))('%s shows the default the config uses', (key, field) => {
    if (key === 'WIGOLO_DATA_DIR') {
      // Depends on the home directory, so the schema must not state one.
      expect(field.default).toBeUndefined();
      return;
    }
    const actual = readSetting(field);
    expect(field.default ?? null).toEqual(actual ?? DEFAULT_WHEN_NULL[key] ?? null);
  });

  it('WIGOLO_TOOLS shows a default that lists the same tools as leaving it unset', () => {
    const field = FIELDS.find((f) => f.key === 'WIGOLO_TOOLS')!;
    expect(resolveMcpTools(String(field.default))).toEqual(resolveMcpTools(null));
  });

  it('WIGOLO_LLM_API_KEY is the variable provider selection reads', () => {
    expect(selectProvider({ WIGOLO_LLM_PROVIDER: 'openai' })).toBeNull();
    expect(selectProvider({ WIGOLO_LLM_PROVIDER: 'openai', WIGOLO_LLM_API_KEY: 'test-value' })).toBe('openai');
  });

  // The agent list drives the installer and has no runtime setting to match.
  it('WIGOLO_AGENTS preselects no agent', () => {
    expect(FIELDS.find((f) => f.key === 'WIGOLO_AGENTS')?.default).toEqual([]);
  });
});
