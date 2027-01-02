// @vitest-environment node
// BUG-UNIONGROUND-COMPASS-MINIMIZER-REFUSES-ORDINARY-CONTRACT-TOPIC-QUESTIONS-20261206 (#12562).
//
// compassRetrievalQuery used to refuse ordinary contract questions
// (layoffs, probation, insurance, arbitration, sick days, parental leave, just
// cause) because one topic word outside the closed vocabulary withholds the
// whole sentence. The topic words join as lowercase-only vocabulary, and a
// general "what does the contract say about ..." frame reads a closed list of
// health, sick-leave and discipline topic phrases as topics. Names, contact
// details, case numbers and personal health, discipline or immigration details
// are still withheld, and a refusal now says which kind of detail to remove.
import { beforeAll, describe, expect, it } from "vitest";
import { buildCompassGatewayRequest } from "../api/_lib/compassAiGovernance.js";
import { COMPASS_WITHHELD_REASONS, buildGuideMessages, compassRetrievalQuery, minimizeCompassEmbeddingSource, minimizeCompassQuestion, unchangedCompassTrainingText } from "../api/_lib/compassPrompts.js";
import { questionWithheldNotice, questionWithheldNoticeKey, questionWithheldReason, questionWithheldReasons } from "../src/features/compass/questionWithheld.js";
import { homeStrings as en } from "../src/lib/i18n/locales/en/home.js";
import { homeStrings as es } from "../src/lib/i18n/locales/es/home.js";
import { loadLanguage, t as translate } from "../src/lib/i18n.js";

const MESH_ACCESS = {
  surface: "saas",
  endpoint: "https://answers.example.org/v1/chat/completions",
  credentials: { apiKey: "test-mesh-bearer", accessClientId: "test-access-id", accessClientSecret: "test-access-secret" },
  provider: { gateway: "union-ground-mesh", model: "union-ground/compass-mesh:v1", connector: null },
};
const payload = (messages) => JSON.parse(buildCompassGatewayRequest(messages, MESH_ACCESS).options.body);
const source = { kind: "contract", source_id: "kb:article-14", title: "Article 14 — Grievance Procedure", ref: "Contract · Article 14", snippet: "Record what happened, preserve evidence, and reach a steward without escalating risk." };

// The record's ten questions, exactly as written there.
const RECORD_QUESTIONS = [
  "What does the contract say about layoffs?",
  "What is the probationary period in the contract?",
  "What does the contract say about health insurance?",
  "What does the contract say about bereavement leave?",
  "What does the contract say about arbitration?",
  "What does the contract say about wage increases?",
  "What does the contract say about remote work?",
  "What does the contract say about parental leave?",
  "Does the contract have a just cause rule for discipline?",
];

// A 30-question set with the union's name left out, which
// #12549 handles separately, plus the topics the record's acceptance names and
// common collective-agreement article titles.
const CONTRACT_TOPICS = [
  "What can we ask for in a first contract?",
  "What are the steps of the grievance procedure in the contract?",
  "How does seniority work in the contract?",
  "How are job postings handled in the contract?",
  "What does the contract say about personal days?",
  "What does the contract say about union dues deduction?",
  "What does the contract say about workload?",
  "What does the contract say about performance evaluations?",
  "What does the contract say about personnel files?",
  "What does the contract say about shift differential?",
  "What does the contract say about training?",
  "What does the contract say about travel reimbursement?",
  "What does the contract say about a labor management committee?",
  "How long does the contract last?",
  "What does the union constitution say about dues?",
  "What does the union constitution say about members' rights?",
  "How long is my probationary period?",
  "What is the probation period?",
  "When is probation over?",
  "How does recall after a layoff work?",
  "What are the rules on seniority in the contract?",
  "Does the contract cover dental and vision insurance?",
  "What does the contract say about retirement benefits?",
  "What does the contract say about jury duty?",
  "What does the contract say about mileage reimbursement?",
  "What does the contract say about telework?",
  "What does the contract say about sick leave?",
  "What does the contract say about progressive discipline?",
  "What does the contract say about the appeals process?",
  "What does the contract say about health and safety?",
  "What does the contract say about subcontracting?",
  "What does the contract say about promotions and transfers?",
  "When does the contract expire?",
];

