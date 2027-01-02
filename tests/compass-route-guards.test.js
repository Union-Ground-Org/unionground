// @vitest-environment node
//
// Every kind of Compass request first asks the database, as the caller,
// whether this person may. Whatever the database refuses, cannot answer or
// answers for no organization ends there: nothing is reserved, and nothing
// reaches a model. A refusal is told apart from an outage.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/guide.js";
import { CASE_HELP_QUESTIONS } from "../api/_lib/compassPrompts.js";
import { compassAssistantCatalogue } from "../src/lib/i18n/compassAssistant.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://fixtureproject.supabase.co"));
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

const DB = "https://fixtureproject.supabase.co";
const MESH = "https://mesh.example";
const [ID, ORG, OTHER] = ["1", "2", "3"].map((end) => `10000000-0000-4000-8000-00000000000${end}`);
const topic = "How many open cases do we have by step?";
// A question about case figures first asks which roles the caller holds (#15855).
const holding = (...roles) => ({ p_roles }) => p_roles.some((role) => roles.includes(role));

// mode: [body, the caller's own read, what each refusal becomes, the gate that
// answers instead while the database does not have the first one yet (#15805)]
const MODES = {
  staff_data: [{ question: topic }, "get_compass_staff_data_context", { 55000: 403 }],
  case_help: [{ caseId: ID, questionKey: Object.keys(CASE_HELP_QUESTIONS)[0] }, "get_compass_case_context", { 55000: 403, P0002: 404 }],
  field_notes_packet: [{ taskId: ID, noteIds: [ORG] }, "get_compass_field_notes_packet_context", { 55000: 403, P0002: 404, 22023: 400 }],
  issue_digest: [{ digestId: ID, hat: "steward" }, "authorize_issue_intelligence_digest_ai", { P0002: 404, 22023: 409 }],
  usage_digest: [{ digestId: ID, hat: "vp" }, "authorize_analytics_usage_digest_ai", { P0002: 404, 22023: 409 }],
  poll_draft: [{ topic: "Which day suits a meeting?" }, "authorize_engagement_staff", {}],
  message_briefing: [{ sourceKind: "private", targetId: ID }, "authorize_message_briefing", {}, "authorize_engagement_staff"],
};
const WRONG = {
  staff_data: [{ question: "" }, { question: "x".repeat(1201) }, { question: "Good morning" }],
  case_help: [{ caseId: "x" }, { caseId: `${ID}x` }, { questionKey: "toString" }, { questionKey: undefined }],
  field_notes_packet: [{ taskId: "x" }, { noteIds: [] }, { noteIds: ID }, { noteIds: Array.from({ length: 25 }, (_, n) => `${ID.slice(0, -2)}${10 + n}`) }, { noteIds: [ID, ID] }, { noteIds: ["x"] }, { noteIds: [[ID]] }],
  issue_digest: [{ digestId: "x" }, { digestId: `${ID}x` }, { digestId: `x${ID}` }, { hat: "member" }, { hat: "xsteward" }, { hat: "stewardx" }, { hat: "vp" }],
  usage_digest: [{ digestId: "x" }, { digestId: `${ID}x` }, { digestId: `x${ID}` }, { hat: "member" }, { hat: "xvp" }, { hat: "vpx" }],
  poll_draft: [{ topic: " " }, { topic: "x".repeat(501) }],
  message_briefing: [{ sourceKind: "case" }, { sourceKind: "xtask" }, { sourceKind: "taskx" }, { targetId: "x" }, { targetId: `${ID}x` }, { targetId: `x${ID}` }],
  question: [{ question: "" }, { question: "x".repeat(1201) }],
  other: [{}],
};
// A complete answer of the database for each kind: with it the request goes on to reserve its place.
const question = "What can we ask for in a first contract?";
const COMPLETE = {
  staff_data: { organization_id: ORG, topics: ["caseload"], data: { caseload: { openByStep: [{ step: "Step 1", cases: 3 }] } } },
  case_help: { organization_id: ORG, data: { status: "active" } },
  field_notes_packet: { organization_id: ORG, data: { notes: [{ daysAgo: 1, body: question }] } },
  issue_digest: { organizationId: ORG, digestId: ID, family: "contract_rights_confusion", windowStart: "2026-09-21", windowEnd: "2026-09-27", confidence: "high", trend: "rising", evidence: { evidenceFamilies: ["qa"], qa: "many" }, recommendations: ["publish_explainer"] },
  usage_digest: { organizationId: ORG, digestId: ID, period: "weekly", windowStart: "2026-09-07", windowEnd: "2026-10-04", buckets: [{ start: "2026-09-28", end: "2026-10-04", suppressed: false, minCohort: 25, actors: 30, checkins: 25 }], deltas: [] },
};
const BUILT_FOR = { staff_data: "organization_id", case_help: "organization_id", field_notes_packet: "organization_id", issue_digest: "organizationId", usage_digest: "organizationId" };

