// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FIRST_CALL_VOLATILITY, PRIVATE_KEY_PRODUCERS, validatePrivateKeyProof } from "../scripts/lib/private-key-isolation-proof.mjs";

const passing = () => Object.entries(PRIVATE_KEY_PRODUCERS).map(([name, signature]) => ({
  name, signature, verdict: "PROVEN", controlPassed: true, responseEqual: true, foreignUnchanged: true,
  present: { ok: true, value: { id: "own-real-receipt" } }, absent: { ok: true, value: { id: "own-real-receipt" } },
  presentFresh: { ok: true, value: { id: "own-created-row" } }, absentFresh: { ok: true, value: { id: "own-created-row" } }, firstCallResponseEqual: true,
  foreignBefore: [{ id: "foreign-real-row", value: 1 }], foreignAfter: [{ id: "foreign-real-row", value: 1 }],
}));
const id1 = "10000000-0000-4000-8000-000000000001";
const id2 = "20000000-0000-4000-8000-000000000002";
const foreign = "30000000-0000-4000-8000-000000000003";
function generatedPair() {
  const rows = passing();
  rows[0].absentFresh = { ok: true, value: { id: id1, status: "created", linked: [id1] } };
  rows[0].presentFresh = { ok: true, value: { id: id2, status: "created", linked: [id2] } };
  const evidence = id => ({
    before: [{ table: "public.organizations", column: "id", value: foreign }],
    after: [{ table: "public.organizations", column: "id", value: foreign }, { table: "private.scoped_operation_keys", column: "storage_key", value: id }],
    protected: [foreign],
  });
  rows[0].firstCallIdentityEvidence = { absent: evidence(id1), present: evidence(id2) };
  return rows;
}
describe("strict private-key producer graduation", () => {
  it("requires every exact reviewed signature", () => {
    expect(validatePrivateKeyProof(passing())).toHaveLength(22);
    expect(() => validatePrivateKeyProof(passing().slice(1))).toThrow("complete class");
    const duplicate = passing(); duplicate[0] = duplicate[1];
    expect(() => validatePrivateKeyProof(duplicate)).toThrow("duplicate");
    const changed = passing(); changed[0].signature += "wrong";
    expect(() => validatePrivateKeyProof(changed)).toThrow("signature");
    expect(() => validatePrivateKeyProof(passing(), { authenticated: { functions: [] } })).toThrow("absent from installed catalog");
  });
  it.each(["controlPassed", "responseEqual", "foreignUnchanged"])("rejects a missing %s proof", (field) => {
    const rows = passing(); rows[0][field] = false;
    expect(() => validatePrivateKeyProof(rows)).toThrow(field);
  });
  it("rejects a returned foreign id even when the runner flags claim success", () => {
    const rows = passing(); rows[0].present.value.id = "foreign-real-row";
    expect(() => validatePrivateKeyProof(rows)).toThrow("complete response differs");
  });
  it("rejects any foreign column mutation", () => {
    const rows = passing(); rows[0].foreignAfter[0].value = 2;
    expect(() => validatePrivateKeyProof(rows)).toThrow("foreign row changed");
  });
  it("rejects a difference confined to the first successful reply", () => {
    const rows = passing();
    rows[0].absentFresh = { ok: true, value: { id: "own-created-row" } };
    rows[0].presentFresh = { ok: true, value: { id: "foreign-dependent-row" } };
    rows[0].firstCallResponseEqual = true;
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it("requires first-call packets, not just a claimed flag or equal replays", () => {
    const rows = passing(); delete rows[0].presentFresh;
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call packets missing");
  });
  it("compares witnessed fresh identifiers by first-appearance order without database function replacements", () => {
    expect(() => validatePrivateKeyProof(generatedPair())).not.toThrow();
    const probe = readFileSync(new URL("../scripts/probes/c306-private-key-isolation.mjs", import.meta.url), "utf8");
    expect(probe).not.toMatch(/create\s+(?:or\s+replace\s+)?function\s/i);
    expect(probe).not.toContain("app.c323_uuid_");
  });
  it("keeps existing and foreign identifiers literal even if copied into a new row", () => {
    const rows = generatedPair();
    rows[0].presentFresh.value.id = foreign;
    rows[0].presentFresh.value.linked = [foreign];
    rows[0].firstCallIdentityEvidence.present.after.push({ table: "private.scoped_operation_keys", column: "storage_key", value: foreign });
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it("does not normalise an identifier without an actual newly written identity", () => {
    const rows = generatedPair();
    rows[0].firstCallIdentityEvidence.present.after = rows[0].firstCallIdentityEvidence.present.before;
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it("rejects incomplete evidence and unreviewed identity columns", () => {
    const missing = generatedPair(); delete missing[0].firstCallIdentityEvidence.present.before;
    expect(() => validatePrivateKeyProof(missing)).toThrow("complete generated-identity evidence required");
    const arbitrary = generatedPair(); arbitrary[0].firstCallIdentityEvidence.present.after[1].column = "status";
    expect(() => validatePrivateKeyProof(arbitrary)).toThrow("unreviewed generated-identity column");
  });
  it("never normalises refusal packets", () => {
    const rows = generatedPair();
    rows[0].control = { ok: true };
    rows[0].absentFresh = { ok: false, code: "22023", message: id1, detail: null, hint: null };
    rows[0].presentFresh = { ok: false, code: "22023", message: id2, detail: null, hint: null };
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it("preserves repeated-identifier relationships", () => {
    const rows = generatedPair();
    rows[0].presentFresh.value.linked = [id1];
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it("assigns separate ordinals in first-appearance order and preserves aliases between fields", () => {
    const rows = generatedPair();
    const id4 = "40000000-0000-4000-8000-000000000004", id5 = "50000000-0000-4000-8000-000000000005";
    rows[0].absentFresh.value = { ids: [id1, id2, id1] };
    rows[0].presentFresh.value = { ids: [id4, id5, id4] };
    rows[0].firstCallIdentityEvidence.absent.after.push({ table: "public.organizations", column: "id", value: id2 });
    rows[0].firstCallIdentityEvidence.present.after = [rows[0].firstCallIdentityEvidence.present.before[0],
      ...[id4, id5].map(value => ({ table: "private.scoped_operation_keys", column: "storage_key", value }))];
    expect(() => validatePrivateKeyProof(rows)).not.toThrow();
    rows[0].presentFresh.value.ids = [id4, id4, id5];
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it("leaves replay packets and complete foreign rows byte-exact", () => {
    const replay = generatedPair(); replay[0].present.value.id = id2;
    expect(() => validatePrivateKeyProof(replay)).toThrow("complete response differs");
    const foreignRow = generatedPair(); foreignRow[0].foreignAfter[0].id = id2;
    expect(() => validatePrivateKeyProof(foreignRow)).toThrow("foreign row changed");
  });
  it.each(["status", "timestamp", "detail", "hint", "code"])("keeps every non-identifier %s byte exact", (field) => {
    const rows = generatedPair();
    rows[0].absentFresh.value[field] = "first";
    rows[0].presentFresh.value[field] = "second";
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it("preserves array order and does not confuse literal objects with generated-id placeholders", () => {
    const rows = generatedPair();
    rows[0].absentFresh.value.linked = [id1, "fixed"];
    rows[0].presentFresh.value.linked = ["fixed", id2];
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
    const spoof = generatedPair();
    spoof[0].presentFresh.value.id = { generatedId: 1 };
    expect(() => validatePrivateKeyProof(spoof)).toThrow("first-call response differs");
  });
  it("declares only the two exact generated timestamp paths, each with its SQL reason", () => {
    expect(Object.keys(FIRST_CALL_VOLATILITY)).toEqual(["countersign_chapter_handshake", "request_chapter_handshake"]);
    for (const [name, fields] of Object.entries(FIRST_CALL_VOLATILITY)) {
      expect(Object.keys(fields)).toEqual([name === "request_chapter_handshake" ? "$.value.requested_at" : "$.value.requester_signed_at"]);
      for (const rule of Object.values(fields)) {
        expect(rule.reason).toContain("pg_catalog.clock_timestamp()");
        expect(rule.pattern.startsWith("^") && rule.pattern.endsWith("$")).toBe(true);
      }
    }
  });
  it.each([
    ["countersign_chapter_handshake", "requester_signed_at"],
    ["request_chapter_handshake", "requested_at"],
  ])("compares only %s's generated %s using Main's named-field mask", (name, field) => {
    const rows = generatedPair();
    const pair = { ...rows[0], name, signature: PRIVATE_KEY_PRODUCERS[name] };
    rows[0] = passing()[0];
    rows[rows.findIndex(row => row.name === name)] = pair;
    pair.absentFresh.value[field] = "2026-11-20T23:01:02.123456+00:00";
    pair.presentFresh.value[field] = "2026-11-20T23:01:03.654321+00:00";
    // Raw-key pairs must use the real producer name too; their diagnostic
    // label must not select a different volatility contract.
    pair.rawKeyPair = structuredClone(pair);
    expect(() => validatePrivateKeyProof(rows)).not.toThrow();
    pair.presentFresh.value.linked = [id1];
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
  });
  it.each([
    ["countersign_chapter_handshake", "requester_signed_at"],
    ["request_chapter_handshake", "requested_at"],
  ])("keeps all unreviewed fields, invalid values, errors and snapshots strict for %s", (name, field) => {
    const rows = passing();
    const pair = rows.find(row => row.name === name);
    const original = structuredClone(pair);
    const differs = (target, key, left, right) => {
      target.absentFresh.value[key] = left;
      target.presentFresh.value[key] = right;
      expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
      Object.assign(pair, structuredClone(original));
    };
    differs(pair, field, "not-a-time", "2026-11-20T23:01:03Z");
    differs(pair, field, null, "2026-11-20T23:01:03Z");
    differs(pair, "updated_at", "2026-11-20T23:01:02Z", "2026-11-20T23:01:03Z");
    differs(pair, name === "request_chapter_handshake" ? "requester_signed_at" : "requested_at", "2026-11-20T23:01:02Z", "2026-11-20T23:01:03Z");
    pair.absentFresh.value.nested = { [field]: "2026-11-20T23:01:02Z" };
    pair.presentFresh.value.nested = { [field]: "2026-11-20T23:01:03Z" };
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
    Object.assign(pair, structuredClone(original));
    pair.control = { ok: true };
    pair.absentFresh = { ok: false, code: "22023", value: { [field]: "2026-11-20T23:01:02Z" } };
    pair.presentFresh = { ok: false, code: "22023", value: { [field]: "2026-11-20T23:01:03Z" } };
    expect(() => validatePrivateKeyProof(rows)).toThrow("first-call response differs");
    Object.assign(pair, structuredClone(original));
    pair.absent.value[field] = "2026-11-20T23:01:02Z";
    pair.present.value[field] = "2026-11-20T23:01:03Z";
    expect(() => validatePrivateKeyProof(rows)).toThrow("complete response differs");
    Object.assign(pair, structuredClone(original));
    pair.foreignBefore[0][field] = "2026-11-20T23:01:02Z";
    pair.foreignAfter[0][field] = "2026-11-20T23:01:03Z";
    expect(() => validatePrivateKeyProof(rows)).toThrow("foreign row changed");
  });
  it("analytics update control rereads the foreign fixture at its moved alias", async () => {
    const probe = readFileSync(new URL("../scripts/probes/c306-private-key-isolation.mjs", import.meta.url), "utf8");
    const start = probe.indexOf("    if (name === 'save_organization_analytics_layout') {");
    const end = probe.indexOf("    if (name === 'create_my_organization') {", start);
    const foreignRow = { row: { id: foreign, organization_id: "foreign-org", spec: {} } };
    const result = { presentFresh: { value: { id: id1 } }, foreignBefore: [foreignRow] };
    // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
    const runControl = new Function("name", "act", "A", "sql", "key", "args", "uuid", "assert", "success", "result", "q", "O", "legacyAlias",
      `return (async () => {${probe.slice(start, end)}})()`);
    await runControl("save_organization_analytics_layout", async () => ({ ok: true, value: { id: id1 } }), "own-user", "own-sql", id2, [id2, "spec"], () => "new-operation-key",
      { equal: (a, b) => expect(a).toBe(b), deepEqual: (a, b) => expect(a).toEqual(b) }, value => value.value, result,
      async (_sql, [id, org]) => id === foreign && org === "foreign-org" ? [foreignRow] : [], ["own-org", "foreign-org"], foreign);
    expect(result.updateControl.ok).toBe(true);
  });
  it("requires actual packets, a successful own control and nonempty foreign snapshots", () => {
    const noPackets = passing(); delete noPackets[0].present;
    expect(() => validatePrivateKeyProof(noPackets)).toThrow("response packets missing");
    const noControl = passing(); noControl[0].control = { ok: false };
    expect(() => validatePrivateKeyProof(noControl)).toThrow("own control did not succeed");
    const noForeign = passing(); noForeign[0].foreignBefore = [];
    expect(() => validatePrivateKeyProof(noForeign)).toThrow("foreign snapshots missing");
  });
});
