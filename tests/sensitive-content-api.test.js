import { SENSITIVE_DOCUMENT_CHUNK_BYTES, assembleEvidenceLogChunks, chunkContext, decryptInspectedCaseDocument, decryptInspectedEvidenceLogDocument, encryptCaseDocument, encryptEvidenceLogDocument, evidenceLogChunkContext } from "../api/_lib/sensitiveCaseDocuments.js";
import { MEMBER_SUPPORT_RPCS } from "../src/features/memberSupport/contract.js";
import { createMemberSupportAdapter } from "../src/features/memberSupport/adapter.js";
// @vitest-environment node
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import handler from "../api/sensitive-content.js";
import filesHandler from "../api/sensitive-case-files.js";
import { createClient } from "@supabase/supabase-js";
import { encryptSensitive, sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";
import { PORTAL_HOST, PORTAL_ORIGIN } from "./helpers/fictional-provider.js";
import { uploadSensitiveEvidenceLogFile, downloadSensitiveEvidenceLogFile, downloadSensitiveEvidenceLogBytes, uploadSensitiveFormFile, downloadSensitiveFormFile } from "../src/lib/sensitiveContentApi.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
// tests/setup.js already loads the real trusted-backend table through the demo
// data; reset the registry so the transport sees the mocked fictional pair.
vi.resetModules();
const { sensitiveContentRpc, uploadSensitiveCaseFile, downloadSensitiveCaseFile, downloadSensitiveCaseBytes, downloadSensitiveFormBytes, sensitiveApiEndpoint } = await import("../src/lib/sensitiveContentApi.js");
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
vi.mock("../api/_lib/sensitiveStorage.js", () => ({ createSensitiveStorage: (...args) => createClient(...args).storage.from("case-files") }));
const organization = randomUUID(), id = randomUUID();
let rows, result, client;
function response() { return { status(code) { this.code = code; return this; }, setHeader(name, value) { this.headers ??= {}; this.headers[name] = value; return this; }, end(body) { this.body = Buffer.isBuffer(body) ? Buffer.from(body) : JSON.parse(body); } }; }
async function call(body, headers = {}, target = handler, method = "POST") {
  const res = response();
  await target({ method, headers: { host: PORTAL_HOST, authorization: "Bearer caller-token", ...headers }, body }, res);
  return res;
}
beforeEach(() => {
  vi.stubEnv("SENSITIVE_DATA_KEYS", JSON.stringify({ v1: randomBytes(32).toString("base64") }));
  vi.stubEnv("SENSITIVE_DATA_ACTIVE_KEY", "v1");
  rows = []; result = { id };
  const chain = {};
  for (const name of ["select", "eq", "order", "limit", "in", "gt", "delete"]) chain[name] = vi.fn(() => chain);
  chain.then = (resolve) => Promise.resolve({ data: rows, error: null }).then(resolve);
  chain.single = vi.fn(async () => ({ data: rows[0], status: rows.length ? 200 : 406, error: rows.length ? null : { code: "PGRST116" } }));
  client = { auth: { getUser: vi.fn(async () => ({ data: { user: { id } } })) }, rpc: vi.fn(async (operation) => ({ data: operation === "sensitive_data_organization" ? organization : operation === "stage_sensitive_write" ? id : result, error: null })), from: vi.fn(() => chain) };
  vi.mocked(createClient).mockReturnValue(client);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
it("sends ciphertext to existing caller-authorized RPCs and returns no envelope", async () => {
  const res = await call({ operation: "create_member_accommodation_request", args: { p_idempotency_key: id, p_description: "Synthetic private content", p_request_type: "schedule" } });
  expect(res.code).toBe(200);
  const [name, args] = client.rpc.mock.calls[2];
  expect(name).toBe("write_sensitive_content");
  expect(args.p_arguments.p_description).toBe("[encrypted]");
  expect(JSON.stringify(args)).not.toContain("Synthetic private content");
  expect(createClient.mock.calls[0][2].global.headers.Authorization).toBe("Bearer caller-token");
  expect(res.headers["Cache-Control"]).toBe("no-store");
});
// #16388: the token names no address here; the sign-in service names the shared demo person.
it("answers practice to a shared demo person before their words are staged", async () => {
  const write = { operation: "create_member_accommodation_request", args: { p_idempotency_key: id, p_description: "Fictional words", p_request_type: "schedule" } };
  client.auth.getUser.mockResolvedValueOnce({ data: { user: { id, email: "Darnell.Foster@example.invalid" } } });
  const practice = await call(write);
  expect([practice.code, practice.body]).toEqual([403, { error: "practice-only", hint: "shared-demo-practice-only" }]);
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["sensitive_data_organization"]);
  client.auth.getUser.mockResolvedValueOnce({ data: { user: { id, email: "a.member@example.org" } } });
  expect((await call(write)).code).toBe(200);
  expect(client.rpc.mock.calls.map(([name]) => name)).toContain("stage_sensitive_write");
});
it("decrypts only returned authorized rows and rejects plaintext legacy reads", async () => {
  expect(MEMBER_SUPPORT_RPCS.snapshot).toBe("get_member_support_workspace");
  const row = { id, organization_id: organization, description: "[encrypted]", staff_note: "", encrypted_content: { description: encryptSensitive(Buffer.from("private detail"), { organization, record: id, field: "description", purpose: "member_accommodation_requests" }, sensitiveKeyring()) } };
  rows = [row]; result = { accommodations: [{ id }] };
  const res = await call({ operation: "get_member_support_workspace" });
  expect(res.body.data.accommodations[0].description).toBe("private detail");
  rows = [];
  expect((await call({ operation: "get_member_support_workspace" })).body.data.accommodations[0].contentError).toBe("sensitive-content-unavailable");
  rows = [{ ...row, encrypted_content: {}, description: "legacy plaintext" }];
  expect((await call({ operation: "get_member_support_workspace" })).body.data.accommodations[0].contentError).toBe("sensitive-content-unavailable");
});
it.each([
  [403, "42501", "mfa required", 403],
  [403, "42501", "membership required", 403],
  [401, "PGRST303", "expired", 403],
  [503, "42501", "mfa required", 503],
  [500, "57014", "timeout", 503],
  [403, "", "unknown upstream response", 503],
])("reports only a definite workspace refusal (%i, %s, %s) without disclosing its details", async (status, code, message, expected) => {
  client.rpc.mockResolvedValueOnce({ data: organization, error: null })
    .mockResolvedValueOnce({ status, error: { code, message, details: "private detail" } });
  const res = await call({ operation: "get_member_support_workspace", args: { p_selected_hat: "steward" } });
  expect(res.code).toBe(expected);
  expect(res.body).toEqual({ error: expected === 403 ? "not-authorized" : "sensitive-data-key-or-backfill-unavailable" });
  expect(client.rpc).toHaveBeenCalledTimes(2);
});
// #16562: real workspace handler, transport and adapter. Only the database
// replies, session and local HTTP bridge are synthetic.
const workspaceActor = { userId: id, selectedOrganizationId: organization, membershipStatus: "active",
  selectedHat: "steward", chapterRoles: ["steward"], mfaSatisfied: true };
const workspaceClient = { rpc: vi.fn(), auth: { getSession: async () => ({ data: { session: { access_token: "caller-token" } } }) } };

it.each([
  ["workspace", 403, "42501", "mfa required", "mfa-required", "mfa_required"],
  ["scope", 403, "42501", "mfa required", "mfa-required", "mfa_required"],
  ["workspace", 403, "42501", "authentication required", "not-authorized", "unauthorized"],
  ["workspace", 403, "42501", "active membership required", "not-authorized", "unauthorized"],
  ["workspace", 403, "42501", "staff role and MFA required", "not-authorized", "unauthorized"],
  ["workspace", 401, "PGRST303", "mfa required", "not-authorized", "unauthorized"],
  ["scope", 401, "PGRST301", "expired", "not-authorized", "unauthorized"],
  ["workspace", 403, "PGRST301", "mfa required", "not-authorized", "unauthorized"],
  ["workspace", 503, "42501", "mfa required", "sensitive-data-key-or-backfill-unavailable", "error"],
  ["scope", 503, "42501", "step-up required", "sensitive-data-read-unavailable", "error"],
  ["scope", 403, "", "unknown gateway", "sensitive-data-read-unavailable", "error"],
])("sealed workspace challenge: %s %i %s %s", async (stage, status, code, message, reason, state) => {
  const failure = { status, error: { code, message, details: "private detail", hint: "private hint" } };
  if (stage === "workspace") client.rpc.mockResolvedValueOnce({ data: organization });
  client.rpc.mockResolvedValueOnce(failure);
  let res;
  vi.stubGlobal("fetch", async (_url, init) => {
    res = await call(JSON.parse(init.body), { authorization: init.headers.Authorization });
    return new Response(JSON.stringify(res.body), { status: res.code });
  });
  const workspace = await createMemberSupportAdapter(workspaceClient).load(workspaceActor);
  expect(workspace.state).toBe(state);
  expect(workspace.emergencyChecklists).toEqual([]);
  expect(res.code).toBe(state === "error" ? 503 : status);
  if (status === 401) expect(workspace.refusal).toBe("sign-in");
  expect(res.body).toEqual({ error: reason });
  expect(client.rpc).toHaveBeenCalledTimes(stage === "workspace" ? 2 : 1);
});

it.each([
  [403, "mfa-required", "mfa_required"],
  [403, "not-authorized", "unauthorized"],
  [401, "not-authorized", "unauthorized"],
  [503, "mfa-required", "error"],
  [503, "step-up-required", "error"],
])("sealed workspace challenge: HTTP %i %s ignores untrusted detail", async (status, error, state) => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error, detail: "mfa-required", message: "private" }), { status }));
  const workspace = await createMemberSupportAdapter(workspaceClient).load(workspaceActor);
  expect(workspace.state).toBe(state);
  expect(JSON.stringify(workspace)).not.toContain("private");
});

