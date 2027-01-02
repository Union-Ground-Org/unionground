// @vitest-environment node
// REQ-UNIONGROUND-ADMIN-AUDIT-LEDGER-EXPORT-20261218 (#14684): an organization
// Admin exports the local's audit ledger for a period as CSV after a fresh
// two-step check, and the export writes its own audit row.
//
// The offline half pins the migration. The live half runs in one rolled-back
// transaction on the owned disposable stack, each refusal in its own savepoint.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "admin_audit_ledger_csv_export";
const STAMP = "20261218288000";
const squash = (text) => text.replace(/\s+/g, " ").trim();

describe("the audit ledger export migration (#14684)", () => {
  const raw = loadMigrationSql(STEM);
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at its stamp that guards its predecessor", () => {
    expect(findMigrationName(STEM)).toBe(`${STAMP}_${STEM}.sql`);
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).toContain("raise exception 'unreviewed predecessor: public.list_organization_audit_ledger'");
    expect(sql).toContain("private.account_lifecycle_referential_action_trigger_issues()");
  });

  it("leaves the reader alone and repeats its projection exactly, bounded per source", () => {
    expect(sql).not.toMatch(/create (or replace )?function public\.list_organization_audit_ledger\(/);
    const reader = squash(stripComments(fnBody(loadMigrationSql("20260925120000_engagement_audit_event_taxonomy"), "public.list_organization_audit_ledger")));
    const union = reader.slice(reader.indexOf("from ( select l.id,") + "from ( ".length, reader.indexOf(" ) normalized"));
    const items = squash(stripComments(fnBody(raw, "private.organization_audit_ledger_items")));
    const body = items.slice(items.indexOf("as $function$") + "as $function$".length, items.lastIndexOf("$function$")).trim();
    // #15152: each source is read oldest first on its own time index, at most p_limit rows.
    expect(body.match(/ order by [a-z]\.(occurred_at|created_at), [a-z]\.id limit p_limit \)/g)).toHaveLength(3);
    const normalized = body
      .replace(/\( select /g, "select ")
      .replace(/ order by [a-z]\.(occurred_at|created_at), [a-z]\.id limit p_limit \)/g, "")
      .replace(/ and [a-z]\.(occurred_at|created_at) >= p_since and [a-z]\.(occurred_at|created_at) < p_until/g, "")
      .replaceAll("p_org", "org");
    expect(normalized).toBe(union);
  });

  it("gates the export on the lock, the PIN session, MFA, a fresh second factor and an organization Admin, and grants it to signed-in users only", () => {
    const body = squash(stripComments(fnBody(raw, "public.export_organization_audit_ledger")));
    const order = [
      "perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);",
      "perform private.member_pin_require_full_session();",
      "if not private.mfa_satisfied() then",
      "if not private.recent_second_factor_satisfied() then",
      "if org is distinct from p_expected_org then",
      "if not private.organization_is_union(org) then",
      "if not private.has_organization_role(org, array['admin']) then",
    ].map((text) => body.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(sql).toContain("revoke all on function public.export_organization_audit_ledger(uuid, date, date, text) from public, anon, authenticated, service_role;");
    expect(sql).toContain("grant execute on function public.export_organization_audit_ledger(uuid, date, date, text) to authenticated;");
    expect(sql).toContain("revoke all on function private.recent_second_factor_satisfied() from public, anon, authenticated, service_role;");
    expect(squash(fnBody(raw, "private.recent_second_factor_satisfied"))).toContain("greatest(amr.created_at, amr.updated_at) >= pg_catalog.now() - interval '10 minutes'");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the live audit ledger export (#14684)", () => {
  const ids = {
    org: randomUUID(), other: randomUUID(), admin: randomUUID(), member: randomUUID(), otherAdmin: randomUUID(),
    adminSession: randomUUID(), memberSession: randomUUID(),
  };
  const chapter = `audit-export-${ids.org.slice(0, 8)}`;
  const otherChapter = `audit-export-other-${ids.other.slice(0, 8)}`;
  let db;

  async function as(user, session, aal = "aal2") {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", aal, session_id: session })]);
    await db.query("set local role authenticated");
  }
  async function attempt(sqlText, values) {
    await db.query("savepoint attempt");
    try {
      const result = await db.query(sqlText, values);
      await db.query("release savepoint attempt");
      return { code: "", rows: result.rows };
    } catch (error) {
      await db.query("rollback to savepoint attempt");
      return { code: error.code, message: error.message, hint: error.hint };
    }
  }
  const exportLedger = (org, from, to, locale = "en") => attempt(
    "select public.export_organization_audit_ledger($1, $2::date, $3::date, $4) as value", [org, from, to, locale]);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "l14684-audit-export" });
    await db.connect();
    await db.query("begin");
    await db.query("set local lock_timeout = '15s'");
    await db.query("insert into public.organizations(id,slug,name,time_zone) values ($1,$2,'Fictional Larch union','America/Chicago'), ($3,$4,'Fictional Birch union','America/Denver')", [ids.org, chapter, ids.other, otherChapter]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98475), ($3,$3,$3,$4,98476)", [chapter, ids.org, otherChapter, ids.other]);
    for (const [user, org, chap, name] of [[ids.admin, ids.org, chapter, "Fictional Rowan Admin"], [ids.member, ids.org, chapter, "Fictional Ash Member"], [ids.otherAdmin, ids.other, otherChapter, "Fictional Elm Admin"]]) {
      await db.query("insert into auth.users(id,email) values ($1,$2)", [user, `${user}@example.invalid`]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, user]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user, chap]);
      await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user, chap, name]);
    }
    for (const [user, org] of [[ids.admin, ids.org], [ids.otherAdmin, ids.other]]) {
      await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org, user]);
    }
    for (const [user, session] of [[ids.admin, ids.adminSession], [ids.member, ids.memberSession]]) {
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, user]);
      await db.query("insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values ($1,$2,'totp',now(),now())", [randomUUID(), session]);
    }
    // Group time zones released for these organizations, inside this rolled-back
    // transaction, so the export uses the local's own zone (#15152).
    await db.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
    await db.query("insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'features.governance.group_time_zones', 'true'::jsonb), ($2, 'features.governance.group_time_zones', 'true'::jsonb)", [ids.org, ids.other]);
    // Three events in the period (one per source), one before it, and one in the other organization.
    await db.query(`insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata, occurred_at) values
      ($1::uuid, 'administration', 'proof_settings_saved', 'settings_change', $2, 'organization', $1::uuid::text, gen_random_uuid(), '{"count": 1}', now() - interval '2 days'),
      ($1::uuid, 'administration', 'proof_before_period', 'settings_change', $2, 'organization', $1::uuid::text, gen_random_uuid(), '{}', now() - interval '60 days'),
      ($3::uuid, 'administration', 'proof_other_organization', 'settings_change', $4, 'organization', $3::uuid::text, gen_random_uuid(), '{}', now() - interval '2 days')`,
    [ids.org, ids.admin, ids.other, ids.otherAdmin]);
    await db.query(`insert into public.organization_audit_events (id, organization_id, event_type, actor_user_id, idempotency_key, metadata, created_at)
      values (gen_random_uuid(), $1, 'organization_role_granted', $2, gen_random_uuid(), jsonb_build_object('accountEmail', 'fictional-ash@example.invalid', 'role', 'steward'), now() - interval '1 day')`,
    [ids.org, ids.admin]);
    // #15152: a removal reason is free text in event details.
    await db.query(`insert into public.organization_audit_events (id, organization_id, event_type, actor_user_id, idempotency_key, metadata, created_at)
      values (gen_random_uuid(), $1, 'qa_deleted', $2, gen_random_uuid(), jsonb_build_object('reason', 'Fictional written removal reason', 'questionId', 'b3f0c1de-0000-4000-8000-000000014684', 'targetKind', 'question'), now() - interval '1 day')`,
    [ids.org, ids.admin]);
    await db.query("insert into public.member_admin_audit (actor, action, target_user, detail, organization_id, created_at) values ($1, 'grant_role', $2, jsonb_build_object('role', 'steward', 'note', 'Fictional free text'), $3, now() - interval '1 day')",
      [ids.admin, ids.member, ids.org]);
  }, 60_000);

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  const day = async (offset) => (await db.query("select ((now() at time zone 'America/Chicago')::date + $1::int)::text d", [offset])).rows[0].d;

  it("exports the period's own rows, with names, the zone and the withheld email, and records the export", async () => {
    await as(ids.admin, ids.adminSession);
    const result = await exportLedger(ids.org, await day(-30), await day(0));
    expect(result.code, result.message).toBe("");
    const file = result.rows[0].value;
    expect(file).toMatchObject({ rowCount: 4, timeZone: "America/Chicago" });
    const csv = file.csv;
    expect(csv.startsWith("﻿Occurred at,Time zone,Source,Domain,Event,Action,Actor ID,Actor,Entity type,Entity ID,Details\r\n")).toBe(true);
    expect(csv).toContain("proof_settings_saved");
    expect(csv).toContain("\"Fictional Rowan Admin\"");
    expect(csv).toContain("\"America/Chicago\"");
    expect(csv).toMatch(/"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-0[56]:00"/);
    // Only the ledger's closed detail keys are shown; any other key is named as withheld.
    expect(csv).toContain('""withheld"": [""accountEmail""]');
    expect(csv).toContain('""withheld"": [""reason""]');
    // #15170: audit-event keys that hold only ids or fixed codes are shown.
    expect(csv).toContain('""questionId"": ""b3f0c1de-0000-4000-8000-000000014684""');
    expect(csv).toContain('""targetKind"": ""question""');
    for (const absent of ["fictional-ash@example.invalid", "Fictional free text", "Fictional written removal reason", "proof_before_period", "proof_other_organization", "Fictional Elm Admin"]) {
      expect(csv).not.toContain(absent);
    }
    await db.query("reset role");
    const recorded = (await db.query(`select actor_user_id, metadata from public.organization_audit_ledger
      where organization_id = $1 and event_type = 'audit_ledger_export'`, [ids.org])).rows;
    expect(recorded).toEqual([{ actor_user_id: ids.admin, metadata: { count: 4, exportType: "audit_ledger_csv", fromDay: await day(-30), toDay: await day(0) } }]);
  });

  it("leaves the on-screen reader's results as they were", async () => {
    await as(ids.admin, ids.adminSession);
    const listed = await attempt("select public.list_organization_audit_ledger(200, null, null, null, null) as value");
    expect(listed.code, listed.message).toBe("");
    const events = listed.rows[0].value.map((row) => row.eventType);
    expect(events).toEqual(expect.arrayContaining(["proof_settings_saved", "proof_before_period", "organization_role_granted", "role.granted"]));
    expect(events).not.toContain("proof_other_organization");
  });

  // #15152: the cross-organization sweep cannot reach the
  // export (every persona is refused at the fresh second-factor check, so
  // config/non-interference/unreachable.json lists that refusal and waives no
  // answer). This proves the answer here instead: the same export, before and
  // after a neighbouring organization with its own people and events in the
  // same period, is the same file byte for byte.
  it("gives the same file whether or not a neighbouring organization has events in the period", async () => {
    const from = await day(-30);
    const to = await day(0);
    await db.query("reset role");
    await db.query("savepoint neighbour_proof");
    try {
      await db.query("savepoint before_neighbour");
      await as(ids.admin, ids.adminSession);
      const before = await exportLedger(ids.org, from, to);
      expect(before.code, before.message).toBe("");
      await db.query("reset role");
      // Undo the first export's own ledger row so the second sees the same rows.
      await db.query("rollback to savepoint before_neighbour");
      const neighbour = { org: randomUUID(), user: randomUUID() };
      const neighbourChapter = `audit-export-neighbour-${neighbour.org.slice(0, 8)}`;
      await db.query("insert into public.organizations(id,slug,name,time_zone) values ($1,$2,'Fictional Alder union','America/Chicago')", [neighbour.org, neighbourChapter]);
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98477)", [neighbourChapter, neighbour.org]);
      await db.query("insert into auth.users(id,email) values ($1,$2)", [neighbour.user, `${neighbour.user}@example.invalid`]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [neighbour.org, neighbour.user]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [neighbour.user, neighbourChapter]);
      await db.query("update public.member_profiles set chapter_id=$2, full_name='Fictional Alder Admin' where id=$1", [neighbour.user, neighbourChapter]);
      await db.query(`insert into public.organization_audit_ledger
        (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata, occurred_at)
        values ($1::uuid, 'administration', 'proof_neighbour_event', 'settings_change', $2, 'organization', $1::uuid::text, gen_random_uuid(), '{}', now() - interval '2 days')`,
      [neighbour.org, neighbour.user]);
      await db.query(`insert into public.organization_audit_events (id, organization_id, event_type, actor_user_id, idempotency_key, metadata, created_at)
        values (gen_random_uuid(), $1, 'organization_role_granted', $2, gen_random_uuid(), '{"role": "admin"}', now() - interval '1 day')`, [neighbour.org, neighbour.user]);
      await db.query("insert into public.member_admin_audit (actor, action, target_user, detail, organization_id, created_at) values ($1, 'grant_role', $1, '{}', $2, now() - interval '1 day')", [neighbour.user, neighbour.org]);
      await as(ids.admin, ids.adminSession);
      const after = await exportLedger(ids.org, from, to);
      expect(after.code, after.message).toBe("");
      expect(after.rows[0].value).toEqual(before.rows[0].value);
    } finally {
      // Roll back first: it also clears an aborted transaction, then the role.
      await db.query("rollback to savepoint neighbour_proof");
      await db.query("reset role");
    }
  }, 60_000);

  it("writes Spanish headers for a Spanish export", async () => {
    await as(ids.admin, ids.adminSession);
    const result = await exportLedger(ids.org, await day(-30), await day(0), "es");
    expect(result.code, result.message).toBe("");
    expect(result.rows[0].value.csv).toContain("Fecha y hora,Zona horaria,Origen");
  });

  it("refuses without a fresh second factor, without MFA, for a non-Admin and for another organization", async () => {
    const from = await day(-7);
    const to = await day(0);
    await db.query("reset role");
    await db.query("update auth.mfa_amr_claims set created_at = now() - interval '20 minutes', updated_at = now() - interval '20 minutes' where session_id = $1", [ids.adminSession]);
    await as(ids.admin, ids.adminSession);
    expect(await exportLedger(ids.org, from, to)).toMatchObject({ code: "42501", message: "recent second-factor verification required" });
    await db.query("reset role");
    await db.query("update auth.mfa_amr_claims set created_at = now(), updated_at = now() where session_id = $1", [ids.adminSession]);
    await as(ids.admin, ids.adminSession, "aal1");
    expect((await exportLedger(ids.org, from, to)).code).toBe("42501");
    await as(ids.member, ids.memberSession);
    expect(await exportLedger(ids.org, from, to)).toMatchObject({ code: "42501", message: "admin role required" });
    // #15152: a caller with no verified second factor is told to
    // set one up, not asked for a code they cannot give.
    await db.query("reset role");
    await db.query("savepoint no_factor");
    await db.query("delete from auth.mfa_factors where user_id = $1", [ids.admin]);
    await as(ids.admin, ids.adminSession, "aal1");
    expect(await exportLedger(ids.org, from, to)).toMatchObject({ code: "42501", message: "MFA required", hint: "no_second_factor" });
    await db.query("reset role");
    await db.query("rollback to savepoint no_factor");
    // #15152: a passkey-only Admin (a verified key session, no
    // authenticator factor) whose step is older than ten minutes is asked to
    // confirm again, not told to set up two-step sign-in.
    await db.query("savepoint passkey_only");
    await db.query("delete from auth.mfa_factors where user_id = $1", [ids.admin]);
    await db.query("update private.verified_key_policy set enabled = true, allow_staff = true, credential_eligibility = 'non_backup' where singleton");
    await db.query(`insert into private.verified_key_sessions (session_id, user_id, challenge_sha256, assertion_sha256, backup_eligible, backed_up, verified_at)
      values ($1, $2, encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), false, false, now() - interval '20 minutes')`,
    [ids.adminSession, ids.admin]);
    await db.query("delete from auth.mfa_amr_claims where session_id = $1", [ids.adminSession]);
    await db.query("insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values ($1,$2,'passkey',now() - interval '20 minutes',now() - interval '20 minutes')", [randomUUID(), ids.adminSession]);
    await as(ids.admin, ids.adminSession);
    expect(await exportLedger(ids.org, from, to)).toMatchObject({ code: "42501", message: "recent second-factor verification required" });
    await db.query("reset role");
    await db.query("rollback to savepoint passkey_only");
    await as(ids.admin, ids.adminSession);
    expect(await exportLedger(ids.other, from, to)).toMatchObject({ code: "PT409" });
  });

  it("refuses a period that is reversed, in the future or longer than 366 days, and an export over 10,000 rows", async () => {
    await as(ids.admin, ids.adminSession);
    expect(await exportLedger(ids.org, await day(0), await day(-1))).toMatchObject({ code: "22023", message: "audit export period invalid" });
    expect(await exportLedger(ids.org, await day(1), await day(2))).toMatchObject({ code: "22023", message: "audit export period invalid" });
    expect(await exportLedger(ids.org, await day(-366), await day(0))).toMatchObject({ code: "22023", message: "audit export period too long", hint: "max_days:366" });
    await db.query("reset role");
    await db.query(`insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata, occurred_at)
      select $1::uuid, 'administration', 'proof_bulk', 'settings_change', $2, 'organization', $1::uuid::text, gen_random_uuid(), '{}', now() - interval '3 days'
      from generate_series(1, 10000)`, [ids.org, ids.admin]);
    await as(ids.admin, ids.adminSession);
    expect(await exportLedger(ids.org, await day(-7), await day(0))).toMatchObject({ code: "22023", message: "audit export too large", hint: "max_rows:10000" });
  }, 60_000);

  it("rolls back to no export, with the reader untouched, and applies again", async () => {
    const strip = (text) => text.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
    const forward = strip(loadMigrationSql(STEM));
    const inverse = strip(readFileSync(`supabase/rollback/${STAMP}_${STEM}.sql`, "utf8"));
    // #15170 (20261218296000) re-emits the export after this migration: its
    // rollback runs first and its migration last, so the chain is proven too.
    const laterStem = "audit_ledger_export_shows_id_only_event_keys";
    const laterForward = strip(loadMigrationSql(laterStem));
    const laterInverse = strip(readFileSync(`supabase/rollback/20261218296000_${laterStem}.sql`, "utf8"));
    const reader = "public.list_organization_audit_ledger(integer,timestamp with time zone,uuid,text,text)";
    const state = async () => (await db.query(`select md5(pg_get_functiondef($1::regprocedure)) reader,
      to_regprocedure('public.export_organization_audit_ledger(uuid,date,date,text)') is not null exported,
      to_regprocedure('private.organization_audit_ledger_items(uuid,timestamp with time zone,timestamp with time zone,integer)') is not null shared`, [reader])).rows[0];
    await db.query("reset role");
    await db.query("savepoint rollback_proof");
    try {
      const installed = await state();
      expect(installed).toEqual({ reader: "d38a2bdbbbf1809262823ffeb191b337", exported: true, shared: true });
      await db.query(laterInverse);
      await db.query(inverse);
      expect(await state()).toEqual({ reader: "d38a2bdbbbf1809262823ffeb191b337", exported: false, shared: false });
      await db.query(forward);
      await db.query(laterForward);
      expect(await state()).toEqual(installed);
    } finally {
      await db.query("rollback to savepoint rollback_proof");
    }
  }, 60_000);
});
