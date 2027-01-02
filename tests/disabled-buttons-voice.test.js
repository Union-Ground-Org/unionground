// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834, U05-179,
// U05-187): Voice's weekly question footer floated the blocked Submit
// question, and its reason, at the right edge, away from the form's left
// edge. jsdom has no layout, so the rule and the markup it reads are pinned.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("disabled buttons: Voice weekly question", () => {
  it("reads the footer down the form's left edge in both themes, from Voice's own lazy sheet", () => {
    const sheet = read("../src/alt/fern-activity.css");
    expect(sheet).toContain(".bevoice-screen .bevoice-weekly__form > div { flex-direction: column; align-items: flex-start; justify-content: flex-start; }");
    const view = read("../src/views/VoiceView.jsx");
    expect(view).toContain('import "../alt/fern-activity.css";');
    expect(view).toContain('<form className="bevoice-weekly__form" onSubmit={submitWeekly}>');
    expect(view).toContain("disabled={weeklyBlocked} disabledReason={weeklyBlockReason}");
    expect(read("../src/styles.css")).not.toContain(".bevoice-screen .bevoice-weekly__form > div");
  });
});