it.each(["step-up required", "mfa required"])("sealed workspace challenge: old clients still receive a generic refusal for %s", async (message) => {
  client.rpc.mockResolvedValueOnce({ data: organization }).mockResolvedValueOnce({ status: 403, error: { code: "42501", message } });
  const res = await call({ operation: MEMBER_SUPPORT_RPCS.snapshot, args: { p_selected_hat: "steward" } });
  expect(res.code).toBe(403);
  expect(res.body).toEqual({ error: "not-authorized" });
});

// #13791: the worn hat reaches get_member_support_workspace(p_selected_hat).
// A request with no hat (an app build from before the change) keeps the
// zero-argument read, and until the worn-hat read is applied to the database a
// hat request falls back to it; any other hat is refused before any read.
it("sends the worn hat to the member support read and falls back only while it is missing", async () => {
  result = { accommodations: [] };
  const snapshotCalls = () => client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace");
  expect((await call({ operation: "get_member_support_workspace", args: { p_selected_hat: "member" } })).code).toBe(200);
  expect(snapshotCalls()).toEqual([["get_member_support_workspace", { p_selected_hat: "member" }]]);

  client.rpc.mockClear();
  expect((await call({ operation: "get_member_support_workspace", args: {} })).code).toBe(200);
  expect(snapshotCalls()).toEqual([["get_member_support_workspace"]]);

  for (const code of ["PGRST202", "42883"]) {
    client.rpc.mockClear();
    client.rpc.mockImplementation(async (operation, args) => operation === "sensitive_data_organization" ? { data: organization, error: null }
      : args ? { data: null, error: { code, message: "missing" } } : { data: result, error: null });
    expect((await call({ operation: "get_member_support_workspace", args: { p_selected_hat: "steward" } })).code).toBe(200);
    expect(snapshotCalls()).toEqual([["get_member_support_workspace", { p_selected_hat: "steward" }], ["get_member_support_workspace"]]);
  }

  // Any other refusal is not a missing function: no second read.
  client.rpc.mockClear();
  client.rpc.mockImplementation(async (operation, args) => operation === "sensitive_data_organization" ? { data: organization, error: null }
    : args ? { data: null, error: { code: "42501", message: "mfa required" } } : { data: result, error: null });
  expect((await call({ operation: "get_member_support_workspace", args: { p_selected_hat: "steward" } })).code).not.toBe(200);
  expect(snapshotCalls()).toHaveLength(1);

  for (const hat of ["president", "", null, 7, ["steward"]]) {
    client.rpc.mockClear();
    expect((await call({ operation: "get_member_support_workspace", args: { p_selected_hat: hat } })).code).toBe(400);
    expect(snapshotCalls()).toEqual([]);
  }
});
it("rejects foreign scope, absent keys, unknown operations and browser origin before disclosure", async () => {
  client.rpc.mockResolvedValue({ status: 403, error: { message: "denied" } });
  expect((await call({ operation: "list_retaliation", args: { caseId: id } })).code).toBe(403);
  expect((await call({ operation: "arbitrary" })).code).toBe(400);
  expect((await call({}, { origin: "https://foreign.invalid" })).code).toBe(403);
  expect((await call({}, {}, handler, "GET")).code).toBe(405);
  vi.stubEnv("SENSITIVE_DATA_KEYS", "");
  expect((await call({ operation: "get_member_support_workspace" })).body).toEqual({ error: "sensitive-data-key-or-backfill-unavailable" });
});
it("does not log upstream errors or return secret-bearing database failures", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  client.rpc.mockRejectedValue(new Error("synthetic-private-value-and-token"));
  const res = await call({ operation: "get_member_support_workspace" });
  expect(JSON.stringify(res.body)).not.toContain("synthetic-private-value");
  expect(spy).not.toHaveBeenCalled(); spy.mockRestore();
});
it("document endpoint authorizes target before upload and rejects missing metadata on reads", async () => {
  client.rpc.mockResolvedValue({ status: 403, error: { code: "42501" } });
  expect((await call({ action: "upload", fileId: id, bytes: "dGVzdA==" }, {}, filesHandler)).code).toBe(403);
  expect((await call({ action: "read", fileId: id }, {}, filesHandler)).code).toBe(403);
  expect((await call({ action: "read", fileId: "invalid" }, {}, filesHandler)).code).toBe(400);
  expect((await call({ action: "upload", fileId: id, bytes: "x".repeat(4 * 1024 * 1024 + 1) }, {}, filesHandler)).code).toBe(413);
});
it.each([[0, ""], [503, "PGRST000"], [500, "57014"]])("answers a check that got no verdict (status %i, code %s) as unavailable, never as a refusal", async (status, code) => {
  const lost = { data: null, status, error: { code } };
  client.rpc.mockResolvedValue(lost);
  expect(await call({ operation: "get_member_support_workspace" })).toMatchObject({ code: 503, body: { error: "sensitive-data-read-unavailable" } });
  expect(await call({ action: "upload", fileId: id, bytes: "dGVzdA==" }, {}, filesHandler)).toMatchObject({ code: 503, body: { error: "sensitive-document-unavailable" } });
  client.from().single.mockResolvedValue(lost);
  expect(await call({ action: "read", fileId: id }, {}, filesHandler)).toMatchObject({ code: 503, body: { error: "sensitive-document-unavailable" } });
});
it.each([[0, "", 503, "sensitive-data-write-unavailable"], [500, "P0002", 403, "sensitive-data-write-refused"], [403, "42501", 403, "sensitive-data-write-refused"]])(
  "answers an ordinary write that gave status %i and code %s with %i", async (status, code, expected, error) => {
    client.rpc.mockImplementation(async (name) => name === "write_sensitive_content" ? { data: null, status, error: { code } }
      : { data: name === "sensitive_data_organization" ? organization : id, error: null });
    expect(await call({ operation: "create_member_accommodation_request", args: { p_idempotency_key: id, p_description: "Synthetic", p_request_type: "schedule" } }))
      .toMatchObject({ code: expected, body: { error } });
  });
