// @vitest-environment node
// BUG-UNIONGROUND-COMPASS-MIXES-SPANISH-AND-MISSES-UNION-FACTS-20261224
// (#16169). On December 24, 2026 the demo answered an English question in
// English and closed it with "Pide a tu Delegado/a que te ayude a
// verificarlo.", a sentence of its own prompt. A prompt now holds one language,
// and an answer that holds two is replaced before anyone sees it.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/guide.js";
import { answerKeepsLanguage, questionLanguage } from "../api/_lib/compassLanguage.js";
import { COMPASS_DOCUMENT_RULE_VERSION } from "../api/_lib/compassDocumentClassification.js";
import { buildGuideMessages, buildStaffDataMessages } from "../api/_lib/compassPrompts.js";
import { requestGuideReply } from "../src/lib/guideApi.js";
import { compassAssistantCatalogue } from "../src/lib/i18n/compassAssistant.js";
import { t } from "../src/lib/i18n.js";
import "../src/lib/i18n/allLanguages.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));

const { en, es } = compassAssistantCatalogue;
const QUESTIONS = { en: "What can we ask for in a first contract?", es: "¿Qué podemos pedir en un primer contrato?" };
const source = { source_id: "kb:overtime", kind: "faq", title: "Article 9", ref: "Contract · Article 9", snippet: "Approved chapter language." };

describe("the language of a question", () => {
  it.each([
    ["How many members are there in Harrow 412", "en"], ["What's in our contract?", "en"], ["Do I get a lunch break?", "en"], ["WHAT ARE MY RIGHTS", "en"],
    ["¿Cuántos miembros hay en Harrow 412?", "es"], ["cuantos miembros tiene harrow 412", "es"], ["Que dice el convenio de vacaciones", "es"], ["QUIERO SABER MIS DERECHOS", "es"],
    ["Weingarten?", null], ["Harrow 412", null], ["", null],
  ])("%s is %s", (question, language) => { expect(questionLanguage(question)).toBe(language); });

  it("is right for every question Compass itself suggests", () => {
    for (const [language, catalogue] of [["en", en], ["es", es]]) {
      const suggested = Object.entries(catalogue).filter(([key]) => /^compass\.(?:suggested|nudge\.prompt)\./u.test(key));
      expect(suggested.length).toBeGreaterThan(15);
      for (const [, question] of suggested) expect(questionLanguage(question), question).toBe(language);
    }
  });
});

