// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834, U10-87,
// U10-91): Member support's steward alerts stretched Resolve alert across
// the card (the card is a grid), a full-width pale bar that read as
// disabled. jsdom has no layout, so the rule and the markup are pinned.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("disabled buttons: Worker support alerts", () => {
  it("keeps an alert's Resolve alert as wide as its label, from the page's lazy sheet", () => {
    const css = read("../src/features/memberSupport/member-support.css");
    expect(css).toContain(".member-support-card > .member-support-button { justify-self: start; }");
    expect(css).toMatch(/\.member-support-card,\n\.member-support-empty \{\n {2}display: grid;/u);
    const view = read("../src/views/MemberSupportView.jsx");
    expect(view).toContain('className="member-support-button member-support-button--secondary" type="button"');
    expect(read("../src/styles.css")).not.toContain(".member-support-card > .member-support-button");
  });
});
