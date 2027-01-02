// @vitest-environment node
import { describe, expect, it } from "vitest";
import { quarterlyPulseDraft } from "../src/features/engagement/quarterlyPulseTemplate.js";
import { SURVEY_REPORT_MINIMUM, surveyDraftProblem } from "../src/features/engagement/surveyAuthoring.js";
import { pruneHiddenAnswers, toggleSelection, visibleQuestions } from "../src/features/engagement/surveyModel.js";

const sectionSizes = {
  "work-context": 5, "overall-satisfaction": 4, "steward-experience": 8,
  "steward-access": 3, "chapter-effectiveness": 5, "local-leadership": 9,
  "contract-enforcement": 5, "representation-process": 4, "communication-quality": 5,
  "member-voice": 5, "value-collective-action": 5, "scheduling-office-days": 8,
  "priorities-closing": 4, "return-to-office-change": 9, "workforce-mobility": 4, "outside-opportunities": 2,
};

describe("Quarterly worker Pulse", () => {
  it("preserves 85 questions and 16 ordered sections, with equal Spanish structure and localized prompts", () => {
    const en = quarterlyPulseDraft("en");
    const es = quarterlyPulseDraft("es");
    for (const draft of [en, es]) {
      expect(draft.cadence).toBe("quarterly");
      expect(draft.questions).toHaveLength(85);
      expect(surveyDraftProblem({ ...draft, privacyMinResponses: SURVEY_REPORT_MINIMUM })).toBeNull();
      const sizes = new Map();
      for (const q of draft.questions) sizes.set(q.sectionKey, (sizes.get(q.sectionKey) || 0) + 1);
      expect([...sizes.entries()]).toEqual(Object.entries(sectionSizes));
      expect(new Set(draft.questions.map((q) => q.clientKey)).size).toBe(85);
    }
    const shape = ({ clientKey, type, required, sectionKey, branchParentKey, options, maxSelections }) =>
      ({ clientKey, type, required, sectionKey, branchParentKey, choices: options.length, maxSelections });
    expect(es.questions.map(shape)).toEqual(en.questions.map(shape));
    for (const [i, question] of es.questions.entries()) {
      expect(question.label).not.toBe(en.questions[i].label);
      expect(question.sectionTitle).not.toBe(en.questions[i].sectionTitle);
      if (question.type === "scale") {
        expect(question.options).toEqual(Array.from({ length: 11 }, (_, score) => String(score)));
        expect(question.scaleMinLabel).toBe("Totalmente en desacuerdo");
        expect(question.scaleMaxLabel).toBe("Totalmente de acuerdo");
      }
    }
    expect(en.questions.filter((q) => q.type === "checkbox").map((q) => q.maxSelections)).toEqual([3, undefined, 3]);
  });

  it("keeps the leadership and return-to-office questions in place, and names no single employer", () => {
    const en = quarterlyPulseDraft("en").questions;
    const es = quarterlyPulseDraft("es").questions;
    expect(en.slice(32, 34).map((q) => q.label)).toEqual([
      "Union leadership communicates its strategy and goals to members.",
      "I understand what the union is working toward over the next 6-12 months.",
    ]);
    expect(en[70]).toMatchObject({
      sectionTitle: "Return-to-Office Change",
      label: "I was given adequate notice about the change in required office days.",
    });
    expect(es[70].label).toContain("el cambio en los días obligatorios en la oficina");
    expect(en[83].options.slice(0, 2)).toEqual(["Transfer to another department or site", "Another employer in the same field"]);
    expect(es[83].options.slice(0, 2)).toEqual(["Traslado a otro departamento o lugar de trabajo", "Otro empleador del mismo sector"]);
  });

  // A campaign may have no contract, grievance procedure or dues yet.
  it("asks nothing about a grievance, dues or contract enforcement", () => {
    const words = (lang) => quarterlyPulseDraft(lang).questions.flatMap((q) => [q.sectionTitle, q.label, ...q.options]).join("\n");
    expect(words("en")).not.toMatch(/grievance|\bdues\b|contract|state (?:agency|service)/iu);
    expect(words("es")).not.toMatch(/queja formal|cuotas|contrato|estatal/iu);
  });

  it.each([["en", "Yes"], ["es", "Sí"]])("uses the existing engine to reveal and prune all branches in %s", (lang, yes) => {
    const draft = quarterlyPulseDraft(lang);
    const survey = { questions: draft.questions.map((q) => ({ ...q, id: q.clientKey, branchParentId: q.branchParentKey })) };
    const steward = "quarterly-pulse-steward-contact";
    const grievance = "quarterly-pulse-grievance";
    const jobSearch = "quarterly-pulse-job-search";
    const visibleSections = (answers) => new Set(visibleQuestions(survey, answers).map((q) => q.sectionKey));
    const no = visibleSections({ [steward]: "No", [grievance]: "No", [jobSearch]: "No" });
    expect(no).toContain("steward-access");
    for (const key of ["steward-experience", "representation-process", "outside-opportunities"]) expect(no).not.toContain(key);
    const answers = { [steward]: yes, [grievance]: yes, [jobSearch]: yes };
    const shown = visibleSections(answers);
    expect(shown).not.toContain("steward-access");
    for (const key of ["steward-experience", "representation-process", "outside-opportunities"]) expect(shown).toContain(key);
    const experience = survey.questions.find((q) => q.sectionKey === "steward-experience");
    expect(pruneHiddenAnswers(survey, { ...answers, [experience.id]: "0", [steward]: "No" })).not.toHaveProperty(experience.id);
  });

  it.each(["en", "es"])("allows all applicable outside opportunities while keeping the reasons cap (%s)", (lang) => {
    const [opportunities, reasons] = quarterlyPulseDraft(lang).questions.slice(-2);
    const choose = (question) => question.options.reduce((selected, option) => toggleSelection(question, selected, option), []);
    expect(choose(opportunities)).toEqual(opportunities.options);
    expect(choose(reasons)).toEqual(reasons.options.slice(0, 3));
  });

  it.each([["en", "Prefer not to say"], ["es", "Prefiero no responder"]])(
    "adds a localized opt-out to a single configured job group (%s)", (lang, optOut) => {
      const draft = quarterlyPulseDraft(lang, { classification: ["Custom group"] });
      expect(draft.questions[1].options).toEqual(["Custom group", optOut]);
      const duplicate = quarterlyPulseDraft(lang, { classification: [optOut] });
      expect(surveyDraftProblem({ ...duplicate, privacyMinResponses: SURVEY_REPORT_MINIMUM })).toBeNull();
      expect(duplicate.questions[1].options[0]).toBe(optOut);
    },
  );

  it("keeps all configured worksite and classification choices and provides editable fallbacks for absent lists", () => {
    const worksite = Array.from({ length: 50 }, (_, i) => `Depot ${i + 1}`);
    const configured = quarterlyPulseDraft("es", { worksite, classification: ["Custom group"] });
    expect(configured.questions[0].options).toEqual(worksite);
    expect(configured.questions[1].options).toEqual(["Custom group", "Prefiero no responder"]);
    expect(surveyDraftProblem({ ...configured, privacyMinResponses: 25 })).toBeNull();
    const fallback = quarterlyPulseDraft("es", { worksite: [] });
    expect(fallback.questions[0].options).toContain("Lugar de trabajo principal");
    expect(fallback.questions[1].options).toContain("Atención directa");
    expect(fallback.questions.find((q) => q.type === "checkbox").options).toContain("Salarios y prestaciones");
  });
});

