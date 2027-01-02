import { describe, expect, it } from "vitest";
import { buildCompassGatewayRequest } from "../api/_lib/compassAiGovernance.js";
import { buildGuideMessages, compassRetrievalQuery, minimizeCompassQuestion } from "../api/_lib/compassPrompts.js";

const MESH_ACCESS = {
  surface: "saas",
  endpoint: "https://answers.example.org/v1/chat/completions",
  credentials: { apiKey: "test-mesh-bearer", accessClientId: "test-access-id", accessClientSecret: "test-access-secret" },
  provider: { gateway: "union-ground-mesh", model: "union-ground/compass-mesh:v1", connector: null },
};
const SOURCE = { kind: "contract", source_id: "kb:article-14", title: "Article 14 — Grievance Procedure", ref: "Contract · Article 14", snippet: "Record what happened, preserve evidence, and reach a steward without escalating risk." };
const serializedBody = (question) => buildCompassGatewayRequest(buildGuideMessages(question, { activePlanKinds: [] }, [], [SOURCE]), MESH_ACCESS).options.body;

const refusal = (question) => {
  try {
    minimizeCompassQuestion(question);
    return null;
  } catch (error) {
    return error.reasons ?? [];
  }
};

// Option B: what its wider words, "a union contract" and state names let
// through, inside the existing sentence patterns.
const GENERAL = [
  "What is the just cause standard in a union contract?",
  "What does a union contract say about just cause?",
  "What does the contract say about grievance time limits?",
  "What are the grievance time limits?",
  "What is the just cause standard in the contract?",
  "What does Massachusetts law say about overtime?",
  "What does New York labor law say about overtime?",
  "¿Qué dice la ley de Massachusetts sobre las horas extra?",
];

// Option B keeps the narrow patterns: stand-alone general definitions are
// still refused (the owner's page: "What are Weingarten rights? Still refused").
const STAND_ALONE = [
  "What are Weingarten rights?",
  "What does just cause mean?",
  "What does just cause mean under the contract?",
  "What is meant by just cause?",
  "What is the just cause standard?",
  "What is just cause.",
  "¿Qué significa causa justa?",
  "¿Qué es causa justa?",
  "What is sick leave?",
  "What does progressive discipline mean?",
];

// A state name is read as a place only inside a whole "What does <State> law
// say about ...?" question (or its Spanish form); anywhere else a state name
// that is also a given name is still a name.
const STATE_AS_NAME = [
  "What does Georgia say about overtime?",
  "What did Virginia say about my overtime?",
  "¿Qué dijo Georgia sobre mi pago?",
];

// #14086: Main refuses each of these, and so must
// option B, at the guard, before retrieval and before the request body.
// (1) Spanish "el de" / "la de" ("the one ...") beside a status term, in any
// contract wording; "un contrato" is not opened (B names "a union contract").
// (2) A state name kept as a name outside a whole law question.
const B_PRIVACY = [
  "¿Qué dice un contrato sobre la disciplina del de licencia por enfermedad?",
  "¿Qué dice un contrato sobre la disciplina de la de licencia por enfermedad?",
  "¿Qué dice un contrato sobre la disciplina del de licencia por maternidad?",
  "¿Qué dice un contrato sobre la disciplina del de licencia por enfermedad 30 días?",
  "¿Qué dice el contrato sobre la disciplina del de licencia por enfermedad?",
  "¿Qué dice el contrato sobre la disciplina de la de licencia por enfermedad?",
  "¿Qué dice un contrato sobre la causa justa?",
  "I am Georgia law.",
  "Georgia law is my employer.",
  "My name is Georgia law.",
  "My name is Virginia law.",
  "Georgia law fired me.",
  "Is Virginia law my supervisor?",
  "Ask Carolina law about my overtime.",
  // #14086: a person named like a state later in a law
  // question; only the jurisdiction is read as a place.
  "What does Massachusetts law say about my employer Georgia?",
  "What does Massachusetts law say about my steward Virginia?",
  "What does Georgia law say about my employer Georgia?",
  "What does New York labor law say about my supervisor Carolina?",
  "What does Texas law say about overtime for Virginia?",
  "¿Qué dice la ley de Massachusetts sobre mi delegado Georgia?",
  "¿Qué dice la ley de Texas sobre las horas extra de Virginia?",
];

