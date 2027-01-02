// @vitest-environment node
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import inbound from "../api/twilio-inbound.js";
import send from "../api/twilio-send.js";
import { PORTAL_HOST, PORTAL_ORIGIN, SUPABASE_ORIGIN, SUPABASE_REF } from "./helpers/fictional-provider.js";
import { loadMigrationSql } from "./helpers/migration.js";
import { offlinePostgres, postgresBin } from "./tamarack-postgres-helper.mjs";

// This edition ships with no trusted backend, so the handlers get a fictional one.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

// BUG-UG-SPANISH-STOP-WORDS-ARE-NOT-RECORDED-20261224. Twilio blocks
// only the English words by itself, so after ALTO our own server has to refuse
// the next text. The two real handlers run here against the real tables and
// functions of the text message migration. Outside it, and stubbed: who the
// signed-in staff person is, and Twilio. Every person and number is invented.
const ORG = "30000000-0000-4000-8000-000000000003";
const MEMBER = "10000000-0000-4000-8000-000000000001";
const MEMBER_PHONE = "+15005550007";
const ACCOUNT = `AC${"a".repeat(32)}`;
const account = { accountSid: ACCOUNT, organizationId: ORG, fromNumber: "+15005550006", authToken: "fictional-provider-token", webhookBaseUrl: PORTAL_ORIGIN };

const createTable = (migration, name) => {
  const statement = loadMigrationSql(migration).match(new RegExp(`create table ${name.replace(".", "\\.")} \\([\\s\\S]*?\\n\\);`));
  if (!statement) throw new Error(`${name} is not created in ${migration}`);
  return statement[0];
};

