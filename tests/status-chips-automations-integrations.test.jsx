// UX-UG-AUDIT-WEB-STATUSES-LOOK-ALIKE-20261207 (record 12826): the
// automations and integrations: each status is a toned chip (standards 2.8).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("status chips: automations and integrations", () => {
  it("shows automation statuses, run outcomes and readiness facts as toned chips (U03-85, U03-103, U03-106)", () => {
    const pages = readFileSync("src/features/automation/ConnectedAutomationPages.jsx", "utf8");
    expect(pages).toContain('const DEFINITION_TONES = new Map([["active", "ok"], ["paused", "due"]]);');
    expect(pages).toMatch(/<Chip tone=\{RUN_TONES\.get\(run\.status\) \?\? "neutral"\}/u);
    expect(pages).toMatch(/<Chip tone=\{control\.schedulerConfigured \? "ok" : "due"\}/u);
    expect(readFileSync("src/features/automation/AutomationRoutingRules.jsx", "utf8")).toMatch(/<Chip tone=\{definition\.status === "active" \? "ok"/u);
  });
});