// The same questions in Spanish, which the member-question path also reads.
const SPANISH = [
  "¿Qué dice el contrato sobre los despidos?",
  "¿Cuál es el periodo de prueba en el contrato?",
  "¿Qué dice el contrato sobre el seguro de salud?",
  "¿Qué dice el contrato sobre la licencia por fallecimiento?",
  "¿Qué dice el contrato sobre el arbitraje?",
  "¿Qué dice el contrato sobre los aumentos salariales?",
  "¿Cuántos días de enfermedad tengo según el contrato?",
  "¿Qué dice el contrato sobre el trabajo remoto?",
  "¿Qué dice el contrato sobre la licencia parental?",
  "¿Tiene el contrato una regla de causa justa para la disciplina?",
  "¿Qué dice el contrato sobre la licencia por enfermedad?",
];

// [question, the reason the refusal names]
const STILL_WITHHELD = [
  ["What does the contract say about layoffs for Dana Ruiz?", "name"],
  ["What does the contract say about arbitration for Keisha?", "name"],
  ["What does the contract say about Grant?", "name"],
  ["Grant, what does the contract say about layoffs?", "wording"],
  ["What does the contract say about layoffs, Grant?", "name"],
  ["Does Grant have a probationary period?", "name"],
  ["What does the contract say about layoffs? Call me at 555-0100.", null],
  ["Call me at 555-0100.", "contact"],
  ["Call me at (503) 555-0100.", "contact"],
  ["Email me at jane@example.com.", "contact"],
  ["What does the contract say about layoffs in case 4471?", "number"],
  ["What does the contract say about layoffs at site 4471?", "number"],
  ["What does the contract say about health insurance for my cancer?", "private"],
  ["What does the contract say about my health insurance?", "private"],
  ["What does the contract say about sick leave for my surgery?", "private"],
  ["What does the contract say about mental health benefits?", "private"],
  ["What does the contract say about health?", "private"],
  ["What does the contract say about immigration?", "private"],
  ["What does the contract say about pregnancy leave?", "private"],
  ["What does the contract say about discipline for insubordination?", "private"],
  ["Does the contract have a just cause rule for my discipline?", "private"],
  ["Does the contract have a just cause rule for discipline of my coworker?", "private"],
  ["How many sick days do I get for my pregnancy?", "private"],
  ["I was laid off because of my disability.", "private"],
  ["My supervisor gave me a bad performance evaluation.", "private"],
  ["What is the period?", "wording"],
  ["¿Qué dice el contrato sobre mi seguro de salud?", "private"],
  ["¿Cuál es mi periodo de prueba?", "private"],
  ["¿Qué dice el contrato sobre el seguro de salud de María?", "name"],
  ["¿Qué dice el contrato sobre la enfermedad de mi hijo?", "private"],
  ["¿Tiene el contrato una regla de causa justa para mi disciplina?", "private"],
  ["¿Cuántos días de enfermedad tengo para mi cirugía?", "private"],
  ["¿Qué dice el contrato sobre la disciplina de Juan?", "name"],
  ["¿Qué es causa justa?", "private"],
  ["¿Qué es la causa justa de mi despido?", "private"],
  ["Mi seguro médico fue negado.", "private"],
  ["Tengo enfermedad.", "private"],
];

describe("Compass sends ordinary contract-topic questions unchanged (#12562)", () => {
  it.each(RECORD_QUESTIONS)("sends the record's question %s", (question) => {
    expect(minimizeCompassQuestion(question)).toBe(question);
    expect(compassRetrievalQuery(question)).toBe(question);
    expect(payload(buildGuideMessages(question, { activePlanKinds: [] }, [], [source])).messages.at(-1)).toEqual({ role: "user", content: question });
  });

  it.each(CONTRACT_TOPICS)("sends %s", (question) => {
    expect(compassRetrievalQuery(question)).toBe(question);
  });

  it.each(SPANISH)("sends the Spanish question %s", (question) => {
    expect(compassRetrievalQuery(question)).toBe(question);
  });

  it("widens the worker question only: training and source text keep the stricter rules", () => {
    for (const question of RECORD_QUESTIONS) {
      expect(unchangedCompassTrainingText(question, 1200), question).toBeNull();
      expect(() => minimizeCompassEmbeddingSource(question), question).toThrow("Compass minimization failed");
    }
  });
});

