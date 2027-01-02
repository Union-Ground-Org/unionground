// @vitest-environment node
// #14835: phone code and the shared src/lib modules it imports load some code
// on demand (import("../../lib/pdfPages.js"), the legal release bundle). With
// Metro's lazy dev bundles each such import is fetched at a path relative to
// apps/mobile, which a watched root folder does not have, so the request comes
// back 404. The real Metro config turns lazy off on every dev-server bundle
// request, as EXPO_NO_METRO_LAZY=1 does; expo export never reads it.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const configFile = resolve(root, "apps/mobile/metro.config.js");
function metroConfig(server) {
  const module = { exports: {} };
  runInNewContext(readFileSync(configFile, "utf8"), {
    module, __dirname: dirname(configFile),
    require: (name) => name === "expo/metro-config"
      ? { getDefaultConfig: () => ({ transformer: {}, resolver: {}, ...(server ? { server } : {}) }) }
      : name === "./scripts/legal-reader-spanish.cjs" ? { metroModule: () => ({}) }
        : name === "path" ? { resolve, join: (...parts) => resolve(...parts), sep: "/" } : undefined,
    process: { env: {} },
  }, { filename: configFile });
  return module.exports;
}

describe("the phone dev server builds on-demand imports into the bundle", () => {
  it("turns lazy=true off on bundle requests and leaves everything else alone", () => {
    const rewrite = metroConfig().server.rewriteRequestUrl;
    expect(rewrite("/node_modules/expo-router/entry.bundle?platform=android&dev=true&lazy=true&transform.engine=hermes"))
      .toBe("/node_modules/expo-router/entry.bundle?platform=android&dev=true&lazy=false&transform.engine=hermes");
    expect(rewrite("/../../src/lib/pdfPages.bundle?platform=ios&lazy=true")).toBe("/../../src/lib/pdfPages.bundle?platform=ios&lazy=false");
    expect(rewrite("/index.bundle?lazy=false&platform=android")).toBe("/index.bundle?lazy=false&platform=android");
    expect(rewrite("/status")).toBe("/status");
    expect(rewrite("/assets/icon.png?lazy=true")).toBe("/assets/icon.png?lazy=true");
  });

  it("keeps Expo's own request rewrite and applies the change after it", () => {
    const seen = [];
    const rewrite = metroConfig({ rewriteRequestUrl: (url) => { seen.push(url); return `${url}&expo=1`; } }).server.rewriteRequestUrl;
    expect(rewrite("/index.bundle?lazy=true")).toBe("/index.bundle?lazy=false&expo=1");
    expect(seen).toEqual(["/index.bundle?lazy=true"]);
  });
});
