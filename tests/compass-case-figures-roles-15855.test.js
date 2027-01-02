// An earlier access fix
// An Advisor, Admin or President cannot open the cases that the
// staff figures count, so Compass gives them no case figure of any size and
// says so in the same words each time. The database below answers as the live
// function does today: it hands the planted case figures to every staff role
// that asks for a case topic. The browser client, the server handler and the
// prompt are the real ones; nothing leaves the process.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/guide.js";
import { presentNudges } from "../src/features/compass/actionOffers.js";
import { asksCaseFigures, rolesHaveCaseFigures } from "../src/features/compass/dataTopics.js";
import { DEFAULT_SUGGESTED_QUESTIONS, withoutCaseFigureQuestions } from "../src/features/compass/suggestedQuestions.js";
import { requestGuideReply } from "../src/lib/guideApi.js";
import { t } from "../src/lib/i18n.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://fixtureproject.supabase.co"));

const ORG = "51002300-0000-4000-8000-000000000001";
const MODEL = "gpt-fixture-1";
const DIGEST = `sha256:${"b".repeat(64)}`;
const CASE_TOPICS = ["caseload", "outcomes"];
const REFUSED = [["Advisor", "advisor"], ["Admin", "admin"], ["Campaign chair", "vp"]];
const KEPT = [["Steward", "steward"], ["Campaign lead", "coordinator"]];
const sentence = (lang) => t(lang, "compass.numbers.no_case_figures");

beforeEach(() => {
  for (const [key, value] of Object.entries({ VITE_SUPABASE_URL: "https://fixtureproject.supabase.co", UNIONGROUND_SUPABASE_PROJECT_REF: "fixtureproject", VITE_SUPABASE_PUBLISHABLE_KEY: "fixture-public", SUPABASE_SERVICE_ROLE_KEY: "fixture-service", MESH_AI_API_KEY: "fixture-mesh", MESH_AI_ACCESS_CLIENT_ID: "fixture-access", MESH_AI_ACCESS_CLIENT_SECRET: "fixture-secret", SAMPLE_SUPABASE_URL: "", VITE_SAMPLE_SUPABASE_URL: "" })) vi.stubEnv(key, value);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// planted: how many open cases sit at the invented step "Planted hearing".
function figures(planted) {
  return {
    caseload: {
      openByStep: [{ step: "Planted hearing", cases: planted }, { step: "Step 2", cases: planted }],
      overdue: [{ kind: "response", deadlines: planted, cases: planted, oldestDaysOverdue: planted }],
      dueSoon: [{ daysOut: 3, deadlines: planted, cases: planted }],
      medianDaysPerStep: [{ step: "Step 2", medianDays: planted, transitions: planted }],
    },
    outcomes: {
      openCases: planted, resolved: planted, resolutionRate: 50, inArbitration: planted, floor: 25,
      byStep: [{ step: "Step 2", count: planted }], byArticle: [{ articles: "Article 12", count: planted }],
      byOutcome: { upheld: planted, settled: planted, withdrawn: planted, denied: planted, other: planted },
    },
    membership: {
      privacyThreshold: 25,
      chapters: [{ id: "north", label: "Fictional North", memberCount: 140, memberCountSuppressed: false, stewardCount: 40, stewardCountSuppressed: false }],
      usageWindows: { dau: 30, wau: 50, mau: 90, suppressed: {} },
    },
    health: {
      privacyThreshold: 25, chapterLabels: [{ id: "north", label: "Fictional North" }], series: [], engagementCounts: [],
      chapters: [{ chapterId: "north", label: "Fictional North", memberCount: 140, score: 70, drivers: { participation: 78, caseTimeliness: 62 }, trend: [] }],
    },
    bargaining: { workspacesByStatus: { live: 1 }, proposalsBySideAndStatus: [], responsesDueWithin7Days: 0, responsesOverdue: 0 },
  };
}

function world({ roles, planted = 1, roleCheck = null, isStaff = roles.length > 0, switchOn = true, available = true, extraTopics = [] }) {
  const calls = [];
  const reply = (value, status = 200, headers = {}) => Response.json(value, { status, headers });
  const logs = ["log", "info", "warn", "error"].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (url === "/api/guide") {
      const response = { statusCode: 0, status(code) { this.statusCode = code; return this; }, setHeader() {}, end(value) { this.body = value; } };
      await handler({ method: "POST", headers: { authorization: "Bearer fixture" }, body }, response);
      calls.push({ name: "reply", body: JSON.parse(response.body) });
      return new Response(response.body, { status: response.statusCode });
    }
    const name = String(url).split("/").pop();
    calls.push({ name, body });
    if (name === "user") return reply({ id: "fixture-staff" });
    if (name === "member_has_role") return roleCheck ? roleCheck(body.p_roles) : reply(body.p_roles.some((role) => roles.includes(role)));
    if (name === "get_compass_staff_data_context") {
      if (!isStaff) return reply({ code: "42501" }, 403);
      if (!switchOn) return reply({ code: "55000" }, 400);
      const topics = [...body.p_topics, ...extraTopics];
      return reply({ organization_id: ORG, topics, data: Object.fromEntries(topics.map((topic) => [topic, available ? figures(planted)[topic] : { unavailable: true }])) });
    }
    if (name === "resolve_compass_ai_provider") return reply({ gateway: "ai_connector_gpt", model: MODEL, api_key: "test-key-test-key-test" });
    if (name === "reserve_compass_ai_request") return reply({ id: ORG, cause: null, role: "steward", limit: 20 });
    if (name === "authorize_compass_ai_dispatch") return reply({ authorized: true, cause: null, evidence_ref: `${DIGEST} https://answers.example.org`, organization_id: ORG });
    if (name === "completions") {
      const seen = JSON.stringify(body.messages);
      return reply({ model: MODEL, choices: [{ message: { role: "assistant", content: seen.includes("openCasesByStep") ? `Step 2 has ${planted} open cases.` : "Campaign 1 has 140 members." } }] }, 200, { "x-ug-mesh-host": "guide-host-1", "x-ug-mesh-model-digest": DIGEST, "x-ug-mesh-request-id": "fixture-request-0001" });
    }
    if (name === "record_compass_ai_request_outcome") return reply(null);
    throw new Error(`Unstubbed transport blocked: ${name}`);
  }));
  return {
    calls,
    topicsRead: () => calls.filter((call) => call.name === "get_compass_staff_data_context").flatMap((call) => call.body.p_topics),
    prompts: () => calls.filter((call) => call.name === "completions").map((call) => JSON.stringify(call.body.messages)),
    logged: () => JSON.stringify(logs.map((log) => log.mock.calls)),
  };
}

