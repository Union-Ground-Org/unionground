import { describe, expect, it } from "vitest";
import { organizationTranslator } from "../src/lib/LanguageContext.jsx";
import { learningContentCopy } from "../src/lib/i18n/learningContent.js";

describe("learning screens organization terms", () => {
  it("uses the saved chapter term in learning scope copy", () => {
    const translate = organizationTranslator("en", { "term.chapter": "unit" });
    const tr = learningContentCopy("en", translate);

    expect(tr("scope.chapter")).toBe("This unit");
    expect(tr("library.empty")).toContain("your unit");
    expect(tr("manage.scopeHint.chapter")).toBe("Only this unit.");
  });
});
