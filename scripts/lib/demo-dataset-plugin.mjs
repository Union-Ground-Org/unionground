// The fictional data behind the auth-free demo is not part of the product: the
// modules below are empty in a product build. Two builds carry the data
// instead, and each has to ask for it by name:
//
// - the public demo (scripts/build-demo-site.mjs: VITE_APP_SURFACE=demo with
//   VITE_VISUAL_AUDIT=1), which loads it as its own chunk when a visitor opens
//   the demo and never looks for a server;
// - the browser tests (--mode test with a harness flag), whose entry file
//   primes it before the first render.
import { dirname, resolve } from "node:path";

// Empty product module -> the demo's module under src/demo/.
export const DEMO_MODULES = Object.freeze({
  "src/lib/demoVoiceParity.js": "src/demo/lib/demoVoiceParity.js",
  "src/lib/demoDesks.js": "src/demo/lib/demoDesks.js",
  "src/lib/demoCampaigns.js": "src/demo/lib/demoCampaigns.js",
  "src/features/analytics/preview.js": "src/demo/features/analytics/preview.js",
  "src/features/connectionSuggestions/preview.js": "src/demo/features/connectionSuggestions/preview.js",
  "src/features/organizationIntelligence/preview.js": "src/demo/features/organizationIntelligence/preview.js",
  "src/features/learningContent/preview.js": "src/demo/features/learningContent/preview.js",
});
const DATASET = "src/data/demoDataset.js";

function swapModules(modules) {
  const swaps = new Map(Object.entries(modules).map(([from, to]) => [resolve(from), resolve(to)]));
  return (source, importer) => {
    if (!importer || !source.startsWith(".")) return undefined;
    return swaps.get(resolve(dirname(importer), source));
  };
}

export function demoDatasetPlugin({ mode, env = process.env }) {
  const harness = env.VITE_E2E_HARNESS === "1" || env.VITE_VISUAL_AUDIT === "1";
  if (mode === "test") {
    return harness && {
      name: "isolated-assurance-fixtures",
      enforce: "pre",
      resolveId: swapModules(DEMO_MODULES),
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replace('src="/src/main.jsx"', 'src="/e2e/assurance-entry.jsx"'),
      },
    };
  }
  return env.VITE_APP_SURFACE === "demo" && env.VITE_VISUAL_AUDIT === "1" && {
    name: "public-demo-dataset",
    enforce: "pre",
    resolveId: swapModules({ ...DEMO_MODULES, [DATASET]: "src/demo/load.js" }),
  };
}
