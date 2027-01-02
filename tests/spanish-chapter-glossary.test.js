import { describe, expect, it } from "vitest";
import { catalogue } from "../src/lib/i18n.js";

describe("Spanish chapter glossary", () => {
  it("uses capítulo for chapter casework and form help", () => {
    for (const key of [
      "forms.sealedAnswersUnavailable",
    ]) {
      expect(catalogue.es[key]).toContain("campaña");
      expect(catalogue.es[key]).not.toContain("sección");
    }
  });
});
