// @vitest-environment node
//
// The words a member seals (accommodation, retaliation, medical leave): what
// opens an envelope and what does not, and what the route answers when the
// database refuses, fails or returns a row that is not the one asked for.
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import handler, { EXPORT_SEALED_FORM_LIMIT } from "../api/sensitive-content.js";
import {
  filledFormKeys, hydrateAccommodations, protectArguments, revealAccommodationHistoryReasons, revealFormAnswers, revealRow, revealRowOrError, sameFormAnswers, sealFormAnswers, trustedSensitiveWrite,
} from "../api/_lib/sensitiveContent.js";
import { decryptSensitive, encryptSensitive, migrateSensitiveValue, rewrapSensitive, rotationReadKeyring, sensitiveKeyring, verifySensitiveWrap } from "../api/_lib/sensitiveDataCrypto.js";

vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));

const [ORG, OTHER, ID, ROW] = Array.from({ length: 4 }, () => randomUUID());
const key = () => randomBytes(32).toString("base64");
const KEYS = { v1: key(), v2: key() };
const UNOPENED = "sensitive-data-key-or-ciphertext-unavailable";
const settings = (keys = KEYS, active = "v1", revoked) => ({ SENSITIVE_DATA_KEYS: typeof keys === "string" ? keys : JSON.stringify(keys), SENSITIVE_DATA_ACTIVE_KEY: active, ...(revoked === undefined ? {} : { SENSITIVE_DATA_REVOKED_ORGANIZATIONS: JSON.stringify(revoked) }) });
const ring = sensitiveKeyring("saas", settings());
const context = { organization: ORG, record: ID, field: "description", purpose: "member_accommodation_requests" };
const text = (bytes) => bytes.toString("utf8");
const sealed = (words, more = {}, keys = ring) => encryptSensitive(Buffer.from(words), { ...context, ...more }, keys);

describe("the key ring", () => {
  it("is read from its own surface only", () => {
    const demo = Object.fromEntries(Object.entries(settings({ d1: key() }, "d1")).map(([name, value]) => [`SAMPLE_${name}`, value]));
    expect(sensitiveKeyring("demo", { ...settings(), ...demo }).active).toBe("d1");
    expect(sensitiveKeyring("saas", { ...settings(), ...demo }).active).toBe("v1");
    expect(() => sensitiveKeyring("demo", settings())).toThrow(UNOPENED);
  });

  it.each([
    ["no keys", settings("null")], ["a list", settings([key()], "0")], ["text", settings(JSON.stringify("v1"))], ["broken text", settings("{")],
    ["no active key", settings(KEYS, null)], ["an unknown active key", settings(KEYS, "v3")], ["an inherited name", settings(KEYS, "toString")], ["a name with spaces", settings({ "v 1": key() }, "v 1")],
    ["another key with a bad name", settings({ ...KEYS, "v 1": key() })], ["a short key", settings({ v1: randomBytes(16).toString("base64") })], ["a key in another spelling", settings({ v1: `${KEYS.v1} ` })], ["a key that is no text", settings({ v1: 7 })],
    ["too many keys", settings(Object.fromEntries(Array.from({ length: 33 }, (_, n) => [`v${n}`, key()])))],
    ["a revocation list that is no list", settings(KEYS, "v1", {})], ["a revocation that names nobody", settings(KEYS, "v1", [`${ORG} `])],
  ])("is refused with %s", (_, env) => expect(() => sensitiveKeyring("saas", env)).toThrow(UNOPENED));
});

