// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-SIGNEDOUT-UNEVEN-SPACING-20261207 (#12815): the shared
// gaps on the signed-out pages come from the existing --sg-space-* scale: the
// meta line keeps 18px above the first section's rule, every card puts 8px
// between its label and title and 12px between title and text, and the AI
// page's loose links sit under "Related pages" like its siblings'.

const styles = readFileSync("src/styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const body = (sheet, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return sheet.match(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
};

describe("signed-out spacing", () => {
  it("keeps the meta line off the section rule and closes the card on its own padding", () => {
    expect(body(styles, ".legal-page .legal-page__notice")).toContain("margin-bottom: var(--sg-space-s18)");
    expect(body(styles, ".legal-page > section:last-child")).toContain("padding-bottom: 0");
  });

  it("lists the AI and Privacy pages' policy links under Related pages, not as loose lines", () => {
    const view = readFileSync("src/views/LegalView.jsx", "utf8");
    expect(view).not.toContain('<p><a href="/subprocessors">');
    expect(view).not.toContain('<p><a href="/telemetry">');
    const related = view.slice(view.indexOf("const RELATED_LINKS"), view.indexOf("};", view.indexOf("const RELATED_LINKS")));
    expect(related).toMatch(/aiDisclosure: \["legal\.privacy\.links\.title", \[\s*\["\/subprocessors", "subprocessors\.title"\],\s*\["\/telemetry", "telemetry\.title"\],/);
    expect(related).toMatch(/\["\/privacy\/deletion-request", "legal\.privacy\.links\.deletion"\],\s*\["\/subprocessors", "subprocessors\.title"\],\s*\["\/telemetry", "telemetry\.title"\],/);
  });
});
