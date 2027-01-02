// @vitest-environment node
import { expect, it } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import { catalogue } from "../src/lib/i18n.js";

// #15991: a cast ballot is a "voto", never a "boleta" (docs/contracts/standards-index.md, 2.3).
it("calls a cast ballot a voto on the Spanish receipt page", () => {
  const page = Object.entries(catalogue.es).filter(([key]) => key.startsWith("verify."));
  expect(page.length).toBeGreaterThan(5);
  expect(page.filter(([, value]) => /boleta/iu.test(value)).map(([key]) => key)).toEqual([]);
  expect(catalogue.es["verify.eyebrow"]).toBe("Union Ground · Comprobantes de voto");
});