describe("an answer in one language", () => {
  it.each([
    ["the reported answer", "I don't have a verified answer about that yet. Pide a tu Delegado/a que te ayude a verificarlo.", "en"],
    ["a Spanish sentence between quotation marks", 'You can ask them: "Pide a tu Delegado/a que te ayude a verificarlo."', "en"],
    ["a short Spanish referral, whose longer words are all capitalized", "I don't have a verified answer about that yet. Pide a tu Delegado/a.", "en"],
    ["a short English referral in brackets", "Las horas extra se pagan (ask your Steward).", "es"],
    ["a Spanish referral without \"tu\"", "Overtime is paid after 40 hours. Habla con un Delegado/a.", "en"],
    ["a Spanish referral by another verb", "Overtime is paid after 40 hours. Contacta a tu Delegado/a.", "en"],
    ["an English referral by another verb", "Las horas extra se pagan a tiempo y medio según el Artículo 9. Contact your Steward.", "es"],
    ["a Spanish quotation in an English answer, after a question that says neither", 'You can ask for it in writing: "Puedes pedirlo por escrito a tu supervisor".', null],
    ["an English close to a Spanish answer", "El Artículo 9 dice que las horas extra se pagan. Ask your Steward to check it with you.", "es"],
    ["the wrong language throughout", "Overtime is paid after 40 hours under your contract.", "es"],
    ["the wrong language throughout, in Spanish", "Las horas extra se pagan después de 40 horas según el contrato.", "en"],
    ["two languages after a question that says neither", "You can ask for it in writing. Puedes pedirlo por escrito a tu supervisor.", null],
  ])("is not %s", (_label, answer, language) => { expect(answerKeepsLanguage(answer, language)).toBe(false); });

  it.each([
    ["Overtime is paid after 40 hours under Article 9.", "en"],
    ["Las horas extra se pagan después de 40 horas, según el Artículo 9.", "es"],
    ["El Artículo 9 dice: \"Overtime is paid after the first 40 hours of the week\".", "es"],
    ["Según Article 9 — Overtime and Hours of Work, las horas extra se pagan a tiempo y medio.", "es"],
    ["La lista de horas extra (the list of overtime hours) se publica cada semana.", "es"],
    ["Ask the office in Las Cruces or La Jolla for the form.", "en"],
    ["Article 9.", "es"], ["Puedes pedirlo por escrito.", null],
    ['El Artículo 9 dice que puedes pedirlo por escrito: "Requests for remote work must be made in writing to the supervisor".', null],
  ])("is %s", (answer, language) => { expect(answerKeepsLanguage(answer, language)).toBe(true); });

  // #16178: a correct Spanish answer that cites an English title.
  it.each([
    "Las horas extra se pagan a tiempo y medio según el Artículo 9 (Hours of Work and Mandatory Overtime).",
    "Puedes pedir que tu Delegado/a te acompañe. Reunión disciplinaria sorpresa (Organizing rights · Weingarten).",
    "Según Organizing rights: tienes derecho a pedir un Delegado/a.",
    "Consulta la respuesta (How do I file a grievance?) para ver los pasos.",
  ])("may cite a source as it is written: %s", (answer) => {
    const names = ["Hours of Work and Mandatory Overtime", "Reunión disciplinaria sorpresa", "Organizing rights · Weingarten", "How do I file a grievance?", null];
    expect(answerKeepsLanguage(answer, "es", names)).toBe(true);
  });
  it("needs no list for a title, and never takes a sentence for one", () => {
    expect(answerKeepsLanguage("Las horas extra se pagan según el Artículo 9 (Hours of Work and Mandatory Overtime).", "es")).toBe(true);
    expect(answerKeepsLanguage("Overtime is paid under the article (Las Horas Extra y los Turnos de Noche).", "en")).toBe(true);
    for (const names of [[], ["Organizing rights · Weingarten", "Article 9"]]) {
      expect(answerKeepsLanguage("I don't have a verified answer about that yet. Pide a tu Delegado/a que te ayude a verificarlo.", "en", names)).toBe(false);
      expect(answerKeepsLanguage("Las horas extra se pagan (ask your Steward to check it with you).", "es", names)).toBe(false);
    }
  });

  it("is every fixed reply", () => {
    for (const [language, catalogue] of [["en", en], ["es", es]]) {
      for (const [key, text] of Object.entries(catalogue)) if (key.startsWith("compass.noSource.")) expect(answerKeepsLanguage(text, language), key).toBe(true);
    }
  });
});