it("web/native transports carry only bearer auth to approved API origins", async () => {
  const transport = { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: "synthetic-token" } } })) } };
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ data: { id } }) })); vi.stubGlobal("fetch", fetcher);
  expect((await sensitiveContentRpc(transport, "create_member_accommodation_request", {}, PORTAL_ORIGIN)).data).toEqual({ id });
  expect(fetcher.mock.calls[0][0]).toBe(`${PORTAL_ORIGIN}/api/sensitive-content`);
  expect(fetcher.mock.calls[0][1].headers.Authorization).toBe("Bearer synthetic-token");
  expect(() => sensitiveApiEndpoint("/api/sensitive-content", "https://foreign.invalid")).toThrow();
  fetcher.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
  expect((await sensitiveContentRpc(transport, "get_member_support_workspace")).error.code).toBe("SENSITIVE_DATA_UNAVAILABLE");
  fetcher.mockResolvedValue({ ok: true, json: async () => ({ fileId: id, status: "uploaded" }) });
  expect(await uploadSensitiveCaseFile(transport, id, new Blob(["bytes"]))).toEqual({ error: null });
  expect(JSON.parse(fetcher.mock.calls.at(-1)[1].body)).toEqual({ action: "upload", fileId: id, bytes: "Ynl0ZXM=" });
  fetcher.mockResolvedValue(new Response("bytes", { headers: { "X-Sensitive-Data-Version": id, "X-Sensitive-Total-Bytes": "5", "Content-Type": "text/plain" } }));
  expect(await (await downloadSensitiveCaseFile(transport, id)).text()).toBe("bytes");
  const nativeFetch = vi.fn(async () => new Response(new Uint8Array([1, 2]), { headers: { "X-Sensitive-Data-Version": id, "X-Sensitive-Total-Bytes": "2" } }));
  expect(new Uint8Array(await downloadSensitiveCaseBytes(transport, id, PORTAL_ORIGIN, nativeFetch))).toEqual(new Uint8Array([1, 2]));
  expect(nativeFetch.mock.calls.at(-1)[0]).toBe(`${PORTAL_ORIGIN}/api/sensitive-case-files`);
  // A sealed form attachment's bytes, for the phone, read from the form route (#8699).
  expect(new Uint8Array(await downloadSensitiveFormBytes(transport, id, PORTAL_ORIGIN, nativeFetch))).toEqual(new Uint8Array([1, 2]));
  expect(nativeFetch.mock.calls.at(-1)[0]).toBe(`${PORTAL_ORIGIN}/api/sensitive-form-files`);
  fetcher.mockImplementation(async () => new Response(JSON.stringify({ error: "file-recheck-required" }), { status: 409, headers: { "content-type": "application/json" } }));
  await expect(downloadSensitiveCaseFile(transport, id)).rejects.toMatchObject({ staleVerdict: true });
});
it.each([0, 1, 2])("stops a retired case upload after %i chunks without finishing", async (chunkCount) => {
  let current = true;
  const cancelled = new DOMException("Scope changed", "AbortError");
  const actions = [];
  const transport = { auth: { getSession: async () => {
    if (chunkCount === 0) current = false;
    return { data: { session: { access_token: "synthetic-token" } } };
  } } };
  vi.stubGlobal("fetch", vi.fn(async (_url, { body }) => {
    const { action, index } = JSON.parse(body);
    actions.push(action);
    return { ok: true, json: async () => {
      if (actions.length === chunkCount) current = false;
      return { fileId: id, status: "chunk", index };
    } };
  }));

  await expect(uploadSensitiveCaseFile(transport, id, new Blob([new Uint8Array(1024 * 1024 + 1)]), "", {
    assertScopeCurrent() { if (!current) throw cancelled; },
  })).rejects.toBe(cancelled);
  expect(actions).toEqual(Array(chunkCount).fill("chunk"));
});

it.each([undefined, true, false])("accepts a synchronous scope guard returning %s", async (allowed) => {
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ fileId: id, status: "uploaded" }) }));
  vi.stubGlobal("fetch", fetcher);
  const pending = uploadSensitiveCaseFile(transport, id, new Blob(["bytes"]), "", { assertScopeCurrent: () => allowed });
  if (allowed === false) {
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  } else {
    await expect(pending).resolves.toEqual({ error: null });
    expect(fetcher).toHaveBeenCalledOnce();
  }
});

it.each([["assertScopeCurrent", "stale"], ["assertUploadScopeCurrent", "aborted"]])("sends no bytes when %s resolves %s", async (guard, outcome) => {
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const live = Promise.withResolvers();
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const pending = uploadSensitiveCaseFile(transport, id, new Blob(["bytes"]), "", {
    signal: controller.signal,
    [guard]() { started.resolve(); return live.promise; },
  });
  await started.promise;
  expect(fetcher).not.toHaveBeenCalled();
  if (outcome === "aborted") controller.abort();
  live.resolve(outcome === "aborted");
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).not.toHaveBeenCalled();
});