// #14986: the template writes the Steward
// with its title in both languages and keeps every question key.
describe("the quarterly Pulse names the Steward with its title (#14986 R3A)", () => {
  const draft = (lang, rules) => quarterlyPulseDraft(lang, {}, rules);
  it("says committee member, never the other edition's role names", () => {
    const english = draft("en").questions.flatMap((q) => [q.label, q.sectionTitle]);
    const spanish = draft("es").questions.flatMap((q) => [q.label, q.sectionTitle]);
    expect(english.filter((text) => /\bstewards?\b/iu.test(text))).toEqual([]);
    expect(english.filter((text) => /\bcommittee members?\b/u.test(text)).length).toBeGreaterThanOrEqual(10);
    expect(spanish.filter((text) => /\bdelegad[oa]s?\b/iu.test(text))).toEqual([]);
    expect(spanish).toContain("Mi miembro del comité me respondió a tiempo.");
    expect(spanish).toContain("¿Has pedido ayuda a un miembro del comité con un asunto laboral en los últimos 12 meses?");
    expect(english).toContain("My committee member responded to me in a timely manner.");
  });
  it("keeps every question key in the same order", () => {
    const keys = draft("en").questions.map((q) => q.clientKey);
    expect(keys).toEqual(draft("es").questions.map((q) => q.clientKey));
    expect(keys).toContain("quarterly-pulse-steward-contact");
    expect(new Set(keys).size).toBe(85);
  });
  // #14969: organizations have no word for Steward today (termRules covers
  // chapter and worksite only); this proves a term rule passed in reaches the
  // titled wording, so one added later would apply.
  it("applies a term rule passed in to the titled wording", () => {
    const rules = [{ pattern: /(?<!\p{L})(?:committee members|committee member)(?!\p{L})/giu, replace: (found) => (found.endsWith("s") ? "Reps" : "Rep") }];
    const labels = draft("en", rules).questions.map((q) => q.label);
    expect(labels).toContain("My Rep responded to me in a timely manner.");
    expect(labels).toContain("What should Reps do to improve? (optional)");
  });
});
