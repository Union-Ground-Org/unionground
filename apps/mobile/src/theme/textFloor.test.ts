import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Standards 2.4: no text under 11.
const root = fileURLToPath(new URL('../../', import.meta.url));
const sources = (folder: string): string[] => readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
  .filter((name) => /\.tsx?$/u.test(name) && !/\.test\.|(?:^|\/)(?:test|testing)\//u.test(name)).map((name) => join(folder, name));
const small = (source: string): string[] => [...source.matchAll(/\bfontSize: (\d+(?:\.\d+)?)/gu)].flatMap((size) => (Number(size[1]) < 11 ? [size[0]] : []));

it('draws no text under 11 points in the phone app', () => {
  expect(small('a: { fontSize: 10.5 }, b: { fontSize: 11 }')).toEqual(['fontSize: 10.5']);
  const files = [...sources('src'), ...sources('app')];
  expect(files.length).toBeGreaterThan(300);
  expect(files.flatMap((file) => small(readFileSync(join(root, file), 'utf8')).map((size) => `${file}: ${size}`))).toEqual([]);
});