describe("the prompt of a question", () => {
  const readers = [["member", { stewardAvailable: true }], ["member", {}], ["steward", {}], ["coordinator", {}], ["advisor", {}], ["admin", {}], ["vp", {}]];
  it.each(readers)("holds no Spanish wording for an English question (%s, %o)", (role, contact) => {
    const prompt = buildGuideMessages(QUESTIONS.en, {}, [], [source], role, contact)[0].content;
    expect(prompt).not.toMatch(/[ñáéíóú¿¡]|Delegad|Conoce|\(in Spanish/u);
    expect(prompt).toContain("Answer only in English");
  });
  it.each(readers)("gives a Spanish question only Spanish sentences to say (%s, %o)", (role, contact) => {
    const prompt = buildGuideMessages(QUESTIONS.es, {}, [], [source], role, contact)[0].content;
    expect(prompt).toContain("Answer only in Spanish");
    for (const english of ["I don't have a verified answer about that yet.", "Ask your Steward to check it with you.", "Here's what"]) expect(prompt).not.toContain(english);
  });
  it("follows the message when its words do not say the language", () => {
    const prompt = buildGuideMessages("Seniority?", {}, [], [source])[0].content;
    expect(prompt).toContain("Answer in the language of the person's latest message, English or Spanish, and in that one language throughout.");
    expect(prompt).not.toMatch(/Answer only in|Delegad|Conoce/u);
    expect(questionLanguage("Antigüedad")).toBe("es");
  });
  it("is in one language for staff figures too", () => {
    const facts = { topics: ["caseload"], figures: { caseload: { openCases: null } } };
    expect(buildStaffDataMessages("How many open cases?", facts, "en")[0].content).not.toMatch(/Spanish|Oculto/u);
    expect(buildStaffDataMessages("How many open cases?", facts, "es")[0].content).toContain("Answer only in Spanish");
    const either = buildStaffDataMessages("Caseload?", facts, null)[0].content;
    expect(either).toContain("Answer in the language of the person's latest message");
    expect(either).not.toMatch(/Answer only in|Oculto/u);
  });
});

// The whole route: the model's answer, what the server sends and what the
// website shows a reader of either language.
describe("Compass never shows two languages", () => {
  const DIGEST = `sha256:${"b".repeat(64)}`;
  const MODEL = "gpt-fixture-1";
  let modelAnswer, sources, notes, calls;
  const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers });

  beforeEach(() => {
    modelAnswer = ""; sources = [source]; notes = []; calls = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [name, value] of Object.entries({
      VITE_SUPABASE_URL: "https://project.supabase.co", UNIONGROUND_SUPABASE_PROJECT_REF: "project", VITE_SUPABASE_PUBLISHABLE_KEY: "publishable", SUPABASE_SERVICE_ROLE_KEY: "service",
      MESH_AI_API_KEY: "mesh", MESH_AI_ACCESS_CLIENT_ID: "id", MESH_AI_ACCESS_CLIENT_SECRET: "secret",
      SAMPLE_SUPABASE_URL: "", VITE_SAMPLE_SUPABASE_URL: "", COMPASS_LIBRARY_ACCOUNT_ID: "",
    })) vi.stubEnv(name, value);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function server(question) {
    vi.stubGlobal("fetch", vi.fn(async (url, options) => {
      const name = String(url).split("/").pop();
      calls.push({ name, body: options?.body ? JSON.parse(options.body) : null });
      if (String(url).includes("api.openai.com")) {
        return reply({ model: MODEL, choices: [{ index: 0, message: { role: "assistant", content: modelAnswer }, finish_reason: "stop" }] },
          { "x-ug-mesh-host": "guide-host-1", "x-ug-mesh-model-digest": DIGEST, "x-ug-mesh-request-id": "r-1" });
      }
      if (name === "get_compass_ai_context") return reply({ organization_id: null, data: JSON.parse(options.body).p_kind === "portal" ? {} : sources });
      return reply({
        user: { id: "member-1" }, resolve_compass_ai_provider: { gateway: "ai_connector_gpt", model: MODEL, api_key: "test-key-test-key-test" },
        reserve_compass_ai_request: { id: "00000000-0000-4000-8000-000000000001", cause: null, role: "member", limit: 20 },
        authorize_compass_ai_dispatch: { authorized: true, cause: null, organization_id: null, evidence_ref: `${DIGEST} https://answers.example.org` },
        member_has_role: false, get_member_chapter_stewards: [{ id: "steward-1" }], get_member_steward_message_available: true,
      }[name] ?? true);
    }));
    const response = { headers: {}, setHeader() {}, status(code) { this.statusCode = code; return this; }, end(body) { this.body = body; } };
    await handler({ method: "POST", headers: { authorization: "Bearer member" }, body: { question } }, response);
    return { status: response.statusCode, payload: JSON.parse(response.body) };
  }
  async function shown(question, lang) {
    const { status, payload } = await server(question);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...payload, ...(notes.length ? { scope_notices: notes } : {}) }), { status })));
    return requestGuideReply({ access_token: "member" }, question, { lang });
  }

  it.each(["en", "es"])("puts the fixed reply of the question's language in place of a mixed answer (%s)", async (language) => {
    modelAnswer = "I don't have a verified answer about that yet. Pide a tu Delegado/a que te ayude a verificarlo.\nUsed: S1";
    const { status, payload } = await server(QUESTIONS[language]);
    expect(status).toBe(200);
    expect(payload).toMatchObject({ answer: compassAssistantCatalogue[language]["compass.noSource.steward"], answer_language: language, sources: [] });
    expect(calls.find((call) => call.name === "record_compass_ai_request_outcome").body.p_outcome).toBe("no_source");
    expect(calls.map((call) => call.name)).not.toContain("release_member_ai_request");
  });

  // BUG-UNIONGROUND-COMPASS-RECITES-ITS-INSTRUCTIONS-20261231
  it("puts the fixed reply in place of an answer that copies its instructions, and trains on nothing", async () => {
    modelAnswer = "I am Compass. You do not work for, speak for or represent any union or employer, so never call yourself or the portal the union's, the organization's or the employer's.\nUsed: S1";
    const { status, payload } = await server(QUESTIONS.en);
    expect(status).toBe(200);
    expect(payload).toMatchObject({ answer: compassAssistantCatalogue.en["compass.noSource.steward"], answer_language: "en", sources: [] });
    expect(calls.find((call) => call.name === "record_compass_ai_request_outcome").body.p_outcome).toBe("no_source");
    expect(calls.filter((call) => /training/u.test(call.name))).toEqual([]);
    expect(console.error).toHaveBeenCalledWith("[guide] answer replaced", { cause: "instructions" });
  });

  it("keeps a Spanish answer and its source when it cites the source's English title in brackets", async () => {
    sources = [{ ...source, title: "Hours of work and the overtime list", ref: "Know your contract · Article 9" }];
    modelAnswer = "Las horas extra se pagan a tiempo y medio (Hours of work and the overtime list, Know your contract · Article 9).\nUsed: S1";
    const { payload } = await server(QUESTIONS.es);
    expect(payload).toMatchObject({ answer: expect.stringMatching(/^Las horas extra/u), answer_language: "es", sources: [{ id: "kb:overtime" }] });
    expect(calls.find((call) => call.name === "record_compass_ai_request_outcome").body.p_outcome).toBe("answered");
  });

  it("shows an answer in the question's language as it came", async () => {
    modelAnswer = "Las horas extra se pagan después de 40 horas, según el Artículo 9.\nUsed: S1";
    expect((await server(QUESTIONS.es)).payload).toMatchObject({ answer: "Las horas extra se pagan después de 40 horas, según el Artículo 9.", answer_language: "es", sources: [{ id: "kb:overtime" }] });
  });

  it.each([["en", "es"], ["es", "en"]])("keeps a %s question's reply and its notes in that language for a reader in %s", async (asked, reader) => {
    sources = [];
    notes = ["library_unavailable"];
    expect((await shown(QUESTIONS[asked], reader)).answer)
      .toBe(`${compassAssistantCatalogue[asked]["compass.noSource.steward"]}\n${t(asked, "compass.scope.library_unavailable")}`);
  });

  it.each(["en", "es"])("leaves a question that names no language to a reader in %s", async (reader) => {
    sources = [];
    expect(questionLanguage("Seniority?")).toBeNull();
    expect((await server("Seniority?")).payload).toEqual({ answer: en["compass.noSource.steward"], sources: [], meta: { model: "grounding-gate", usage: null } });
    expect((await shown("Seniority?", reader)).answer).toBe(compassAssistantCatalogue[reader]["compass.noSource.steward"]);
  });
});
