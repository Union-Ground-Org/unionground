// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-SIGNEDOUT-PINE-TOP-AND-PINE-HALF-EMPTY-20261207 (#12810,
// inner-page rules 1 and 6): on a phone the information pages' pine top has
// no empty strip and ends behind the card, and the folded contents is the
// card's first row, not a pill of its own.

const sheet = readFileSync("src/components/publicDocumentShell.css", "utf8");
const phone = sheet.slice(sheet.lastIndexOf("@media (max-width: 760px) {"));

describe("the information pages' phone top", () => {
  it("keeps the pine band to the start of the card", () => {
    expect(phone).toContain(':root[data-site-look="pine"] .public-document-shell.site-page .public-document-layout { padding-top: var(--sg-space-s16); }');
    expect(phone).toContain(':root[data-site-look="pine"] .public-document-shell.site-page .public-document-layout::before { height: 120px; }');
  });

  it("keeps the line #13303 draws under the folded contents inside the card", () => {
    // Ledger 1319: the phone block touches neither the contents' edge nor the card's corners.
    expect(phone).toContain(".public-document-shell.site-page .public-document-layout { row-gap: 0; }");
    expect(phone).not.toMatch(/public-document-contents/);
    expect(sheet).toMatch(/\.legal-page > \.public-document-index\.public-document-contents \{[^}]*border-bottom: 1px solid var\(--sg-light-line\)/);
  });
});
