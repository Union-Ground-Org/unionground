// @vitest-environment node
//
// BUG-UNIONGROUND-CASE-HANDOFF-OFFER-VANISHES-WHEN-THE-MEMBER-SWITCHES-CHAPTER-20261225 (#15752).
//
// A member of two chapters opens the second chapter while a Steward of the
// case's chapter has offered the case to a colleague. The offer stays visible
// in list_case_handoff_offers(), accepting succeeds, and get_case_handoff()
// still lists eligible Stewards of the case's chapter. Revoking membership in
// the case's chapter still ends eligibility. Includes the reverse-order undo
// and reapply proof for private.case_handoff_eligible.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "case_handoff_eligible_uses_case_chapter";
const BEFORE_MD5 = "5f7469ee5398eef2f4246531c2c031ff";
const AFTER_MD5 = "4582ce0dcaa341e69c4ee7fec08383fa";

const loadRollbackSql = () => {
  const folder = new URL("../supabase/rollback/", import.meta.url);
  const file = readdirSync(folder).find((entry) => entry.endsWith(`_${FRAGMENT}.sql`));
  return readFileSync(new URL(file, folder), "utf8");
};
const inTransaction = (sql) => sql.replace(/^\s*begin\s*;/im, "").replace(/\bcommit\s*;\s*$/im, "");