describe("an envelope", () => {
  it("opens for exactly what it was sealed for", () => {
    const envelope = sealed("private words");
    expect(text(decryptSensitive(envelope, context, ring))).toBe("private words");
    expect(verifySensitiveWrap(envelope, context, ring)).toBe(true);
    expect(JSON.stringify(envelope)).not.toContain("private");
    for (const [name, value] of [["organization", OTHER], ["record", OTHER], ["field", "staff_note"], ["purpose", "member_forms"]]) {
      expect(() => decryptSensitive(envelope, { ...context, [name]: value }, ring), name).toThrow(UNOPENED);
      // Relabelled to fit: the names are part of the seal, so it stays shut.
      expect(() => decryptSensitive({ ...envelope, [name]: value }, { ...context, [name]: value }, ring), name).toThrow(UNOPENED);
      expect(verifySensitiveWrap({ ...envelope, [name]: value }, { ...context, [name]: value }, ring)).toBe(false);
    }
  });

  it.each([
    ["another schema", (e) => ({ ...e, schema: 2 })], ["nothing", () => null],
    ["another version number", (e) => ({ ...e, dataVersion: randomUUID() })], ["a version that is no number", (e) => ({ ...e, dataVersion: `${e.dataVersion} ` })],
    ["another key's name", (e) => ({ ...e, keyVersion: "v2" })], ["an unknown key", (e) => ({ ...e, keyVersion: "v9" })],
    ["the words of another envelope", (e) => ({ ...e, payload: sealed("other").payload })], ["the key of another envelope", (e) => ({ ...e, wrappedKey: sealed("other").wrappedKey })],
    ["a changed byte", (e) => ({ ...e, payload: { ...e.payload, ciphertext: Buffer.from("other words!!").toString("base64") } })],
    ["a shorter check value", (e) => ({ ...e, payload: { ...e.payload, tag: Buffer.from(e.payload.tag, "base64").subarray(0, 12).toString("base64") } })],
    ["a longer nonce", (e) => ({ ...e, payload: { ...e.payload, nonce: randomBytes(16).toString("base64") } })],
    ["text in another spelling", (e) => ({ ...e, payload: { ...e.payload, ciphertext: `${e.payload.ciphertext}\n` } })], ["a list for text", (e) => ({ ...e, payload: { ...e.payload, tag: [e.payload.tag] } })],
  ])("stays shut with %s", (_, change) => {
    expect(() => decryptSensitive(change(sealed("private words")), context, ring)).toThrow(UNOPENED);
  });

  it("is made only for a complete and plain address, with a living key", () => {
    for (const wrong of [{ organization: undefined }, { organization: `${ORG}x` }, { organization: `x${ORG}` }, { record: undefined }, { record: "1" }, { field: "Description" }, { field: "a b" }, { field: "" }, { field: `x${"y".repeat(80)}` }, { purpose: "a b" }, { purpose: "" }, { purpose: "x\n" }, { purpose: "1 x" }]) {
      expect(() => sealed("words", wrong), JSON.stringify(wrong)).toThrow(UNOPENED);
    }
    for (const bad of [null, {}, { active: "v1", keys: new Map() }, { active: "v1", keys: new Map([["v1", randomBytes(16)]]) }, { active: "v 1", keys: new Map([["v 1", randomBytes(32)]]) }]) expect(() => sealed("words", {}, bad)).toThrow(UNOPENED);
    expect(() => encryptSensitive(Buffer.from("words"), null, ring)).toThrow(UNOPENED);
  });

  it("names the key it was closed with inside the seal", () => {
    const twins = sensitiveKeyring("saas", settings({ v1: KEYS.v1, v3: KEYS.v1 }));
    const envelope = sealed("private words", {}, twins);
    expect(text(decryptSensitive(envelope, context, twins))).toBe("private words");
    expect(() => decryptSensitive({ ...envelope, keyVersion: "v3" }, context, twins)).toThrow(UNOPENED);
  });

  it("neither opens nor closes for a union whose key was revoked", () => {
    const envelope = sealed("private words");
    const revoked = sensitiveKeyring("saas", settings(KEYS, "v1", [ORG]));
    expect(() => decryptSensitive(envelope, context, revoked)).toThrow(UNOPENED);
    expect(() => sealed("words", {}, revoked)).toThrow(UNOPENED);
    expect(text(decryptSensitive(sealed("theirs", { organization: OTHER }, revoked), { ...context, organization: OTHER }, revoked))).toBe("theirs");
  });

  it("moves to a new key without changing its words, unless it is damaged", () => {
    const next = sensitiveKeyring("saas", settings({ v2: KEYS.v2 }, "v2"));
    const envelope = sealed("private words");
    const moved = rewrapSensitive(envelope, context, ring, next);
    expect(moved).toMatchObject({ keyVersion: "v2", payload: envelope.payload, dataVersion: envelope.dataVersion });
    expect(text(decryptSensitive(moved, context, next))).toBe("private words");
    expect(() => decryptSensitive(envelope, context, next)).toThrow(UNOPENED);
    expect(() => rewrapSensitive({ ...envelope, payload: sealed("other").payload }, context, ring, next)).toThrow(UNOPENED);
    expect(() => rewrapSensitive(envelope, context, ring, sensitiveKeyring("saas", settings({ v2: KEYS.v2 }, "v2", [ORG])))).toThrow(UNOPENED);
  });

  it("is kept or made once when old text is sealed", () => {
    const envelope = sealed("private words");
    expect(migrateSensitiveValue("ignored", envelope, context, ring)).toBe(envelope);
    expect(() => migrateSensitiveValue("ignored", { ...envelope, payload: sealed("other").payload }, context, ring)).toThrow(UNOPENED);
    expect(text(decryptSensitive(migrateSensitiveValue("old words", null, context, ring), context, ring))).toBe("old words");
    for (const value of ["[encrypted]", null, 7]) expect(() => migrateSensitiveValue(value, null, context, ring)).toThrow(UNOPENED);
  });

  it("is read with both rings during a rotation, and a revocation in either holds", () => {
    const read = (more) => rotationReadKeyring(ring, sensitiveKeyring("saas", settings({ v3: key(), ...more }, "v3", [OTHER])));
    const both = read({ v1: KEYS.v1 });
    expect([both.active, [...both.keys.keys()].sort(), [...both.revoked]]).toEqual(["v3", ["v1", "v2", "v3"], [OTHER]]);
    expect(() => read({ v1: key() })).toThrow(UNOPENED);
    expect([...rotationReadKeyring(sensitiveKeyring("saas", settings(KEYS, "v1", [ORG])), ring).revoked]).toEqual([ORG]);
  });
});

