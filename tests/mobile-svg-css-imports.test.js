// @vitest-environment node
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readModuleFacts } from "../scripts/lib/module-graph.mjs";

it("keeps the untested react-native-svg CSS adapter out of the phone apps", () => {
  const mobile = join(import.meta.dirname, "../apps/mobile");
  const files = globSync("**/*.{js,jsx,ts,tsx,cjs,mjs,cts,mts}", {
    cwd: mobile,
    exclude: ["**/node_modules/**", "**/build/**", "**/dist/**"],
  });
  const violations = [];
  for (const path of files) {
    const source = readFileSync(join(mobile, path), "utf8");
    if (!source.includes("react-native-svg")) continue;
    // The public css entry delegates to src/css or lib/{module,commonjs}/css.
    for (const specifier of readModuleFacts({ path, source }).bareSpecifiers) {
      if (/^react-native-svg\/(?:src\/|lib\/[^/]+\/)?css(?:\/|$)/u.test(specifier)) {
        violations.push(`${path}: ${specifier}`);
      }
    }
  }
  expect(violations, [
    "Test inlineStyles with the css-select override before importing react-native-svg/css.",
    "See config/dependency-overrides.json and #15428.",
  ].join(" ")).toEqual([]);
});
