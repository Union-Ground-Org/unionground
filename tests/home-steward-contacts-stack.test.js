import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-CONTENT-CUT-OFF-MORE-PAGES-20261208 (#13072, area
// "member home steward contacts", finding U09-125): on a narrow Home card a
// steward's name wrapped to two lines and "Steward · Transportation &
// Facilities" to four, squeezed beside the Contact, Email and Phone buttons.
// The row wraps (flex-wrap: wrap), and the name and role keep a 12rem basis,
// so when both cannot fit on one line the buttons move under the name
// instead of squeezing it. Measured in a browser on the member Home in
// Union green: at a 420 px card they share the line; at 340, 300 and 260 px
// the buttons sit below and the name and role each stay on one line.
describe("the worker Home's steward rows", () => {
  const sheet = readFileSync("src/styles.css", "utf8");

  it("let the buttons move under the name rather than squeeze it", () => {
    expect(sheet).toContain(".home-steward__row { display: flex; flex-wrap: wrap;");
    expect(sheet).toContain(".home-steward__copy { flex: 1 1 12rem; min-width: 0; }");
  });
});