it("passes cancellation to a chunk already in flight and sends no more bytes", async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const fetcher = vi.fn(async (_url, { signal }) => {
    started.resolve(signal);
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  });
  vi.stubGlobal("fetch", fetcher);
  const pending = uploadSensitiveCaseFile(transport, id, new Blob([new Uint8Array(1024 * 1024 + 1)]), "", { signal: controller.signal });
  expect(await started.promise).toBe(controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("uploads only ciphertext, records metadata once, and decrypts a caller-authorized Storage read", async () => {
  const plaintext = Buffer.from("Synthetic grievance evidence");
  const row = { id, organization_id: organization, size_bytes: plaintext.length, object_name: "authorized/path.txt", mime_type: "text/plain", member_cases: { organization_id: organization } };
  let stored;
  client.rpc.mockImplementation(async (operation, args) => {
    if (operation === "sensitive_case_upload_target") return { data: row };
    if (operation === "sensitive_case_inspection_metadata") return { data: row };
    if (operation === "set_sensitive_case_envelope") { row.encrypted_content = args.p_envelope; return { data: true }; }
    return { data: organization };
  });
  const upload = vi.fn(async (_path, bytes) => { stored = Buffer.from(bytes); return { error: null }; });
  const download = vi.fn(async () => ({ data: new Blob([stored]), error: null }));
  client.storage = { from: vi.fn(() => ({ upload, download })) };
  expect((await call({ action: "upload", fileId: id, bytes: plaintext.toString("base64") }, {}, filesHandler)).code).toBe(200);
  expect(stored.equals(plaintext)).toBe(false);
  expect(stored.length).toBe(plaintext.length);
  expect(row.encrypted_content.payload).not.toHaveProperty("ciphertext");
  rows = [row];
  const attemptId = randomUUID();
  expect(await decryptInspectedCaseDocument({ url: "https://test.invalid", serviceRoleKey: "synthetic", surface: "saas" }, { fileId: id, attemptId, objectName: row.object_name }, stored)).toEqual(plaintext);
  expect(client.rpc).toHaveBeenCalledWith("sensitive_case_inspection_metadata", { p_file_id: id, p_attempt_id: attemptId });
  const read = await call({ action: "read", fileId: id }, {}, filesHandler);
  expect(read.code).toBe(200);
  expect(read.body).toEqual(plaintext);
  expect(read.headers["Cache-Control"]).toBe("no-store");
  expect(download).toHaveBeenCalledWith(row.object_name);
  stored[0] ^= 1;
  expect((await call({ action: "read", fileId: id }, {}, filesHandler)).code).toBe(503);
  client.rpc.mockResolvedValue({ data: false });
  expect((await call({ action: "upload", fileId: id, bytes: plaintext.toString("base64") }, {}, filesHandler)).code).toBe(403);
});
it.each(["error", "absent", "file", "path", "ciphertext"])("refuses unavailable or mismatched inspection metadata: %s", async (failure) => {
  const target = { fileId: id, attemptId: randomUUID(), objectName: "synthetic/path" };
  const row = { id, object_name: target.objectName, size_bytes: 4, organization_id: organization, encrypted_content: {} };
  if (failure === "file") row.id = randomUUID();
  if (failure === "path") row.object_name = "synthetic/other";
  client.rpc.mockResolvedValue({ data: failure === "absent" ? null : row, error: failure === "error" ? { code: "42501" } : null });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(decryptInspectedCaseDocument({ url: "https://test.invalid", serviceRoleKey: "synthetic", surface: "saas" }, target, Buffer.from("test")))
    .rejects.toThrow(failure === "ciphertext" ? "sensitive-data-key-or-ciphertext-unavailable" : "sensitive-document-unavailable");
  expect(client.from).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
  log.mockRestore();
});
it("opens an inspected evidence-log file only under its own purpose and file binding (#14375)", async () => {
  const plaintext = Buffer.from("Synthetic pay stub");
  const ring = sensitiveKeyring("saas");
  const row = { id, organization_id: organization, size_bytes: plaintext.length, object_name: "evidence/path.pdf" };
  const sealed = encryptEvidenceLogDocument(plaintext, row, ring);
  const backend = { url: "https://test.invalid", serviceRoleKey: "synthetic", surface: "saas" };
  const target = { fileId: id, attemptId: randomUUID(), objectName: row.object_name };
  client.rpc.mockResolvedValue({ data: { ...row, encrypted_content: sealed.envelope }, error: null });
  expect(await decryptInspectedEvidenceLogDocument(backend, target, sealed.ciphertext)).toEqual(plaintext);
  expect(client.rpc).toHaveBeenCalledWith("sensitive_evidence_log_inspection_metadata", { p_file_id: id, p_attempt_id: target.attemptId });
  client.rpc.mockResolvedValue({ data: { ...row, object_name: "evidence/other.pdf", encrypted_content: sealed.envelope }, error: null });
  await expect(decryptInspectedEvidenceLogDocument(backend, target, sealed.ciphertext)).rejects.toThrow("sensitive-document-unavailable");
  client.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
  await expect(decryptInspectedEvidenceLogDocument(backend, target, sealed.ciphertext)).rejects.toThrow("sensitive-document-unavailable");
});
it("assembles sealed evidence-log chunks in order and refuses a missing, foreign-purpose or out-of-range chunk (#14375)", async () => {
  const ring = sensitiveKeyring("saas");
  const size = SENSITIVE_DOCUMENT_CHUNK_BYTES + 3;
  const plaintext = randomBytes(size);
  const row = { id, organization_id: organization, size_bytes: size };
  const seal = (index, context = evidenceLogChunkContext) => ({ chunk_index: index,
    envelope: encryptSensitive(plaintext.subarray(index * SENSITIVE_DOCUMENT_CHUNK_BYTES, (index + 1) * SENSITIVE_DOCUMENT_CHUNK_BYTES), context(row, index), ring) });
  const serviceWith = (data) => {
    const chain = {};
    for (const name of ["select", "eq", "gt", "order"]) chain[name] = vi.fn(() => chain);
    chain.then = (resolve) => Promise.resolve({ data, error: null }).then(resolve);
    return { from: vi.fn(() => chain) };
  };
  const service = serviceWith([seal(0), seal(1)]);
  expect((await assembleEvidenceLogChunks(service, row, ring)).equals(plaintext)).toBe(true);
  expect(service.from).toHaveBeenCalledWith("sensitive_evidence_log_chunks");
  await expect(assembleEvidenceLogChunks(serviceWith([seal(0)]), row, ring)).rejects.toThrow("sensitive-document-incomplete");
  await expect(assembleEvidenceLogChunks(serviceWith([seal(1), seal(0)]), row, ring)).rejects.toThrow("sensitive-document-incomplete");
  await expect(assembleEvidenceLogChunks(serviceWith([seal(0), seal(1, chunkContext)]), row, ring)).rejects.toThrow();
  expect(evidenceLogChunkContext(row, 9).purpose).toBe("evidence-log-document-chunk-j");
  for (const index of [-1, 10, 1.5]) expect(() => evidenceLogChunkContext(row, index)).toThrow("sensitive-document-chunk-refused");
  expect(() => chunkContext(row, 10)).toThrow("sensitive-document-chunk-refused");
});
it("lists and decrypts retaliation rows using the server-derived organization and rejects malformed or revoked requests", async () => {
  rows = [{ id, organization_id: organization, protected_activity: "[encrypted]", encrypted_content: {
    protected_activity: encryptSensitive(Buffer.from("Synthetic protected activity"), { organization, record: id, field: "protected_activity", purpose: "casework_retaliation_reports" }, sensitiveKeyring()),
  } }];
  const res = await call({ operation: "list_retaliation", args: { caseId: id } });
  expect(res.code).toBe(200);
  expect(res.body.data.reports[0].protected_activity).toBe("Synthetic protected activity");
  expect((await call({ operation: "list_retaliation", args: { caseId: "bad" } })).code).toBe(400);
  expect((await call({ operation: "create_member_accommodation_request", args: { p_description: "" } })).code).toBe(400);
  expect((await call({ operation: "list_retaliation" }, { authorization: "", origin: PORTAL_ORIGIN })).code).toBe(401);
  vi.stubEnv("SENSITIVE_DATA_REVOKED_ORGANIZATIONS", JSON.stringify([organization]));
  // #15493: a revoked key is a refusal, so the hub clears what was already open.
  expect((await call({ operation: "list_retaliation", args: { caseId: id } })).code).toBe(403);
});
it.each([
  [0, "", 503, "sensitive-data-write-unavailable", "SENSITIVE_DATA_UNAVAILABLE"],
  [502, "42501", 503, "sensitive-data-write-unavailable", "SENSITIVE_DATA_UNAVAILABLE"],
  [503, "22023", 503, "sensitive-data-write-unavailable", "SENSITIVE_DATA_UNAVAILABLE"],
  [504, "", 503, "sensitive-data-write-unavailable", "SENSITIVE_DATA_UNAVAILABLE"],
  [403, "unrecognized", 503, "sensitive-data-write-unavailable", "SENSITIVE_DATA_UNAVAILABLE"],
  [403, "42501", 403, "retaliation-write-refused", "access"],
  [400, "22023", 400, "invalid-input", "invalid"],
])("maps upstream retaliation write status %i and code %s to its proven outcome", async (status, code, expectedStatus, error, clientCode) => {
  client.rpc.mockImplementation(async (name) => {
    if (name === "sensitive_data_organization") return { data: organization };
    if (name === "stage_sensitive_write") return { data: id };
    expect(name).toBe("write_sensitive_content");
    return { data: null, status, error: { code } };
  });
  const operation = "casework_submit_retaliation_report";
  const args = { p_idempotency_key: id, p_management_person: "Supervisor", p_protected_activity: "Raised a concern", p_adverse_action: "Shift removed" };
  const res = await call({ operation, args });
  expect(res.code).toBe(expectedStatus);
  expect(res.body).toEqual({ error });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(res.body), { status: res.code })));
  expect((await sensitiveContentRpc(null, operation, args, "", "caller-token", true)).error.code).toBe(clientCode);
});
// #15493: an organization whose encryption key was revoked is not an outage. The
// hub keeps pattern names and notes that were already open through an outage, so
// a revoked key must answer as a refusal and the hub clears them.
it("answers a pattern read for an organization whose key was revoked as a refusal", async () => {
  vi.stubEnv("SENSITIVE_DATA_REVOKED_ORGANIZATIONS", JSON.stringify([organization]));
  const args = { chapterId: "synthetic-chapter" };
  const res = await call({ operation: "list_patterns", args });
  expect(res.code).toBe(403);
  expect(res.body).toEqual({ error: "not-authorized" });
  expect(client.from).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(res.body), { status: res.code })));
  expect((await sensitiveContentRpc(null, "list_patterns", args, "", "caller-token", true)).error.code).toBe("access");
});
// #15481: the phone's casework hub keeps unsaved drafts through an outage and
// clears them on a refusal, so the pattern read must tell the two apart.
it.each([
  [0, "", 503, "SENSITIVE_DATA_UNAVAILABLE"],
  [500, "57014", 503, "SENSITIVE_DATA_UNAVAILABLE"],
  [502, undefined, 503, "SENSITIVE_DATA_UNAVAILABLE"],
  [504, "42501", 503, "SENSITIVE_DATA_UNAVAILABLE"],
  [403, "unrecognized", 503, "SENSITIVE_DATA_UNAVAILABLE"],
  [403, "42501", 403, "access"],
  [401, "42501", 403, "access"],
  [401, "PGRST301", 403, "access"],
  [401, "PGRST303", 403, "access"],
  [200, null, 403, "access"],
])("answers a pattern read whose scope check gave status %i and code %s with its proven outcome", async (status, code, expectedStatus, clientCode) => {
  client.rpc.mockResolvedValue({ data: null, status, error: code === null ? null : { code } });
  const args = { chapterId: "synthetic-chapter" };
  const res = await call({ operation: "list_patterns", args });
  expect(res.code).toBe(expectedStatus);
  expect(client.from).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(res.body), { status: res.code })));
  expect((await sensitiveContentRpc(null, "list_patterns", args, "", "caller-token", true)).error.code).toBe(clientCode);
});
it("document method, authentication and origin failures never start a privileged operation", async () => {
  expect((await call({}, {}, filesHandler, "GET")).code).toBe(405);
  expect((await call({}, { authorization: "", origin: PORTAL_ORIGIN }, filesHandler)).code).toBe(401);
  expect((await call({}, { origin: "https://foreign.invalid" }, filesHandler)).code).toBe(403);
  expect(createClient).not.toHaveBeenCalled();
});

