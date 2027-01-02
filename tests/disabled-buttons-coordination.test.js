// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834, U05-22, U05-28,
// U05-R2-15, U05-R2-16): Coordination's forms are grids, so their Search
// members, Add member, Open decision and Record buttons stretched into
// full-width blocks (pale when held). The member picker renders its button
// straight into the form. jsdom has no layout, so the rule is pinned.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("disabled buttons: Coordination forms", () => {
  it("keeps each form action as wide as its label, from Coordination's own sheet", () => {
    const css = read("../src/features/coordination/ui/organizationCoordination.css");
    expect(css).toContain(":is(.coord-form, .coord-inline-form) > .coord-button { justify-self: start; }");
    expect(read("../src/features/coordination/ui/CoordinationForm.jsx")).toContain('<BusyButton className="coord-button" type="submit"');
    expect(read("../src/features/coordination/ui/CoordinationMemberPicker.jsx")).toContain("return <>");
    expect(read("../src/styles.css")).not.toContain(".coord-inline-form) > .coord-button");
  });
});
