// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), area 8:
// Settings. Measured in the preview at 1440 wide (Fern, Member):
// - U05-125 (Language): the Español switch sat at x 1297, 950px from its
//   label; the text column is now at most 34rem and the switch sits at 909.
// - U05-140 (Most used places): 27 pin rows ran across the 1,060px card with
//   each Pin 1,000px from its label, and the list touched the card's edges;
//   it is now two 416px columns with dividers (Pin 344px from its label),
//   inset to the card's padding (x 353).
// - U08-R2-30 (Profile): the contact fields started at x 323, flush with the
//   card edge, under a heading inset to 353; fields, notes and Save now start
//   at 353 and end at 1353 like the heading.
// - U05-164, U05-168 (Calendar reminders) are already fixed on Main by
//   9f9424d5 (#13072): the fields top-align at one height.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: Settings", () => {
  const fern = read("../src/views/fern-settings.css");

  it("keeps a switch within reach of its label (U05-125)", () => {
    expect(fern).toContain(".fern-settings div.setin-row--toggle > .setin-row__text { flex: 0 1 34rem; }");
  });

  it("runs the pin list in columns with dividers, inset in its card (U05-140)", () => {
    const pins = read("../src/features/memberHome/navUsageSettings.css");
    expect(pins).toContain(".nav-pins__list { grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 26rem)); column-gap: 32px; }");
    expect(pins).toContain(".nav-pins__list > .nav-pins__row { padding-block: 4px; border-bottom: 1px solid var(--border); }");
    expect(fern).toContain(".fern-settings .setin-card > .nav-pins { margin-top: 0; padding: 17px var(--fern-settings-pad); }");
  });

  it("insets the profile contact fields to the heading (U08-R2-30)", () => {
    expect(fern).toContain(".fern-settings .profile-details > :is(.profile-details__grid, .profile-details__note) { padding-inline: var(--fern-settings-pad); }");
    expect(fern).toContain(".fern-settings .profile-details > button { margin-inline: var(--fern-settings-pad); }");
  });

  it("adds none of this to the eager sheet", () => {
    const eager = read("../src/styles.css");
    for (const selector of ["setin-row--toggle > .setin-row__text { flex: 0 1", "nav-pins__list { grid-template-columns", "profile-details > :is("]) expect(eager).not.toContain(selector);
  });
});