it("isolates corrupt accommodation records and hydrates beyond the PostgREST 1000-row cap", async () => {
  rows = Array.from({ length: 1001 }, () => {
    const record = randomUUID();
    return { id: record, organization_id: organization, description: "[encrypted]", staff_note: "", encrypted_content: { description: encryptSensitive(Buffer.from("Synthetic private detail"), { organization, record, field: "description", purpose: "member_accommodation_requests" }, sensitiveKeyring()) } };
  });
  result = { accommodations: rows.map(({ id }) => ({ id })), unrelated: "available" };
  const chain = client.from();
  let ids;
  chain.in = vi.fn((_column, values) => { ids = values; return chain; });
  chain.then = (resolve) => Promise.resolve({ data: ids ? rows.filter((r) => ids.includes(r.id)) : rows.slice(0,1000), error: null }).then(resolve);
  const large = await call({ operation: "get_member_support_workspace" });
  expect(large.code).toBe(200);
  expect(large.body.data.accommodations[1000].description).toBe("Synthetic private detail");
  rows[0].encrypted_content.description.payload = {};
  const damaged = await call({ operation: "get_member_support_workspace" });
  expect(damaged.code).toBe(200);
  expect(damaged.body.data.unrelated).toBe("available");
  expect(damaged.body.data.accommodations[0]).toMatchObject({ contentError: "sensitive-content-unavailable", description: "Content unavailable", staffNote: "" });
  expect(damaged.body.data.accommodations[1000].description).toBe("Synthetic private detail");
});

