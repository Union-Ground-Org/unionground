// UX-UG-AUDIT-WEB-STATUSES-LOOK-ALIKE-20261207 (record 12826): the
// coordination and engagement: each status is a toned chip (standards 2.8).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("status chips: coordination and engagement", () => {
  it("tones engagement pulses, polls and a failed delivery count (U04-24, U04-31, U04-R2-2)", () => {
    const staff = readFileSync("src/features/engagement/StaffEngagement.jsx", "utf8");
    expect(staff).toMatch(/<Chip tone=\{prompt\.active \? "ok" : "due"\} className="eng-status"/u);
    expect(staff).toMatch(/<Chip tone=\{POLL_TONES\.get\(poll\.state\) \?\? "neutral"\}/u);
    expect(staff).toContain('data-tone={state === "failed" && (snapshot.delivery?.failed || 0) > 0 ? "danger" : undefined}');
    expect(readFileSync("src/features/engagement/engagement.css", "utf8")).toMatch(/\.eng-metrics > \[data-tone="danger"\] \{ background: var\(--sg-light-danger-soft\); \}/u);
  });
});
