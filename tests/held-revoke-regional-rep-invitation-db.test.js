// @vitest-environment node
// BUG-UNIONGROUND-UNDOING-A-HELD-INVITATION-REVOKE-FAILS-ON-REGIONAL-REP-STARTING-ACCESS-20261220
// (#15034, line 1): 20261218239000 refuses a Regional rep starting access on
// any open invitation but left revoked rows alone. Undoing a held revoke puts
// the invitation back to its earlier open status, so an old invitation that
// still carried Regional rep starting access failed with a raw 23514. The
// migration's reset clears that starting access on held revokes, with one
// audit row each, and the undo then restores a plain-member invitation.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadMigrationSql } from "./helpers/migration.js";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const sql = loadMigrationSql("held_revoke_regional_rep_invitation_reset");
const BEGIN = "-- BEGIN MIGRATION-ONLY HELD-REVOKE REGIONAL REP RESET (retained verbatim for its proof).";
const END = "-- END MIGRATION-ONLY HELD-REVOKE REGIONAL REP RESET.";
const reset = sql.split(BEGIN)[1]?.split(END)[0];
const TRIGGER = "regional_rep_invitation_not_permitted";

describe("held-revoke Regional rep invitation reset contract", () => {
  it("is one bounded transaction holding only the reset", () => {
    expect(reset).toBeTruthy();
    expect(sql.split(BEGIN)).toHaveLength(2);
    const body = sql.replace(/^--.*$/gm, "").replace(/\s+/g, " ").trim();
    expect(body.startsWith("begin;")).toBe(true);
    expect(body.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(body).not.toMatch(/create\s+(?:or\s+replace\s+)?(?:function|trigger)|alter\s+table|grant\s|revoke\s/i);
  });

  it("only lowers the role on held revokes: no grant, unit link or region is written", () => {
    expect(reset).not.toMatch(/insert\s+into\s+(?:public\.member_roles|public\.member_role_chapters|public\.organization_role_grants|private\.chapter_role_scopes|private\.member_invitation_units)/i);
    expect(reset).not.toMatch(/delete\s+from/i);
    expect(reset).toContain("set initial_role=null");
    expect(reset).toContain("invitation.initial_role='regional_rep'");
    expect(reset).toContain("invitation.status='revoked'");
    expect(reset).toContain("invitation.learning_revoke_held_at is not null");
  });

  it("runs the UPDATE only when a held revoke still carries the role, so an empty run takes no statement lock", () => {
    const guard = reset.indexOf("if exists (");
    const update = reset.indexOf("update public.member_invitations invitation set initial_role=null");
    expect(guard).toBeGreaterThan(0);
    expect(update).toBeGreaterThan(guard);
    expect(reset.indexOf("end if;")).toBeGreaterThan(update);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("held-revoke Regional rep invitation reset on an owned rollback database", () => {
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
  // Rows written before #14659 and #14978 are modelled with the check lifted.
  const invitation = async (key, { role = "regional_rep", held = true } = {}) => {
    const id = randomUUID();
    await db.query(`alter table public.member_invitations disable trigger ${TRIGGER}`);
    await db.query(
      `insert into public.member_invitations(id,normalized_email,full_name,first_name,initials,chapter_id,initial_role,token_hash,status,
         invited_by,expires_at,revoked_at,learning_revoke_held_at)
       values($1,$2,'Fictional Invitee','Fictional','FI',$3,$4,$5,'revoked',$6,now() + interval '1 day',now(),
         case when $7 then now() end)`,
      [id, `${key}-${f.org}@example.invalid`, f.chapter, role, held ? createHash("sha256").update(id).digest("hex") : null, f.admin, held]);
    await db.query("set constraints all immediate");
    await db.query("set constraints all deferred");
    await db.query(`alter table public.member_invitations enable trigger ${TRIGGER}`);
    f.invitations[key] = id;
    return id;
  };
  const undo = async (key) => {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: f.admin, role: "authenticated" })]);
    const result = await capture(
      "select private.learning_undo_invitation_revoke('apply', $1::jsonb) as v",
      [JSON.stringify({ target_id: f.invitations[key], before_image: { status: "pending", failure_code: null } })]);
    await db.query("select set_config('request.jwt.claims','',true)");
    await db.query("set constraints all immediate").catch(() => undefined);
    return result;
  };
  const invitationRow = async (key) =>
    (await rows("select status,initial_role,learning_revoke_held_at is not null as held from public.member_invitations where id=$1", [f.invitations[key]]))[0];

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "held-revoke-regional-rep-reset-proof" });
    await db.connect(); await db.query("begin");
    f = { org: randomUUID(), invitations: {} };
    f.chapter = "held-revoke-invites-" + f.org;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Held Revoke Local')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Held revoke chapter',$1,$2,9987)", [f.chapter, f.org]);
    f.admin = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [f.admin, `admin-${f.org}@example.invalid`]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, f.admin]);
  });
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  // DBOP (Dec 20, 2026): 239000's empty reset took the global message-lifecycle
  // lock through member_invitations' statement-level triggers. On its own
  // connection, with no held revoke left to clear, the reset takes no advisory lock.
  it("takes no advisory lock when there is nothing to clear", async () => {
    // The fixture's own transaction already holds the lock (its writes reach the
    // same statement triggers); release it so the second connection is free.
    await db.query("rollback"); await db.query("begin");
    const own = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "held-revoke-reset-empty-run" });
    await own.connect();
    const advisory = async () => (await own.query(
      "select count(*)::int as n from pg_catalog.pg_locks where locktype='advisory' and pid=pg_catalog.pg_backend_pid()")).rows[0].n;
    try {
      await own.query("begin");
      const pending = (await own.query(
        "select count(*)::int as n from public.member_invitations where initial_role='regional_rep' and status='revoked' and learning_revoke_held_at is not null")).rows[0].n;
      expect(pending).toBe(0);
      // A plain empty UPDATE does take the lock, so this check can fail.
      await own.query("update public.member_invitations set initial_role=initial_role where false");
      expect(await advisory()).toBeGreaterThan(0);
      await own.query("rollback");
      await own.query("begin");
      await own.query(reset);
      expect(await advisory()).toBe(0);
    } finally {
      await own.query("rollback").catch(() => undefined);
      await own.end();
    }
  });

  it("fails the undo of a held revoke that still carries Regional rep starting access before the reset", async () => {
    await invitation("held");
    const result = await undo("held");
    expect(result).toMatchObject({ ok: false, code: "23514", message: "regional rep invitation not permitted" });
    expect(await invitationRow("held")).toEqual({ status: "revoked", initial_role: "regional_rep", held: true });
  });

  it("clears the role on held revokes only, audits each change once, and runs once", async () => {
    await invitation("held");
    await invitation("finished", { held: false });
    await invitation("held-secretary", { role: "secretary" });
    await db.query(reset);
    expect((await invitationRow("held")).initial_role).toBeNull();
    expect((await invitationRow("finished")).initial_role).toBe("regional_rep");
    expect((await invitationRow("held-secretary")).initial_role).toBe("secretary");
    const audits = await rows(
      "select invitation_id,actor,detail from public.member_invitation_audit where action='invite_role_cleared' and chapter_id=$1",
      [f.chapter]);
    expect(audits).toHaveLength(1);
    expect(audits[0].invitation_id).toBe(f.invitations.held);
    expect(audits[0].actor).toBeNull();
    expect(audits[0].detail).toMatchObject({ chapterId: f.chapter, previousRole: "regional_rep", reason: "regional_rep_is_given_a_region", source: "migration-15034" });
    await db.query(reset);
    expect((await rows("select count(*)::int as n from public.member_invitation_audit where action='invite_role_cleared' and chapter_id=$1", [f.chapter]))[0].n).toBe(1);
  });

  it("lets the undo restore a plain-member invitation after the reset", async () => {
    await invitation("held");
    await db.query(reset);
    const result = await undo("held");
    expect(result).toMatchObject({ ok: true });
    expect(await invitationRow("held")).toEqual({ status: "pending", initial_role: null, held: false });
    expect((await rows(
      "select count(*)::int as n from public.member_invitation_audit where action='invite_restored' and invitation_id=$1",
      [f.invitations.held]))[0].n).toBe(1);
  });
});