it("transports the existing 10 MiB contract as bounded encrypted chunks and bounded reads", async () => {
  const size = 10 * 1024 * 1024;
  const plaintext = Buffer.alloc(size, 97);
  const row = { id, organization_id: organization, size_bytes: size, object_name: "synthetic/chunked.txt", mime_type: "text/plain", member_cases: { organization_id: organization } };
  const chunks = new Map(); let stored;
  const chain = client.from();
  chain.upsert = vi.fn(async (part) => { chunks.set(part.chunk_index,part); return { error: null }; });
  const storage = { upload: vi.fn(async (_path, bytes) => { stored = Buffer.from(bytes); return { error: null }; }), download: vi.fn(async () => ({ data: new Blob([stored]) })) };
  client.storage = { from: () => storage };
  client.from.mockImplementation((table) => {
    if (table === "sensitive_case_chunks") {
      const chunkChain = { ...chain };
      for (const name of ["select","eq","gt","order","delete"]) chunkChain[name] = () => chunkChain;
      chunkChain.then = (resolve) => Promise.resolve({ data: [...chunks.values()].sort((a,b) => a.chunk_index-b.chunk_index) }).then(resolve);
      return chunkChain;
    }
    return chain;
  });
  client.rpc.mockImplementation(async (operation,args) => {
    if (operation === "sensitive_case_upload_target") return { data: row };
    if (operation === "set_sensitive_case_envelope") { row.encrypted_content=args.p_envelope; return { data: true }; }
    return { data: organization };
  });
  const requests = [];
  vi.stubGlobal("fetch",vi.fn(async (_url, init) => {
    expect(init.body.length).toBeLessThan(1500000);
    const body = JSON.parse(init.body); requests.push(body.action);
    const reply = await call(body,{},filesHandler);
    return new Response(Buffer.isBuffer(reply.body) ? reply.body : JSON.stringify(reply.body), { status:reply.code, headers:reply.headers });
  }));
  const transport = { auth: { getSession: async () => ({ data:{session:{access_token:"synthetic-token"}} }) } };
  expect(await uploadSensitiveCaseFile(transport,id,new Blob([plaintext]))).toEqual({error:null});
  expect(requests.filter((x) => x === "chunk")).toHaveLength(10);
  expect(requests.at(-1)).toBe("finish");
  expect(stored.equals(plaintext)).toBe(false);
  expect([...chunks.values()].every((part) => part.envelope.payload.ciphertext !== plaintext.subarray(part.chunk_index * 1024 * 1024,(part.chunk_index + 1) * 1024 * 1024).toString("base64"))).toBe(true);
  rows=[row];
  expect(Buffer.from(await downloadSensitiveCaseBytes(transport,id)).equals(plaintext)).toBe(true);
  expect(requests.filter((x) => x === "read")).toHaveLength(10);
  await expect(uploadSensitiveCaseFile(transport,id,{size:size+1})).rejects.toThrow("10 MiB");
  const savedChunk = chunks.get(0);
  chunks.set(0,{...savedChunk,envelope:{...savedChunk.envelope,purpose:"case-document-chunk-b"}});
  expect((await call({action:"finish",fileId:id},{},filesHandler)).code).toBe(503);
},30000);
it("serves authorized protected pattern labels and routes the staff Scan control through trusted staging", async () => {
  rows = [{ id, organization_id: organization, subject_label: "[encrypted]", encrypted_content: {
    subject_label: encryptSensitive(Buffer.from("Synthetic management label"), { organization, record:id, field:"subject_label", purpose:"casework_retaliation_patterns" }, sensitiveKeyring()),
  } }];
  const read = await call({ operation:"list_patterns",args:{chapterId:"synthetic-chapter"} });
  expect(read.code).toBe(200);
  expect(client.from).toHaveBeenCalledWith("casework_retaliation_patterns");
  const patternQuery = client.from.mock.results[client.from.mock.calls.findIndex(([table]) => table === "casework_retaliation_patterns")].value;
  expect(patternQuery.select).toHaveBeenCalled();
  expect(patternQuery.order).toHaveBeenCalledWith("detected_at", { ascending: false });
  expect(patternQuery.limit).toHaveBeenCalledWith(100);
  expect(patternQuery.delete).not.toHaveBeenCalled();
  expect(client.rpc.mock.calls.some(([name]) => name === "write_sensitive_content")).toBe(false);
  expect(read.body.data[0].subject_label).toBe("Synthetic management label");
  expect(read.body.data[0]).not.toHaveProperty("encrypted_content");
  expect((await call({operation:"casework_scan_retaliation_patterns",args:{p_chapter_id:123}})).code).toBe(400);
  client.rpc.mockImplementation(async (name) => ({ data: name === "sensitive_data_organization" ? organization : name === "sensitive_pattern_source" ? [] : name === "stage_sensitive_write" ? id : 0 }));
  const scanned=await call({operation:"casework_scan_retaliation_patterns",args:{p_chapter_id:"synthetic-chapter"}});
  expect(scanned.code).toBe(200);
  expect(scanned.body).toEqual({data:0});
  expect(client.rpc).toHaveBeenCalledWith("write_sensitive_content",expect.objectContaining({p_operation:"casework_scan_retaliation_patterns",p_ticket:id}));
});

it.each([503, 502, 401, undefined, "timeout", "malformed"])("propagates Storage %s through the real handler to web and native transport as unavailable", async (status) => {
  rows = [{ id, object_name: "synthetic/path", member_cases: { organization_id: organization } }];
  client.storage = { from: () => ({ download: async () => {
    if (status === "timeout") throw new Error("synthetic upstream detail");
    if (status === "malformed") return {};
    return { error: { status, message: "synthetic upstream detail" } };
  } }) };
  const fetcher = async (_url, init) => {
    const reply = await call(JSON.parse(init.body), {}, filesHandler);
    expect(reply.code).toBe(503);
    expect(reply.body).toEqual({ error: "sensitive-document-unavailable" });
    return new Response(JSON.stringify(reply.body), { status: reply.code });
  };
  vi.stubGlobal("fetch", fetcher);
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic" } } }) } };
  await expect(downloadSensitiveCaseFile(transport, id)).rejects.toMatchObject({ staleVerdict: false });
  await expect(downloadSensitiveCaseBytes(transport, id, "https://app.unionground.test", fetcher)).rejects.toMatchObject({ staleVerdict: false });
});

it.each([false, true, null, "error"])("offers recheck only when caller RLS proves a non-current verdict (%s)", async (current) => {
  rows = [{ id, object_name: "synthetic/path" }];
  client.storage = { from: () => ({ download: async () => ({ error: { status: 403 }, failure: "denied" }) }) };
  client.rpc.mockResolvedValue(current === "error" ? { error: { message: "synthetic" } } : { data: current });
  const reply = await call({ action: "read", fileId: id }, {}, filesHandler);
  expect(reply.code).toBe(current === false ? 409 : 503);
  expect(client.rpc).toHaveBeenCalledWith("sensitive_case_read_current", { p_file_id: id });
});
it.each(["timeout", "malformed"])("returns a fixed unavailable response for a Storage %s", async (failure) => {
  rows = [{ id, object_name: "synthetic/path" }];
  client.storage = { from: () => ({ download: async () => { if (failure === "timeout") throw new Error("synthetic upstream detail"); return {}; } }) };
  const reply = await call({ action: "read", fileId: id }, {}, filesHandler);
  expect(reply.code).toBe(503);
  expect(reply.body).toEqual({ error: "sensitive-document-unavailable" });
});

it.each([
  [409, '<html>proxy conflict</html>', 'text/html', false],
  [409, '{"error":"file-recheck-required"', 'application/json', false],
  [409, '{"message":"file-recheck-required"}', 'application/json', false],
  [503, '{"error":"file-recheck-required"}', 'application/json', false],
  [409, '{"error":"file-recheck-required"}', 'application/json', true],
])("web/native transport requires a structured API verdict (%s, %s)", async (status, body, type, staleVerdict) => {
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const fetcher = async () => new Response(body, { status, headers: { "content-type": type } });
  vi.stubGlobal("fetch", fetcher);
  await expect(downloadSensitiveCaseFile(transport, id)).rejects.toMatchObject({ staleVerdict });
  await expect(downloadSensitiveCaseBytes(transport, id, "https://app.unionground.test", fetcher)).rejects.toMatchObject({ staleVerdict });
});

