// @vitest-environment node
// BUG-UG-OLD-REGIONAL-REP-INVITATIONS-STILL-GRANT-ON-ACCEPT-20261219
// (#14930, line 2): a Regional rep is given a region, never a chapter
// #14659 refuses a Regional rep starting access on a
// new invitation, but an invitation sent before then still carried it, and
// finalize_member_invitation granted it on acceptance. The migration's reset
// invites those people as plain members, with one audit row each, and a check
// refuses a Regional rep starting access on any open invitation afterwards.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadMigrationSql } from "./helpers/migration.js";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const sql = loadMigrationSql("regional_rep_invitation_starting_access_cleared");
const BEGIN = "-- BEGIN MIGRATION-ONLY REGIONAL REP INVITATION RESET (retained verbatim for its proof).";
const END = "-- END MIGRATION-ONLY REGIONAL REP INVITATION RESET.";
const reset = sql.split(BEGIN)[1]?.split(END)[0];
const TRIGGER = "regional_rep_invitation_not_permitted";
const OPEN = ["pending", "accepting", "delivery_failed", "expired"];

describe("Regional rep invitation reset contract", () => {
  it("runs once, before the check that refuses a Regional rep starting access is created", () => {
    expect(reset).toBeTruthy();
    expect(sql.split(BEGIN)).toHaveLength(2);
    expect(sql.indexOf(END)).toBeLessThan(sql.indexOf("CREATE FUNCTION private.enforce_no_regional_rep_invitation()"));
    expect(sql.indexOf("set constraints all immediate;")).toBeGreaterThan(sql.indexOf(END));
  });

  it("only lowers a role on an open invitation: no grant, unit link or region is written", () => {
    expect(reset).not.toMatch(/insert\s+into\s+(?:public\.member_roles|public\.member_role_chapters|public\.organization_role_grants|private\.chapter_role_scopes|private\.member_invitation_units)/i);
    expect(reset).not.toMatch(/delete\s+from/i);
    expect(reset).toContain("set initial_role=null");
    expect(reset).toContain("invitation.initial_role='regional_rep'");
    expect(reset).toContain(`invitation.status in (${OPEN.map((status) => `'${status}'`).join(",")})`);
  });

  it("reviews the new trigger and its function for account deletion", () => {
    expect(sql).toContain(`object_name = '${TRIGGER}'`);
    expect(sql).toContain("object_name = 'enforce_no_regional_rep_invitation()'");
    expect(sql).toContain("private.account_lifecycle_referential_action_trigger_issues()");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Regional rep invitation reset on an owned rollback database", () => {
  let db, f;
  const rows = async (query, args = []) => (await db.query(query, args)).rows;
  const capture = async (query, args = []) => {
    await db.query("savepoint writer_probe");
    try {
      const result = await db.query(query, args);
      await db.query("release savepoint writer_probe");
      return { ok: true, rows: result.rows };
    } catch (error) {
      await db.query("rollback to savepoint writer_probe");
      await db.query("release savepoint writer_probe");
      return { ok: false, code: error.code, message: error.message };
    }
  };
  const invitation = async (key, { role = "regional_rep", status = "pending" } = {}) => {
    const id = randomUUID();
    const email = `${key}-${f.org}@example.invalid`;
    const token = ["pending", "accepting"].includes(status) ? createHash("sha256").update(id).digest("hex") : null;
    await db.query(
      `insert into public.member_invitations(id,normalized_email,full_name,first_name,initials,chapter_id,initial_role,token_hash,status,
         invited_by,expires_at,accepting_at,revoked_at)
       values($1,$2,'Fictional Invitee','Fictional','FI',$3,$4,$5,$6,$7,
         now() + case when $6='expired' then interval '-1 hour' else interval '15 minutes' end,
         case when $6='accepting' then now() end, case when $6='revoked' then now() end)`,
      [id, email, f.chapter, role, token, status, f.admin]);
    f.invitations[key] = { id, email };
    return id;
  };
  const finalize = async (key) => {
    const { id, email } = f.invitations[key];
    const user = randomUUID();
    await db.query("update public.member_invitations set status='accepting', accepting_at=now() where id=$1 and status='pending'", [id]);
    await db.query(
      `insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data,banned_until)
       values($1,$2,$3::jsonb,'{"union_ground_provisioning":"pending"}'::jsonb,now() + interval '1 hour')`,
      [user, email, JSON.stringify({ union_base_invitation_id: id, chapter_id: f.chapter })]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, f.chapter]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active') on conflict do nothing", [user, f.chapter]);
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "service_role" })]);
    const result = await capture("select public.finalize_member_invitation($1,$2) as v", [id, user]);
    await db.query("select set_config('request.jwt.claims','',true)");
    return { ...result, user };
  };
  const chapterRoles = (user) => rows("select role,chapter_id from public.member_role_chapters where user_id=$1 order by role", [user]);
  const initialRole = async (key) => (await rows("select initial_role from public.member_invitations where id=$1", [f.invitations[key].id]))[0].initial_role;
  // The installed check is lifted only to model rows written before #14659.
  const restoreCheck = async () => {
    await db.query("set constraints all immediate");
    await db.query("set constraints all deferred");
    await db.query(`alter table public.member_invitations enable trigger ${TRIGGER}`);
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "regional-rep-invitation-reset-proof" });
    await db.connect(); await db.query("begin");
    f = { org: randomUUID(), invitations: {} };
    f.chapter = "regional-rep-invites-" + f.org;
    await db.query(`alter table public.member_invitations disable trigger ${TRIGGER}`);
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Regional Local')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Regional chapter',$1,$2,9986)", [f.chapter, f.org]);
    f.admin = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [f.admin, `admin-${f.org}@example.invalid`]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, f.admin]);
  });
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("still grants a chapter-level Regional rep role from an old invitation before the reset", async () => {
    await invitation("old-pending");
    const accepted = await finalize("old-pending");
    expect(accepted).toMatchObject({ ok: true });
    expect(await chapterRoles(accepted.user)).toEqual([{ role: "regional_rep", chapter_id: f.chapter }]);
  });

  it("invites open Regional rep invitees as plain members, keeps finished and other invitations, and audits each change once", async () => {
    for (const status of OPEN) await invitation(`open-${status}`, { status });
    await invitation("revoked", { status: "revoked" });
    await invitation("superseded", { status: "superseded" });
    await invitation("secretary", { role: "secretary" });
    await db.query(reset);
    for (const status of OPEN) expect(await initialRole(`open-${status}`)).toBeNull();
    expect(await initialRole("revoked")).toBe("regional_rep");
    expect(await initialRole("superseded")).toBe("regional_rep");
    expect(await initialRole("secretary")).toBe("secretary");
    const audits = await rows(
      "select invitation_id,actor,detail from public.member_invitation_audit where action='invite_role_cleared' and chapter_id=$1",
      [f.chapter]);
    expect(audits).toHaveLength(OPEN.length);
    expect(new Set(audits.map((row) => row.invitation_id))).toEqual(new Set(OPEN.map((status) => f.invitations[`open-${status}`].id)));
    for (const row of audits) {
      expect(row.actor).toBeNull();
      expect(row.detail).toMatchObject({ chapterId: f.chapter, previousRole: "regional_rep", reason: "regional_rep_is_given_a_region", source: "migration-14930" });
    }
    // Running it again changes and records nothing.
    await db.query(reset);
    expect((await rows("select count(*)::int as n from public.member_invitation_audit where action='invite_role_cleared' and chapter_id=$1", [f.chapter]))[0].n).toBe(OPEN.length);
  });

  it("lets a reset invitee finish joining as a plain member, and the invitation page then names Member", async () => {
    await invitation("reset-pending");
    await db.query(reset);
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "service_role" })]);
    const preview = (await rows("select public.preview_member_invitation($1) as v", [createHash("sha256").update(f.invitations["reset-pending"].id).digest("hex")]))[0].v;
    await db.query("select set_config('request.jwt.claims','',true)");
    expect(preview).toMatchObject({ available: true, role: null });
    const accepted = await finalize("reset-pending");
    expect(accepted).toMatchObject({ ok: true });
    expect(await chapterRoles(accepted.user)).toEqual([]);
  });

  it("refuses a Regional rep starting access on an open invitation from any writer once the check is back", async () => {
    await invitation("secretary-pending", { role: "secretary" });
    await invitation("closed", { role: "steward", status: "revoked" });
    await restoreCheck();
    for (const status of OPEN) {
      expect(await capture(
        `insert into public.member_invitations(id,normalized_email,full_name,first_name,initials,chapter_id,initial_role,token_hash,status,invited_by,expires_at,accepting_at)
         values($1,$2,'Fictional Invitee','Fictional','FI',$3,'regional_rep',$4,$5,$6,now() + interval '15 minutes',case when $5='accepting' then now() end)`,
        [randomUUID(), `${status}-new-${f.org}@example.invalid`, f.chapter,
          ["pending", "accepting"].includes(status) ? createHash("sha256").update(randomUUID()).digest("hex") : null, status, f.admin],
      )).toMatchObject({ ok: false, code: "23514", message: "regional rep invitation not permitted" });
    }
    expect(await capture("update public.member_invitations set initial_role='regional_rep' where id=$1", [f.invitations["secretary-pending"].id]))
      .toMatchObject({ ok: false, code: "23514", message: "regional rep invitation not permitted" });
    // A finished invitation's history is not rewritten or refused.
    expect(await capture("update public.member_invitations set initial_role='regional_rep' where id=$1", [f.invitations.closed.id]))
      .toMatchObject({ ok: true });
    expect(await capture("update public.member_invitations set initial_role='treasurer' where id=$1", [f.invitations["secretary-pending"].id]))
      .toMatchObject({ ok: true });
  });

  it("is installed, enabled and reviewed for account deletion", async () => {
    expect(await rows(
      "select tgenabled from pg_catalog.pg_trigger where tgrelid='public.member_invitations'::regclass and tgname=$1", [TRIGGER]))
      .toEqual([{ tgenabled: "D" }]);
    await restoreCheck();
    expect(await rows(
      "select tgenabled from pg_catalog.pg_trigger where tgrelid='public.member_invitations'::regclass and tgname=$1", [TRIGGER]))
      .toEqual([{ tgenabled: "O" }]);
    expect(await rows("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
  });
});
