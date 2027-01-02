// @vitest-environment node
//
// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
// "Chapter units (delete_chapter_unit)". 20261206093100 makes removing a unit
// keep a private copy of the unit, takes it out of every view at once, and
// restores only the unit under its original id: never its memberships,
// assignments, invitation links or per-unit settings. Fictional tenants; every
// row is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const MIGRATION = "20261206093100_archive_chapter_units";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("chapter unit archive migration (static)", () => {
  const raw = loadMigrationSql(MIGRATION);
  const sql = stripComments(raw);

  it("uses the real transaction guard and keeps the archive private, forced and grant-free", () => {
    expect(sourceTransactionProblem(raw)).toBeNull();
    expect(MIGRATION > "20261205183405_archive_empty_chapter_workstreams").toBe(true);
    expect(sql).toContain("create table private.chapter_unit_archives (");
    expect(sql).toContain("alter table private.chapter_unit_archives force row level security;");
    expect(sql).toContain("revoke all on table private.chapter_unit_archives from public, anon, authenticated, service_role;");
    expect(sql).toMatch(/create trigger a00_case_graph_lock before insert or update or delete on private\.chapter_unit_archives/);
    expect(sql).not.toMatch(/grant (select|insert|update|delete)/i);
    expect(sql).toContain("is distinct from '0ba34cc2beb50e118cd25d915b2a33bc'");
  });

  it("takes the case-graph lock first in both writers and checks the manageable-chapter rule everywhere", () => {
    for (const name of ["public.delete_chapter_unit(", "public.restore_chapter_unit("]) {
      expect(fnBody(sql, name), name).toMatch(/as \$function\$\s*begin\s*perform private\.lock_case_graph\(/);
      expect(fnBody(sql, name), name).toContain("private.member_pin_require_full_session()");
    }
    expect(fnBody(sql, "public.delete_chapter_unit(")).toContain("not private.chapter_unit_manageable(target.chapter_id)");
    expect(fnBody(sql, "public.restore_chapter_unit(")).toContain("not private.chapter_unit_manageable(archived.chapter_id)");
    expect(fnBody(sql, "public.list_archived_chapter_units(")).toContain("private.chapter_unit_manageable(a.chapter_id)");
    // Only the unit row is ever re-inserted.
    const restore = fnBody(sql, "public.restore_chapter_unit(");
    expect(restore).not.toMatch(/insert into private\.(chapter_unit_members|chapter_role_scopes|member_invitation_units|unit_setting_overrides|organization_steward_unit_assignments)/);
    for (const sig of ["public.delete_chapter_unit(p_unit_id uuid)", "public.list_archived_chapter_units()", "public.restore_chapter_unit(p_unit_id uuid)"]) {
      expect(contract.functions.find((row) => row.sig === sig), sig).toMatchObject({ secdef: true, exec: "authenticated" });
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("chapter unit archive on a disposable database", () => {
  let db, f;
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.v;
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (name, aal = "aal2") => {
    await owner(); const actor = f.people[name];
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (sql, args = []) => {
    await db.query("savepoint unit_archive_cell");
    try {
      const value = (await db.query(sql, args)).rows[0]?.v;
      await db.query("release savepoint unit_archive_cell");
      return { ok: true, value };
    } catch (error) {
      await db.query("rollback to savepoint unit_archive_cell"); await db.query("release savepoint unit_archive_cell");
      return { ok: false, code: error.code, hint: error.hint ?? null, message: error.message };
    }
  };
  // Commit-time checks (last unit, open steward reservations, key rules) run now.
  const commitChecks = () => attempt("set constraints all immediate");
  const archive = (unit) => attempt("select public.delete_chapter_unit($1) v", [unit]);
  const restore = (unit) => attempt("select public.restore_chapter_unit($1) v", [unit]);
  const archived = () => attempt("select public.list_archived_chapter_units() v");
  const ids = (rows) => rows.map((row) => row.id);
  const count = async (table, column, unit) => { await owner(); return one(`select count(*)::int v from ${table} where ${column}=$1`, [unit]); };

  const enrol = async (name, org, chapter) => {
    const id = randomUUID(), session = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [id, id + "@example.invalid"]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    // The selected organization follows the profile's chapter.
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    f.people[name] = { id, session };
    return id;
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "chapter-unit-archive-rollback-proof" });
    await db.connect(); await db.query("begin"); await db.query("set constraints all deferred");
    f = { org: randomUUID(), foreignOrg: randomUUID(), a: randomUUID(), b: randomUUID(), ridge: randomUUID(), lone: randomUUID(), people: {} };
    f.chapter = "unit-archive-" + f.org; f.other = "unit-archive-ridge-" + f.org; f.single = "unit-archive-single-" + f.org; f.foreign = "unit-archive-foreign-" + f.foreignOrg;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Harbor Units'),($2::uuid,$2::text,'Fictional Copperline Units')", [f.org, f.foreignOrg]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Harbor chapter',$1,$3,9982),($2,'Ridge chapter',$2,$3,9983),($4,'Copperline chapter',$4,$5,9985)",
      [f.chapter, f.other, f.org, f.foreign, f.foreignOrg]);
    // A chapter whose only unit is not the default one: the last-unit rule.
    await db.query("alter table public.chapters disable trigger chapter_gets_default_unit");
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Single-unit chapter',$1,$2,9984)", [f.single, f.org]);
    await db.query("alter table public.chapters enable trigger chapter_gets_default_unit");
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind,headcount,time_zone) values($1,$5,$6,'Team A','unit',12,null),($2,$5,$6,'Team B','worksite',40,'America/Chicago'),($3,$5,$7,'Ridge team','unit',null,null),($4,$5,$8,'Only team','unit',3,null)",
      [f.a, f.b, f.ridge, f.lone, f.org, f.chapter, f.other, f.single]);
    f.defaultUnit = await one("select id v from private.chapter_units where chapter_id=$1 and is_default", [f.chapter]);
    await enrol("admin", f.org, f.chapter);
    await enrol("chapterAdmin", f.org, f.chapter);
    await enrol("ridgeAdmin", f.org, f.other);
    await enrol("steward", f.org, f.chapter);
    await enrol("member", f.org, f.chapter);
    await enrol("foreignAdmin", f.foreignOrg, f.foreign);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin'),($3,$4,'admin')", [f.org, f.people.admin.id, f.foreignOrg, f.people.foreignAdmin.id]);
    // The organization admin also leads the chapter, which the steward grant below needs.
    for (const [name, chapter] of [["admin", f.chapter], ["chapterAdmin", f.chapter], ["ridgeAdmin", f.other]]) {
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2)", [f.people[name].id, chapter]);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2)", [f.people[name].id, chapter]);
    }
    for (const name of ["steward", "member"]) {
      await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3),($4,$2,$3)", [f.a, f.chapter, f.people[name].id, f.b]);
    }
    await db.query("insert into private.unit_setting_overrides(unit_id,chapter_id,overrides) values($1,$2,'{\"forms\":[]}')", [f.b, f.chapter]);
    await as("admin");
    await one("select public.set_member_access_role($1,$2,'steward',true,$3,null) v", [f.people.steward.id, f.chapter, f.a]);
    await owner();
  }, 60000);
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("archives a unit out of every view, drops its memberships and settings, and restores only the unit", async () => {
    await as("chapterAdmin");
    const after = await archive(f.b);
    expect(after.ok, after.message).toBe(true);
    expect(ids(after.value)).not.toContain(f.b);
    expect(ids(after.value)).toContain(f.a);
    expect((await commitChecks()).ok).toBe(true);

    // Gone from the list, the local profile and every picker built on them.
    await as("member");
    expect(ids(await one("select public.list_chapter_units() v"))).not.toContain(f.b);
    await as("admin");
    expect(JSON.stringify(await one("select public.get_organization_local_profile() v"))).not.toContain(f.b);
    const listed = await archived();
    expect(listed.ok, listed.message).toBe(true);
    expect(listed.value).toMatchObject({ more: false, units: [{ id: f.b, chapterId: f.chapter, chapterName: "Harbor chapter", name: "Team B", kind: "worksite", headcount: 40 }] });
    expect(typeof listed.value.units[0].archivedAt).toBe("string");
    expect(await count("private.chapter_unit_members", "unit_id", f.b)).toBe(0);
    expect(await count("private.unit_setting_overrides", "unit_id", f.b)).toBe(0);
    expect(await count("private.chapter_unit_archives", "unit_id", f.b)).toBe(1);

    await as("chapterAdmin");
    const back = await restore(f.b);
    expect(back.ok, back.message).toBe(true);
    expect(back.value.find((row) => row.id === f.b)).toMatchObject({ name: "Team B", kind: "worksite", headcount: 40, chapterId: f.chapter });
    expect((await commitChecks()).ok).toBe(true);
    await owner();
    expect(await one("select pg_catalog.jsonb_build_object('tz',time_zone,'default',is_default) v from private.chapter_units where id=$1", [f.b])).toEqual({ tz: "America/Chicago", default: false });
    // Nothing that left with the unit comes back with it.
    expect(await count("private.chapter_unit_members", "unit_id", f.b)).toBe(0);
    expect(await count("private.unit_setting_overrides", "unit_id", f.b)).toBe(0);
    expect(await count("private.chapter_unit_archives", "unit_id", f.b)).toBe(0);
    await as("admin");
    expect((await archived()).value).toEqual({ units: [], more: false });
  });

  it("names each refusal: default unit, last unit, assignments, limited access and a taken name", async () => {
    await as("admin");
    expect(await archive(f.defaultUnit)).toMatchObject({ ok: false, code: "23514", hint: "unit_is_default" });
    expect(await archive(f.lone)).toMatchObject({ ok: false, code: "23514", hint: "unit_is_last" });
    expect(await archive(f.a)).toMatchObject({ ok: false, code: "23503", hint: "unit_has_assignments" });

    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: f.people.admin.id, session_id: f.people.admin.session, role: "authenticated", aal: "aal2" })]);
    await db.query("insert into public.chapter_documents(id,chapter_id,title,document_type,visibility,status,published_at,created_by,access_unit_id) values($1,$2,'Fictional unit playbook','training','staff','published',now(),$3,$4)",
      [randomUUID(), f.chapter, f.people.admin.id, f.b]);
    await as("admin");
    expect(await archive(f.b)).toMatchObject({ ok: false, code: "23503", hint: "unit_limits_access" });
    await owner();
    await db.query("delete from public.chapter_documents where access_unit_id=$1", [f.b]);

    await as("admin");
    expect((await archive(f.b)).ok).toBe(true);
    expect((await attempt("select public.save_chapter_unit(null,$1,'team b','unit',null) v", [f.chapter])).ok).toBe(true);
    expect(await restore(f.b)).toMatchObject({ ok: false, code: "23505", hint: "unit_name_taken" });
    // Each refusal changed nothing.
    await owner();
    expect(await count("private.chapter_unit_archives", "unit_id", f.b)).toBe(1);
    expect(await one("select count(*)::int v from private.chapter_units where id = any($1::uuid[])", [[f.defaultUnit, f.lone, f.a]])).toBe(3);
  });

  it("keeps archive, list and restore inside the caller's organization and managed chapters", async () => {
    await as("ridgeAdmin");
    expect(await archive(f.b)).toMatchObject({ ok: false, code: "P0002", hint: "unit_not_found" });
    await as("foreignAdmin");
    expect(await archive(f.b)).toMatchObject({ ok: false, code: "P0002" });
    await as("admin");
    expect((await archive(f.b)).ok).toBe(true);

    // A chapter admin elsewhere sees an empty list, not this chapter's unit.
    await as("ridgeAdmin");
    expect((await archived()).value).toEqual({ units: [], more: false });
    expect(await restore(f.b)).toMatchObject({ ok: false, code: "P0002", hint: "unit_not_found" });
    // Another organization's admin sees only their own (empty) archive.
    await as("foreignAdmin");
    expect((await archived()).value).toEqual({ units: [], more: false });
    expect(await restore(f.b)).toMatchObject({ ok: false, code: "P0002" });
    await as("member");
    expect(await archived()).toMatchObject({ ok: false, code: "42501" });
    expect(await restore(f.b)).toMatchObject({ ok: false, code: "P0002" });
    await as("admin", "aal1");
    for (const result of [await archived(), await restore(f.b), await archive(f.a)]) expect(result).toMatchObject({ ok: false, code: "42501" });
    // The archive is never readable or writable directly.
    await as("admin");
    expect(await attempt("select count(*)::int v from private.chapter_unit_archives")).toMatchObject({ ok: false, code: "42501" });
    await owner();
    expect(await count("private.chapter_unit_archives", "unit_id", f.b)).toBe(1);
  });
});