it("reads a multi-megabyte case document from Storage in a single pass", async () => {
  const size = 3 * 1024 * 1024;
  const plaintext = Buffer.alloc(size, 97);
  const row = { id, organization_id: organization, size_bytes: size, object_name: "synthetic/full.txt", mime_type: "text/plain", member_cases: { organization_id: organization } };
  const sealed = encryptCaseDocument(plaintext, row, sensitiveKeyring());
  row.encrypted_content = sealed.envelope;
  const stored = sealed.ciphertext;
  let storageBytes = 0;
  const download = vi.fn(async () => { storageBytes += stored.length; return { data: new Blob([stored]), error: null }; });
  client.storage = { from: vi.fn(() => ({ download })) };
  rows = [row];
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const reply = await call(JSON.parse(init.body), {}, filesHandler);
    return new Response(Buffer.isBuffer(reply.body) ? reply.body : JSON.stringify(reply.body), { status: reply.code, headers: reply.headers });
  }));
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  expect(Buffer.from(await downloadSensitiveCaseBytes(transport, id)).equals(plaintext)).toBe(true);
  expect(download).toHaveBeenCalledTimes(1);
  expect(storageBytes).toBeLessThanOrEqual(stored.length);
  expect(client.from.mock.calls.filter(([table]) => table === "member_case_files")).toHaveLength(1);
  const firstChunk = await call({ action: "read", fileId: id, offset: 0 }, {}, filesHandler);
  expect(firstChunk.body.length).toBe(1024 * 1024);
  expect((await call({ action: "read", fileId: id, offset: "full" }, {}, filesHandler)).body.equals(plaintext)).toBe(true);
});

it("keeps a full read of an oversized case document inside the platform response cap", async () => {
  const size = 6 * 1024 * 1024;
  const plaintext = Buffer.alloc(size, 99);
  const row = { id, organization_id: organization, size_bytes: size, object_name: "synthetic/oversized.txt", mime_type: "text/plain", member_cases: { organization_id: organization } };
  const sealed = encryptCaseDocument(plaintext, row, sensitiveKeyring());
  row.encrypted_content = sealed.envelope;
  client.storage = { from: vi.fn(() => ({ download: vi.fn(async () => ({ data: new Blob([sealed.ciphertext]), error: null })) })) };
  rows = [row];
  const bodies = [];
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const reply = await call(JSON.parse(init.body), {}, filesHandler);
    if (Buffer.isBuffer(reply.body)) bodies.push(reply.body.length);
    return new Response(Buffer.isBuffer(reply.body) ? reply.body : JSON.stringify(reply.body), { status: reply.code, headers: reply.headers });
  }));
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  expect(Buffer.from(await downloadSensitiveCaseBytes(transport, id)).equals(plaintext)).toBe(true);
  expect(Math.max(...bodies)).toBeLessThanOrEqual(4 * 1024 * 1024);
  expect((await call({ action: "read", fileId: id, offset: "full" }, {}, filesHandler)).body.length).toBe(1024 * 1024);
}, 30000);

it("rejects a truncated case-document body rather than returning partial plaintext", async () => {
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const fetcher = vi.fn(async () => new Response(new Uint8Array(100), {
    headers: { "X-Sensitive-Data-Version": id, "X-Sensitive-Total-Bytes": String(3 * 1024 * 1024), "Content-Type": "text/plain" },
  }));
  await expect(downloadSensitiveCaseBytes(transport, id, "", fetcher)).rejects.toThrow("sensitive-document-incomplete");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("falls back to offset windows when a full read returns only the first chunk", async () => {
  const size = 3 * 1024 * 1024;
  const plaintext = Buffer.alloc(size, 98);
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const fetcher = vi.fn(async (_url, init) => {
    const start = JSON.parse(init.body).offset ?? 0;
    return new Response(plaintext.subarray(start, start + 1024 * 1024), {
      headers: { "X-Sensitive-Data-Version": id, "X-Sensitive-Total-Bytes": String(size), "Content-Type": "text/plain" },
    });
  });
  expect(Buffer.from(await downloadSensitiveCaseBytes(transport, id, "", fetcher)).equals(plaintext)).toBe(true);
  expect(JSON.parse(fetcher.mock.calls[0][1].body).offset).toBeUndefined();
  expect(fetcher.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body).offset)).toEqual([1024 * 1024, 2 * 1024 * 1024]);
});

it("carries the evidence-log kind on its upload and read, and refuses a resized part even when the stream will not cancel (#14375)", async () => {
  const transport = { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: "synthetic-token" } } })) } };
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ fileId: id, status: "uploaded" }) })); vi.stubGlobal("fetch", fetcher);
  expect(await uploadSensitiveEvidenceLogFile(transport, id, new Blob(["bytes"]))).toEqual({ error: null });
  expect(fetcher.mock.calls.at(-1)[0]).toBe("/api/sensitive-case-files");
  expect(JSON.parse(fetcher.mock.calls.at(-1)[1].body)).toEqual({ action: "upload", fileId: id, kind: "evidence_log", bytes: "Ynl0ZXM=" });
  fetcher.mockResolvedValue(new Response("bytes", { headers: { "X-Sensitive-Data-Version": id, "X-Sensitive-Total-Bytes": "5", "Content-Type": "text/plain" } }));
  const blob = await downloadSensitiveEvidenceLogFile(transport, id);
  expect(await blob.text()).toBe("bytes");
  expect(blob.type).toBe("text/plain");
  expect(JSON.parse(fetcher.mock.calls.at(-1)[1].body)).toEqual({ kind: "evidence_log", action: "read", fileId: id });
  const cancel = vi.fn(async () => { throw new Error("stream already closed"); });
  fetcher.mockResolvedValue({ ok: true, body: { cancel }, headers: new Headers({ "X-Sensitive-Data-Version": id, "X-Sensitive-Total-Bytes": "0" }) });
  await expect(downloadSensitiveEvidenceLogFile(transport, id)).rejects.toThrow("sensitive-document-size-changed");
  fetcher.mockResolvedValue({ ok: true, body: { cancel }, headers: new Headers({ "X-Sensitive-Data-Version": id, "X-Sensitive-Total-Bytes": "5", "Content-Length": "6" }) });
  await expect(downloadSensitiveEvidenceLogFile(transport, id)).rejects.toThrow("sensitive-document-size-changed");
  expect(cancel).toHaveBeenCalledTimes(2);
});

it("refuses an over-budget Content-Length before buffering", async () => {
  const client = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const arrayBuffer = vi.fn();
  const fetcher = async () => ({ ok: true, arrayBuffer, headers: new Headers({
    "X-Sensitive-Total-Bytes": "5", "X-Sensitive-Data-Version": "same-version", "Content-Length": "6",
  }) });
  await expect(downloadSensitiveCaseBytes(client, id, "", fetcher, undefined, { maxBytes: 5 })).rejects.toThrow("sensitive-document-size-changed");
  expect(arrayBuffer).not.toHaveBeenCalled();
});

