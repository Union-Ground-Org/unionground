// @vitest-environment node
// UX-UG-COMPASS-STEWARD-ANSWER-SAYS-CONTACT-YOUR-STEWARD-20261107 (#7434).
//
// On the SAMPLE demo the steward persona asked "How long do I have to file a
// grievance?" and the answer closed "You should contact your steward". The
// question prompt framed every reader as a member. A staff reader now gets the
// next step for that role; a member, or any role the server did not read,
// keeps the member prompt exactly.
import { describe, expect, it } from "vitest";
import { buildCompassGatewayRequest } from "../api/_lib/compassAiGovernance.js";
import { buildGuideMessages, compassNoSourceAnswer, compassReaderRole } from "../api/_lib/compassPrompts.js";
import { COMPASS_NO_SOURCE_KEYS, compassAssistantCatalogue } from "../src/lib/i18n/compassAssistant.js";

const MESH_ACCESS = {
  surface: "saas",
  endpoint: "https://mesh.example.invalid/v1/chat/completions",
  credentials: { apiKey: "test-mesh-bearer", accessClientId: "test-access-id", accessClientSecret: "test-access-secret" },
  provider: { gateway: "union-ground-mesh", model: "union-ground/compass-mesh:v1", connector: null },
};
const outbound = (messages) => JSON.parse(buildCompassGatewayRequest(messages, MESH_ACCESS).options.body);
const source = { kind: "contract", source_id: "kb:article-14", title: "Article 14 — Grievance Procedure", ref: "Contract · Article 14", snippet: "Record what happened, preserve evidence, and reach a steward without escalating risk." };
const QUESTION = "How long do I have to file a grievance?";
const LISTED = { stewardAvailable: true };
const system = (role, question = QUESTION, contact = LISTED) => outbound(buildGuideMessages(question, { activePlanKinds: [] }, [], [source], role, contact)).messages[0].content;

// This edition's worker referrals name a campaign committee member.
const MEMBER_REFERRALS = [
  "beyond a brief committee member referral.",
  "name the person who can help before any portal page: tell them to ask a campaign committee member to check it with them (\"Ask a campaign committee member to check it with you.\").",
  "an optional brief committee member referral.",
  "recommend contacting a campaign committee member for urgent, disciplinary, safety, deadline, or fact-specific issues.",
];
const STAFF = [
  ["steward", "committee member", "open or update the worker's issue on the Committee desk, or bring it to a campaign lead", "Escritorio del comité"],
  ["coordinator", "campaign lead", "assign or review the issue in the Issue queue", "Cola de asuntos"],
  ["advisor", "advisor", "review the issue on the Advisor desk or raise it with a campaign lead", "Escritorio de asesoría"],
  ["admin", "administrator", "raise it with a campaign lead or check the organization's settings in Administration", "Administración"],
  ["vp", "campaign chair", "review it on the Campaign chair overview or raise it with a campaign lead", "Resumen de la presidencia"],
];

describe("Compass question answers follow the reader's role", () => {

  it.each(STAFF)("tells a %s reader the next step for that role, never to contact a steward", (role, label, nextStep, spanishPage) => {
    const prompt = system(role);
    const article = /^[aeiou]/u.test(label) ? "an" : "a";
    expect(compassReaderRole(role)).toBe(role);
    expect(prompt).toContain(`The reader is ${article} ${label} in this organization, the person workers contact for help`);
    expect(prompt).toContain("Never tell them to contact a committee member, in any language.");
    expect(prompt).toContain(`When a next step helps, give this one: ${nextStep}.`);
    // #16169: the Spanish name goes with a Spanish question only.
    expect(prompt).not.toContain(spanishPage);
    expect(system(role, "¿Cuántos días tengo para presentar una queja?")).toContain(spanishPage);
    expect(prompt).toContain(`beyond one brief next step for ${article} ${label}.`);
    expect(prompt).toContain(`an optional brief next step for ${article} ${label}.`);
    expect(prompt).toContain(`give the next step for ${article} ${label}.`);
    for (const referral of MEMBER_REFERRALS) expect(prompt).not.toContain(referral);
  });

  it("frames a Spanish question the same way, since the model answers in the question's language", () => {
    const question = "¿Cuántos días tengo para presentar una queja?";
    expect(system("steward", question)).toContain("Never tell them to contact a committee member, in any language.");
    expect(system("member", question)).toContain("recommend contacting a campaign committee member");
  });

  it("changes only the referral lines and adds no personal data", () => {
    const member = system("member").split("\n");
    const steward = system("steward").split("\n");
    const added = steward.filter((line) => !member.includes(line));
    const removed = member.filter((line) => !steward.includes(line));
    // The fifth is the option line: a member's own option, or the member's a staff reader advises.
    expect(removed).toHaveLength(5);
    expect(added).toHaveLength(6);
    // The only new fact is the role label; no name, id, organization or case.
    for (const line of added) expect(line).not.toMatch(/[0-9]|@|Tamarack|Dylan|Kowalski/u);
    // The question itself and the grounding are unchanged.
    const messages = outbound(buildGuideMessages(QUESTION, { activePlanKinds: [] }, [], [source], "steward")).messages;
    expect(messages.at(-1)).toEqual({ role: "user", content: QUESTION });
    expect(messages[0].content).toContain(source.snippet);
  });

  it("gives no-source guidance without a Steward when none is confirmed", () => {
    const member = "I don't have a verified source for that question, so I won't guess. Check Organizing rights, the current agreement or your organization's published guidance.";
    for (const role of [undefined, "member", "owner", "Steward"]) expect(compassNoSourceAnswer(role)).toBe(member);
    for (const [role] of STAFF) {
      expect(compassNoSourceAnswer(role)).toBe("I don't have a verified source for that question, so I won't guess. Check the current agreement or the organization's approved guidance before advising a worker.");
      expect(compassNoSourceAnswer(role)).not.toMatch(/steward/iu);
      // A staff reader is never sent to a Steward, whatever the contact read says.
      expect(compassNoSourceAnswer(role, LISTED)).toBe(compassNoSourceAnswer(role));
      expect(system(role)).toBe(system(role, QUESTION, {}));
    }
  });
});