describe("Case handoff eligibility across chapter switch (static)", () => {
  const sql = stripComments(loadMigrationSql(FRAGMENT));
  const undo = stripComments(loadRollbackSql());

  it("pins the 067161 predecessor hash and checks active chapter membership instead of profile.chapter_id", () => {
    expect(sql).toContain(`'${BEFORE_MD5}'`);
    expect(undo).toContain(`'${AFTER_MD5}'`);
    const body = stripComments(fnBody(sql, "private.case_handoff_eligible(p_case_id uuid, p_actor uuid)"));
    expect(body).toContain("public.member_chapter_memberships");
    expect(body).toContain("membership.chapter_id = c.chapter_id");
    expect(body).not.toContain("member.chapter_id = c.chapter_id");
    expect(body).toContain("private.case_handoff_block(c) is null");
    expect(body).toContain("private.steward_away_eligible(c.chapter_id, p_actor)");
    expect(body).toContain("private.actor_role_covers_member(p_actor, c.chapter_id, 'steward', c.user_id, true)");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Case handoff eligibility across chapter switch on a disposable database", () => {
  let db;
  let t;

  async function person(organization, chapter, role = null) {
    const id = randomUUID();
    await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}')", [id, `${id}@example.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Proof ${id.slice(0, 8)}`]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [organization, id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  async function as(userId, statement, args = []) {
    const session = randomUUID();
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await db.query("savepoint cell");
    let result;
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
      await db.query("set local role authenticated");
      const { rows } = await db.query(statement, args);
      result = { ok: true, value: rows[0]?.v ?? null };
      await db.query("reset role");
      await db.query("release savepoint cell");
    } catch (error) {
      await db.query("rollback to savepoint cell");
      result = { ok: false, code: error.code || "", detail: error.detail || "", message: error.message || "" };
    }
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','',true)");
    return result;
  }

  const eligible = async (caseId, actorId) =>
    (await db.query("select private.case_handoff_eligible($1, $2) as ok", [caseId, actorId])).rows[0].ok;
  const fnMd5 = async () =>
    (await db.query("select pg_catalog.md5(p.prosrc) as h from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('private.case_handoff_eligible(uuid,uuid)')")).rows[0]?.h ?? null;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "case-handoff-chapter-switch-proof" });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); });

  beforeEach(async () => {
    await db.query("begin");
    await db.query("set local statement_timeout = '30s'");
    t = { orgA: randomUUID(), orgB: randomUUID() };
    t.main = `chs-main-${t.orgA}`;
    t.east = `chs-east-${t.orgA}`;
    t.other = `chs-other-${t.orgB}`;
    await db.query("insert into public.organizations(id,slug,name) values ($1,$2,$2),($3,$4,$4)", [t.orgA, `chs-${t.orgA}`, t.orgB, `chs-${t.orgB}`]);
    await db.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Main Floor',$1,'proof',$4,9975), ($2,'East Dock',$2,'proof',$4,9976), ($3,'Depot',$3,'proof',$5,9977)`,
      [t.main, t.east, t.other, t.orgA, t.orgB]);
    t.member = await person(t.orgA, t.main);
    // Member also holds an active membership in the second chapter.
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [t.member, t.east]);
    t.holder = await person(t.orgA, t.main, "steward");
    t.receiver = await person(t.orgA, t.main, "steward");
    t.eastSteward = await person(t.orgA, t.east, "steward");
    t.foreignSteward = await person(t.orgB, t.other, "steward");
    t.coordinator = await person(t.orgA, t.main, "coordinator");
    await scopeFixtureSteward(db, t.holder, t.main);
    await scopeFixtureSteward(db, t.receiver, t.main);
    await scopeFixtureSteward(db, t.eastSteward, t.east);
    await scopeFixtureSteward(db, t.foreignSteward, t.other);
    t.caseId = randomUUID();
    await db.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,steward_name,coordinator_user_id,deadline,created_at)
       values($1,$2,$3,'Two-chapter proof case','other',$4,$5,$6,'Holder',$7,current_date + 20,now() - interval '5 days')`,
      [t.caseId, t.member, `GR-${t.caseId.slice(0, 8)}`, t.orgA, t.main, t.holder, t.coordinator]);
  });
  afterEach(async () => { await db.query("rollback"); });

  it("keeps a pending handoff offer visible and acceptable after a two-chapter member switches their open chapter", async () => {
    const offered = await as(t.holder, "select public.save_case_handoff('offer', $1, null, $2, 'Coverage note', false) as v", [t.caseId, t.receiver]);
    expect(offered).toMatchObject({ ok: true, value: { status: "pending" } });
    const handoffId = offered.value.id;

    // Member switches their active profile chapter to East Dock while remaining
    // an active member of Main Floor.
    await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [t.member, t.east]);

    expect(await eligible(t.caseId, t.receiver)).toBe(true);
    expect(await eligible(t.caseId, t.eastSteward)).toBe(false);
    expect(await eligible(t.caseId, t.foreignSteward)).toBe(false);
    expect(await eligible(t.caseId, t.member)).toBe(false);

    const desk = await as(t.holder, "select public.get_case_handoff($1) as v", [t.caseId]);
    expect(desk.ok).toBe(true);
    expect(desk.value.candidates.map((row) => row.id)).toContain(t.receiver);
    expect(desk.value.pending).toMatchObject({ id: handoffId });

    const incoming = await as(t.receiver, "select public.list_case_handoff_offers() as v");
    expect(incoming.ok).toBe(true);
    expect(incoming.value.map((row) => row.id)).toEqual([handoffId]);

    const accepted = await as(t.receiver, "select public.save_case_handoff('accept', null, $1) as v", [handoffId]);
    expect(accepted).toMatchObject({ ok: true, value: { id: handoffId, status: "accepted", caseId: t.caseId } });
    const assigned = (await db.query("select steward_user_id from public.member_cases where id = $1", [t.caseId])).rows[0].steward_user_id;
    expect(assigned).toBe(t.receiver);
  });

  it("refuses eligibility once the member is no longer active in the case's chapter", async () => {
    await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [t.member, t.east]);
    await db.query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = $1 and chapter_id = $2", [t.member, t.main]);
    expect(await eligible(t.caseId, t.receiver)).toBe(false);
  });

  it("undoes cleanly to the 067161 body (reproducing the bug) and reapplies to an identical schema", async () => {
    const undo = inTransaction(loadRollbackSql());
    if (await fnMd5() !== AFTER_MD5) {
      await expect(db.query(undo)).rejects.toMatchObject({ code: "55000" });
      return;
    }
    await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [t.member, t.east]);
    expect(await eligible(t.caseId, t.receiver)).toBe(true);

    const after = await schemaDigest(db);
    await db.query(undo);
    expect(await fnMd5()).toBe(BEFORE_MD5);
    const undone = await schemaDigest(db);
    expect(undone.functions).not.toBe(after.functions);
    expect({ ...undone, functions: "" }).toEqual({ ...after, functions: "" });
    // Before 067206, switching member_profiles.chapter_id made eligibility false.
    expect(await eligible(t.caseId, t.receiver)).toBe(false);
    // Undoing a second time is refused by the successor pin.
    await db.query("savepoint second_undo");
    await expect(db.query(undo)).rejects.toMatchObject({ code: "55000" });
    await db.query("rollback to savepoint second_undo");

    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect(await fnMd5()).toBe(AFTER_MD5);
    expect(await schemaDigest(db)).toEqual(after);
    expect(await eligible(t.caseId, t.receiver)).toBe(true);
    // Applying a second time is refused by the predecessor pin.
    await db.query("savepoint second_apply");
    await expect(db.query(inTransaction(loadMigrationSql(FRAGMENT)))).rejects.toMatchObject({ code: "55000" });
    await db.query("rollback to savepoint second_apply");
  }, 60000);
});