it("cancels an oversized stream even when the length headers claim it fits", async () => {
  const client = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const cancel = vi.fn();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.of(1, 2, 3));
      controller.enqueue(Uint8Array.of(4, 5, 6));
    },
    cancel,
  });
  const fetcher = async () => new Response(body, { headers: {
    "X-Sensitive-Total-Bytes": "5", "X-Sensitive-Data-Version": "same-version", "Content-Length": "5",
  } });
  await expect(downloadSensitiveCaseBytes(client, id, "", fetcher, undefined, { maxBytes: 5 })).rejects.toThrow("sensitive-document-size-changed");
  expect(cancel).toHaveBeenCalledOnce();
});

it.each(["arrayBuffer", "blob"])("bounds a body that has no stream and no Content-Length, read through %s", async (reader) => {
  const client = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic-token" } } }) } };
  const copies = [];
  const closed = vi.fn();
  const reply = (bytes, total) => {
    const headers = new Headers({ "X-Sensitive-Total-Bytes": String(total), "X-Sensitive-Data-Version": "same-version" });
    const arrayBuffer = vi.fn(async () => { const copy = Uint8Array.from(bytes); copies.push(copy); return copy.buffer; });
    return reader === "blob"
      ? { ok: true, headers, arrayBuffer: vi.fn(), blob: async () => ({ size: bytes.length, arrayBuffer, close: closed }) }
      : { ok: true, headers, arrayBuffer };
  };

  const sent = [];
  const fits = async (_url, init) => { sent.push(JSON.parse(init.body)); return reply([1, 2, 3, 4, 5], 5); };
  expect([...new Uint8Array(await downloadSensitiveEvidenceLogBytes(client, id, "", fits))]).toEqual([1, 2, 3, 4, 5]);
  expect(sent).toEqual([{ kind: "evidence_log", action: "read", fileId: id }]);

  copies.length = 0;
  await expect(downloadSensitiveCaseBytes(client, id, "", async () => reply([1, 2, 3, 4, 5, 6], 5), undefined, { maxBytes: 5 }))
    .rejects.toThrow("sensitive-document-size-changed");
  // A blob is refused on its size before any copy; a buffer is wiped.
  expect(copies.map((copy) => [...copy])).toEqual(reader === "blob" ? [] : [[0, 0, 0, 0, 0, 0]]);

  // A later window is held to what the total leaves, not to a whole chunk.
  const chunk = 1024 * 1024;
  const offsets = [];
  const windows = async (_url, init) => {
    const { offset } = JSON.parse(init.body);
    offsets.push(offset);
    return reply(new Uint8Array(offset === undefined ? chunk : 3), chunk + 2);
  };
  await expect(downloadSensitiveCaseBytes(client, id, "", windows)).rejects.toThrow("sensitive-document-size-changed");
  expect(offsets).toEqual([undefined, chunk]);
  expect(closed).toHaveBeenCalledTimes(reader === "blob" ? 4 : 0);
});

it("pages 405 authorized retaliation reports through the client without losing timestamp ties", async () => {
  const { loadMemberRetaliationReports } = await import("../src/lib/caseworkApi.js");
  const all = Array.from({ length: 405 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(405-index).padStart(12,"0")}`,
    organization_id: organization, created_at: "2026-09-01T00:00:00.123456+00:00", encrypted_content: {},
  }));
  let after, size;
  const chain = client.from();
  chain.or = vi.fn((filter) => { after = filter.match(/id.lt.([0-9a-f-]+)/)[1]; return chain; });
  chain.limit = vi.fn((limit) => { size = limit; return chain; });
  chain.then = (resolve) => Promise.resolve({ data: all.filter(row => !after || row.id < after).slice(0,size) }).then(resolve);
  const fetcher = vi.fn(async (_url, init) => {
    const res = await call(JSON.parse(init.body));
    return { ok: res.code === 200, json: async () => res.body };
  });
  vi.stubGlobal("fetch",fetcher);
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "synthetic" } } }) } };
  const found = await loadMemberRetaliationReports(transport,id);
  expect(found.map(row => row.id)).toEqual(all.map(row => row.id));
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(JSON.parse(fetcher.mock.calls[1][1].body).args.cursor.createdAt).toBe(all[0].created_at);
  expect(chain.order).toHaveBeenCalledWith("id", { ascending: false });
  expect((await call({ operation: "list_retaliation", args: { caseId:id,cursor:{ id,createdAt:"bad,or(injected)" } } })).code).toBe(400);
});

it.each([
  ["case upload", (client) => uploadSensitiveCaseFile(client, id, new Blob(["file"]))],
  ["sealed form upload", (client) => uploadSensitiveFormFile(client, id, new Blob(["file"]))],
  ["case open", (client) => downloadSensitiveCaseFile(client, id)],
  ["sealed form open", (client) => downloadSensitiveFormFile(client, id)],
])("preserves only the exact HTTP step-up refusal for %s", async (_action, access) => {
  const transport = { auth: { getSession: async () => ({ data: { session: { access_token: "caller-token" } } }) } };
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  fetcher.mockResolvedValueOnce(reply(403, { error: "step-up-required" }));
  await expect(access(transport)).rejects.toMatchObject({ message: "step-up-required" });
  for (const response of [
    reply(403, { error: "not-authorized", detail: "step-up-required" }),
    reply(500, { error: "step-up-required" }),
    new Response("<html>", { status: 403 }),
  ]) {
    fetcher.mockResolvedValueOnce(response);
    await expect(access(transport)).rejects.not.toMatchObject({ message: "step-up-required" });
  }
});
// #16388: a shared demo person's write is refused by the database. The page has
// its own sentence for that, so the route keeps the refusal's name instead of
// answering as an outage, and the client hands it on.
it.each([
  ["prepare_sealed_form", { templateKey: "fmla_self" }, "prepare_sealed_form"],
  ["save_sealed_form_draft", { templateKey: "fmla_self", step: 0, answers: { reason: "Synthetic private content" }, expectedDataVersion: null }, "prepare_sealed_form"],
  ["create_member_accommodation_request", { p_idempotency_key: id, p_description: "Synthetic private content", p_request_type: "schedule" }, "write_sensitive_content"],
])("answers a shared demo refusal of %s as practice", async (operation, args, refusing) => {
  const refusal = { code: "42501", hint: "shared-demo-practice-only", message: "Practice only" };
  client.rpc.mockImplementation(async (name) => (name === refusing ? { data: null, error: refusal, status: 403 }
    : { data: name === "sensitive_data_organization" ? organization : id, error: null }));
  const res = await call({ operation, args });
  expect([res.code, res.body]).toEqual([403, { error: "practice-only", hint: "shared-demo-practice-only" }]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(res.body), { status: res.code })));
  expect(await sensitiveContentRpc(null, operation, args, "https://app.unionground.test", "token")).toEqual({ data: null, error: refusal });
  // Any other refusal of the same call stays what it was.
  client.rpc.mockImplementation(async (name) => (name === refusing ? { data: null, error: { code: "42501", message: "not authorized" }, status: 403 }
    : { data: name === "sensitive_data_organization" ? organization : id, error: null }));
  expect((await call({ operation, args })).body.hint).toBeUndefined();
});
