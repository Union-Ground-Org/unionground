// @vitest-environment node
// REQ-UNIONGROUND-ACCOMMODATION-EARLIER-STATUS-REASONS-IN-WORDS-20261211
// (#14122): an earlier accommodation status change's reason opens in words
// through the protected reveal path (/api/sensitive-content). The server reads
// the request with the caller's own token first, so the card's own rule
// (its row policy and the PIN step-up) decides; then it opens each sealed
// reason the history's reasons read returns. No envelope leaves the server,
// one reason that cannot be opened never hides the others, and a refusal is
// told apart from a reason that is not available right now.
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import handler from "../api/sensitive-content.js";
import { createClient } from "@supabase/supabase-js";
import { encryptSensitive, sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";
import { sensitiveContentRpc } from "../src/lib/sensitiveContentApi.js";

vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
const organization = randomUUID(), request = randomUUID();
const first = randomUUID(), second = randomUUID();
let rows, reasons, chain, client;
function response() { return { status(code) { this.code = code; return this; }, setHeader(name, value) { this.headers ??= {}; this.headers[name] = value; return this; }, end(body) { this.body = JSON.parse(body); } }; }
async function call(args) {
  const res = response();
  await handler({ method: "POST", headers: { host: "unionground.org", authorization: "Bearer caller-token" }, body: { operation: "list_member_accommodation_history_reasons", args } }, res);
  return res;
}
const seal = (text, record = request) => encryptSensitive(Buffer.from(text), { organization, record, field: "staff_note", purpose: "member_accommodation_requests" }, sensitiveKeyring());
const reasonCalls = () => client.rpc.mock.calls.filter(([name]) => name === "list_member_accommodation_history_reasons");

beforeEach(() => {
  vi.stubEnv("SENSITIVE_DATA_KEYS", JSON.stringify({ v1: randomBytes(32).toString("base64") }));
  vi.stubEnv("SENSITIVE_DATA_ACTIVE_KEY", "v1");
  rows = [{ id: request, organization_id: organization }];
  reasons = () => ({ data: [], error: null });
  chain = {};
  for (const name of ["select", "eq", "limit"]) chain[name] = vi.fn(() => chain);
  chain.then = (resolve) => Promise.resolve({ data: rows, error: null }).then(resolve);
  client = {
    rpc: vi.fn(async (name) => (name === "sensitive_data_organization" ? { data: organization, error: null } : reasons())),
    from: vi.fn(() => chain),
  };
  vi.mocked(createClient).mockReturnValue(client);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it("opens each earlier reason with the caller's token and returns no envelope", async () => {
  reasons = () => ({ data: [{ id: first, envelope: seal("Synthetic: no budget this quarter.") }, { id: second, envelope: seal("Synthetic: budget found.") }], error: null });
  const res = await call({ p_request_id: request });
  expect(res.code).toBe(200);
  expect(res.body.data).toEqual([{ id: first, reason: "Synthetic: no budget this quarter." }, { id: second, reason: "Synthetic: budget found." }]);
  expect(JSON.stringify(res.body)).not.toMatch(/ciphertext|wrappedKey|dataVersion|envelope/);
  expect(res.headers["Cache-Control"]).toBe("no-store");
  // The card's own rule first: the caller's row read of this request, in the
  // server-derived organization, before the reasons read.
  expect(createClient.mock.calls[0][2].global.headers.Authorization).toBe("Bearer caller-token");
  expect(client.from).toHaveBeenCalledWith("member_accommodation_requests");
  expect(chain.eq).toHaveBeenCalledWith("organization_id", organization);
  expect(chain.eq).toHaveBeenCalledWith("id", request);
  expect(reasonCalls()).toEqual([["list_member_accommodation_history_reasons", { p_request_id: request }]]);
});

it("keeps the other reasons readable when one cannot be opened", async () => {
  // Bound to another request: the envelope's context does not match.
  reasons = () => ({ data: [{ id: first, envelope: seal("Synthetic: elsewhere.", randomUUID()) }, { id: second, envelope: seal("Synthetic: budget found.") }, { id: randomUUID(), envelope: null }], error: null });
  const res = await call({ p_request_id: request });
  expect(res.code).toBe(200);
  expect(res.body.data.slice(0, 2)).toEqual([{ id: first, contentError: "sensitive-content-unavailable" }, { id: second, reason: "Synthetic: budget found." }]);
  expect(res.body.data[2].contentError).toBe("sensitive-content-unavailable");
  expect(JSON.stringify(res.body)).not.toContain("elsewhere");
});

it("refuses when the caller cannot read the request card, before any reason is read", async () => {
  rows = [];
  const res = await call({ p_request_id: request });
  expect(res.code).toBe(403);
  expect(res.body).toEqual({ error: "not-authorized" });
  expect(reasonCalls()).toHaveLength(0);
});

it("tells a refusal by the database apart from a read that is not available", async () => {
  for (const code of ["22023", "42501"]) {
    reasons = () => ({ data: null, error: { code, message: "request not found" } });
    expect((await call({ p_request_id: request })).code).toBe(403);
  }
  for (const failure of [{ data: null, error: { code: "PGRST202", message: "missing" } }, { data: { rows: [] }, error: null }]) {
    reasons = () => failure;
    const res = await call({ p_request_id: request });
    expect(res.code).toBe(503);
    expect(res.body.error).toBe("sensitive-data-key-or-backfill-unavailable");
  }
});

it("refuses a malformed request id before any read", async () => {
  for (const args of [{}, { p_request_id: "request-1" }, { p_request_id: `${request} ` }]) {
    expect((await call(args)).code).toBe(400);
  }
  expect(client.from).not.toHaveBeenCalled();
  expect(reasonCalls()).toHaveLength(0);
});

it("gives the browser a refusal it can name, and keeps every other operation's error as it was", async () => {
  const session = { auth: { getSession: async () => ({ data: { session: { access_token: "caller-token" } } }) } };
  const reply = (status, body) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: status === 200, status, json: async () => body })));
  reply(403, { error: "not-authorized" });
  expect((await sensitiveContentRpc(session, "list_member_accommodation_history_reasons", { p_request_id: request })).error.code).toBe("42501");
  expect((await sensitiveContentRpc(session, "get_member_support_workspace", {})).error.code).toBe("SENSITIVE_DATA_UNAVAILABLE");
  reply(503, { error: "sensitive-data-key-or-backfill-unavailable" });
  expect((await sensitiveContentRpc(session, "list_member_accommodation_history_reasons", { p_request_id: request })).error.code).toBe("SENSITIVE_DATA_UNAVAILABLE");
});