describe("the new topic words still withhold what the minimizer exists to block", () => {
  it.each(STILL_WITHHELD.filter(([, reason]) => reason))("withholds %s and names the %s detail", (question, reason) => {
    let thrown;
    try { compassRetrievalQuery(question); } catch (error) { thrown = error; }
    expect(thrown?.message, question).toBe("Compass minimization failed");
    expect(thrown.reason, question).toBe(reason);
    expect(Object.keys(thrown)).not.toContain("question");
  });

  it("keeps the ordinary sentence and withholds a contact detail sent with it", () => {
    const question = "What does the contract say about layoffs? Call me at 555-0100.";
    expect(minimizeCompassQuestion(question)).toBe("What does the contract say about layoffs? [details withheld]");
    expect(compassRetrievalQuery(question)).toBe("What does the contract say about layoffs?");
    expect(JSON.stringify(payload(buildGuideMessages(question, { activePlanKinds: [] }, [], [source])))).not.toContain("555");
  });

  it("drops a personal health sentence sent with a topic question", () => {
    const question = "What does the contract say about health insurance? My child is sick.";
    expect(minimizeCompassQuestion(question)).toBe("What does the contract say about health insurance? [details withheld]");
  });

  // Ledger 1130: one refusal names every kind found, so a member who removes
  // the first kind is not refused again for the next.
  it.each([
    ["Grant called me. My child is sick. Call me at 555-0100.", ["private", "contact"]],
    ["My child is sick, call me at 555-0100.", ["private", "contact"]],
    ["Issue 4471 for Dana Ruiz.", ["number", "name"]],
    ["Email jane@example.com about case 4471.", ["contact", "number"]],
    ["Call me at (503) 555-0100.", ["contact"]],
    // #12576: an allowed article, date or count is not a number to remove.
    ["Under Article 12 can you call me at 555-0100?", ["contact"]],
    ["Email jane@example.com about overtime after 40 hours.", ["contact"]],
    ["Email jane@example.com about overtime after 40 hours at site 4471.", ["contact", "number"]],
    // Ledger 1133: a phone number written with an en dash or a non-breaking
    // hyphen is contact, not left unnamed.
    ["Call me at 555\u20130100.", ["contact"]],
    ["Call me at 555\u20110100 about case 4471.", ["contact", "number"]],
    // A phone number the classified text reads partly as a year stays contact.
    ["Call me at 555-2026 contract.", ["contact"]],
    // Ledger 1137: the same with an en dash or another Unicode dash.
    ["Call me at 555\u20132026 contract.", ["contact"]],
    ["Call me at 555\u20111999 agreement.", ["contact"]],
    ["Call me at (503) 555\u20142026 contract about case 4471.", ["contact", "number"]],
    ["What about xylophone for Dana? How do I xylophone?", ["name"]],
    ["How do I xylophone?", ["wording"]],
  ])("names every withheld kind in %s", (question, reasons) => {
    let thrown;
    try { compassRetrievalQuery(question); } catch (error) { thrown = error; }
    expect(thrown?.reasons, question).toEqual(reasons);
    expect(thrown.reason, question).toBe(reasons[0]);
    expect(COMPASS_WITHHELD_REASONS).toEqual(["private", "contact", "number", "name", "wording"]);
  });
});

