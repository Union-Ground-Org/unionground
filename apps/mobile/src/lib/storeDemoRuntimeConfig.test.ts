import { expect, it } from 'vitest';
import { RUNTIME_CONFIG_NAME } from '../../../../src/lib/runtimeConfigName.js';
import { SAMPLE_SUPABASE_ORIGIN } from './configPolicy';
import { sampleKeyFromRuntimeConfig } from './storeDemo';

// The demo reads the settings script under the one name the server writes it
// with (api/_lib/runtimeConfig.js; tests/runtime-config-name.test.js holds the two together).
const settings = { schema: 1, surface: 'demo', configured: true, supabaseUrl: SAMPLE_SUPABASE_ORIGIN, supabasePublishableKey: 'sb_publishable_example' };
const serializeRuntimeConfig = (value: object) => `globalThis.${RUNTIME_CONFIG_NAME}=Object.freeze(${JSON.stringify(value)});\n`;

it('reads the key from the settings script the server writes', () => {
  expect(sampleKeyFromRuntimeConfig(serializeRuntimeConfig(settings))).toBe('sb_publishable_example');
});

it('refuses another surface, another project and another name', () => {
  expect(sampleKeyFromRuntimeConfig(serializeRuntimeConfig({ ...settings, surface: 'saas' }))).toBeNull();
  expect(sampleKeyFromRuntimeConfig(serializeRuntimeConfig({ ...settings, supabaseUrl: 'https://other.example' }))).toBeNull();
  expect(sampleKeyFromRuntimeConfig(serializeRuntimeConfig(settings).replace('RUNTIME_CONFIG', 'OTHER'))).toBeNull();
});
