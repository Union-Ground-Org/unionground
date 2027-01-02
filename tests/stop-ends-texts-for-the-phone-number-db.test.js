// @vitest-environment node
// BUG-UG-STOP-NOT-RECORDED-WHILE-ANOTHER-ORGANIZATION-IS-OPEN-20261224
// (#16018): a stop word ends texts for the phone number, whatever chapter or
// organization the person has open, for every account and in every organization.
// The two real handlers run against the installed functions; only Twilio is a
// stand-in. Two members share one number, and one of them belongs to both
// organizations, which the product's own screens do not offer, so that member
// is built with direct inserts. Every person and number is invented, and all
// of it runs in one transaction that is rolled back.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import inbound from "../api/twilio-inbound.js";
import send from "../api/twilio-send.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { PORTAL_HOST, PORTAL_ORIGIN, SUPABASE_ORIGIN, SUPABASE_REF } from "./helpers/fictional-provider.js";
import { laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";

// This edition ships with no trusted backend, so the handlers get a fictional one.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

const NAME = "20261221067125_stop_ends_texts_for_the_phone_number.sql";
const FUNCTION = "public.record_twilio_inbound_consent";
const SIGNATURE = `${FUNCTION}(uuid,text,text,text,text,text)`;
const forward = loadMigrationSql(NAME);
const undo = readFileSync(new URL(`../supabase/rollback/${NAME}`, import.meta.url), "utf8");
const inside = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("a stop word and the phone number, offline", () => {
  it("replaces one function in a hosted-safe migration that checks what it replaces", () => {
    expect(sourceTransactionProblem(forward)).toBeNull();
    expect(forward.match(/create or replace function [\w.]+/giu)).toEqual([`create or replace function ${FUNCTION}`]);
    expect(forward).toContain(`unreviewed predecessor: ${FUNCTION}`);
    expect(forward).not.toMatch(/\b(?:create|alter|drop) (?:table|index|trigger|policy)\b/iu);
  });

  it("is registered in the required database proof lane", () => {
    expect(PROOF_FILES).toContain("tests/stop-ends-texts-for-the-phone-number-db.test.js");
  });
});

const n = (suffix) => `50916018-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const SESSION = (id) => `50916018-0000-4000-8000-9${id.slice(-11)}`;
const BOTH = n(103);
const HOUSEHOLD = n(104);
const LATER = n(105);
const NUMBER = "+15005550007";
const UNKNOWN = "+15005550008";
const SALT = "test-ledger-salt-".repeat(4);
const organization = (key, serial, letter, fromNumber) => ({
  key, id: n(serial), staff: n(serial * 100 + 1), chapter: `stop-number-proof-${key}`,
  account: { accountSid: `AC${letter.repeat(32)}`, organizationId: n(serial), fromNumber, authToken: `fictional-provider-token-${key}`, webhookBaseUrl: PORTAL_ORIGIN },
});
const HARBOR = organization("harbor", 1, "a", "+15005550006");
const INLAND = organization("inland", 2, "b", "+15005550009");
const ORGANIZATIONS = [HARBOR, INLAND];
const other = (org) => (org === HARBOR ? INLAND : HARBOR);

live("a stop word and the phone number, in the database", () => {
  let db;
  let texts;
  let beforeClaim;
  let serial = 0;

  // What the database's web interface does with a call: the caller's role,
  // named arguments, and the database's own refusal as the answer.
  async function call(claims, name, args) {
    const entries = Object.entries(args);
    await db.query("savepoint web_call");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await db.query(`set local role ${claims.role}`);
      const { rows } = await db.query(`select public.${name}(${entries.map(([key], index) => `${key} => $${index + 1}`).join(", ")}) v`, entries.map(([, value]) => value));
      await db.query("reset role");
      await db.query("release savepoint web_call");
      return rows[0].v;
    } catch (error) {
      await db.query("rollback to savepoint web_call");
      await db.query("reset role");
      throw error;
    }
  }
  const as = (userId, name, args = {}) => call({ sub: userId, role: "authenticated", session_id: SESSION(userId), aal: "aal2" }, name, args);
  const service = (name, args) => call({ role: "service_role" }, name, args);

  async function answer(url, init) {
    const [, name] = String(url).split("/rest/v1/rpc/");
    if (!name) {
      texts.push(Object.fromEntries(init.body));
      return Response.json({ sid: `SM${String(texts.length).padStart(32, "0")}`, status: "queued" }, { status: 201 });
    }
    if (name === "claim_twilio_sms_send" && beforeClaim) await beforeClaim();
    const args = JSON.parse(init.body);
    try {
      // The server sends its own key alone, and a person's token beside the public key.
      return Response.json(init.headers.apikey === "sb_secret_test"
        ? await service(name, args)
        : await as(init.headers.Authorization.replace("Bearer ", ""), name, args));
    } catch (error) {
      return Response.json({ code: error.code, message: error.message }, { status: error.code === "42501" ? 403 : 400 });
    }
  }

  async function run(handler, request) {
    const response = { status(code) { this.code = code; return this; }, setHeader() { return this; }, end(value) { this.body = value; } };
    await handler({ method: "POST", ...request }, response);
    return response;
  }

  const open = (org, userId = BOTH) => db.query("update public.member_profiles set chapter_id = $2 where id = $1", [userId, org.chapter]);

  const text = (org, memberId = BOTH) => {
    serial += 1;
    return run(send, {
      headers: { host: PORTAL_HOST, origin: PORTAL_ORIGIN, authorization: `Bearer ${org.staff}` },
      body: { memberId, purpose: "policy_notice", body: "Invented notice.", idempotencyKey: `20000000-0000-4000-8000-${String(serial).padStart(12, "0")}` },
    });
  };

  function write(org, Body, { From = NUMBER, sid } = {}) {
    serial += 1;
    const params = { AccountSid: org.account.accountSid, MessageSid: sid ?? `SM${String(serial).padStart(32, "f")}`, From, To: org.account.fromNumber, Body };
    const signed = Object.keys(params).sort().reduce((all, key) => `${all}${key}${params[key]}`, `${PORTAL_ORIGIN}/api/twilio-inbound`);
    return run(inbound, {
      url: "/api/twilio-inbound",
      headers: { host: PORTAL_HOST, "x-forwarded-proto": "https", "x-twilio-signature": createHmac("sha1", org.account.authToken).update(signed).digest("base64") },
      body: params,
    });
  }

  // Which consents are on, as "person in organization".
  const on = async () => (await db.query(
    "select organization_id, user_id from private.member_sms_preferences where consented and organization_id = any($1::uuid[]) order by organization_id, user_id",
    [ORGANIZATIONS.map((org) => org.id)],
  )).rows.map((row) => `${{ [BOTH]: "both", [HOUSEHOLD]: "household", [LATER]: "later" }[row.user_id]} in ${ORGANIZATIONS.find((org) => org.id === row.organization_id).key}`);
  const ALL_ON = ["both in harbor", "household in harbor", "both in inland"];

  const consent = async (org, userId, phone = NUMBER, isOn = true) => {
    await open(org, userId);
    return as(userId, "set_my_sms_consent", { p_phone_e164: phone, p_consented: isOn });
  };

  // What the organization's own staff read in Integrations.
  const operations = async (org) => (await as(org.staff, "list_integration_jobs"))
    .filter((job) => job.jobKind === "sms_consent")
    .map(({ status, processedCount, errorCode, providerStatus, chapterId }) => ({ status, processedCount, errorCode, providerStatus, chapterId }));
  const entry = (processedCount) => ({ status: "success", processedCount, errorCode: processedCount ? null : "no_active_consent", providerStatus: "opt_out", chapterId: null });

  const definition = async () => (await db.query(`select pg_get_functiondef('${SIGNATURE}'::regprocedure) v`)).rows[0].v;
  async function refused(sql, expected) {
    await db.query("savepoint refused");
    try { await expect(db.query(sql)).rejects.toMatchObject(expected); } finally { await db.query("rollback to savepoint refused"); }
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "stop-ends-texts-for-the-phone-number" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    for (const id of [HARBOR.staff, INLAND.staff, BOTH, HOUSEHOLD, LATER]) {
      await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())", [id, `stop-number-${id.slice(-4)}@example.invalid`]);
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [SESSION(id), id]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values (gen_random_uuid(), $1, 'Stop number proof', 'totp', 'verified', now(), now())", [id]);
    }
    for (const [index, org] of ORGANIZATIONS.entries()) {
      await db.query("insert into public.organizations(id, slug, name, created_by) values ($1, $2, $3, $4)", [org.id, org.chapter, `Fictional ${org.key} local`, org.staff]);
      await db.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values ($1, $2, $1, $3, false, $4)", [org.chapter, `Fictional ${org.key} chapter`, org.id, 9986 + index]);
    }
    for (const [userId, org] of [[HARBOR.staff, HARBOR], [INLAND.staff, INLAND], [BOTH, HARBOR], [BOTH, INLAND], [HOUSEHOLD, HARBOR], [LATER, HARBOR]]) {
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org.id, userId]);
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [userId, org.chapter]);
      await open(org, userId);
    }
    for (const org of ORGANIZATIONS) {
      await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [org.id, org.staff]);
      await db.query("insert into public.chapter_connection_readiness(chapter_id, capability, status, provider_label, verified_at) values ($1, 'sms', 'active', 'Twilio', now())", [org.chapter]);
      await db.query("insert into public.organization_integrations(organization_id, provider, status, default_settings, credential_ref) values ($1, 'twilio', 'connected', $2, 'local-proof-only')",
        [org.id, JSON.stringify({ accountSid: org.account.accountSid, fromNumber: org.account.fromNumber })]);
    }
    await consent(HARBOR, HOUSEHOLD);
    for (const org of ORGANIZATIONS) await consent(org, BOTH);
  }, 60_000);

  beforeEach(async () => {
    await db.query("savepoint proof_case");
    texts = [];
    beforeClaim = null;
    vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_ORIGIN);
    vi.stubEnv("VITE_UNIONGROUND_SUPABASE_REF", SUPABASE_REF);
    vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", SUPABASE_REF);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test");
    vi.stubEnv("SMS_LEDGER_HASH_SALT", SALT);
    vi.stubEnv("TWILIO_ACCOUNTS_JSON", JSON.stringify(ORGANIZATIONS.map((org) => org.account)));
    vi.stubGlobal("fetch", vi.fn(answer));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await db.query("rollback to savepoint proof_case");
  });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it("reaches every one of them before anybody writes a stop word", async () => {
    expect(await on()).toEqual(ALL_ON);
    for (const org of ORGANIZATIONS) {
      await open(org);
      expect((await text(org)).code, org.key).toBe(202);
    }
    expect((await text(HARBOR, HOUSEHOLD)).code).toBe(202);
    expect(texts.map(({ To, From }) => [To, From])).toEqual([HARBOR, INLAND, HARBOR].map((org) => [NUMBER, org.account.fromNumber]));
  });

  const WAYS = ["STOP", "ALTO"].flatMap((word) => ORGANIZATIONS.flatMap((to) => ORGANIZATIONS.map((opened) => ({ word, to, opened, label: `${word} to ${to.key} with ${opened.key} open` }))));
  it.each(WAYS)("$label ends every text to that number, from both organizations and to both people", async ({ word, to, opened }) => {
    await open(opened);
    expect((await write(to, word)).code).toBe(200);
    expect(await on()).toEqual([]);

    for (const org of ORGANIZATIONS) {
      await open(org);
      const answered = await text(org);
      expect(answered.code, org.key).toBe(403);
      expect(JSON.parse(answered.body)).toEqual({ ok: false, error: "send_refused" });
    }
    expect((await text(HARBOR, HOUSEHOLD)).code).toBe(403);
    expect(texts).toEqual([]);
  });

  it.each(["STOP", "ALTO"])("refuses a text the other organization had already prepared when %s arrived", async (word) => {
    for (const org of ORGANIZATIONS) {
      await db.query("savepoint one_way");
      await open(org);
      beforeClaim = async () => { beforeClaim = null; expect((await write(other(org), word)).code).toBe(200); };
      expect((await text(org)).code, org.key).toBe(503);
      expect(texts).toEqual([]);
      await db.query("rollback to savepoint one_way");
    }
  });

  it("comes back only by the member's own switch, in that organization and for that person alone", async () => {
    await open(INLAND);
    await write(HARBOR, "STOP");
    for (const org of ORGANIZATIONS) for (const word of ["START", "UNSTOP", "YES"]) await write(org, word);
    expect(await on()).toEqual([]);

    expect(await consent(HARBOR, BOTH)).toMatchObject({ consented: true });
    expect(await on()).toEqual(["both in harbor"]);
    expect((await text(HARBOR)).code).toBe(202);
    await open(INLAND);
    expect(await as(BOTH, "get_my_sms_preference")).toMatchObject({ consented: false, phoneLast4: NUMBER.slice(-4) });
    expect((await text(INLAND)).code).toBe(403);
    expect((await text(HARBOR, HOUSEHOLD)).code).toBe(403);
    expect(texts).toHaveLength(1);
  });

  it("does not let the same message, delivered twice, undo a later switch", async () => {
    const sid = `MM${"e".repeat(32)}`;
    await write(HARBOR, "STOP", { sid });
    await consent(INLAND, BOTH);
    expect((await write(HARBOR, "STOP", { sid })).code).toBe(200);
    expect(await on()).toEqual(["both in inland"]);
  });

  it("tells each organization about its own consents only", async () => {
    await open(INLAND);
    await write(HARBOR, "STOP");
    expect(await operations(HARBOR)).toEqual([entry(2)]);
    expect(await operations(INLAND)).toEqual([]);
  });

  it("shows a stop from another organization's member exactly like one from an unknown number", async () => {
    await consent(HARBOR, BOTH, NUMBER, false);
    await consent(HARBOR, HOUSEHOLD, NUMBER, false);
    expect(await on()).toEqual(["both in inland"]);
    const known = await write(HARBOR, "ALTO");
    const unknown = await write(HARBOR, "ALTO", { From: UNKNOWN });
    expect(await on()).toEqual([]);
    expect({ ...known }).toMatchObject({ code: unknown.code, body: unknown.body });
    expect(await operations(HARBOR)).toEqual([entry(0), entry(0)]);
    expect(await operations(INLAND)).toEqual([]);
  });

  it("keeps a stop from an unknown number without the number, and no later consent is on by itself", async () => {
    await write(HARBOR, "ALTO", { From: UNKNOWN });
    expect(await on()).toEqual(ALL_ON);
    const kept = (await db.query("select * from public.integration_jobs where organization_id = $1 and job_kind = 'sms_consent'", [HARBOR.id])).rows;
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ provider_status: "opt_out", request_digest: createHmac("sha256", SALT).update(UNKNOWN).digest("hex") });
    expect(JSON.stringify(kept)).not.toContain(UNKNOWN.slice(1));

    await consent(HARBOR, LATER, UNKNOWN, false);
    expect(await on()).toEqual(ALL_ON);
    expect((await text(HARBOR, LATER)).code).toBe(403);
    await consent(HARBOR, LATER, UNKNOWN);
    expect((await text(HARBOR, LATER)).code).toBe(202);
  });

  it("keeps a stop when the organization's Twilio setup is gone, and nothing else then", async () => {
    await db.query("delete from public.organization_integrations where organization_id = $1", [HARBOR.id]);
    expect((await write(HARBOR, "HELP")).code).toBe(503);
    expect(await on()).toEqual(ALL_ON);
    expect((await write(HARBOR, "STOP")).code).toBe(200);
    expect(await on()).toEqual([]);
  });

  it("leaves other numbers and other words alone", async () => {
    await consent(HARBOR, LATER, UNKNOWN);
    for (const word of ["HELP", "Please do not stop now", "No voy a parar"]) expect((await write(HARBOR, word)).code).toBe(200);
    expect(await on()).toEqual(["both in harbor", "household in harbor", "later in harbor", "both in inland"]);
    await write(HARBOR, "STOP");
    expect(await on()).toEqual(["later in harbor"]);
  });

  it("stays closed to everybody but the server", async () => {
    const args = { p_organization_id: HARBOR.id, p_provider_reference_digest: "a".repeat(64), p_from_e164: NUMBER, p_from_phone_digest: "b".repeat(64), p_event_type: "opt_out", p_keyword: "STOP" };
    await expect(as(HARBOR.staff, "record_twilio_inbound_consent", args)).rejects.toMatchObject({ code: "42501" });
    await expect(call({ role: "anon" }, "record_twilio_inbound_consent", args)).rejects.toMatchObject({ code: "42501" });
    expect(await on()).toEqual(ALL_ON);
    expect(await service("record_twilio_inbound_consent", args)).toBe(true);
    expect(await on()).toEqual([]);
  });

  it("goes back to the function it replaced and forward again with the same text", async () => {
    const installed = await definition();
    // A schema-wide statement of a later file, such as the default rights of new
    // tables, is reported too, but does not change this function.
    if (laterMigrationsNaming(NAME, [FUNCTION]).some(({ hits }) => hits.includes(FUNCTION))) {
      await refused(inside(undo), { code: "55000", message: `${FUNCTION} changed since 20261221067125` });
      return;
    }
    await db.query(inside(undo));
    await open(INLAND);
    expect((await write(HARBOR, "STOP")).code).toBe(200);
    // The fault itself, as it was: only the person with the texting
    // organization open was taken off.
    expect(await on()).toEqual(["both in harbor", "both in inland"]);
    await db.query(inside(forward));
    expect(await definition()).toBe(installed);
    await refused(inside(forward), { code: "55000", message: `unreviewed predecessor: ${FUNCTION}` });
    await write(HARBOR, "STOP");
    expect(await on()).toEqual([]);
  });
});