let answers;
let calls;
beforeEach(() => {
  calls = [];
  answers = { user: { id: ID } };
  for (const [name, value] of Object.entries({
    VITE_SUPABASE_URL: DB, UNIONGROUND_SUPABASE_PROJECT_REF: "fixtureproject", VITE_SUPABASE_PUBLISHABLE_KEY: "public-key", SUPABASE_SERVICE_ROLE_KEY: "server-key",
  })) vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => {
    const name = String(url).startsWith(`${DB}/rest/v1/rpc/`) ? String(url).slice(`${DB}/rest/v1/rpc/`.length) : String(url) === `${DB}/auth/v1/user` ? "user" : String(url);
    calls.push({ name, body: init.body ? JSON.parse(init.body) : null, as: new Headers(init.headers).get("authorization") });
    const prepared = Object.hasOwn(answers, name) ? answers[name] : null;
    const answer = typeof prepared === "function" ? prepared(calls.at(-1).body) : prepared;
    if (answer instanceof Response) return answer;
    if (answer instanceof Error) throw answer;
    if (answer?.refuse) return Response.json({ code: answer.refuse.code, message: "refused" }, { status: answer.refuse.status });
    return Response.json(answer);
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function ask(mode, body = {}, token = "caller") {
  calls = [];
  const out = {};
  await handler({ method: "POST", headers: { host: "app.unionground.test", origin: "https://app.unionground.test", authorization: `Bearer ${token}` }, body: { mode, ...body } }, {
    status(code) { out.code = code; return this; }, setHeader() { return this; }, end(text) { out.body = JSON.parse(text); },
  });
  return out;
}
const reserved = () => calls.some(({ name }) => /reserve_compass|resolve_compass|authorize_compass_ai/.test(name) || name.startsWith(MESH));

describe.each(Object.entries(MODES))("a Compass request of kind %s", (mode, [body, read, special, former]) => {
  beforeEach(() => { if (mode === "staff_data") answers.member_has_role = holding("steward"); });

  it("asks as the caller, never with the server's key", async () => {
    answers[read] = { refuse: { status: 403, code: "42501" } };
    await ask(mode, body);
    expect(calls.filter(({ name }) => name === read)).toEqual([expect.objectContaining({ as: "Bearer caller" })]);
  });

  it("tells a refusal from an outage, and goes no further", async () => {
    const cases = [
      [{ status: 403, code: "42501" }, 403], [{ status: 400, code: "42501" }, 403], [{ status: 401, code: "PGRST301" }, 403], [{ status: 403, code: "other" }, 403],
      ...Object.entries(special).map(([code, status]) => [{ status: 400, code }, status]),
      [{ status: 500, code: "57014" }, 503], [{ status: 404, code: "PGRST202" }, 503],
    ];
    for (const [refuse, code] of cases) {
      answers[read] = { refuse };
      if (former) answers[former] = { refuse };
      expect((await ask(mode, body)).code, JSON.stringify(refuse)).toBe(code);
      expect(reserved()).toBe(false);
    }
    if (former) {
      // Only a missing gate asks the former one, and its refusal counts.
      answers[read] = { refuse: { status: 404, code: "PGRST202" } };
      answers[former] = { refuse: { status: 403, code: "42501" } };
      expect((await ask(mode, body)).code).toBe(403);
      answers[read] = { refuse: { status: 500, code: "57014" } };
      expect((await ask(mode, body)).code).toBe(503);
      expect(calls.map(({ name }) => name)).not.toContain(former);
      expect(reserved()).toBe(false);
    }
    answers[read] = new Error("no connection");
    expect((await ask(mode, body)).code).toBe(503);
    expect(reserved()).toBe(false);
  });

  it("is refused in another shape before anything is read", async () => {
    for (const wrong of WRONG[mode]) {
      expect((await ask(mode, { ...body, ...wrong })).code, JSON.stringify(wrong).slice(0, 80)).toBe(400);
      expect(calls.map(({ name }) => name)).not.toContain(read);
      expect(reserved()).toBe(false);
    }
  });

  if (BUILT_FOR[mode]) {
    it("needs an answer that names its organization", async () => {
      answers[read] = COMPLETE[mode];
      await ask(mode, body);
      expect(reserved()).toBe(true);
      for (const organization of [undefined, null, "", "x", `${ORG}x`, `x${ORG}`]) {
        answers[read] = { ...COMPLETE[mode], [BUILT_FOR[mode]]: organization };
        expect((await ask(mode, body)).code, String(organization)).toBe(503);
        expect(reserved()).toBe(false);
      }
      for (const answer of [null, "text", []]) { answers[read] = answer; expect((await ask(mode, body)).code).toBe(503); expect(reserved()).toBe(false); }
    });
  }
});

describe("the role question before case figures (#15855)", () => {
  const read = "get_compass_staff_data_context";
  const refusal = compassAssistantCatalogue.en["compass.numbers.no_case_figures"];
  const unconfirmed = compassAssistantCatalogue.en["compass.numbers.case_role_unconfirmed"];
  const names = () => calls.map(({ name }) => name);

  it("comes before the read, and both are asked as the caller", async () => {
    answers.member_has_role = holding("steward");
    answers[read] = { refuse: { status: 403, code: "42501" } };
    expect((await ask("staff_data", { question: topic })).code).toBe(403);
    expect(names()).toEqual(["user", "member_has_role", "member_has_role", read]);
    expect(calls.map((call) => call.as)).toEqual(Array(4).fill("Bearer caller"));
    expect(calls.at(-1).body).toEqual({ p_topics: ["caseload"] });
  });

  it("without a clear answer to both parts, nothing is read and no figure is given", async () => {
    const down = { refuse: { status: 500, code: "57014" } };
    for (const answer of [null, "true", 1, {}, [], down, { refuse: { status: 403, code: "42501" } }, { refuse: { status: 404, code: "PGRST202" } }, new Error("no connection"),
      ({ p_roles }) => p_roles.includes("steward") ? true : null, ({ p_roles }) => p_roles.includes("steward") ? true : down, ({ p_roles }) => p_roles.includes("steward") ? null : false]) {
      answers.member_has_role = answer;
      expect(await ask("staff_data", { question: topic })).toMatchObject({ code: 503, body: { code: "governance_unavailable" } });
      expect(names()).not.toContain(read);
      expect(reserved()).toBe(false);
    }
  });

  it.each([["advisor"], ["admin"], ["vp"], ["admin", "steward"], ["vp", "coordinator"], []].map((roles) => [roles.join(" and ") || "no confirmed role", roles]))("a caller who may not see cases (%s) reads the plain sentence, and no case topic is read", async (_label, roles) => {
    answers.member_has_role = holding(...roles);
    answers[read] = { organization_id: ORG, topics: ["bargaining"], data: { bargaining: {} } };
    const { code, body } = await ask("staff_data", { question: topic });
    expect(code).toBe(200);
    expect(body).toMatchObject({ code: "no_case_figures", answer: roles.length ? refusal : unconfirmed, figures: { topics: [] } });
    expect(calls.at(-1)).toMatchObject({ name: read, as: "Bearer caller", body: { p_topics: ["bargaining"] } });
    expect(reserved()).toBe(false);
  });
});

describe("any Compass request", () => {
  it("is refused in an unknown kind or shape", async () => {
    for (const mode of ["question", "other"]) for (const wrong of WRONG[mode]) { expect((await ask(mode, wrong)).code).toBe(400); expect(reserved()).toBe(false); }
  });

  it("needs a living sign-in first", async () => {
    for (const [user, code] of [[{ refuse: { status: 401, code: "bad_jwt" } }, 401], [null, 401], [{}, 401], [{ refuse: { status: 500 } }, 503], [new Error("down"), 503]]) {
      answers.user = user;
      expect((await ask("question", { question: "What can we ask for in a first contract?" })).code, JSON.stringify(user)).toBe(code);
      expect(reserved()).toBe(false);
    }
  });

  it("offers suggestions only for a short list of real questions", async () => {
    for (const questions of [undefined, "text", ["", "a"], [" "], [7], ["x".repeat(1201)], Array(200).fill("a")]) expect((await ask("suggestion_check", { questions })).code).toBe(400);
  });

  it("drafts an automation only on a clear yes", async () => {
    const draft = { intent: "Notify about overdue tasks daily.", capabilityVersion: 2, triggers: ["overdue_task"], actions: ["notify_in_app"], opportunities: [], locale: "en" };
    const read = "mi1_get_automation_ai_authorization";
    for (const [answer, code] of [[{ authorized: false }, 403], [{ authorized: "true" }, 403], [null, 403], [{ refuse: { status: 403, code: "42501" } }, 403], [{ refuse: { status: 401, code: "x" } }, 403], [{ refuse: { status: 500, code: "57014" } }, 503]]) {
      answers[read] = answer;
      expect((await ask("automation_draft", draft)).code, JSON.stringify(answer)).toBe(code);
      expect(calls.at(-1)).toMatchObject({ name: read, as: "Bearer caller" });
      expect(reserved()).toBe(false);
    }
    answers[read] = { authorized: true };
    await ask("automation_draft", draft);
    expect(reserved()).toBe(true);
  });

  it("reads a message thread only as the caller, and says no more than that it is unavailable", async () => {
    answers.authorize_engagement_staff = true;
    const thread = { sourceKind: "private", targetId: ID };
    for (const [refuse, code] of [[{ status: 403, code: "42501" }, 404], [{ status: 400, code: "P0002" }, 404], [{ status: 500, code: "57014" }, 503]]) {
      answers.get_compass_ai_context = { refuse };
      expect((await ask("message_briefing", thread)).code, code).toBe(code);
      expect(calls.at(-1)).toMatchObject({ name: "get_compass_ai_context", as: "Bearer caller", body: { p_kind: "briefing", p_args: { p_source_kind: "private", p_target_id: ID } } });
    }
    // A whole thread, but told for another union: it goes no further. The same thread for this union does.
    const whole = { organization_id: ORG, data: { messages: [{ actor: "a", body: "Can we meet Thursday?" }] } };
    const scope = { version: "compass-scope-v1", organization_id: ORG, local_fallback: false, matching_organization_ids: [] };
    answers.get_compass_ai_context = { ...whole, scope: { ...scope, organization_id: OTHER } };
    expect((await ask("message_briefing", thread)).code).toBe(503);
    expect(reserved()).toBe(false);
    answers.get_compass_ai_context = { ...whole, scope };
    await ask("message_briefing", thread);
    expect(reserved()).toBe(true);
  });
});

// From the question to the model: what leaves the building is read from the
// request that the model would get.
describe("a Compass request that reaches the model", () => {
  const MODEL = "gpt-fixture-1";
  const DIGEST = `sha256:${"b".repeat(64)}`;
  const PLACE = "https://api.openai.com";
  const source = (more = {}) => ({ source_id: "kb:1", kind: "faq", title: "Verified chapter source", ref: "Guide · Verified source", snippet: "Approved chapter language.", ...more });
  const sent = () => calls.filter(({ name }) => name === `${PLACE}/v1/chat/completions`).map(({ body }) => JSON.stringify(body));
  const names = () => calls.map(({ name }) => name);
  beforeEach(() => {
    for (const [name, value] of Object.entries({ MESH_AI_API_KEY: "mesh-key", MESH_AI_ACCESS_CLIENT_ID: "mesh-id", MESH_AI_ACCESS_CLIENT_SECRET: "mesh-secret", SAMPLE_SUPABASE_URL: "", VITE_SAMPLE_SUPABASE_URL: "" })) vi.stubEnv(name, value);
    Object.assign(answers, {
      resolve_compass_ai_provider: { gateway: "ai_connector_gpt", model: MODEL, api_key: "test-key-test-key-test" }, reserve_compass_ai_request: { id: ID, cause: null, role: "member", limit: 20 }, release_member_ai_request: true,
      authorize_compass_ai_dispatch: { authorized: true, cause: null, evidence_ref: `${DIGEST} ${PLACE}`, organization_id: ORG },
      get_compass_ai_context: ({ p_kind: kind }) => ({ organization_id: ORG, data: kind === "portal" ? { openCases: 0, activePlanKinds: [], rightsLessons: [] } : [source()] }),
      [`${PLACE}/v1/chat/completions`]: () => new Response(JSON.stringify({ model: MODEL, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, choices: [{ index: 0, message: { role: "assistant", content: "An answer." }, finish_reason: "stop" }] }), { headers: { "x-ug-mesh-host": "h", "x-ug-mesh-model-digest": DIGEST, "x-ug-mesh-request-id": "mesh-request-0001" } }),
    });
    for (const mode of ["case_help", "field_notes_packet"]) answers[MODES[mode][1]] = COMPLETE[mode];
  });
  const FULL = { question: { question }, case_help: MODES.case_help[0], field_notes_packet: MODES.field_notes_packet[0] };
  const context = (rows, organization = ORG) => ({ p_kind: kind }) => (kind === "portal" ? { organization_id: ORG, data: { openCases: 0, activePlanKinds: [], rightsLessons: [] } } : { organization_id: organization, data: rows });

  it.each(Object.keys(FULL))("takes sources of the caller's own union along, and never another member's case (%s)", async (mode) => {
    answers.get_compass_ai_context = context([
      source(),
      source({ source_id: "kb:2", kind: "case", title: "Ana Fictional suspended", snippet: "Night shift dispute record." }),
      source({ source_id: "case:3", title: "Ben Fictional warned", snippet: "Schedule appeal record." }),
    ]);
    const out = await ask(mode === "question" ? undefined : mode, FULL[mode]);
    expect(sent(), JSON.stringify([out, names()])).toHaveLength(1);
    expect(sent()[0]).toContain("Verified chapter source");
    expect(sent()[0]).not.toMatch(/Ana Fictional|Ben Fictional|suspended|warned|Night shift dispute|Schedule appeal|\[S2\]|\[S3\]/);
  });

  it.each(Object.keys(FULL))("ends when the sources come from another union than the request (%s)", async (mode) => {
    for (const organization of [OTHER, null]) {
      answers.get_compass_ai_context = context([source()], organization);
      expect((await ask(mode === "question" ? undefined : mode, FULL[mode])).code).toBe(503);
      expect(sent()).toEqual([]);
      expect(names()).toContain("release_member_ai_request");
    }
  });

  it.each(Object.keys(FULL))("is sent only with the leave for this very union (%s)", async (mode) => {
    for (const leave of [{ organization_id: OTHER }, { organization_id: undefined }, { authorized: "true" }, { authorized: false, cause: "disabled" }]) {
      answers.authorize_compass_ai_dispatch = { authorized: true, cause: null, evidence_ref: `${DIGEST} ${PLACE}`, organization_id: ORG, ...leave };
      expect((await ask(mode === "question" ? undefined : mode, FULL[mode])).code, JSON.stringify(leave)).toBeGreaterThanOrEqual(500);
      expect(sent()).toEqual([]);
    }
  });

  it("is refused at once when the count for this hour is used up or cannot be read", async () => {
    for (const [reservation, code] of [[{ id: null, cause: "shared" }, 429], [{ id: null, cause: "role", limit: 20 }, 429], [{ id: null, cause: "role", limit: -1 }, 503], [{ id: null, cause: "role", limit: 201 }, 503], [{ id: null, cause: "role" }, 503], [{ id: null, cause: "disabled" }, 503], [{ id: 7 }, 503], [null, 503]]) {
      answers.reserve_compass_ai_request = reservation;
      expect((await ask(undefined, { question })).code, JSON.stringify(reservation)).toBe(code);
      expect(sent()).toEqual([]);
    }
  });
});