// The topic tied to a person, a name, a number or another private word: still
// withheld whole, with the reason the member is told.
const WITHHELD = [
  ["What does just cause mean when management wants to discipline me?", "private"],
  ["What does just cause mean for my suspension?", "private"],
  ["What does discipline mean when I was written up?", "private"],
  ["What does discipline mean for me?", "private"],
  ["What is my discipline?", "private"],
  ["What is the discipline she got?", "private"],
  ["What is the just cause standard in a union contract for my case?", "private"],
  ["What is the just cause standard for someone on leave?", "private"],
  ["What is the just cause for firing?", "private"],
  ["What is the discipline for undocumented workers?", "private"],
  ["What does mental health leave mean?", "private"],
  ["What is sick leave for my surgery?", "private"],
  ["¿Qué es la disciplina de mi hermano?", "private"],
  ["What is the discipline Maria got?", "name"],
];

describe("Compass sends general definitions (ledger 1618)", () => {
  it.each(GENERAL)("sends %s unchanged", (question) => {
    expect(refusal(question)).toBeNull();
    expect(minimizeCompassQuestion(question)).toBe(question);
    expect(compassRetrievalQuery(question)).toBe(question);
  });

  it.each(STAND_ALONE)("still refuses the stand-alone definition %s, before the request body", (question) => {
    expect(refusal(question)).toContain("private");
    expect(() => serializedBody(question)).toThrow("Compass minimization failed");
  });

  it.each(STATE_AS_NAME)("still reads a state name outside \"<state> law\" as a name in %s", (question) => {
    expect(refusal(question)).toContain("name");
  });

  it.each(B_PRIVACY)("refuses %s, as Main does, at the guard, retrieval and the request body", (question) => {
    expect(refusal(question)).not.toBeNull();
    expect(() => compassRetrievalQuery(question)).toThrow("Compass minimization failed");
    expect(() => serializedBody(question)).toThrow("Compass minimization failed");
  });

  it("sends a state-law question and withholds an identity sentence sent with it", () => {
    const sent = JSON.parse(serializedBody("What does Georgia law say about overtime? I am Georgia.")).messages.at(-1).content;
    expect(sent).toMatch(/^What does Georgia law say about overtime\? /u);
    expect(sent).not.toMatch(/I am Georgia/u);
  });

  it.each(WITHHELD)("still withholds %s (%s)", (question, reason) => {
    expect(refusal(question)).toContain(reason);
  });

  it("keeps a general question and withholds a personal sentence sent with it", () => {
    const sent = minimizeCompassQuestion("What is the just cause standard in a union contract? My supervisor suspended me last week.");
    expect(sent).toMatch(/^What is the just cause standard in a union contract\?/u);
    expect(sent).not.toMatch(/suspend|supervisor|week/iu);
  });
});

