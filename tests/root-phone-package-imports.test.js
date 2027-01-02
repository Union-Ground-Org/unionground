// @vitest-environment node
// Ledger 1693: #14132 gave apps/mobile/src/services/myReportsExport.ts an
// `await import("expo-sharing")`. Root tests reach that file through
// LiveLivedInScreens.tsx, and Vite resolves a literal dynamic import when it
// transforms the importing file, even if the import never runs. The root CI
// jobs install only the repository root's packages, so every merge group that
// selected tests/sample-rsvp-proof.test.jsx failed with "Failed to resolve
// import", while the workstation, which also has apps/mobile/node_modules,
// passed. This guard walks what each root test really loads from the phone
// app (static imports, minus the modules the test mocks) and requires every
// package those files import, statically or by a literal dynamic import, to
// be installed at the root or listed by the root-native-test-imports
// resolver in vite.config.mjs (which root tests must then mock).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import configure from "../vite.config.mjs";

const root = resolve(import.meta.dirname, "..");
const phoneSource = join(root, "apps/mobile/src") + "/";
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".json", "/index.ts", "/index.tsx", "/index.js"];

afterEach(() => vi.unstubAllEnvs());

function rootResolver() {
  vi.stubEnv("VITEST", "true");
  return configure({ mode: "test" }).plugins.find((plugin) => plugin?.name === "root-native-test-imports");
}

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

// Static imports and re-exports (type-only ones are erased), and literal
// dynamic imports, each with whether it is dynamic.
export function importsOf(source) {
  const code = withoutComments(source);
  const found = [];
  for (const match of code.matchAll(/(?:^|[;\s])(?:import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?["']([^"']+)["']/g)) {
    if (!match[1]) found.push({ specifier: match[2], dynamic: false });
  }
  // `typeof import("x")` is a type and is erased, like `import type`.
  for (const match of code.matchAll(/(?<!typeof\s+)\bimport\(\s*["']([^"']+)["']\s*\)/g)) found.push({ specifier: match[1], dynamic: true });
  return found;
}

function resolveFile(from, specifier) {
  const base = resolve(dirname(from), specifier);
  for (const extension of EXTENSIONS) {
    const candidate = base + extension;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const packageOf = (specifier) => specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");

export function packageReachesRootCi(specifier, resolver) {
  if (specifier.startsWith("node:") || builtinModules.includes(specifier)) return true;
  if (resolver.resolveId(specifier) === specifier) return true;
  return existsSync(join(root, "node_modules", packageOf(specifier)));
}

// The phone files a root test loads: from its imports into apps/mobile/src,
// following static relative imports and stopping at modules the test mocks.
function phoneGraph(testFile) {
  const source = readFileSync(testFile, "utf8");
  const mocked = new Set([...withoutComments(source).matchAll(/vi\.mock\(\s*["']([^"']+)["']/g)]
    .map((match) => (match[1].startsWith(".") ? resolveFile(testFile, match[1]) : null)).filter(Boolean));
  const pending = importsOf(source).filter((item) => !item.dynamic && item.specifier.startsWith("."))
    .map((item) => resolveFile(testFile, item.specifier)).filter((file) => file?.startsWith(phoneSource) && !mocked.has(file));
  const seen = new Set();
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
    seen.add(file);
    for (const item of importsOf(readFileSync(file, "utf8"))) {
      if (item.dynamic || !item.specifier.startsWith(".")) continue;
      const next = resolveFile(file, item.specifier);
      if (next?.startsWith(phoneSource) && !mocked.has(next)) pending.push(next);
    }
  }
  return seen;
}

function rootTestsReachingPhone() {
  return readdirSync(join(root, "tests"))
    .filter((name) => /\.test\.[cm]?[jt]sx?$/.test(name))
    .map((name) => join(root, "tests", name))
    .filter((file) => /from\s+["'](?:\.\.\/)+apps\/mobile\/src\//.test(readFileSync(file, "utf8")));
}

describe("phone packages that root tests load", () => {
  it("are installed at the root or resolved for mocking by vite.config.mjs", () => {
    const resolver = rootResolver();
    const failures = new Set();
    for (const testFile of rootTestsReachingPhone()) {
      for (const file of phoneGraph(testFile)) {
        for (const { specifier } of importsOf(readFileSync(file, "utf8"))) {
          if (specifier.startsWith(".") || specifier.startsWith("/")) continue;
          if (!packageReachesRootCi(specifier, resolver)) {
            failures.add(`${relative(root, testFile)} loads ${relative(root, file)}, which imports "${specifier}"`);
          }
        }
      }
    }
    expect([...failures].sort()).toEqual([]);
  });

  it("resolves the sharing package the phone's report export loads", () => {
    expect(importsOf(readFileSync(join(root, "apps/mobile/src/services/myReportsExport.ts"), "utf8")))
      .toContainEqual({ specifier: "expo-sharing", dynamic: true });
    const resolver = rootResolver();
    expect(packageReachesRootCi("expo-sharing", resolver)).toBe(true);
    expect(resolver.resolveId("expo-sharing")).toBe("expo-sharing");
  });

  it("flags a phone-only package, a subpath the resolver does not list, and a dynamic import", () => {
    const resolver = rootResolver();
    expect(packageReachesRootCi("expo-secure-store", resolver)).toBe(false);
    expect(packageReachesRootCi("expo-router/build/react-navigation/core/NavigationContext", resolver)).toBe(true);
    expect(packageReachesRootCi("expo-router/build/react-navigation/core/NavigationStateContext", resolver)).toBe(false);
    expect(packageReachesRootCi("react", resolver)).toBe(true);
    expect(packageReachesRootCi("node:fs", resolver)).toBe(true);
    expect(importsOf("import type { A } from 'expo-secure-store';\ntype M = typeof import('expo-secure-store');\nconst x = await import('expo-sharing');\n// import('in-a-comment')\nexport { b } from './b';"))
      .toEqual([{ specifier: "./b", dynamic: false }, { specifier: "expo-sharing", dynamic: true }]);
  });
});
