// UX-UG-AUDIT-WEB-STATUSES-LOOK-ALIKE-20261207 (record 12826): the
// member and staff pages: each status is a toned chip (standards 2.8).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { missedQuorum } from "../src/lib/quorumTurnout.js";
import { statusTone } from "../src/lib/statusTone.js";

describe("status chips: member and staff pages", () => {
  it("marks a closed vote that missed its quorum (U02-185)", () => {
    expect(missedQuorum({ totalVotes: 213, quorumTarget: 300 })).toBe(true);
    expect(missedQuorum({ totalVotes: 300, quorumTarget: 300 })).toBe(false);
    expect(missedQuorum({ totalVotes: 5 })).toBe(false);
    expect(missedQuorum(null)).toBe(false);
  });

  it("tones member support statuses and renders each item's status as a chip (U10-101, U10-118, U10-143)", () => {
    expect(["under_review", "alerted", "acknowledged"].map(statusTone)).toEqual(["info", "info", "info"]);
    expect(["reached", "approved", "follow_up_due", "pending", "declined", "planned"].map(statusTone)).toEqual(["ok", "ok", "due", "due", "neutral", "neutral"]);
    const view = readFileSync("src/views/MemberSupportView.jsx", "utf8");
    expect(view.match(/<Chip tone=\{statusTone\(\w+\.(?:status|disposition)\)\} className="member-support-status"/gu)).toHaveLength(7);
  });

  it("marks a staff guide's Never list in the danger colour (U04-R2-18)", () => {
    expect(readFileSync("src/features/onboardingGuideEngine/StaffGuides.jsx", "utf8")).toMatch(/items=\{line\.neverDo\.map\(r\)\} tone="danger"/u);
    expect(readFileSync("src/features/onboardingGuideEngine/StaffGuides.css", "utf8")).toContain('.member-guide-card__group[data-tone="danger"] li::marker { color: var(--sg-light-danger); }');
  });
});