// Ledger 1129: inside a general contract-topic question, the topic "on" after
// rules, policy, language, provisions or say is not a leave status. Outside
// that frame, or with a personal word in the topic, it still is (#12584).
const LEAVE_TOPIC_QUESTIONS = [
  "What are the rules on parental leave?",
  "What are the rules on leave?",
  "What is the policy on family leave?",
  "What does the contract say on bereavement leave?",
  "What does the union contract say on parental leave?",
];
const LEAVE_STATUS_STILL_WITHHELD = [
  "I am on parental leave.",
  "What are the rules while I am on leave?",
  "Rules on leave apply since I am on paid leave.",
  "Is the policy on leave the same while on leave?",
  "Any information, on leave since Monday?",
  "Rules, on leave since Monday.",
  "Anything on leave for me since I am on leave?",
  "What is the policy on my maternity leave?",
  "What are the rules on my parental leave?",
  "What does the contract say on my adoption leave?",
  "Did I break the rules on leave?",
  "The rules on leave apply to me.",
  "The policy on leave covers me.",
  "What are the rules on leave while on leave?",
  "What is the policy on medical leave?",
  "What are the rules on my sick leave?",
];

describe("a topic preposition before leave is not a leave status (ledger 1129)", () => {
  it.each(LEAVE_TOPIC_QUESTIONS)("sends %s", (question) => {
    expect(compassRetrievalQuery(question)).toBe(question);
  });

  it.each(LEAVE_STATUS_STILL_WITHHELD)("withholds %s", (question) => {
    expect(() => compassRetrievalQuery(question), question).toThrow("Compass minimization failed");
  });

  it("keeps the topic question and withholds a leave status sent with it", () => {
    expect(minimizeCompassQuestion("What are the rules on leave? I am on leave.")).toBe("What are the rules on leave? [details withheld]");
  });
});

describe("the refusal names the kind of detail to remove", () => {
  beforeAll(() => loadLanguage("es"));

  it("maps each reason to its own sentence in English and Spanish, and anything else to the general one", () => {
    for (const reason of ["private", "contact", "number", "name"]) {
      const key = questionWithheldNoticeKey({ reason });
      expect(key).not.toBe("guide.errorQuestionWithheld");
      expect(en[key], key).toMatch(/^The Guide can't send that question because/u);
      expect(es[key], key).toMatch(/^La Guía no puede enviar esa pregunta porque/u);
    }
    for (const reason of [undefined, null, "wording", "toString", "Dana Ruiz", 7]) {
      expect(questionWithheldReason(reason)).toBeNull();
      expect(questionWithheldNoticeKey({ reason })).toBe("guide.errorQuestionWithheld");
    }
  });

  it("names several kinds in one sentence in English and Spanish", () => {
    const error = { reason: "private", reasons: ["private", "contact", "Dana Ruiz", "wording", "contact"] };
    expect(questionWithheldReasons(error)).toEqual(["private", "contact"]);
    expect(questionWithheldNotice((key, vars) => translate("en", key, vars), error)).toBe(
      "The Guide can't send that question because it includes: a personal health, discipline or immigration detail; contact details, such as a phone number or an email address. Remove them and ask it as a general question about your contract.");
    expect(questionWithheldNotice((key, vars) => translate("es", key, vars), error)).toBe(
      "La Guía no puede enviar esa pregunta porque incluye: un detalle personal de salud, disciplina o inmigración; datos de contacto, como un número de teléfono o un correo electrónico. Quítalos y formúlala como una pregunta general sobre el contrato.");
    for (const lang of ["en", "es"]) {
      const say = (key, vars) => translate(lang, key, vars);
      expect(questionWithheldNotice(say, { reason: "name" })).toBe(say("guide.errorQuestionWithheldName"));
      expect(questionWithheldNotice(say, { reasons: ["number"] })).toBe(say("guide.errorQuestionWithheldNumber"));
      expect(questionWithheldNotice(say, { reasons: ["wording", "Dana"] })).toBe(say("guide.errorQuestionWithheld"));
      for (const kind of ["private", "contact", "number", "name"]) expect(say(`guide.errorQuestionWithheldDetail.${kind}`)).not.toMatch(/^guide\./u);
    }
  });

  it("offers an example in the private-detail copy that Compass itself sends", () => {
    expect(en["guide.errorQuestionWithheldPrivate"]).toContain("\"What does the contract say about sick leave?\"");
    expect(compassRetrievalQuery("What does the contract say about sick leave?")).toBe("What does the contract say about sick leave?");
    expect(es["guide.errorQuestionWithheldPrivate"]).toContain("«¿Qué dice el contrato sobre la licencia por enfermedad?»");
  });
});
