// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import stamp from "./fixtures/fictional-release-stamp.json";
import { legalReleaseContextFromFiles } from "../src/lib/legalReleaseGate.js";
import { postFeedback } from "../src/features/appFeedback/feedbackTransport.js";
import { createSessionBoundWriter } from "../src/lib/sessionBoundWriter.js";
import { createSessionBoundDataClient } from "../src/lib/sessionBoundDataClient.js";
import handler from "../api/app-feedback.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

const backend = vi.hoisted(() => ({
  url: "https://example.invalid", surface: "saas", publishableKey: "public-fixture", serviceRoleKey: "server-fixture",
}));
const proof = vi.hoisted(() => vi.fn());
const admit = vi.hoisted(() => vi.fn());
const issue = vi.hoisted(() => vi.fn());
vi.mock("../api/_lib/backend.js", () => ({ resolveSupabaseBackend: () => backend }));
vi.mock("../api/_lib/legalReleaseGate.js", () => ({
  loadLegalReleaseContext: () => legalReleaseContextFromFiles(files), verifiedLegalDeployment: proof,
}));
vi.mock("../api/_lib/http.js", async (original) => ({
  ...await original(), authenticateCaller: async () => ({ outcome: "resolved", user: { id: "caller" } }),
  supabaseRpc: (...args) => args[3] === "begin_feedback_verification" ? admit(...args) : issue(...args),
}));
const release = stamp.release.migrationId;
const content = stamp.release.contentSha256;
const gatedPaths = [
  ["app-feedback", "collection"], ["app-feedback-review", "use"],
  ["app-feedback-reply", "sharing"], ["app-feedback-retention", "retention"],
].map(([id, kind]) => ({ id, kind, releaseId: release }));
const files = { pendingDirectoryPresent: true, pendingTexts: [],
  stampText: JSON.stringify({ ...stamp, release: { ...stamp.release, gatedPaths } }) };
const verified = { stampJson: files.stampText, liveReleaseIds: [release], verifiedPackReleaseIds: [release] };
const actions = ["send_app_feedback", "get_my_app_feedback_context", "get_my_app_feedback",
  "get_operator_app_feedback", "mark_operator_app_feedback_read"];
const dispatch = vi.fn();
const generation = "9007199254740993:10000000-0000-4000-8000-000000000001";

beforeEach(() => {
  admit.mockReset().mockResolvedValue(generation);
  proof.mockReset().mockResolvedValue(verified);
  issue.mockReset().mockResolvedValue("server-only");
  dispatch.mockReset().mockImplementation(async () => Response.json({ id: "receipt" }));
  vi.stubGlobal("fetch", dispatch);
});
afterEach(() => vi.unstubAllGlobals());

async function request(action, changes = {}, headers = {}, method = "POST") {
  const req = { method, headers: { host: "app.unionground.test", authorization: "Bearer caller-fixture", ...headers },
    body: { action, args: { p_app_version: "current" }, release, content, ...changes } };
  let result;
  const response = { status(code) { this.code = code; return this; }, setHeader() {}, end(raw) { result = JSON.parse(raw); } };
  await handler(req, response);
  return { status: response.code, result };
}

it.each(actions)("admits its own origin or a bearer-only phone, and no other browser request, on %s", async (action) => {
  for (const headers of [{ origin: "https://attacker.example" }, { origin: "https://unionground.invalid" }, { origin: "null" },
    { "sec-fetch-site": "cross-site" }, { cookie: "fixture=1" }, { referer: "https://attacker.example/" }]) {
    expect(await request(action, {}, headers)).toMatchObject({ status: 403, result: { error: { code: "42501" } } });
  }
  expect(proof).not.toHaveBeenCalled();
  expect(issue).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
  expect((await request(action, {}, { origin: "https://app.unionground.test" })).status).toBe(200);
  expect((await request(action)).status).toBe(200);
});

it("answers only a signed-in POST for a known operation on a site its own backend serves", async () => {
  expect(await request(actions[0], {}, {}, "GET")).toEqual({ status: 405, result: { error: "method-not-allowed" } });
  for (const [changes, headers] of [
    [{}, { authorization: undefined }], [{}, { host: "example.invalid" }], [{}, { host: "unionground.invalid" }],
    [{ action: "issue_feedback_dispatch" }], [{ args: null }], [{ args: [] }],
  ]) {
    expect(await request(actions[0], changes, headers)).toMatchObject({ status: 403, result: { error: { code: "42501" } } });
  }
  expect(admit).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});

