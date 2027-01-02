// Tooling ledger 1090 (#12429): the language of a
// survey saved before authored languages existed is read from its sentences,
// its choices counting only to break a tie (ledger 1181, 1192), and a
// bargaining survey offers no choice translations, because its save keeps each
// choice's own words.
import { describe, expect, it } from "vitest";
import { engagementStrings as en } from "../src/lib/i18n/locales/en/engagement.js";
import { engagementStrings as es } from "../src/lib/i18n/locales/es/engagement.js";
import { inferSurveyLanguage, surveyKeepsPlainChoices } from "../src/features/engagement/surveyAuthoring.js";

const survey = (title, questions, description = "") => ({ title, description, questions });

describe("the language of a survey saved before authored languages", () => {
  it("reads an English survey as English even when a choice names a Spanish place", () => {
    expect(inferSurveyLanguage(survey("Depot safety check", [
      { label: "Which depot do you work at?", options: [{ label: "San José depot" }, { label: "Peñasco yard" }] },
      { label: "How safe is your shift?", options: ["1", "2", "3"] },
    ]))).toBe("en");
  });

  it("reads a Spanish survey typed without accents as Spanish", () => {
    expect(inferSurveyLanguage(survey("Encuesta de seguridad", [
      { label: "En que deposito trabajas", sectionTitle: "Sobre tu trabajo" },
      { label: "Que tan seguro es el turno para la gente" },
    ]))).toBe("es");
  });

  it("reads a Spanish survey with its marks as Spanish", () => {
    expect(inferSurveyLanguage(survey("¿Cómo va tu turno?", [{ label: "¿Qué necesitas del sindicato?" }]))).toBe("es");
  });

  it("reads an English survey whose title is a Spanish place name as English", () => {
    expect(inferSurveyLanguage(survey("San José", [{ label: "What do you need from the union this year?" }]))).toBe("en");
  });

  // Ledger 1181: choices only break a tie, so an old Spanish survey whose
  // only Spanish is in its choices reads as Spanish, as before #12679.
  it("lets the choices decide only when the sentences say nothing either way", () => {
    expect(inferSurveyLanguage(survey("Turno", [{ label: "Turno", options: [{ label: "Mañana" }, { label: "Noche" }] }]))).toBe("es");
    expect(inferSurveyLanguage(survey("Shift", [{ label: "Shift", options: ["Morning", "Night"] }]))).toBe("en");
    expect(inferSurveyLanguage(survey("Depot safety check", [{ label: "Which depot?", options: [{ label: "San José depot" }] }]))).toBe("en");
  });

  // Ledger 1192: in a choice of several words a capitalized accented word is a
  // proper name; a one-word choice or a lowercase accented word still counts.
  it("does not let an accented place name in a choice tip an English survey to Spanish", () => {
    expect(inferSurveyLanguage(survey("Depot", [{ label: "Depot", options: [{ label: "San José depot" }, { label: "Peñasco yard" }] }]))).toBe("en");
    expect(inferSurveyLanguage(survey("Turno", [{ label: "Turno", options: ["Turno de mañana", "Turno de noche"] }]))).toBe("es");
    // A lowercase accented word counts on its own, with no listed word beside it.
    expect(inferSurveyLanguage(survey("Turno", [{ label: "Turno", options: ["Turno mañana", "Turno noche"] }]))).toBe("es");
  });

  // #12702: listed Spanish words and the ¿ ¡ marks are never taken
  // for a proper name, even capitalized in a multi-word choice.
  it("keeps capitalized Spanish words and question marks in a multi-word choice", () => {
    expect(inferSurveyLanguage(survey("Turno", [{ label: "Turno", options: ["Sí señor", "No gracias"] }]))).toBe("es");
    expect(inferSurveyLanguage(survey("Turno", [{ label: "Turno", options: ["¿Qué turno?", "Ninguno"] }]))).toBe("es");
  });

  it("counts de and en as Spanish words", () => {
    expect(inferSurveyLanguage(survey("Horario de trabajo", [{ label: "Turno en planta" }]))).toBe("es");
  });

  it("keeps English for an empty or untitled survey", () => {
    expect(inferSurveyLanguage({})).toBe("en");
    expect(inferSurveyLanguage(survey("", []))).toBe("en");
  });
});

describe("a bargaining survey's choices are not offered for translation", () => {
  const bargaining = [{ sectionKey: "bargaining-v1:wages", label: "Pay", type: "radio", options: [{ value: "a", label: "Raise" }] }];

  it("is told apart from an ordinary survey", () => {
    expect(surveyKeepsPlainChoices(bargaining)).toBe(true);
    expect(surveyKeepsPlainChoices([{ sectionKey: "safety", label: "Safety", type: "radio" }])).toBe(false);
    expect(surveyKeepsPlainChoices(undefined)).toBe(false);
  });

  it("has the line in English and Spanish", () => {
    expect(en["engagement.surveyBargainingChoicesUntranslated"]).toMatch(/not translated here/);
    expect(es["engagement.surveyBargainingChoicesUntranslated"]).toMatch(/no se traducen aquí/);
  });
});