// #14158.
const LANGUAGES = [
  ["English", "How long do I have to file a grievance?"],
  ["Spanish", "¿Cuántos días tengo para presentar una queja?"],
];
describe("a supported Guide answer leads with the worker's option (9aA)", () => {
  const READERS = [["a member with a Steward", "member", LISTED], ["a member without one", "member", {}], ["a steward", "steward", {}]];
  const optionLine = (role, question, contact) => system(role, question, contact).split("\n").find((line) => line.startsWith("When a source answers the question, "));

  describe.each(LANGUAGES)("for a question in %s", (_language, question) => {
    it.each(READERS)("puts the option, then the rule, then its source, for %s", (_label, role, contact) => {
      const line = optionLine(role, question, contact);
      const order = ["lead with the member's option", "Then give the verified rule", "and name its source"].map((part) => line.indexOf(part));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(system(role, question, contact)).not.toContain("start with its title and its rule");
      expect(system(role, question, contact)).toContain("The answer must contain only the member's option, the source summary,");
    });
  });

  it("never lets the option become an invented right, a verdict or a reordered procedure", () => {
    const line = optionLine("member");
    expect(line).toContain("Take the option only from the source, with its conditions, and do not say that it applies to anyone's situation.");
    expect(line).toContain("When the source gives no option, start with the rule and its source.");
    expect(line).toContain("When you must say that you cannot determine whether a rule applies, say that first.");
    expect(line).toContain("A procedure keeps its stages in order.");
  });
});

describe("an answer Compass cannot verify names who can help (9bA)", () => {
  const uncovered = (question, contact) => system("member", question, contact).split("\n").find((line) => line.startsWith("If no source answers the question, "));

  it.each(LANGUAGES)("names the committee member first when one is confirmed, for a question in %s", (_language, question) => {
    const line = uncovered(question, LISTED);
    expect(line).toContain("say so first, in one plain sentence (for example, that no organizing source covers it), then name the person who can help before any portal page");
    expect(line).toContain("ask a campaign committee member to check it with them");
    const [own, other] = _language === "English" ? ["Ask a campaign committee member to check it with you.", "miembro del comité"] : ["Pide a alguien del comité de la campaña", "Ask a campaign"];
    expect(line).toContain(own);
    expect(line).not.toContain(other);
    expect(line).toContain("Never suggest that a missing answer means the person has no right.");
    expect(line).not.toContain("Organizing rights");
  });

  it.each(LANGUAGES)("names a relevant page and no Steward when no contact is confirmed, for a question in %s", (_language, question) => {
    // Only a confirmed yes names a Steward; anything else reads as no contact.
    for (const contact of [undefined, {}, { stewardAvailable: false }, { stewardAvailable: null }, { stewardAvailable: "true" }]) {
      const prompt = system("member", question, contact ?? {});
      const line = uncovered(question, contact ?? {});
      const [rights, clauses, support] = _language === "English"
        ? ["Organizing rights", "Contract clauses", "Worker support"] : ["Derechos de organización", "Cláusulas del contrato", "Apoyo a trabajadores"];
      expect(line).toContain(`then name the one portal page most relevant to the question, such as ${rights}`);
      expect(line).not.toMatch(/steward|delegad/iu);
      expect(prompt).toContain("Do not send them to a committee member");
      expect(prompt).toContain(`name the ${support} page and suggest asking their organization for help.`);
      for (const referral of MEMBER_REFERRALS) expect(prompt).not.toContain(referral);
    }
  });

  it("gives the fixed reply the same two endings, in English and Spanish", () => {
    const { en, es } = compassAssistantCatalogue;
    expect(compassNoSourceAnswer("member", LISTED)).toBe(en[COMPASS_NO_SOURCE_KEYS.steward]);
    expect(en[COMPASS_NO_SOURCE_KEYS.steward]).toBe("I don't have a verified source for that question, so I won't guess. Ask your committee member to check it with you.");
    expect(es[COMPASS_NO_SOURCE_KEYS.steward]).toBe("No tengo una fuente verificada para esa pregunta, así que no voy a adivinar. Pide a tu miembro del comité que te ayude a verificarlo.");
    expect(compassNoSourceAnswer("member", { ...LISTED, language: "es" })).toBe(es[COMPASS_NO_SOURCE_KEYS.steward]);
    expect(compassNoSourceAnswer("steward", { language: "es" })).toBe(es[COMPASS_NO_SOURCE_KEYS.staff]);
    expect(compassNoSourceAnswer("member")).toBe(en[COMPASS_NO_SOURCE_KEYS.general]);
    for (const [catalogue, page] of [[en, "Organizing rights"], [es, "Derechos de organización"]]) {
      expect(catalogue["compass.page.rights"]).toBe(page);
      for (const key of [COMPASS_NO_SOURCE_KEYS.general, "compass.noSource.website"]) {
        expect(catalogue[key]).toContain(page);
        expect(catalogue[key]).not.toMatch(/steward|delegad/iu);
      }
    }
  });
});