it("repeats only the known refusals of a send and calls every other failure unconfirmed", async () => {
  for (const [message, shown] of [["account reply contact is unavailable"], ["feedback key belongs to a different request"],
    ["row for caller 7 is invalid", "invalid feedback"]]) {
    dispatch.mockResolvedValueOnce(Response.json({ code: "22023", message, details: "private" }, { status: 400 }));
    expect(await request(actions[0])).toEqual({ status: 400, result: { error: {
      code: "22023", message: shown ?? message, details: null, hint: null,
    } } });
  }
  for (const answer of [{ code: "57014", message: "statement timeout" }, { code: "54000", message: "another limit" }]) {
    dispatch.mockResolvedValueOnce(Response.json(answer, { status: 500 }));
    expect(await request(actions[0])).toEqual({ status: 503, result: { error: "unconfirmed" } });
  }
});

it.each(actions)("requires independently verified live and pack proof on %s", async (action) => {
  for (const answer of [null, { ...verified, stampJson: "stale" }, { ...verified, verifiedPackReleaseIds: [] },
    { ...verified, liveReleaseIds: [] }]) {
    proof.mockResolvedValueOnce(answer);
    expect((await request(action)).status).toBe(403);
  }
  expect((await request(action, { release: "old" })).status).toBe(403);
  expect((await request(action, { content: "old" })).status).toBe(403);
  expect(issue).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
  expect(await request(action)).toEqual({ status: 200, result: { id: "receipt" } });
  expect(admit).toHaveBeenCalledWith(backend.url, backend.serviceRoleKey, backend.serviceRoleKey, "begin_feedback_verification", {});
  expect(issue).toHaveBeenCalledWith(backend.url, backend.serviceRoleKey, backend.serviceRoleKey, "issue_feedback_dispatch",
    { p_operation: action, p_pack: { release, content, versions: stamp.release.versions }, p_generation: generation });
  const [url, options] = dispatch.mock.calls[0];
  expect(url).toBe(backend.url + "/rest/v1/rpc/dispatch_app_feedback");
  expect(options.headers.Authorization).toBe("Bearer caller-fixture");
  expect(JSON.parse(options.body)).toMatchObject({ p_ticket: "server-only", p_operation: action });
});

it("refuses, never as an outage, while the database has no admission function", async () => {
  admit.mockRejectedValueOnce(Object.assign(new Error("Could not find the function"), { code: "PGRST202", status: 404 }));
  expect(await request(actions[1])).toEqual({ status: 403, result: { error: {
    code: "42501", message: "feedback unavailable", details: null, hint: null,
  } } });
  expect(proof).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});

it("refuses absent or malformed admission before publication verification", async () => {
  for (const value of [null, "", 1, {}, "legacy", "0:invalid"]) {
    admit.mockResolvedValueOnce(value);
    expect((await request(actions[0], { p_generation: generation })).status).toBe(403);
  }
  expect(proof).not.toHaveBeenCalled();
  expect(issue).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});

it.each(actions)("never refreshes a pre-verification admission after same-pack reopen on %s", async (action) => {
  const reopened = generation.replace(/^9/u, "8");
  proof.mockImplementationOnce(async () => {
    expect(admit).toHaveBeenCalledTimes(1);
    admit.mockResolvedValue(reopened);
    return verified;
  });
  issue.mockImplementation(async (_url, _key, _token, _rpc, body) => {
    if (body.p_generation !== reopened) throw new Error("stale");
    return "server-only";
  });
  expect((await request(action, { p_generation: reopened })).status).toBe(403);
  expect(admit).toHaveBeenCalledTimes(1);
  expect(issue).toHaveBeenCalledTimes(1);
  expect(issue.mock.calls[0][4].p_generation).toBe(generation);
  expect(dispatch).not.toHaveBeenCalled();
  expect(await request(action)).toEqual({ status: 200, result: { id: "receipt" } });
  expect(proof).toHaveBeenCalledTimes(2);
});

