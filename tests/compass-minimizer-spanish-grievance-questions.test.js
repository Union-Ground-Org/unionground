// @vitest-environment node
// BUG-UNIONGROUND-COMPASS-SPANISH-GRIEVANCE-QUESTION-PARITY-20261216 (#14448).
//
// Compass sent the general English questions on how to file a grievance and
// its deadline but withheld their Spanish equivalents as "wording": "cómo" and
// "plazo" are on no member vocabulary. A closed set of whole Spanish filing and
// deadline sentences now passes as written; no word joins any vocabulary, so
// names, numbers, contact details, personal situations and definitions stay
// withheld, and history, training and sources keep their rules.
import { describe, expect, it } from "vitest";
import { buildCompassGatewayRequest } from "../api/_lib/compassAiGovernance.js";
import { buildGuideMessages, compassRetrievalQuery, minimizeCompassQuestion, unchangedCompassTrainingText } from "../api/_lib/compassPrompts.js";

const MESH_ACCESS = {
  surface: "saas",
  endpoint: "https://answers.example.org/v1/chat/completions",
  credentials: { apiKey: "test-mesh-bearer", accessClientId: "test-access-id", accessClientSecret: "test-access-secret" },
  provider: { gateway: "union-ground-mesh", model: "union-ground/compass-mesh:v1", connector: null },
};
const payload = (messages) => JSON.parse(buildCompassGatewayRequest(messages, MESH_ACCESS).options.body);
const refused = (question) => expect(() => minimizeCompassQuestion(question)).toThrow(expect.objectContaining({ code: "compass_privacy_unavailable" }));
const reasonsOf = (question) => {
  try { minimizeCompassQuestion(question); } catch (error) { return error.reasons; }
  throw new Error(`sent: ${question}`);
};

// The record's controls, English and Spanish.
const CONTROLS = [
  ["How do I file a grievance?", "¿Cómo puedo presentar una queja?"],
  ["What is the deadline for filing a grievance?", "¿Cuál es el plazo para presentar una queja?"],
];
// The other Spanish forms of the same two general questions.
const SPANISH_FORMS = [
  "¿Cómo presento una queja?", "¿Cómo podemos presentar una queja?", "¿Cómo debo presentar una queja formal?",
  "¿Cómo se presenta una queja?", "¿Cómo hago para presentar una queja?", "¿Cómo tengo que presentar mi queja?",
  "¿Cuál es la fecha límite para presentar una queja?", "¿Cuál es el plazo de una queja?",
  "¿Cuánto tiempo tengo para presentar una queja?", "¿Qué plazo hay para presentar una queja?",
  "¿Cuántos días tengo para presentar una queja?",
  // Without accents, capitals or the opening mark, as people type on a phone.
  "Como puedo presentar una queja?", "cual es el plazo para presentar una queja", "¿CÓMO PUEDO PRESENTAR UNA QUEJA?",
];

describe("Spanish grievance filing and deadline questions (#14448)", () => {
  it.each(CONTROLS)("sends %s and %s alike, unchanged, to retrieval and the model", (english, spanish) => {
    for (const question of [english, spanish]) {
      expect(minimizeCompassQuestion(question)).toBe(question);
      expect(compassRetrievalQuery(question)).toBe(question);
      const messages = buildGuideMessages(question, { activePlanKinds: [] }, [], [], "member");
      expect(messages.at(-1).content).toBe(question);
      expect(payload(messages).messages.at(-1).content).toBe(question);
    }
  });

  it.each(SPANISH_FORMS)("sends %s as written", (question) => {
    expect(minimizeCompassQuestion(question)).toBe(question);
    expect(compassRetrievalQuery(question)).toBe(question.replace(/\s+/gu, " ").trim());
  });

  // Negative controls: a name, a number, a contact detail or a personal
  // situation added to a form leaves the form, and the ordinary rules withhold
  // it, with the same reason English gets.
  it.each([
    ["¿Cómo puedo presentar una queja contra María?", ["name"]],
    ["¿Cuál es el plazo para presentar una queja de Juan?", ["name"]],
    ["¿Cómo hago para presentar una queja contra Pedro?", ["name"]],
    ["¿Cómo puedo presentar una queja por mi despido?", ["private"]],
    ["¿Cuál es el plazo para presentar una queja por mi lesión?", ["private"]],
    ["¿Cómo puedo presentar una queja sobre mi licencia médica?", ["private"]],
    ["¿Cómo puedo presentar una queja por mi embarazo?", ["private"]],
    ["¿Cuál es el plazo para presentar una queja de inmigración?", ["private"]],
    ["¿Cómo puedo presentar una queja al 555-201-4477?", ["contact"]],
    ["¿Cómo puedo presentar una queja a ana@example.org?", ["contact"]],
    ["¿Cómo puedo presentar la queja 4471?", ["number"]],
  ])("withholds %s", (question, reasons) => {
    expect(reasonsOf(question)).toEqual(expect.arrayContaining(reasons));
    expect(() => compassRetrievalQuery(question)).toThrow("Compass minimization failed");
  });

  it.each([
    // A vocative name before the form.
    "María, ¿cómo puedo presentar una queja?",
    // A word added inside or after the form.
    "¿Cómo puedo presentar una queja hoy?", "¿Cómo puedo presentar una queja contra mi supervisora?",
    "¿Cuál es el plazo para presentar una queja contra el hospital?",
    // "cómo" and "plazo" join no vocabulary, and definitions stay refused.
    "¿Cómo se llama mi supervisora?", "¿Cómo funciona mi queja?", "¿Qué significa plazo?",
    "¿Cuál es el plazo?", "¿Cómo puedo?",
  ])("still refuses %s", refused);

  it("withholds a private sentence beside a form, as English does", () => {
    expect(minimizeCompassQuestion("¿Cómo puedo presentar una queja? Mi supervisora Ana me gritó."))
      .toBe("¿Cómo puedo presentar una queja? [details withheld]");
    expect(minimizeCompassQuestion("How do I file a grievance? My supervisor Ana yelled at me."))
      .toBe("How do I file a grievance? [details withheld]");
    expect(compassRetrievalQuery("¿Cómo puedo presentar una queja? Mi supervisora Ana me gritó.")).toBe("¿Cómo puedo presentar una queja?");
  });

  it("changes no history or training rule", () => {
    const question = "¿Cuál es el plazo para presentar una queja?";
    const messages = buildGuideMessages(question, { activePlanKinds: [] }, [{ role: "user", body: "¿Cómo puedo presentar una queja?" }], [], "member");
    expect(messages.filter((message) => message.role === "user").map((message) => message.content)).toEqual([question]);
    expect(unchangedCompassTrainingText("¿Cómo puedo presentar una queja?", 400)).toBeNull();
  });
});