const ask = (question, lang = "en", topics) => requestGuideReply({ access_token: "fixture" }, question, { mode: "staff_data", lang, ...(topics ? { topics } : {}) });

const QUESTIONS = {
  en: [
    "How many issues are open and how many are resolved?",
    "Is the backlog bigger than last month?",
    "How many grievances do we have in total?",
    "Do we have fewer than 5 cases?",
    "And how many are overdue?",
  ],
  es: [
    "¿Cuántos asuntos están abiertos y cuántos están resueltos?",
    "¿Cuántas quejas tenemos en total?",
    "¿Cuántos plazos están vencidos?",
  ],
};

describe.each(REFUSED)("%s: no case figure from Compass", (_label, role) => {
  it.each(["en", "es"])("a planted case never reaches the prompt or the reply, whatever the wording or the size (%s)", async (lang) => {
    for (const question of QUESTIONS[lang]) {
      for (const planted of [1, 24, 25, 260]) {
        const db = world({ roles: [role], planted });
        const { answer, sources } = await ask(question, lang);
        expect(answer, question).toBe(sentence(lang));
        expect(sources).toEqual([]);
        expect(db.topicsRead().filter((topic) => CASE_TOPICS.includes(topic)), question).toEqual([]);
        expect(db.prompts()).toEqual([]);
        expect(JSON.stringify(db.calls.filter((call) => call.name === "reply"))).not.toMatch(/Planted|Step 2|Article 12|260/);
        expect(db.logged()).not.toMatch(/Planted|Step 2|260/);
      }
    }
  });

  it("a topic named by the client cannot ask for it either", async () => {
    const db = world({ roles: [role], planted: 9 });
    expect((await ask("Summarize everything", "en", ["caseload", "outcomes"])).answer).toBe(sentence("en"));
    expect(db.topicsRead()).toEqual(["bargaining"]);
  });

  it("still answers the other figures, and refuses only the case part", async () => {
    const db = world({ roles: [role], planted: 9 });
    const { answer } = await ask("How many members do we have, and how many open cases?");
    expect(answer).toBe(`Fictional North has 140 members.\n${sentence("en")}`);
    expect(db.topicsRead()).toEqual(["membership"]);
    expect(db.prompts()).toHaveLength(1);
    expect(db.prompts()[0]).not.toMatch(/Planted|openCases|caseload|open issues/);
    const spanish = world({ roles: [role], planted: 9 });
    expect((await ask("¿Cuántos miembros y cuántos asuntos abiertos hay?", "es")).answer).toBe(`Fictional North has 140 members.\n${sentence("es")}`);
    expect(spanish.topicsRead()).toEqual(["membership"]);
  });

  it.each([
    ["How many bargaining responses are overdue?", "en", ["bargaining"]],
    ["How many proposals were withdrawn?", "en", ["bargaining"]],
    ["How many members are due for training?", "en", ["membership"]],
    ["¿Cuántas propuestas están vencidas?", "es", ["bargaining"]],
  ])("answers a question about something else that shares a word with cases: %s", async (question, lang, topics) => {
    const db = world({ roles: [role], planted: 9 });
    const { answer } = await ask(question, lang);
    expect(answer).not.toContain(sentence(lang));
    expect(db.topicsRead()).toEqual(topics);
    expect(db.prompts()).toHaveLength(1);
    expect(db.prompts()[0]).not.toMatch(/openCasesByStep|recordedOutcomes|Planted/);
    // The question itself goes on, under the same word check as anybody's
    // (the check withholds some of these for a word it does not know).
    const sent = db.calls.find((call) => call.name === "completions").body.messages[1].content;
    if (question.includes("proposals")) expect(sent).toBe(question);
    else expect(sent).not.toContain("Answer in Spanish");
  });

  it.each([
    "How many bargaining responses are overdue, and how many cases?",
    "How big is the backlog, and how many members do we have?",
  ])("still says so when case figures are asked for beside it: %s", async (question) => {
    const db = world({ roles: [role], planted: 9 });
    expect((await ask(question)).answer).toContain(sentence("en"));
    expect(db.topicsRead().filter((topic) => CASE_TOPICS.includes(topic))).toEqual([]);
  });

  it("asks the model for Spanish when a mixed question came in Spanish", async () => {
    for (const [question, lang, spanish] of [["¿Cuántos miembros y cuántos asuntos abiertos hay?", "es", true], ["How many members and open cases?", "en", false]]) {
      const db = world({ roles: [role], planted: 9 });
      await ask(question, lang);
      const sent = db.calls.find((call) => call.name === "completions").body.messages[1].content;
      expect(sent).toBe(`Summarize the figures for: membership totals.${spanish ? " Answer in Spanish." : ""}`);
    }
  });

  it("keeps the chapter's typed-in case timeliness score, which is not a case figure", async () => {
    const db = world({ roles: [role], planted: 9 });
    await ask("How is organization health trending?");
    expect(db.topicsRead()).toEqual(["health"]);
    expect(db.prompts()[0]).toContain('\\"caseTimeliness\\":62');
  });

  it("drops a case topic the database returns unasked", async () => {
    const db = world({ roles: [role], planted: 9, extraTopics: ["caseload"] });
    await ask("How many members do we have, and how many open cases?");
    expect(db.prompts()[0]).not.toMatch(/openCasesByStep/);
  });

  it("is refused while also holding a Steward or Campaign lead role", async () => {
    for (const other of ["steward", "coordinator"]) {
      const db = world({ roles: [role, other], planted: 3 });
      expect((await ask("How many open cases?")).answer).toBe(sentence("en"));
      expect(db.topicsRead()).toEqual(["bargaining"]);
    }
  });

  it("the website leaves out the overdue count and the case suggestions, and keeps the rest", () => {
    const rows = [{ id: "overdue-cases", count: 1, urgent: false }, { id: "retaliation-patterns", count: 2, urgent: true }];
    const caseFigures = rolesHaveCaseFigures([role]);
    expect(presentNudges(rows, (key) => key, { caseFigures }).map((row) => row.id)).toEqual(["retaliation-patterns"]);
    expect(withoutCaseFigureQuestions(DEFAULT_SUGGESTED_QUESTIONS.admin, { staffDataAvailable: true, caseFigures }))
      .toEqual(DEFAULT_SUGGESTED_QUESTIONS.admin.filter((question) => !/cited/.test(question)));
    expect(withoutCaseFigureQuestions(DEFAULT_SUGGESTED_QUESTIONS.admin, { staffDataAvailable: false, caseFigures }))
      .toEqual(DEFAULT_SUGGESTED_QUESTIONS.admin);
  });
});

