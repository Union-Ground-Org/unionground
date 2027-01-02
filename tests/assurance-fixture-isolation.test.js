// @vitest-environment node
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DEMO_MODULES, demoDatasetPlugin } from '../scripts/lib/demo-dataset-plugin.mjs';
import config from '../vite.config.mjs';

afterEach(() => vi.unstubAllEnvs());

it('cannot enable archived fixtures in a production build, even with the browser harness flag', () => {
  vi.stubEnv('VITE_E2E_HARNESS', '1');
  vi.stubEnv('VITE_VISUAL_AUDIT', '1');
  const names = config({ mode: 'production' }).plugins.map((p) => p.name);
  expect(names).not.toContain('isolated-assurance-fixtures');
  expect(names).not.toContain('public-demo-dataset');
});

it('gives the demo data to the public demo build alone', () => {
  const plugin = (env) => demoDatasetPlugin({ mode: 'production', env });
  expect(plugin({})).toBeFalsy();
  expect(plugin({ VITE_APP_SURFACE: 'demo' })).toBeFalsy();
  expect(plugin({ VITE_APP_SURFACE: 'saas', VITE_VISUAL_AUDIT: '1' })).toBeFalsy();
  const demo = plugin({ VITE_APP_SURFACE: 'demo', VITE_VISUAL_AUDIT: '1' });
  expect(demo.transformIndexHtml).toBeUndefined();
  expect(demo.resolveId('./demoDataset.js', resolve('src/data/demoData.js'))).toBe(resolve('src/demo/load.js'));
  for (const [from, to] of Object.entries(DEMO_MODULES)) {
    expect(demo.resolveId(`./${from.slice(4)}`, resolve('src/App.jsx'))).toBe(resolve(to));
    expect(existsSync(from) && existsSync(to), from).toBe(true);
  }
});

it('injects fixtures only into the explicit test browser build', () => {
  vi.stubEnv('VITE_E2E_HARNESS', '');
  vi.stubEnv('VITE_VISUAL_AUDIT', '');
  expect(config({ mode: 'test' }).plugins.map((p) => p.name)).not.toContain('isolated-assurance-fixtures');
  vi.stubEnv('VITE_E2E_HARNESS', '1');
  const plugin = config({ mode: 'test' }).plugins.find((p) => p.name === 'isolated-assurance-fixtures');
  expect(plugin.transformIndexHtml.handler('<script src="/src/main.jsx"></script>')).toContain('/e2e/assurance-entry.jsx');
  expect(plugin.resolveId('./lib/demoVoiceParity.js', resolve('src/App.jsx')))
    .toBe(resolve('src/demo/lib/demoVoiceParity.js'));
  expect(plugin.resolveId('./lib/memberApi.js', resolve('src/App.jsx'))).toBeUndefined();
});

it('uses isolated fixtures for credential-free visual previews without enabling E2E window seams', () => {
  vi.stubEnv('VITE_E2E_HARNESS', '');
  vi.stubEnv('VITE_VISUAL_AUDIT', '1');
  expect(config({ mode: 'test' }).plugins.map((p) => p.name)).toContain('isolated-assurance-fixtures');
  expect(config({ mode: 'development' }).plugins.map((p) => p.name)).not.toContain('isolated-assurance-fixtures');
  expect(config({ mode: 'test' }).test.coverage.exclude).toContain('**/tests/fixtures/**');
});