describe.skipIf(!postgresBin)("A Spanish stop word and the next text", () => {
  let database;
  let db;
  let texts;
  let serial = 0;

  beforeAll(async () => {
    database = await offlinePostgres({ durable: false });
    db = database.client;
    await db.query(`
      set check_function_bodies = off;
      create schema auth; create schema private; create schema extensions;
      create extension pgcrypto with schema extensions;
      create role anon; create role authenticated; create role service_role;
      grant usage on schema auth, private, public to anon, authenticated, service_role;
      create table auth.users (id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
      create function private.mfa_satisfied() returns boolean language sql stable as $$ select true $$;
      create function private.mi1_require_integration_admin() returns uuid language sql stable as $$ select '${ORG}'::uuid $$;
      create table public.organizations (id uuid primary key);
      create table public.chapters (id text primary key, organization_id uuid references public.organizations(id));
      create table public.member_profiles (id uuid primary key, chapter_id text, full_name text);
      create table public.organization_memberships (organization_id uuid, user_id uuid, status text);
      create table public.member_chapter_memberships (chapter_id text, user_id uuid, status text);
    `);
    await db.query(createTable("20260821012000_", "public.chapter_connection_readiness"));
    await db.query(createTable("20260821012000_", "private.member_sms_preferences"));
    for (const table of ["organization_integrations", "chapter_integration_overrides", "integration_jobs"]) {
      await db.query(createTable("20260822020000_", `public.${table}`));
    }
    await db.query("create unique index on public.integration_jobs (organization_id, idempotency_key) where idempotency_key is not null");
    await db.query(loadMigrationSql("20260830234000_"));
    // The newest text of the function that records a stop. The gate it takes
    // first belongs to the account deletion work and is not part of this.
    await db.query("create function private.lock_case_graph(uuid[], uuid[]) returns void language sql as $$ select $$");
    await db.query(loadMigrationSql("stop_ends_texts_for_the_phone_number").match(/create or replace function[\s\S]*?\$function\$;/)[0]);
    await db.query(`
      insert into auth.users values ('${MEMBER}');
      insert into public.organizations values ('${ORG}');
      insert into public.chapters values ('chapter', '${ORG}');
      insert into public.member_profiles values ('${MEMBER}', 'chapter', 'Invented member');
      insert into public.organization_memberships values ('${ORG}', '${MEMBER}', 'active');
      insert into public.member_chapter_memberships values ('chapter', '${MEMBER}', 'active');
      insert into public.chapter_connection_readiness (chapter_id, capability, status, verified_at) values ('chapter', 'sms', 'active', now());
      insert into public.organization_integrations (organization_id, provider, status, credential_ref, default_settings)
        values ('${ORG}', 'twilio', 'connected', 'local-proof-only', '${JSON.stringify({ accountSid: ACCOUNT, fromNumber: account.fromNumber })}');
    `);
  }, 120_000);
  afterAll(async () => { await database?.close(); });

  beforeEach(async () => {
    await db.query("delete from public.integration_jobs; delete from private.member_sms_preferences");
    await db.query(
      "insert into private.member_sms_preferences (organization_id, user_id, phone_e164, consented, consented_at) values ($1, $2, $3, true, now())",
      [ORG, MEMBER, MEMBER_PHONE],
    );
    vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_ORIGIN);
    vi.stubEnv("VITE_UNIONGROUND_SUPABASE_REF", SUPABASE_REF);
    vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", SUPABASE_REF);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test");
    vi.stubEnv("SMS_LEDGER_HASH_SALT", "test-ledger-salt-".repeat(4));
    vi.stubEnv("TWILIO_ACCOUNTS_JSON", JSON.stringify([account]));
    texts = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      const [, name] = String(url).split("/rest/v1/rpc/");
      if (name) return callDatabase(name, init);
      texts.push(Object.fromEntries(init.body));
      return Response.json({ sid: `SM${String(texts.length).padStart(32, "0")}`, status: "queued" }, { status: 201 });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  // What PostgREST does with a call: the caller's role, named arguments, and
  // the database's own refusal as the answer.
  async function callDatabase(name, { headers, body }) {
    const service = headers.apikey === "sb_secret_test";
    const args = Object.entries(JSON.parse(body));
    await db.query("begin");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: service ? "service_role" : "authenticated" })]);
      await db.query(`set local role ${service ? "service_role" : "authenticated"}`);
      const named = args.map(([key], index) => `${key} => $${index + 1}`).join(", ");
      const { rows } = await db.query(`select public.${name}(${named}) as value`, args.map(([, value]) => value));
      await db.query("commit");
      return Response.json(rows[0].value);
    } catch (error) {
      await db.query("rollback");
      return Response.json({ code: error.code, message: error.message }, { status: error.code === "42501" ? 403 : 400 });
    }
  }

  async function run(handler, request) {
    const response = {
      status(code) { this.code = code; return this; },
      setHeader() { return this; },
      end(value) { this.body = value; },
    };
    await handler({ method: "POST", ...request }, response);
    return response;
  }

  const sendText = () => {
    serial += 1;
    return run(send, {
      headers: { host: PORTAL_HOST, origin: PORTAL_ORIGIN, authorization: "Bearer staff-token" },
      body: {
        memberId: MEMBER, purpose: "policy_notice", body: "Invented notice.",
        idempotencyKey: `20000000-0000-4000-8000-${String(serial).padStart(12, "0")}`,
      },
    });
  };

  async function memberWrites(Body) {
    serial += 1;
    const params = { AccountSid: ACCOUNT, MessageSid: `SM${String(serial).padStart(32, "f")}`, From: MEMBER_PHONE, To: account.fromNumber, Body };
    const signed = Object.keys(params).sort().reduce((text, key) => `${text}${key}${params[key]}`, `${PORTAL_ORIGIN}/api/twilio-inbound`);
    const response = await run(inbound, {
      url: "/api/twilio-inbound",
      headers: {
        host: PORTAL_HOST, "x-forwarded-proto": "https",
        "x-twilio-signature": createHmac("sha1", account.authToken).update(signed).digest("base64"),
      },
      body: params,
    });
    expect(response.code).toBe(200);
  }

  const consent = async () => (await db.query("select consented, revoked_at from private.member_sms_preferences")).rows[0];

  it.each(["ALTO", "¡Alto!", "Parar.", " cancelar \r\n", "BAJA", "STOP"])("sends nothing more after a member writes %j", async (words) => {
    expect((await sendText()).code).toBe(202);
    expect(texts).toHaveLength(1);
    expect(texts[0].To).toBe(MEMBER_PHONE);

    await memberWrites(words);
    expect(await consent()).toEqual({ consented: false, revoked_at: expect.any(Date) });

    const refused = await sendText();
    expect(refused.code).toBe(403);
    expect(JSON.parse(refused.body)).toEqual({ ok: false, error: "send_refused" });
    expect(texts).toHaveLength(1);
  });

  it("also stops a text that was already prepared when ALTO arrived", async () => {
    const answer = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, init) => {
      if (String(url).endsWith("/claim_twilio_sms_send")) await memberWrites("ALTO");
      return answer(url, init);
    });
    expect((await sendText()).code).toBe(503);
    expect(texts).toHaveLength(0);
  });

  it("goes on after a sentence that only contains the word", async () => {
    await memberWrites("No voy a parar hasta ganar");
    expect((await consent()).consented).toBe(true);
    expect((await sendText()).code).toBe(202);
    expect(texts).toHaveLength(1);
  });

  it("does not start texts again by text, in either language", async () => {
    await memberWrites("ALTO");
    for (const words of ["START", "ALTA", "INICIAR", "SÍ"]) await memberWrites(words);
    expect((await consent()).consented).toBe(false);
    expect((await sendText()).code).toBe(403);
    expect(texts).toHaveLength(0);
  });
});
