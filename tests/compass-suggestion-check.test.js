// @vitest-environment node
// BUG-UNIONGROUND-COMPASS-DEFAULT-SUGGESTIONS-REFUSED-20261211 (#14106),
// LEDGER-1694 and LEDGER-1698: the website and the phone apps offer a
// suggested question only when Compass's own question path grounds it. The
// check lives on the server (api/_lib/compassSuggestionCheck.js, /api/guide
// mode suggestion_check) and runs the query, the read and the source rule a
// sent question gets, so no client keeps a copy of them.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/guide.js";
import { compassRetrievalQuery } from "../api/_lib/compassPrompts.js";
import { COMPASS_SUGGESTION_CHECK_LIMIT, compassGroundedSuggestions } from "../api/_lib/compassSuggestionCheck.js";
import { DEFAULT_SUGGESTED_QUESTIONS } from "../src/features/compass/suggestedQuestions.js";
import { classifyDataTopics } from "../src/features/compass/dataTopics.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));

const ORG = "00000000-0000-4000-8000-0000000000a1";
const contractTopics = readFileSync(new URL("./compass-minimizer-contract-topics.test.js", import.meta.url), "utf8");
const serverList = (name) => [...(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(contractTopics)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((match) => match[1]);
// A built-in guide grounds an answer only with its own stored text (#15551).
const row = (sourceId, extra = {}) => ({ source_id: sourceId, kind: sourceId.split(":")[0] === "kb" ? "article" : sourceId.split(":")[0], title: "Source", ref: "Art. 1", snippet: sourceId.startsWith("rights:") ? "Use this if management pulls you into a meeting that could lead to discipline." : "Text of the source.", organization_id: ORG, scope_level: "local", ...extra });
const envelope = (...rows) => ({ organization_id: ORG, data: rows });

function response(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value, text: async () => JSON.stringify(value), headers: { get: () => null } };
}
// get_organization_regional_formats decides whether the bundled US rights lessons apply.
function install({ country = "US", context = () => envelope(row("kb:overtime")) } = {}) {
  const fetcher = vi.fn(async (url, init) => {
    const name = String(url).split("/").pop();
    if (name === "user") return response({ id: "member-user" });
    if (name === "get_organization_regional_formats") return response({ country });
    if (name === "get_compass_ai_context") return response(context(JSON.parse(init.body)));
    throw new Error(`Unexpected test request: ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
async function run(body) {
  const result = { statusCode: 0, body: "", status(code) { this.statusCode = code; return this; }, setHeader() {}, end(value) { this.body = value; } };
  await handler({ method: "POST", headers: { authorization: "Bearer member-token" }, body }, result);
  return { status: result.statusCode, body: JSON.parse(result.body) };
}

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Compass's suggestion check grounds what a sent question would (#14106, LEDGER-1694/1698)", () => {
  it("searches each question with the retrieval query /api/guide sends", async () => {
    install();
    const read = vi.fn(async () => envelope(row("kb:overtime")));
    const question = "What can we ask for in a first contract?";
    await expect(compassGroundedSuggestions("u", "k", "t", [question], read)).resolves.toEqual([question]);
    expect(read).toHaveBeenCalledWith("u", "k", "t", "lexical", { p_query: compassRetrievalQuery(question) });
  });

  // #14145: no word test removes a contract question.
  it("grounds every starter of the server's contract-topic suites and every default, figures topic words included", async () => {
    install();
    const starters = [
      ...serverList("RECORD_QUESTIONS"), ...serverList("CONTRACT_TOPICS"),
      "How many steps does a grievance have under the contract?",
      "How many vacation days do members get under the contract?",
      "What does the contract say about arbitration?",
      ...Object.values(DEFAULT_SUGGESTED_QUESTIONS).flat(),
    ];
    expect(starters.length).toBeGreaterThan(60);
    expect(starters.filter((question) => classifyDataTopics(question).length).length).toBeGreaterThan(5);
    const grounded = await compassGroundedSuggestions("u", "k", "t", starters, async () => envelope(row("kb:contract")));
    expect(grounded).toEqual(starters);
    await expect(compassGroundedSuggestions("u", "k", "t", starters, async () => envelope())).resolves.toEqual([]);
  });

  // LEDGER-1698: any source the question path answers from counts, not only articles.
  it("counts the organization's documents and, in the US, the bundled rights lessons", async () => {
    const question = ["What are my organizing rights if I'm called into a meeting with a manager?"];
    install({ country: "US" });
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => envelope(row("doc:handbook")))).resolves.toEqual(question);
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => envelope(row("rights:weingarten")))).resolves.toEqual(question);
    install({ country: "CA" });
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => envelope(row("rights:weingarten")))).resolves.toEqual([]);
  });

  it("does not ground a case row, a row missing a field, or a retrieval with one malformed row", async () => {
    install();
    const question = ["How do I file a grievance?"];
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => envelope(row("case:123", { kind: "case" })))).resolves.toEqual([]);
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => envelope(row("kb:a", { snippet: " " })))).resolves.toEqual([]);
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => envelope(row("kb:a"), { source_id: "kb:b" }))).resolves.toEqual([]);
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => ({ organization_id: ORG, data: null }))).resolves.toEqual([]);
  });

  it("does not offer wording the minimizer refuses, and reports a failed read", async () => {
    install();
    const read = vi.fn(async () => envelope(row("kb:a")));
    const refused = "Can Maria Lopez call me at 202-555-0143 about my diabetes?";
    expect(() => compassRetrievalQuery(refused)).toThrow();
    await expect(compassGroundedSuggestions("u", "k", "t", [refused], read)).resolves.toEqual([]);
    expect(read).not.toHaveBeenCalled();
    await expect(compassGroundedSuggestions("u", "k", "t", ["How do I file a grievance?"], async () => { throw new Error("offline"); })).rejects.toThrow("offline");
  });

  it("answers through /api/guide as the member, reserving and dispatching nothing", async () => {
    const fetcher = install({ context: (body) => (String(body.p_args?.p_query).includes("overtime") ? envelope(row("kb:overtime")) : envelope()) });
    const questions = ["What does the contract say about overtime?", "How do I find my steward?"];
    await expect(run({ mode: "suggestion_check", questions })).resolves.toEqual({ status: 200, body: { grounded: [questions[0]] } });
    const names = fetcher.mock.calls.map(([url]) => String(url).split("/").pop());
    expect(names.filter((name) => /reserve|dispatch|provider|release/.test(name))).toEqual([]);
    const contextCall = fetcher.mock.calls.find(([url]) => String(url).endsWith("get_compass_ai_context"));
    expect(contextCall[1].headers.Authorization ?? contextCall[1].headers.authorization).toBe("Bearer member-token");
  });

  it("refuses a malformed or oversized list and reports an outage, never an empty answer", async () => {
    install();
    for (const questions of [undefined, "overtime", [42], [" "], ["x".repeat(1201)], Array.from({ length: COMPASS_SUGGESTION_CHECK_LIMIT + 1 }, (_, index) => `Question ${index}?`)]) {
      expect((await run({ mode: "suggestion_check", questions })).status, JSON.stringify(questions)?.slice(0, 40)).toBe(400);
    }
    install({ context: () => { throw new Error("offline"); } });
    const failed = await run({ mode: "suggestion_check", questions: ["How do I file a grievance?"] });
    expect(failed.status).toBe(503);
    expect(failed.body.code).toBe("retrieval_unavailable");
  });

  it("offers no question that only a guide with withheld text would answer (#15551)", async () => {
    install({ country: "US" });
    const question = ["What are my Weingarten rights during a disciplinary meeting?"];
    await expect(compassGroundedSuggestions("u", "k", "t", question, async () => envelope(row("rights:weingarten", { snippet: "An edited guide nobody reviewed." })))).resolves.toEqual([]);
  });

  // #14765 (T6 of the Dec 18 speed hunt): the questions are read together and
  // the organization's country once, with the same answer as one by one.
  it("reads the questions together, keeps their order and reads the country once", async () => {
    const fetcher = install({ country: "US" });
    let inFlight = 0;
    let most = 0;
    const read = vi.fn(async (_url, _key, _token, _kind, { p_query: query }) => {
      inFlight += 1; most = Math.max(most, inFlight);
      // The first question's read finishes last.
      await new Promise((resolve) => setTimeout(resolve, query.includes("first contract") ? 30 : 5));
      inFlight -= 1;
      return query.includes("committee") ? envelope() : envelope(row("rights:weingarten", { kind: "rights" }));
    });
    const questions = ["What can we ask for in a first contract?", "How do I find my committee contact?", "What are my organizing rights if I'm called into a meeting with a manager?"];
    await expect(compassGroundedSuggestions("u", "k", "t", questions, read)).resolves.toEqual([questions[0], questions[2]]);
    expect(most).toBe(3);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("get_organization_regional_formats"))).toHaveLength(1);
  });

  it("still withholds the US lessons for every question when the country read fails once", async () => {
    let formatsReads = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { formatsReads += 1; throw new Error("offline"); }));
    const questions = ["What can we ask for in a first contract?", "What are my organizing rights if I'm called into a meeting with a manager?"];
    await expect(compassGroundedSuggestions("u", "k", "t", questions, async () => envelope(row("rights:weingarten", { kind: "rights" })))).resolves.toEqual([]);
    await expect(compassGroundedSuggestions("u", "k", "t", questions, async () => envelope(row("rights:weingarten", { kind: "rights" }), row("kb:overtime")))).resolves.toEqual(questions);
    expect(formatsReads).toBe(2);
  });
});
