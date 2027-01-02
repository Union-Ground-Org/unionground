// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834, U02-164):
// the organization page's "Add a unit or worksite" form showed a held
// Save's reason crammed beside it on the buttons' line. jsdom has no
// layout, so the rule and the markup it reads are pinned.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("disabled buttons: Add a unit or worksite", () => {
  it("puts a held Save's reason on its own line under the buttons, from the card's own sheet", () => {
    expect(read("../src/features/orgSetup/unitHeadcounts.css")).toContain("#admin-units .xus-btnrow > .busy-reason { order: 1; flex-basis: 100%; margin-top: 0; }");
    const card = read("../src/features/orgSetup/ChapterUnitsCard.jsx");
    expect(card).toContain('import "./unitHeadcounts.css";');
    expect(card).toContain('<article id="admin-units"');
    expect(card).toContain("disabled={Boolean(blockedReason)} disabledReason={blockedReason}");
    expect(read("../src/styles.css")).not.toContain("#admin-units .xus-btnrow");
  });
});