describe("words on their way in", () => {
  const args = (more = {}) => ({ p_idempotency_key: ID, p_management_person: "A manager", p_protected_activity: "Asked for a break", p_adverse_action: "Lost a shift", ...more });
  const protect = (more, operation = "casework_submit_retaliation_report") => protectArguments(operation, args(more), ORG, ring);

  it("leave as envelopes, with nothing readable beside them", () => {
    const prepared = protect({ p_requested_support: "  A witness\n", p_case_id: ROW });
    expect(prepared.p_arguments).toEqual({ p_idempotency_key: ID, p_case_id: ROW, p_management_person: "[encrypted]", p_protected_activity: "[encrypted]", p_adverse_action: "[encrypted]", p_requested_support: "[encrypted]" });
    const row = { id: ID, organization_id: ORG, encrypted_content: prepared.p_envelopes };
    expect(revealRow("casework_retaliation_reports", row, ring)).toEqual({ id: ID, organization_id: ORG, management_person: "A manager", protected_activity: "Asked for a break", adverse_action: "Lost a shift", requested_support: "A witness" });
    for (const empty of [undefined, null, "", "   "]) expect(Object.keys(protect({ p_requested_support: empty }).p_envelopes)).toEqual(["management_person", "protected_activity", "adverse_action"]);
  });

  it.each([
    ["nothing", { p_management_person: null }], ["no text", { p_management_person: 77 }], ["a list", { p_management_person: ["ab"] }], ["too little", { p_management_person: " a " }], ["too much", { p_management_person: "a".repeat(201) }], ["a hidden sign", { p_management_person: "A\u0007B" }], ["a delete sign", { p_management_person: "A\u007fB" }],
    ["too much of what is optional", { p_requested_support: "a".repeat(2001) }], ["an optional list", { p_requested_support: [] }],
  ])("are refused with %s", (_, more) => expect(() => protect(more)).toThrow("sensitive-data-invalid-input"));

  it("are refused for an unknown action or without fields", () => {
    for (const bad of [null, undefined, "text", []]) expect(() => protectArguments("casework_submit_retaliation_report", bad, ORG, ring)).toThrow("sensitive-data-invalid-input");
    expect(() => protect({}, "delete_everything")).toThrow("sensitive-data-invalid-input");
    expect(protect({ p_management_person: "Line\r\n\tbreak" }).p_envelopes.management_person).toBeTruthy();
  });

  it("are written only under the ticket of the person the sign-in service names", async () => {
    const client = { auth: { getUser: vi.fn(async () => ({ data: { user: { id: ID } } })) }, rpc: vi.fn(async () => ({ data: "written" })) };
    const service = { rpc: vi.fn(async () => ({ data: "ticket" })) };
    await expect(trustedSensitiveWrite(client, service, { p_operation: "x" })).resolves.toEqual({ data: "written" });
    expect(service.rpc).toHaveBeenCalledWith("stage_sensitive_write", { p_actor: ID, p_operation: "x" });
    expect(client.rpc).toHaveBeenCalledWith("write_sensitive_content", { p_operation: "x", p_ticket: "ticket" });
    client.rpc.mockClear();
    for (const ticket of [{ error: { code: "42501" }, data: "ticket" }, { data: null }, { data: 7 }]) {
      service.rpc.mockResolvedValueOnce(ticket);
      await expect(trustedSensitiveWrite(client, service, {})).rejects.toThrow("sensitive-data-write-refused");
    }
    service.rpc.mockClear();
    for (const answer of [{ error: { status: 401 }, data: { user: { id: ID } } }, { data: { user: null } }, { data: { user: {} } }, {}]) {
      client.auth.getUser.mockResolvedValueOnce(answer);
      await expect(trustedSensitiveWrite(client, service, {})).rejects.toThrow("sensitive-data-write-refused");
    }
    expect(service.rpc).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe("words on their way out", () => {
  it("never appear from a row that still holds readable text", () => {
    const row = { id: ID, organization_id: ORG, description: "old readable words", staff_note: "" };
    expect(() => revealRow("member_accommodation_requests", row, ring)).toThrow("sensitive-data-backfill-required");
    expect(revealRowOrError("member_accommodation_requests", { ...row, encrypted_content: { staff_note: {} } }, ring)).toEqual({ id: ID, organization_id: ORG, description: "", staff_note: "", contentError: "sensitive-content-unavailable" });
    for (const bad of [null, {}, { id: ID }, { organization_id: ORG }]) expect(() => revealRow("member_accommodation_requests", bad, ring)).toThrow("sensitive-data-row-unavailable");
    expect(() => revealRow("member_profiles", row, ring)).toThrow("sensitive-data-row-unavailable");
  });

  it("of an earlier decision open only through the request that was asked for", async () => {
    const note = (words, record = ID) => encryptSensitive(Buffer.from(words), { ...context, record, field: "staff_note" }, ring);
    const read = (card, kept) => {
      const filters = [];
      const chain = { select: () => chain, eq: (...pair) => { filters.push(pair); return chain; }, limit: async () => card };
      const client = { from: () => chain, rpc: vi.fn(async () => kept) };
      return revealAccommodationHistoryReasons(client, ID, ORG, ring).then((value) => ({ value, filters }));
    };
    const card = { data: [{ id: ID, organization_id: ORG }] };
    const kept = { data: [{ id: "h1", envelope: note("first reason") }, { id: "h2", envelope: note("of another", ROW) }, { id: "h3" }, { envelope: note("no number") }, null] };
    const { value, filters } = await read(card, kept);
    const shut = { contentError: "sensitive-content-unavailable" };
    expect(value).toEqual([{ id: "h1", reason: "first reason" }, { id: "h2", ...shut }, { id: "h3", ...shut }]);
    expect(filters).toEqual([["organization_id", ORG], ["id", ID]]);
    for (const wrong of [{ data: [] }, { data: null }, { data: [{ id: ROW, organization_id: ORG }] }, { data: [{ id: ID, organization_id: OTHER }] }]) await expect(read(wrong, kept)).rejects.toThrow("sensitive-data-refused");
    await expect(read({ ...card, error: { code: "57014" } }, kept)).rejects.toThrow("sensitive-data-read-unavailable");
    for (const code of ["22023", "42501"]) await expect(read(card, { error: { code } })).rejects.toThrow("sensitive-data-refused");
    for (const failed of [{ error: { code: "57014" } }, { error: {} }, { data: null }, { data: "text" }]) await expect(read(card, failed)).rejects.toThrow("sensitive-data-read-unavailable");
  });

  it("of an accommodation request open only for the requests the database named, in the reader's union", async () => {
    const asked = [];
    const rows = new Map();
    const client = { from: (table) => ({ select: () => ({ eq: (column, value) => ({ in: async (key, ids) => { asked.push([table, column, value, key, ids.length]); return ids.includes("down") ? { error: {}, data: [...rows.values()] } : { data: ids.flatMap((id) => rows.get(id) ?? []) }; } }) }) }) };
    const row = (id, organization = ORG, words = `words of ${id}`) => ({ id, organization_id: organization, description: "", staff_note: "", encrypted_content: { description: sealed(words, { organization, record: id }) } });
    const read = (items) => hydrateAccommodations(client, { other: 1, accommodations: items }, ORG, ring);
    expect(await hydrateAccommodations(client, { other: 1 }, ORG, ring)).toEqual({ other: 1, accommodations: [] });
    expect(asked).toEqual([]);
    const many = Array.from({ length: 201 }, () => ({ id: randomUUID(), status: "open" }));
    const answer = await read(many);
    expect(asked).toEqual([["member_accommodation_requests", "organization_id", ORG, "id", 200], ["member_accommodation_requests", "organization_id", ORG, "id", 1]]);
    // A request whose row did not come, or cannot be opened, is shown without its words.
    expect(answer.accommodations).toHaveLength(201);
    expect(answer.accommodations.every((one) => one.description === "Content unavailable" && one.contentError && one.status === "open")).toBe(true);
    const [mine, theirs] = [randomUUID(), randomUUID()];
    rows.set(theirs, { ...row(theirs, OTHER), organization_id: ORG });
    expect((await read([{ id: theirs }])).accommodations).toEqual([{ id: theirs, description: "Content unavailable", staffNote: "", contentError: "sensitive-content-unavailable" }]);
    rows.set(mine, row(mine));
    expect((await read([{ id: theirs }, { id: mine }])).accommodations.map((one) => one.description)).toEqual(["Content unavailable", `words of ${mine}`]);
    expect((await read([{ id: mine }, { id: "down" }])).accommodations.map((one) => one.description)).toEqual(["Content unavailable", "Content unavailable"]);
  });

  describe("of a medical leave form", () => {
    const row = (more = {}) => ({ id: ID, organization_id: ORG, template_key: "fmla_self", answers: { sealed: true }, ...more });
    const withAnswers = (answers) => row({ encrypted_content: { answers: sealFormAnswers(answers, row(), ring) } });

    it("open only for that form, in its union, as a leave form", () => {
      expect(revealFormAnswers(withAnswers({ reason: "care" }), ring)).toEqual({ reason: "care" });
      expect(() => revealFormAnswers({ ...withAnswers({ reason: "care" }), id: ROW }, ring)).toThrow(UNOPENED);
      expect(() => revealFormAnswers({ ...withAnswers({ reason: "care" }), organization_id: OTHER }, ring)).toThrow(UNOPENED);
      for (const bad of [null, {}, { ...row(), id: undefined }, { ...row(), template_key: "grievance" }]) expect(() => revealFormAnswers(bad, ring)).toThrow("sensitive-data-row-unavailable");
      for (const bad of [row(), row({ encrypted_content: {} }), { ...withAnswers({ a: "b" }), organization_id: undefined }, row({ answers: { reason: "readable" } })]) expect(() => revealFormAnswers(bad, ring)).toThrow("sensitive-data-backfill-required");
      for (const answers of [{}, null, { seedSequence: 3 }]) expect(revealFormAnswers(row({ answers }), ring)).toEqual({});
      const broken = row({ encrypted_content: { answers: encryptSensitive(Buffer.from("[1]"), { organization: ORG, record: ID, field: "answers", purpose: "member_forms" }, ring) } });
      expect(() => revealFormAnswers(broken, ring)).toThrow("sensitive-data-row-unavailable");
    });

    it("count and compare by their content", () => {
      expect(filledFormKeys({ a: "x", b: " ", c: [], d: ["y"], e: 0, f: null, g: undefined })).toEqual(["a", "d", "e"]);
      expect(sameFormAnswers({ a: 1, b: [{ c: 1, d: 2 }] }, { b: [{ d: 2, c: 1 }], a: 1 })).toBe(true);
      for (const other of [{ a: 1, b: [2, 1] }, { a: 1 }, { a: "1", b: [1, 2] }]) expect(sameFormAnswers({ a: 1, b: [1, 2] }, other)).toBe(false);
      for (const bad of [null, "text", 7, [], { "a b": 1 }, { "": 1 }, { [`${"k".repeat(81)}`]: 1 }, { a: "x".repeat(20001) }, Object.fromEntries(Array.from({ length: 361 }, (_, n) => [`k${n}`, 1]))]) expect(() => sealFormAnswers(bad, row(), ring)).toThrow("sensitive-data-invalid-input");
    });
  });
});

describe("the route", () => {
  // One caller's client: named answers for functions, one answer per table, and every filter that was asked for.
  let answers;
  let asked;
  beforeEach(() => {
    answers = { sensitive_data_organization: { data: ORG, status: 200 }, stage_sensitive_write: { data: "ticket" }, user: { data: { user: { id: ID } } }, rows: { data: [] } };
    asked = [];
    for (const [name, value] of Object.entries(settings())) vi.stubEnv(name, value);
    vi.mocked(createClient).mockImplementation(() => ({
      auth: { getUser: async () => answers.user },
      rpc: async (name, args) => { asked.push([name, args]); return answers[name] ?? { data: null }; },
      from: (table) => {
        asked.push(["from", table]);
        const chain = { then: (ok) => Promise.resolve(answers.rows).then(ok) };
        for (const name of ["select", "eq", "in", "order", "limit", "or"]) chain[name] = (...args) => { asked.push([name, ...args]); return chain; };
        return chain;
      },
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  async function call(operation, args) {
    const out = {};
    await handler({ method: "POST", headers: { host: "unionground.org", authorization: "Bearer caller" }, body: { operation, args } }, {
      status(code) { out.code = code; return this; }, setHeader() { return this; }, end(body) { out.body = JSON.parse(body); },
    });
    return out;
  }
  const failed = { data: [{ id: ID, organization_id: ORG, answers: {} }], error: { code: "57014" }, status: 500 };
  const did = (name) => asked.filter(([first]) => first === name);

  it("opens a client that keeps no sign-in", async () => {
    await call("list_patterns", { chapterId: "c" });
    expect(vi.mocked(createClient).mock.calls[0][2].auth).toEqual({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
  });

  it.each([undefined, 7, null, ["list_patterns"], "toString", "member_profiles"])("knows no action %j", async (operation) => {
    expect(await call(operation, {})).toEqual({ code: 400, body: { error: "invalid-operation" } });
    expect(asked).toEqual([]);
  });

  it("tells a refusal from an outage before a retaliation report is written", async () => {
    const refuse = async (operation, answer) => { answers.sensitive_data_organization = answer; return (await call(operation, {})).code; };
    for (const operation of ["casework_submit_retaliation_report", "casework_withdraw_retaliation_report"]) {
      for (const status of [401, 403]) expect(await refuse(operation, { status, error: { code: "42501" } })).toBe(403);
      for (const answer of [{ status: 500, error: { code: "42501" } }, { status: 403, error: { code: "57014" } }, { status: 200, data: null }]) expect(await refuse(operation, answer)).toBe(503);
    }
    for (const status of [401, 403]) for (const code of ["42501", "PGRST301", "PGRST302", "PGRST303"]) expect(await refuse("list_patterns", { status, error: { code } })).toBe(403);
    for (const answer of [{ status: 403, error: { code: "57014" } }, { status: 500, error: { code: "42501" } }]) expect(await refuse("list_patterns", answer)).toBe(503);
    expect(await refuse("list_patterns", { status: 200, data: null })).toBe(403);
    expect(asked.filter(([name]) => name !== "sensitive_data_organization")).toEqual([]);
  });

  it("refuses a union whose key was revoked before it reads anything", async () => {
    vi.stubEnv("SENSITIVE_DATA_REVOKED_ORGANIZATIONS", JSON.stringify([ORG]));
    expect((await call("list_patterns", { chapterId: "c" })).code).toBe(403);
    expect(did("from")).toEqual([]);
  });

  it.each([
    ["list_patterns", { chapterId: "c" }], ["list_retaliation", { caseId: ID }], ["get_sealed_forms", { formIds: [ID] }], ["get_my_sealed_form_answers", {}],
  ])("%s answers an outage as an outage, whatever rows came with it", async (operation, args) => {
    answers.rows = failed;
    expect(await call(operation, args)).toEqual({ code: 503, body: { error: "sensitive-data-key-or-backfill-unavailable" } });
    answers.rows = { data: [] };
    expect((await call(operation, args)).code).toBe(200);
    expect(did("eq")).toContainEqual(["eq", "organization_id", ORG]);
  });

  it("reads member support without a role only once, and knows no other role", async () => {
    answers.get_member_support_workspace = { error: { code: "42883" }, data: { accommodations: [] } };
    expect((await call("get_member_support_workspace", {})).code).toBe(503);
    expect(did("get_member_support_workspace")).toEqual([["get_member_support_workspace", undefined]]);
    expect((await call("get_member_support_workspace", { p_selected_hat: "owner" })).code).toBe(400);
  });

  it.each([
    ["casework_scan_retaliation_patterns", [{}, { p_chapter_id: 7 }, { p_chapter_id: "c".repeat(201) }]],
    ["list_member_accommodation_history_reasons", [{}, { p_request_id: `${ID}x` }, { p_request_id: 7 }]],
    ["list_retaliation", [{}, { caseId: `${ID}x` }, { caseId: `x${ID}` }, ...[7, "text", { id: ID }, { createdAt: "2026-12-24T09:00:00Z" }, { id: `${ID}x`, createdAt: "2026-12-24T09:00:00Z" }, { id: `x${ID}`, createdAt: "2026-12-24T09:00:00Z" }, { id: ID, createdAt: "2026-12-24T09:00:00Z,id.gt.0" }, { id: ID, createdAt: "x2026-12-24T09:00:00Z" }, { id: ID, createdAt: "2026-12-24T09:00:00" }].map((cursor) => ({ caseId: ID, cursor }))]],
    ["get_sealed_forms", [{}, { formIds: [] }, { formIds: ID }, { formIds: Array(101).fill(ID) }, { formIds: [ID, "x"] }, { formIds: [`${ID}x`] }, { formIds: [`x${ID}`] }]],
    ["prepare_sealed_form", [{}, { templateKey: "grievance" }]],
    ["save_sealed_form_draft", [{ templateKey: "grievance", expectedDataVersion: null, answers: {} }, { templateKey: "fmla_self", answers: {} }, { templateKey: "fmla_self", expectedDataVersion: "x", answers: {} }, { templateKey: "fmla_self", expectedDataVersion: null, answers: {}, step: 1.5 }, { templateKey: "fmla_self", expectedDataVersion: null, answers: {}, formId: "x" }, { templateKey: "fmla_self", expectedDataVersion: null, answers: null }]],
  ])("%s refuses a request in another shape before it asks for data", async (operation, wrong) => {
    for (const args of wrong) {
      asked = [];
      expect(await call(operation, args), JSON.stringify(args).slice(0, 120)).toEqual({ code: 400, body: { error: "invalid-input" } });
      expect(asked.map(([name]) => name)).toEqual(["sensitive_data_organization"]);
    }
  });

  it("pages retaliation reports newest first, after the last one shown", async () => {
    answers.rows = { data: Array.from({ length: 201 }, (_, n) => ({ id: `r${n}`, organization_id: ORG, created_at: `t${n}` })) };
    const cursor = { id: ID, createdAt: "2026-12-24T09:00:00.123456+00:00" };
    const { body } = await call("list_retaliation", { caseId: ROW, cursor });
    expect(body.data.reports).toHaveLength(200);
    expect(body.data.nextCursor).toEqual({ createdAt: "t199", id: "r199" });
    expect(asked.slice(1)).toEqual([["from", "casework_retaliation_reports"], ["select", "*"], ["eq", "organization_id", ORG], ["eq", "case_id", ROW], ["order", "created_at", { ascending: false }], ["order", "id", { ascending: false }],
      ["or", `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${ID})`], ["limit", 201]]);
    answers.rows.data.pop();
    expect((await call("list_retaliation", { caseId: ROW })).body.data.nextCursor).toBeNull();
  });

  describe("with a medical leave form", () => {
    const stored = (more = {}) => ({ id: ROW, user_id: ID, organization_id: ORG, template_key: "fmla_self", status: "draft", answers: { sealed: true }, encrypted_content: { answers: sealFormAnswers({ reason: "care" }, { id: ROW, organization_id: ORG }, ring) }, ...more });

    it("opens each form on its own and says which could not be opened", async () => {
      const good = stored();
      answers.rows = { data: [good, stored({ id: ID }), stored({ template_key: "grievance" }), stored({ answers: {}, encrypted_content: null })] };
      const shut = { answers: {}, contentError: "sensitive-content-unavailable" };
      expect((await call("get_sealed_forms", { formIds: [ROW, ID] })).body.data).toEqual([{ id: ROW, answers: { reason: "care" }, dataVersion: good.encrypted_content.answers.dataVersion }, { id: ID, ...shut }, { id: ROW, ...shut }, { id: ROW, answers: {}, dataVersion: null }]);
      expect(did("in")).toEqual([["in", "id", [ROW, ID]]]);
    });

    it("puts only the member's own forms into their download", async () => {
      answers.rows = { data: [stored(), stored({ user_id: OTHER }), stored({ organization_id: OTHER })] };
      expect((await call("get_my_sealed_form_answers", {})).body.data.map(({ answers: open }) => open)).toEqual([{ reason: "care" }]);
      expect(did("eq")).toEqual([["eq", "organization_id", ORG], ["eq", "user_id", ID]]);
      expect(did("order")).toEqual([["order", "created_at", { ascending: true }], ["order", "id", { ascending: true }]]);
      answers.rows = { data: Array(EXPORT_SEALED_FORM_LIMIT + 1).fill(stored({ user_id: OTHER })) };
      expect((await call("get_my_sealed_form_answers", {})).code).toBe(503);
      for (const [user, code] of [[{ data: {}, error: { status: 401, code: "bad_jwt" } }, 401], [{ data: { user: { id: ID } }, error: { status: 401, code: "bad_jwt" } }, 401], [{ data: { user: {} } }, 401], [{ data: { user: { id: "x" } } }, 401], [{ data: {}, error: { status: 503 } }, 503]]) {
        answers.user = user;
        expect((await call("get_my_sealed_form_answers", {})).code).toBe(code);
      }
    });

    it("takes the draft only from the caller's own union", async () => {
      for (const operation of ["prepare_sealed_form", "save_sealed_form_draft"]) {
        const args = { templateKey: "fmla_self", expectedDataVersion: null, answers: {} };
        for (const draft of [{ error: { code: "42501" }, data: { formId: ROW, organizationId: ORG } }, { data: { formId: ROW, organizationId: OTHER } }, { data: { formId: "x", organizationId: ORG } }, { data: null }]) {
          answers.prepare_sealed_form = draft;
          expect((await call(operation, args)).code).toBe(503);
        }
        expect(did("stage_sensitive_write")).toEqual([]);
      }
      answers.prepare_sealed_form = { data: { formId: ROW, organizationId: ORG, envelope: { secret: 1 } } };
      expect(await call("prepare_sealed_form", { templateKey: "fmla_self" })).toEqual({ code: 200, body: { data: { formId: ROW } } });
      expect((await call("save_sealed_form_draft", { templateKey: "fmla_self", formId: ID, expectedDataVersion: null, answers: {} })).code).toBe(409);
      // An envelope that does not open is never written over.
      expect((await call("save_sealed_form_draft", { templateKey: "fmla_self", expectedDataVersion: null, answers: { a: "b" } })).code).toBe(503);
      expect(did("stage_sensitive_write")).toEqual([]);
    });

    it("calls a repeated save done only when the member's own open draft holds exactly these words", async () => {
      answers.prepare_sealed_form = { data: { formId: ROW, organizationId: ORG } };
      answers.write_sensitive_content = { error: { code: "40001" }, status: 409 };
      const save = (more = {}) => call("save_sealed_form_draft", { templateKey: "fmla_self", expectedDataVersion: null, answers: { reason: "care" }, ...more });
      const row = stored();
      answers.rows = { data: [row] };
      expect(await save()).toEqual({ code: 200, body: { data: { formId: ROW, dataVersion: row.encrypted_content.answers.dataVersion, alreadySaved: true } } });
      expect((await save({ answers: { reason: "other" } })).code).toBe(409);
      for (const wrong of [null, stored({ id: ID }), stored({ organization_id: OTHER }), stored({ template_key: "grievance" }), stored({ status: "submitted" }), stored({ encrypted_content: null, answers: {} })]) {
        answers.rows = { data: wrong ? [wrong] : [] };
        expect((await save()).code).toBe(409);
      }
      answers.rows = { data: [stored({ encrypted_content: null, answers: {} })] };
      expect((await save({ answers: {} })).code).toBe(409);
      answers.rows = { data: [row], error: { code: "57014" } };
      expect((await save()).code).toBe(409);
      answers.rows = { data: [stored({ status: "returned", encrypted_content: row.encrypted_content })] };
      expect((await save()).code).toBe(200);
    });
  });

  it("answers a refused, a wrong and an uncertain retaliation write each for what it is", async () => {
    const report = { p_idempotency_key: ID, p_management_person: "A manager", p_protected_activity: "Asked for a break", p_adverse_action: "Lost a shift" };
    const write = async (answer, operation = "casework_submit_retaliation_report", args = report) => { answers.write_sensitive_content = answer; return call(operation, args); };
    for (const [status, code, expected] of [[401, "42501", 403], [403, "42501", 403], [400, "P0002", 403], [500, "P0002", 503], [403, "P0002", 503], [500, "42501", 503], [400, "42501", 503], [400, "22023", 400], [500, "22023", 503], [400, "57014", 503], [0, undefined, 503]]) {
      expect((await write({ status, error: { code } })).code, `${status} ${code}`).toBe(expected);
    }
    const envelope = encryptSensitive(Buffer.from("A manager"), { ...context, purpose: "casework_retaliation_reports", field: "management_person" }, ring);
    const saved = { id: ID, organization_id: ORG, management_person: "[encrypted]", encrypted_content: { management_person: envelope } };
    expect((await write({ data: saved, status: 200 })).body.data).toEqual({ id: ID, organization_id: ORG, management_person: "A manager" });
    expect((await write({ data: { id: ID }, status: 200 }, "create_member_accommodation_request", { p_idempotency_key: ID, p_description: "A chair" })).body.data).toEqual({ id: ID });
  });
});
