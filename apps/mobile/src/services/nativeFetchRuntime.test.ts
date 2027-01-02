// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// #13618 (Dec 9, 2026): on both phones the app's global fetch is Expo's, which
// refuses a redirect under redirect: 'error' before the request reaches another
// origin. A redirect it follows arrived without the Authorization header on
// both (proven on the iPhone 17 simulator and a Pixel 7 emulator against a
// local test server). That dropping is the platforms' own (URLSession and
// OkHttp), so no source pin can show it; what is pinned is that Expo leaves
// the follow to them, with no redirect handling of its own (ledger 1450 c).
// The bearer requests rely on all of this. These pins fail if an Expo upgrade,
// or the app itself, stops making it true.
const app = process.cwd();
const expo = resolve(app, 'node_modules/expo');
const read = (path: string) => readFileSync(path, 'utf8');

const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path);
    return SOURCE.test(name) && !/\.test\.|\.spec\./.test(name) ? [path] : [];
  });
}
// Every way the app could put another fetch in Expo's place: an assignment,
// a bracket assignment, a property definition, React Native's polyfillGlobal,
// or a fetch polyfill package.
const REPLACES_FETCH = new RegExp([
  String.raw`\b(?:globalThis|global|window|self)\s*(?:\.\s*fetch|\[\s*['"\x60]fetch['"\x60]\s*\])\s*=(?!=)`,
  String.raw`defineProperty\(\s*(?:globalThis|global|window|self)\s*,\s*['"\x60]fetch['"\x60]`,
  String.raw`polyfillGlobal\(\s*['"\x60]fetch['"\x60]`,
  String.raw`['"](?:whatwg-fetch|cross-fetch|isomorphic-fetch|node-fetch)(?:/[^'"]*)?['"]`,
].join('|'));

describe('the apps\' fetch', () => {
  it('starts through Expo, which installs its own fetch as the global one', () => {
    expect(JSON.parse(read(resolve(app, 'package.json'))).main).toBe('expo-router/entry');
    expect(read(join(expo, 'src/Expo.fx.tsx'))).toMatch(/import '\.\/winter';/);
    expect(read(join(expo, 'src/winter/index.ts'))).toMatch(/import '\.\/runtime';/);
    expect(read(join(expo, 'src/winter/runtime.native.ts'))).toMatch(/install\('fetch', \(\) => require\('\.\/fetch'\)\.fetch\)/);
  });

  it('passes redirect through, and both native modules refuse a redirect in error mode', () => {
    expect(read(join(expo, 'src/winter/fetch/fetch.ts'))).toMatch(/redirect: redirect \?\? 'follow'/);
    const refusal = "Redirect is not allowed when redirect mode is 'error'";
    expect(read(join(expo, 'android/src/main/java/expo/modules/fetch/FetchExceptions.kt'))).toContain(refusal);
    expect(read(join(expo, 'ios/Fetch/FetchExceptions.swift'))).toContain(refusal);
  });

  it('leaves a followed redirect to the platform, which drops the Authorization header', () => {
    // iPhone: the request URLSession proposes for the redirect is handed back
    // unchanged; Expo adds no header to it.
    expect(read(join(expo, 'ios/Fetch/NativeResponse.swift'))).toMatch(/completionHandler\(shouldFollowRedirects \? request : nil\)/);
    // Android: OkHttp follows; Expo only switches its following off, and
    // neither module reads a Location header or sets Authorization itself.
    const android = readdirSync(join(expo, 'android/src/main/java/expo/modules/fetch'))
      .map((name) => read(join(expo, 'android/src/main/java/expo/modules/fetch', name))).join('\n');
    expect(android).toMatch(/clientBuilder\.followRedirects\(false\)/);
    const ios = readdirSync(join(expo, 'ios/Fetch')).map((name) => read(join(expo, 'ios/Fetch', name))).join('\n');
    for (const source of [android, ios]) {
      expect(source).not.toMatch(/["']Location["']/i);
      expect(source).not.toMatch(/["']Authorization["']/i);
    }
  });

  it('is never replaced by the app with another fetch', () => {
    const rootFiles = readdirSync(app).filter((name) => SOURCE.test(name)).map((name) => join(app, name));
    const files = ['src', 'app', 'modules', 'plugins'].flatMap((dir) => sourceFiles(resolve(app, dir))).concat(rootFiles);
    expect(files).toContain(join(app, 'app.config.ts'));
    const offenders = files.filter((path) => REPLACES_FETCH.test(read(path)));
    expect(offenders).toEqual([]);
  });

  it('would see each way of replacing it', () => {
    for (const line of [
      'globalThis.fetch = other;', 'global.fetch=other', 'global["fetch"] = other;', "window['fetch'] = other",
      "Object.defineProperty(globalThis, 'fetch', { value: other });", "polyfillGlobal('fetch', () => other);",
      "import 'whatwg-fetch';", "require('cross-fetch/polyfill');",
    ]) expect(REPLACES_FETCH.test(line), line).toBe(true);
    for (const line of ['if (globalThis.fetch === other) {}', 'const response = await fetch(url);', "Object.defineProperty(host, 'fetchCount', {});"]) {
      expect(REPLACES_FETCH.test(line), line).toBe(false);
    }
  });
});
