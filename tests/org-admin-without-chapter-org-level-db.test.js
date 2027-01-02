// @vitest-environment node
//
// BUG-UG-ADMIN-IN-NO-CHAPTER-CANNOT-OPEN-ORG-STRUCTURE-OR-ADD-CHAPTER-20261123
// (#9687), unit 2: the organization-level Admin functions (two-step policy,
// MFA reset, configuration and its audit, failed sign-ins, organization labels,
// coordination, merges, the network profile, LM-2 benchmark and analytics)
// took the organization from the profile chapter, so an organization Admin
// whose profile names no chapter was refused. The migration resolves it with
// private.current_mobile_staff_organization(), unchanged for anyone with a
// profile chapter. Every row is rolled back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

// The global Web Crypto, not an import: the R2 risk census reads a crypto
// module specifier as sensitive code.
const randomUUID = () => globalThis.crypto.randomUUID();

const MIGRATION = "chapterless_org_admin_reaches_organization_functions";
// Each function with its argument types; the sweep calls it with nulls.
const CLASS = {
  "public.authorize_mfa_reset": ["uuid"],
  "public.begin_mfa_reset": ["uuid"],
  "public.civic_is_org_officer": ["text"],
  "public.disposition_failed_login_attempt": ["uuid", "text", "text"],
  "public.drain_member_mfa_reset_notice": ["uuid"],
  "public.execute_organization_merge_plan": ["uuid", "uuid", "uuid", "uuid"],
  "public.get_admin_chapter_form_states": ["text"],
  "public.get_admin_organization_configuration": [],
  "public.get_lm2_peer_benchmark": ["integer"],
  "public.get_organization_analytics_snapshot": [],
  "public.get_organization_coordination_export_payload": ["uuid"],
  "public.get_organization_coordination_extensions": [],
  "public.get_public_chapter_microsite_editor": ["text"],
  "public.get_staff_mfa_policy": [],
  "public.invite_organization_coordination_participant": ["uuid", "uuid", "text", "uuid"],
  "public.list_failed_login_operations_inbox": ["text", "integer"],
  "public.list_organization_configuration_audit": ["text", "integer"],
  "public.notify_member_mfa_reset": ["uuid"],
  "public.notify_member_mfa_reset_incomplete": ["uuid"],
  "public.queue_member_mfa_reset_notice": ["uuid"],
  "public.record_mfa_reset": ["uuid", "integer"],
  "public.record_organization_coordination_outreach": ["uuid", "uuid", "text", "text", "uuid"],
  "public.respond_organization_coordination_participant": ["uuid", "boolean", "uuid"],
  "public.review_organization_merge_match": ["uuid", "uuid", "uuid", "text"],
  "public.run_organization_coordination_export": ["uuid", "text", "uuid"],
  "public.set_member_mfa_policy": ["boolean"],
  "public.set_member_organization_role": ["uuid", "text", "boolean"],
  "public.set_organization_network_permission": ["uuid", "uuid", "text", "boolean"],
  "public.set_staff_mfa_policy": ["boolean"],
  "public.take_over_organization_coordination_page": ["uuid", "text", "uuid"],
  "public.take_over_public_chapter_page": ["text", "text", "text", "text", "uuid"],
  "public.update_organization_label": ["text", "text"],
  "public.upsert_organization_network_profile": ["text", "text", "text", "text", "uuid"],
};
const MFA_RESET = ["authorize_mfa_reset", "begin_mfa_reset", "drain_member_mfa_reset_notice", "notify_member_mfa_reset",
  "notify_member_mfa_reset_incomplete", "queue_member_mfa_reset_notice", "record_mfa_reset"];
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("organization-level Admin functions without a chapter (static)", () => {
  const migration = () => stripComments(loadMigrationSql(MIGRATION));

  it("is one atomic migration that guards every predecessor and restates exactly the class", () => {
    const sql = migration();
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    const restated = [...sql.matchAll(/CREATE OR REPLACE FUNCTION (public\.[a-z0-9_]+)\(/g)].map((match) => match[1]).sort();
    expect(restated).toEqual(Object.keys(CLASS).sort());
    // The shared tenant audit writer, for the audits the class writes.
    expect(sql).toContain("CREATE OR REPLACE FUNCTION private.mi1_write_tenant_audit(");
    expect(sql).toContain("unreviewed predecessor body: private.mi1_write_tenant_audit(");
    for (const name of Object.keys(CLASS)) {
      expect(sql, name).toContain(`unreviewed predecessor body: ${name}(`);
      expect(sql, name).toContain(`unreviewed predecessor: ${name}(`);
    }
    // The leadership-claim pair ships in its own migration.
    expect(sql).not.toMatch(/FUNCTION public\.(list_chapter_leadership_claims|reject_chapter_leadership_claim)\(/);
  });

  it("takes the organization from the staff resolver everywhere and keeps the chapter Admin path of MFA reset", () => {
    const sql = migration();
    // The restated bodies (the new helper's comment names the helper it mirrors).
    const bodies = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION"));
    // This edition adds its Admin rank check to the two reset functions here. It may still name the
    // older resolver: without an organization the check refuses, and 20261220208000 moves it over.
    const rankCheck = "if not private.admin_rank_permits(caller, p_user_id, private.current_member_organization()) then";
    expect(bodies.split(rankCheck)).toHaveLength(3);
    expect(bodies.replaceAll(rankCheck, "")).not.toContain("private.current_member_organization()");
    expect(bodies).not.toContain("private.mi1_require_selected_organization()");
    for (const name of MFA_RESET) {
      const start = sql.indexOf(`FUNCTION public.${name}(`);
      const body = sql.slice(start, sql.indexOf("$function$;", start));
      expect(body, name).toContain("public.member_has_role(array['admin'])");
      expect(body, name).toContain("private.current_member_chapter() is null and private.mfa_satisfied()");
      expect(body, name).toContain("private.has_organization_role(private.current_mobile_staff_organization(), array['admin'])");
    }
  });
});

live("organization-level Admin functions without a chapter on a disposable database", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "org-admin-without-chapter-org-level-rollback-proof",
    });
    await client.connect();
    await client.query("set statement_timeout = '15s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function organization(prefix) {
    const org = randomUUID();
    const chapter = `${prefix}-${org.slice(0, 8)}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3)", [org, `${prefix}-${org}`, `No Chapter Proof ${org}`]);
    await client.query(
      "insert into public.chapters(id,name,slug,region,organization_id,order_index) values ($1,'Harbor Local',$1,'proof',$2,9962)",
      [chapter, org],
    );
    return { org, chapter };
  }

  async function person({ memberOf = [], adminOf = [], chapter = null }) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    for (const org of memberOf) {
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    }
    for (const org of adminOf) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [org, id]);
    }
    if (chapter) await joinChapter(id, chapter);
    await client.query(
      "insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
      [randomUUID(), id],
    );
    return id;
  }

  async function joinChapter(id, chapter) {
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
  }

  async function actAs(userId, aal = "aal2") {
    await client.query("reset role");
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [session, userId, aal]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: userId, role: "authenticated", aal, session_id: session }),
    ]);
    await client.query("set local role authenticated");
  }

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function capture(statement, args = []) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("rollback to savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, code: "", message: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, code: error.code || "", message: error.message || "" };
    }
  }

  const call = (name, args = []) => capture(
    `select ${name}(${args.map((type, index) => `$${index + 1}::${type}`).join(", ")}) as v`,
    args.map(() => null),
  );
  async function sweep() {
    const answers = {};
    for (const [name, types] of Object.entries(CLASS)) {
      const answer = await call(name, types);
      answers[name] = { ok: answer.ok, code: answer.code, message: answer.message };
    }
    return answers;
  }

  async function inTransaction(work) {
    await client.query("begin");
    try {
      await work();
    } finally {
      await client.query("rollback");
    }
  }

  const configuration = () => capture("select public.get_admin_organization_configuration() as v");
  const staffPolicy = () => capture("select public.get_staff_mfa_policy() as v");
  const audit = () => capture("select public.list_organization_configuration_audit(null, 10) as v");
  const coordination = () => capture("select public.get_organization_coordination_extensions() as v");
  const authorizeReset = (target) => capture("select public.authorize_mfa_reset($1) as v", [target]);

  it("answers an organization Admin with no chapter exactly as it answers the same Admin in a chapter", async () => {
    await inTransaction(async () => {
      const a = await organization("oal");
      const founder = await person({ memberOf: [a.org], adminOf: [a.org] });
      await actAs(founder);
      const chapterless = await sweep();
      await asOwner();
      await joinChapter(founder, a.chapter);
      await actAs(founder);
      const inChapter = await sweep();
      for (const name of Object.keys(CLASS)) {
        expect(chapterless[name], name).toEqual(inChapter[name]);
      }
    });
  });

  it("gives a chapterless Admin their organization's two-step policy, configuration, audit, coordination and MFA reset", async () => {
    await inTransaction(async () => {
      const a = await organization("oal");
      const founder = await person({ memberOf: [a.org], adminOf: [a.org] });
      const member = await person({ memberOf: [a.org], chapter: a.chapter });
      await actAs(founder);
      expect(await staffPolicy()).toMatchObject({ ok: true });
      const read = await configuration();
      expect(read.ok).toBe(true);
      expect(JSON.stringify(read.value)).toContain(a.org);
      expect(await audit()).toMatchObject({ ok: true });
      // Coordination is member-readable; with no organization it was empty.
      expect(await coordination()).toMatchObject({ ok: true, value: { organizationId: a.org } });
      expect(await authorizeReset(member)).toMatchObject({ ok: true, value: { userId: member, authorized: true } });
    });
  });

  // Round 1: the helpers behind those pages resolve the
  // organization the same way, so the populated answers and the writes work.
  it("shows a chapterless Admin their organization's invitations and lets them save and reset a setting", async () => {
    await inTransaction(async () => {
      const a = await organization("oal");
      const b = await organization("oalb");
      const founder = await person({ memberOf: [a.org], adminOf: [a.org] });
      const owner = await person({ memberOf: [b.org], adminOf: [b.org], chapter: b.chapter });
      const record = randomUUID();
      await client.query(`insert into public.organization_coordination_records (
          id, organization_id, kind, title, summary, status, visibility, config, created_by, idempotency_key)
        values ($1, $2, 'mission', 'Coalition proof', '', 'active', 'participants', '{}', $3, gen_random_uuid())`, [record, b.org, owner]);
      await client.query(`insert into public.organization_coordination_organization_participants (record_id, organization_id, role, status, invited_by)
        values ($1, $2, 'member', 'invited', $3)`, [record, a.org, owner]);
      await actAs(founder);
      const read = await coordination();
      expect(read).toMatchObject({ ok: true, value: { organizationId: a.org } });
      expect(JSON.stringify(read.value.invitations)).toContain(record);
      const saved = await capture("select public.set_organization_setting('security.failed_login_alert_threshold', '6'::jsonb, null) as v");
      expect(saved).toMatchObject({ ok: true });
      const reset = await capture("select public.reset_organization_setting('security.failed_login_alert_threshold', null) as v");
      expect(reset).toMatchObject({ ok: true });
    });
  });

  it("still refuses a member without the organization Administrator role", async () => {
    await inTransaction(async () => {
      const a = await organization("oal");
      const plain = await person({ memberOf: [a.org] });
      const member = await person({ memberOf: [a.org], chapter: a.chapter });
      await actAs(plain);
      for (const answer of [await staffPolicy(), await configuration(), await audit(), await authorizeReset(member)]) {
        expect(answer).toMatchObject({ ok: false, code: "42501" });
      }
    });
  });

  it("gives an administrator of another organization only their own", async () => {
    await inTransaction(async () => {
      const a = await organization("oal");
      const b = await organization("oalb");
      const member = await person({ memberOf: [a.org], chapter: a.chapter });
      const other = await person({ memberOf: [b.org], adminOf: [b.org] });
      await actAs(other);
      const read = await configuration();
      expect(read.ok).toBe(true);
      expect(JSON.stringify(read.value)).toContain(b.org);
      expect(JSON.stringify(read.value)).not.toContain(a.org);
      expect(await authorizeReset(member)).toMatchObject({ ok: false, code: "22023", message: "unknown member" });
    });
  });

  it("still refuses an Admin who has not passed two-step sign-in", async () => {
    await inTransaction(async () => {
      const a = await organization("oal");
      const founder = await person({ memberOf: [a.org], adminOf: [a.org] });
      const member = await person({ memberOf: [a.org], chapter: a.chapter });
      await actAs(founder, "aal1");
      for (const answer of [await staffPolicy(), await audit(), await coordination(), await authorizeReset(member)]) {
        expect(answer).toMatchObject({ ok: false, code: "42501" });
      }
    });
  });

  it("still refuses an Admin with two active organizations and no chapter", async () => {
    await inTransaction(async () => {
      const a = await organization("oal");
      const b = await organization("oalb");
      const founder = await person({ memberOf: [a.org, b.org], adminOf: [a.org, b.org] });
      const member = await person({ memberOf: [a.org], chapter: a.chapter });
      await actAs(founder);
      for (const answer of [await staffPolicy(), await configuration(), await audit(), await authorizeReset(member)]) {
        expect(answer).toMatchObject({ ok: false });
      }
      // No single organization: coordination answers empty, as before.
      expect(await coordination()).toMatchObject({ ok: true, value: { state: "empty", organizationId: null } });
    });
  });
});
