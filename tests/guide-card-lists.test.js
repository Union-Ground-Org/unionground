// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-CARDS-WITH-NO-PADDING-TEXT-TOUCHES-THE-EDGE-20261122 (#9517),
// finding A-11, second part: the guide cards' "You can / Never / Ask" lists
// were browser-default lists packed line against line. They now read as the
// app's lists do (.xus-list): a gap between lines and the bullet in the app's
// colour, with each line's text in line with its heading's text after the icon.

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const layers = read("src/features/onboardingGuideEngine/MemberGuideLayers.css").replace(/\/\*[\s\S]*?\*\//g, "");

function declarations(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blocks = [...layers.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "g"))].map((match) => match[1]);
  const out = {};
  for (const block of blocks) {
    for (const declaration of block.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon > 0) out[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim();
    }
  }
  return out;
}

describe("guide card lists (#9517 A-11)", () => {
  it("spaces the lines and colours the bullet like the app's lists", () => {
    const list = declarations(".member-guide-card__group ul");
    expect(list.display).toBe("grid");
    expect(list.gap).toBe("6px");
    expect(list["line-height"]).toBe("1.5");
    expect(declarations(".member-guide-card__group li::marker").color).toBe("var(--primary)");
  });

  it("keeps each line's text in line with its heading's text after the icon", () => {
    const heading = declarations(".member-guide-card__group h3");
    const gap = Number.parseInt(heading.gap, 10);
    // Both guide card kinds draw the group heading icon at 18px.
    for (const file of ["src/features/onboardingGuideEngine/StaffGuides.jsx", "src/features/onboardingGuideEngine/MemberGuideLayers.jsx"]) {
      expect(read(file), file).toMatch(/<h3><Icon aria-hidden="true" size=\{18\} \/>/);
    }
    expect(declarations(".member-guide-card__group ul")["padding-left"]).toBe(`${18 + gap}px`);
  });
});