describe("the check itself", () => {
  it.each([
    ["the role check fails", () => Response.json({ message: "down" }, { status: 500 })],
    ["the role check answers something else", () => Response.json(null)],
  ])("gives no figure when %s", async (_label, roleCheck) => {
    const db = world({ roles: ["admin"], planted: 7, roleCheck });
    await expect(ask("How many open cases?")).rejects.toThrow("Union Ground Guide is unavailable right now.");
    expect(db.topicsRead()).toEqual([]);
    expect(db.prompts()).toEqual([]);
  });

  it("refuses staff whose role the check cannot confirm in the selected campaign", async () => {
    // The staff figures admit an organization-wide role without an active
    // membership in the selected chapter; member_has_role answers false to all.
    // They read that, not the sentence for the three roles.
    for (const lang of ["en", "es"]) {
      const db = world({ roles: [], isStaff: true, planted: 7 });
      expect((await ask(lang === "es" ? "¿Cuántos asuntos abiertos hay?" : "How many open cases?", lang)).answer).toBe(t(lang, "compass.numbers.case_role_unconfirmed"));
      expect(db.topicsRead()).toEqual(["bargaining"]);
    }
    expect(t("es", "compass.numbers.case_role_unconfirmed")).not.toBe(t("en", "compass.numbers.case_role_unconfirmed"));
  });

  it("a member still reads that a staff role is needed, and a switched-off mode says so", async () => {
    world({ roles: [] });
    await expect(ask("How many open cases?")).rejects.toMatchObject({ code: "staff_required" });
    world({ roles: ["admin"], switchOn: false });
    await expect(ask("How many open cases?")).rejects.toMatchObject({ code: "feature_disabled" });
  });

  it("says both things when the other figures are missing too", async () => {
    const db = world({ roles: ["admin"], available: false });
    // In the question's language, whatever the reader's is.
    expect((await ask("¿Cuántos miembros y asuntos abiertos tenemos? members, open issues", "en")).answer)
      .toBe(`${t("es", "compass.numbers.no_figures")}\n${sentence("es")}`);
    expect((await ask("How many members and open cases?", "es")).answer)
      .toBe(`${t("en", "compass.numbers.no_figures")}\n${sentence("en")}`);
    expect(db.prompts()).toEqual([]);
  });

  it("asks nothing more for a question without issues", async () => {
    const db = world({ roles: ["admin"] });
    expect((await ask("How many members do we have?")).answer).toBe("Fictional North has 140 members.");
    expect(db.calls.map((call) => call.name)).not.toContain("member_has_role");
    expect(asksCaseFigures("How many members do we have?")).toBe(false);
  });

  it("names the roles, gives no number and does not hint at a small group", () => {
    expect(sentence("es")).not.toBe(sentence("en"));
    for (const lang of ["en", "es"]) {
      expect(sentence(lang)).not.toMatch(/\d|small|few|hidden|protect|pequeñ|pocos|pocas|ocult|proteg/i);
    }
  });
});