// #14048, privacy: inside a question frame the
// topic phrase ("sick leave", "discipline", "licencia por enfermedad") was
// erased before the private check, and with it whatever showed that a person
// was on leave or under discipline, a duration included. The rule is now
// structural: a person or role noun together with a leave, health or
// discipline term, whatever word joins them, or a duration beside a leave
// term, withholds the sentence before any erasure. The table crosses the
// joining words with the role nouns in both languages, with and without a
// duration, and checks the guard, retrieval and the serialized request body.
const EN_JOINERS = ["on", "under", "out on", "during", "while on", "with", "after", "back from"];
const EN_ROLES = ["employee", "steward", "member", "worker", "delegate", "supervisor", "coworker"];
const ES_JOINERS = ["de", "en", "con", "bajo", "durante", "mientras está en", "tras"];
const ES_ROLES = ["empleado", "delegado", "trabajador", "miembro", "compañera", "supervisor", "afiliada"];
const PERSONAL_STATUS = [
  ...EN_ROLES.flatMap((role) => EN_JOINERS.flatMap((joiner) => ["", "30 days of "].flatMap((duration) => [
    `What is the discipline for the ${role} ${joiner} ${duration}sick leave?`,
    `What does just cause mean for a ${role} ${joiner} ${duration}medical leave?`,
  ]))),
  ...ES_ROLES.flatMap((role) => ES_JOINERS.flatMap((joiner) => ["", " 30 días"].flatMap((duration) => [
    `¿Qué es la disciplina del ${role} ${joiner} licencia por enfermedad${duration}?`,
    `¿Qué significa causa justa para el ${role} ${joiner} licencia por enfermedad${duration}?`,
  ]))),
  // The reads' own examples, and the same gap in the #12562 frame.
  "What is the discipline for the employee on 30 days sick leave?",
  "What is the discipline for the employee under 30 days sick leave?",
  "¿Qué es la disciplina del delegado en licencia por enfermedad 30 días?",
  "¿Qué es la disciplina del delegado de licencia por enfermedad 30 días?",
  "What does the contract say about discipline for the employee on sick leave?",
  "¿Qué dice el contrato sobre la disciplina del delegado en licencia por enfermedad?",
  // A duration beside a leave term, with no role noun.
  "What does sick leave mean after 30 days?",
  "¿Qué significa licencia por enfermedad después de 30 días?",
  // Words on no role list. The rule is a closed list of
  // allowed words, so any noun at all refuses a status question, including
  // unknown and made-up ones.
  ...["assignee", "recipient", "janitor", "family", "blorf", "zorblat"].flatMap((noun) => [
    `What is the discipline for the ${noun} under sick leave?`,
    `What does just cause mean for a ${noun} on 12 weeks of medical leave?`,
  ]),
  ...["personal", "destinatario", "beneficiario", "conserje", "zorblat"].flatMap((noun) => [
    `¿Qué es la disciplina del ${noun} de licencia por enfermedad?`,
    `¿Qué significa causa justa para el ${noun} en licencia por enfermedad 30 días?`,
  ]),
  "What is the discipline for the employee?",
  // Spanish "el de" / "la de" (the one on leave) names a
  // person with no noun at all.
  "¿Qué es la disciplina del de licencia por enfermedad?",
  "¿Qué es la disciplina para la de licencia por enfermedad?",
  "¿Qué significa causa justa para el de licencia?",
  "¿Qué es la disciplina del de licencia de maternidad?",
  "What does just cause mean for the one on sick leave?",
  "What is the just cause standard for the one under 30 days of leave?",
];

describe("a leave status inside a question frame is withheld whole (privacy read of #14048)", () => {
  it("crosses every joining word with every role noun in English and Spanish, with and without a duration", () => {
    expect(PERSONAL_STATUS).toHaveLength(EN_ROLES.length * EN_JOINERS.length * 4 + ES_ROLES.length * ES_JOINERS.length * 4 + 8 + 12 + 10 + 1 + 6);
  });

  it.each(PERSONAL_STATUS)("refuses %s at the guard, before retrieval and before the request body", (question) => {
    expect(refusal(question)).toContain("private");
    expect(() => compassRetrievalQuery(question)).toThrow("Compass minimization failed");
    expect(() => serializedBody(question)).toThrow("Compass minimization failed");
  });

  it.each([
    ["What is the just cause standard in a union contract? The employee on 30 days sick leave was written up.", /employee|30|sick|written/iu],
    ["¿Qué dice el contrato sobre la causa justa? El delegado en licencia por enfermedad 30 días fue sancionado.", /delegado|30|licencia|sancionado/iu],
  ])("sends only the general sentence of %s in the serialized body", (question, privateWords) => {
    const body = JSON.parse(serializedBody(question));
    const sent = body.messages.at(-1).content;
    expect(sent).toMatch(/^(?:What is the just cause standard in a union contract\?|¿Qué dice el contrato sobre la causa justa\?) /u);
    expect(sent).not.toMatch(privateWords);
    expect(JSON.stringify(body)).not.toMatch(/30 days|30 días/u);
  });

  it.each([
    "What are the rules on sick leave?",
    "What does the contract say on sick leave?",
    "What is the policy on parental leave?",
    "¿Qué dice el contrato sobre la licencia por enfermedad?",
    // The frame's own subject is not a role noun about someone.
    "How many sick days do employees get under the contract?",
    "What does the contract say about health insurance?",
    "What does the contract say about family leave?",
    "What does the contract say about personal leave?",
    "What is mandatory leave?",
    "¿Qué dice el contrato sobre la licencia por fallecimiento?",
    "¿Tiene el contrato una regla de causa justa para la disciplina?",
  ])("still sends the general leave question %s unchanged in the serialized body", (question) => {
    expect(JSON.parse(serializedBody(question)).messages.at(-1)).toEqual({ role: "user", content: question });
  });
});

