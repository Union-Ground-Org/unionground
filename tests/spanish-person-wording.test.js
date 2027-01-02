import { describe, expect, it } from "vitest";
import { catalogue } from "../src/lib/i18n.js";

describe("Spanish person wording", () => {
  it("keeps the Home welcome and sole-steward messages gender-neutral", () => {
    expect(catalogue.es["today.welcomeBack"]).toBe("Qué bueno verte de nuevo, {name}");
    expect(catalogue.es["today.findStewardOnlySelf"]).toBe("Eres el único miembro del comité registrado para tu campaña. Los trabajadores te ven aquí.");
    expect(catalogue.es["altShell.onlySelfSteward"]).toBe("Eres el único miembro del comité registrado para tu campaña.");
  });
});
