// Tooling ledger 421: src/App.jsx carried one react-hooks/exhaustive-deps
// warning (the auth session effect read `demo` without naming it), so eslint
// with --max-warnings 0 failed on App.jsx at every head while CI's lint, which
// allows warnings, stayed green. App.jsx now lints with no warning at all.
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

describe("src/App.jsx lint", () => {
  it("has no error and no warning under the repository's own lint config", async () => {
    const [result] = await new ESLint({ cwd: process.cwd() }).lintFiles(["src/App.jsx"]);
    expect(result.messages.map((message) => `${message.line}:${message.column} ${message.ruleId}: ${message.message}`)).toEqual([]);
  }, 120_000);
});