it.each(actions)("does not retry or disclose a ticket refused after reopening on %s", async (action) => {
  const reopened = generation.replace(/^9/u, "8");
  issue.mockImplementationOnce(async () => {
    admit.mockResolvedValue(reopened);
    return "old-ticket";
  });
  dispatch.mockResolvedValueOnce(Response.json({ code: "42501", details: generation, message: "old-ticket" }, { status: 403 }));
  const denied = await request(action);
  expect(denied).toEqual({ status: 403, result: { error: {
    code: "42501", message: "feedback unavailable", details: null, hint: null,
  } } });
  expect(JSON.parse(dispatch.mock.calls[0][1].body)).toEqual({
    p_ticket: "old-ticket", p_operation: action, p_args: { p_app_version: "current" },
  });
  expect(admit).toHaveBeenCalledTimes(1);
  expect(proof).toHaveBeenCalledTimes(1);
  expect(issue).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(await request(action)).toEqual({ status: 200, result: { id: "receipt" } });
  expect(issue.mock.calls[1][4].p_generation).toBe(reopened);
});

it("distinguishes a disabled switch, a demo refusal and a lost reply after dispatch", async () => {
  issue.mockRejectedValueOnce(new Error("held"));
  expect((await request(actions[0])).status).toBe(403);
  expect(dispatch).not.toHaveBeenCalled();
  const error = { code: "54000", message: "demo feedback limit reached", details: "2099-01-01T00:00:00Z" };
  dispatch.mockResolvedValueOnce(Response.json(error, { status: 400 }));
  expect((await request(actions[0])).result.error).toMatchObject(error);
  dispatch.mockRejectedValueOnce(new Error("lost after commit"));
  expect((await request(actions[0])).status).toBe(503);
});

const lineage = "10000000-0000-4000-8000-000000000001";
const replacement = "10000000-0000-4000-8000-000000000002";
function login(id, token = "first") {
  return { user: { id: "persona" }, access_token: `fixture.${btoa(JSON.stringify({ session_id: id }))}.${token}` };
}
const feedbackVisit = { userId: "persona", lineage, current: () => true };

it("waits for the composing session and cancels before POST if the form closed", async () => {
  const session = Promise.withResolvers();
  let current = true;
  const pending = postFeedback({ feedbackVisit, session: () => session.promise }, actions[0], {}, files, "", () => current);
  current = false;
  session.resolve(login(lineage));
  expect((await pending).status).toBe(403);
  expect(dispatch).not.toHaveBeenCalled();
  const client = { feedbackVisit, auth: { getSession: async () => ({ data: { session: await session.promise } }) } };
  await postFeedback(client, actions[0], {}, files);
  const [url, options] = dispatch.mock.calls[0];
  expect(url).toBe("/api/app-feedback");
  expect(JSON.parse(options.body)).toMatchObject({ action: actions[0], release, content });
});

it.each(["web", "native"])("binds %s requests and replies to the composing login, even for the same persona", async (platform) => {
  const getSession = vi.fn();
  const sharedClient = { auth: { getSession } };
  const writer = createSessionBoundWriter({ session: login(lineage), sharedClient });
  const client = { ...(platform === "web" ? createSessionBoundDataClient(writer, sharedClient) : writer), feedbackVisit };
  const post = () => postFeedback(client, actions[0], { p_body: "visit A only" }, files);
  const read = (session) => ({ data: { session } });
  for (const id of [replacement, null, "unreadable"]) {
    getSession.mockResolvedValueOnce(read(login(id)));
    expect((await post()).status).toBe(403);
  }
  const late = Promise.withResolvers();
  getSession.mockReturnValueOnce(late.promise);
  const waiting = post();
  late.resolve(read(login(replacement)));
  expect((await waiting).status).toBe(403);
  expect(dispatch).not.toHaveBeenCalled();
  getSession.mockResolvedValueOnce(read(login(lineage, "rotated"))).mockResolvedValueOnce(read(login(lineage, "newer")));
  expect((await post()).data.id).toBe("receipt");
  expect(dispatch.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${login(lineage, "rotated").access_token}`);
  getSession.mockResolvedValueOnce(read(login(lineage))).mockResolvedValueOnce(read(login(replacement)));
  await expect(postFeedback(client, "get_my_app_feedback", {}, files)).rejects.toThrow("visit changed");
});
