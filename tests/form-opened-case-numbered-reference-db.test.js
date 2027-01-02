// @vitest-environment node
//
// BUG-UNIONGROUND-FORM-OPENED-CASE-HEX-REFERENCE-20261126 (#10206)
//
// A case a steward opened from an approved grievance form was numbered
// GR-YYYY-F plus 8 hex characters of its id (demo Walk 69: GR-2026-F50611d54),
// unlike every other case (GR-YYYY-NNNNN from private.member_case_suffix()).
// 20261126025327 re-emits public.open_form_as_case from its live body
// (20261104075000) with that one change and the bounded retry the other case
// writers use. This file proves:
// 1. Offline: the migration replaces only the reviewed body, and differs from
//    it in the reference block only; the database contract pins the new body.
// 2. On a disposable database (fails on Main for the shape and the retry):
//    a form opened as a case gets GR-YYYY-NNNNN; a collision with the member's
//    own reference is retried with a fresh case id each try and does not
//    surface; any other unique violation is re-raised unchanged, untried;
//    exhausting the retry raises the error Main raised and opens no case; the member can neither
//    insert a case nor draw a suffix, and the reference never carries the form
//    id; a second open of the same form is still refused; settings and grants
//    are unchanged.
// Every live case runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { stripComments } from "./helpers/migration.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const MIGRATION_FILE = "20261126025327_form_opened_case_numbered_reference.sql";
const MIGRATION = readFileSync(new URL(`../supabase/migrations/${MIGRATION_FILE}`, import.meta.url), "utf8");
const PREDECESSOR_FILE = readFileSync(new URL("../supabase/migrations/20261104075000_learning_period_case_records.sql", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const PREDECESSOR_MD5 = "50d96c3ecede5e0f3beb3871f512fce0";
// md5 of pg_get_functiondef for the installed body (#16426 on #15837), read on a
// disposable stack; the live case below checks the installed function too.
const INSTALLED_MD5 = "13cdf7e04241e51db852330c6b9a24c2";
const SIG = "public.open_form_as_case(p_form_id uuid)";

function openFormStatement(text) {
  const found = (text.match(/^CREATE OR REPLACE FUNCTION [\s\S]*?\n\$function\$;\n/gm) || [])
    .filter((statement) => statement.startsWith("CREATE OR REPLACE FUNCTION public.open_form_as_case("));
  if (found.length !== 1) throw new Error(`expected one open_form_as_case definition, found ${found.length}`);
  return found[0];
}

// From the reference comment to the notice branch, in either version, plus the
// two declarations the retry adds.
const REFERENCE_BLOCK = /\n {2}-- server-generated reference \(pre-mortem #3\)[\s\S]*?\n(?= {2}update public\.member_forms set case_id)/;
const withoutReferenceBlock = (statement) => statement.replace("  attempts integer;\n  violated text;\n", "")
  .replace(REFERENCE_BLOCK, "\n");

describe("a form opened as a case gets the ordinary case number (#10206)", () => {
  const sql = stripComments(MIGRATION);
  const installed = openFormStatement(MIGRATION);
  const predecessor = openFormStatement(PREDECESSOR_FILE);

  it("replaces only the reviewed definition in one bounded transaction", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql.match(new RegExp(PREDECESSOR_MD5, "g"))).toHaveLength(2);
    expect(sql).toContain("'unreviewed predecessor: public.open_form_as_case(uuid)'");
    expect(sql).toContain("update private.account_lifecycle_trigger_review reviewed");
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1);
    expect(sql).not.toMatch(/\b(grant |revoke |alter function|create policy|alter table|create index|drop |security invoker)/i);
  });

  it("differs from the live 20261104075000 body in the reference block only", () => {
    expect(withoutReferenceBlock(installed)).toBe(withoutReferenceBlock(predecessor));
    const code = stripComments(installed);
    expect(code).toContain("ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();");
    expect(code).not.toContain("'-F'");
    expect(code).not.toContain("rec.id::text");
    expect(code).toContain("if attempts >= 5 then");
    // A fresh case id on every try, and only the reference
    // constraint is retried; every other unique violation is re-raised.
    expect(code).toContain("loop\n    attempts := attempts + 1;\n    new_case := extensions.gen_random_uuid();\n");
    expect(code).toContain(`    exception when unique_violation then
      get stacked diagnostics violated = constraint_name;
      if violated is distinct from 'member_cases_user_id_reference_key' then
        raise;
      end if;
      if attempts >= 5 then`);
    expect(code).toContain("raise exception 'a case with this reference already exists for the member' using errcode = '23505';");
    // The single-shot guard and every other guard stay where they were.
    for (const needle of [
      "if caller is null or not public.member_has_role(array['steward']) then",
      "or not public.staff_can_see_user(rec.user_id, 'steward') then",
      "if rec.case_id is not null then",
      "perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);",
    ]) expect(code).toContain(needle);
    expect(installed).toMatch(/^CREATE OR REPLACE FUNCTION public\.open_form_as_case\(p_form_id uuid\)\n RETURNS uuid\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\n/);
  });

  it("pins the new body in the database contract", () => {
    const entry = contract.functions.find((row) => row.sig === SIG);
    expect(entry).toMatchObject({ secdef: true, exec: "authenticated" });
    expect(entry.bodyContains).toEqual(expect.arrayContaining(["member_has_role(array['steward'])", "private.member_case_suffix()",
      "if violated is distinct from 'member_cases_user_id_reference_key' then"]));
    expect(entry.bodyForbids).toEqual(expect.arrayContaining(["'-F'"]));
    expect(entry.bodyMd5).toBe(INSTALLED_MD5);
    expect(entry.note).toContain("#10206 (20261126025327)");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("open_form_as_case numbers the case like every other case writer (#10206)", () => {
  let c;
  let world;
  let year;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "form-opened-case-reference-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values = [], user = null) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user
        ? { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" }
        : { role: "anon" })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const row = async (text, values = []) => (await c.query(text, values)).rows[0];

  async function person(org, role) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, org.chapter, `Proof ${role}`]);
    if (role !== "member") {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, user.id, role]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, org.chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, org.chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  async function approvedForm(answers = { summary: "Overtime denied", articles: "Art. 12" }) {
    const form = randomUUID();
    await c.query(`insert into public.member_forms(id,user_id,template_key,status,answers,organization_id)
      values ($1,$2,'grievance','approved',$3,$4)`, [form, world.member.id, JSON.stringify(answers), world.org.id]);
    return form;
  }

  const open = (form) => call("select public.open_form_as_case($1) as id", [form], world.steward);
  const caseOf = (id) => row("select id, user_id, reference, title, case_type, articles, step from public.member_cases where id = $1", [id]);

  // Superuser-only, inside the rolled-back transaction: make the suffix
  // deterministic so a collision can be staged. The function keeps its owner,
  // settings and (revoked) grants under create or replace.
  async function scriptSuffixes(values) {
    await c.query("create temporary sequence c10206_suffix_draw");
    await c.query(`create or replace function private.member_case_suffix()
      returns text language sql volatile set search_path = '' as $$
        select (array[${values.map((value) => `'${value}'`).join(",")}])[
          least(pg_catalog.nextval('pg_temp.c10206_suffix_draw'), ${values.length})::int]
      $$`);
  }

  beforeEach(async () => {
    await c.query("begin");
    year = (await row("select pg_catalog.to_char(now(), 'YYYY') as y")).y;
    const org = { id: randomUUID(), chapter: `c10206-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98320)", [org.chapter, org.id]);
    await c.query(OPEN_STEWARD_READING_SQL, [[org.id]]);
    world = { org, steward: await person(org, "steward"), member: await person(org, "member") };
  });
  afterEach(async () => { await c.query("rollback"); });

  it("gives a form opened as a case a GR-YYYY-NNNNN reference, and notifies the member without exposing the reference", async () => {
    const form = await approvedForm();
    const opened = await open(form);
    expect(opened, JSON.stringify(opened)).toMatchObject({ ok: true });
    const created = await caseOf(opened.rows[0].id);
    expect(created.reference).toMatch(new RegExp(`^GR-${year}-\\d{5}$`));
    expect(created).toMatchObject({ user_id: world.member.id, title: "Overtime denied", case_type: "Other", articles: "Art. 12", step: "Intake" });
    expect((await row("select case_id from public.member_forms where id = $1", [form])).case_id).toBe(created.id);
    const notice = await row("select title, body, copy_key from public.member_notifications where user_id = $1 and kind = 'cases' order by created_at desc limit 1", [world.member.id]);
    expect(notice).toEqual({
      title: "An issue was opened for you",
      body: "Open My issues to see it and who is on it.",
      copy_key: "case.member.opened",
    });
    expect(notice.body).not.toContain(created.reference);
  });

  it("retries a reference that collides with one of the member's own cases, without surfacing it", async () => {
    await c.query(`insert into public.member_cases(user_id,organization_id,chapter_id,reference,title,case_type,step,status)
      values ($1,$2,$3,$4,'Earlier case','Grievance','Intake','active')`, [world.member.id, world.org.id, world.org.chapter, `GR-${year}-00001`]);
    await scriptSuffixes(["00001", "00002"]);
    const opened = await open(await approvedForm());
    expect(opened, JSON.stringify(opened)).toMatchObject({ ok: true });
    expect((await caseOf(opened.rows[0].id)).reference).toBe(`GR-${year}-00002`);
    expect(Number((await row("select count(*) from public.member_cases where user_id = $1", [world.member.id])).count)).toBe(2);
  });

  it("gives Main's clean error after the bounded retry, and opens no case", async () => {
    await c.query(`insert into public.member_cases(user_id,organization_id,chapter_id,reference,title,case_type,step,status)
      values ($1,$2,$3,$4,'Earlier case','Grievance','Intake','active')`, [world.member.id, world.org.id, world.org.chapter, `GR-${year}-00001`]);
    await scriptSuffixes(["00001"]);
    const form = await approvedForm();
    expect(await open(form)).toMatchObject({ ok: false, code: "23505", message: "a case with this reference already exists for the member" });
    expect(Number((await row("select pg_catalog.nextval('pg_temp.c10206_suffix_draw') - 1 as draws")).draws)).toBe(5);
    expect((await row("select case_id from public.member_forms where id = $1", [form])).case_id).toBeNull();
    expect(Number((await row("select count(*) from public.member_cases where user_id = $1", [world.member.id])).count)).toBe(1);
  });

  it("leaves the member no way to predict or block the reference", async () => {
    const form = await approvedForm();
    // No direct insert of a case, so no pre-inserted reference of the member's choosing.
    expect(await call(`insert into public.member_cases(user_id,reference,title,case_type,step)
      values ($1,$2,'Blocker','Grievance','Intake')`, [world.member.id, `GR-${year}-00001`], world.member))
      .toMatchObject({ ok: false, code: "42501" });
    // The suffix is drawn on the server only.
    expect(await call("select private.member_case_suffix()", [], world.member)).toMatchObject({ ok: false, code: "42501" });
    const opened = await open(form);
    expect(opened, JSON.stringify(opened)).toMatchObject({ ok: true });
    // The shape carries no hex from the form or case id.
    expect((await caseOf(opened.rows[0].id)).reference).toMatch(new RegExp(`^GR-${year}-\\d{5}$`));
  });

  // A BEFORE INSERT probe on member_cases, inside the rolled-back transaction.
  // Its notices reach the client even when the try's subtransaction rolls back.
  async function probeInserts(body) {
    await c.query(`create function public.c10206_insert_probe() returns trigger language plpgsql set search_path = '' as $$
      begin
        if new.title = 'Overtime denied' then ${body} end if;
        return new;
      end $$`);
    await c.query("create trigger c10206_insert_probe before insert on public.member_cases for each row execute function public.c10206_insert_probe()");
  }
  async function withNotices(run) {
    const notices = [];
    const listener = (notice) => notices.push(notice.message);
    c.on("notice", listener);
    try { return { result: await run(), notices }; } finally { c.off("notice", listener); }
  }

  it("draws a fresh case id on every try", async () => {
    await c.query(`insert into public.member_cases(user_id,organization_id,chapter_id,reference,title,case_type,step,status)
      values ($1,$2,$3,$4,'Earlier case','Grievance','Intake','active')`, [world.member.id, world.org.id, world.org.chapter, `GR-${year}-00001`]);
    await scriptSuffixes(["00001", "00001", "00003"]);
    await probeInserts("raise notice 'c10206 try %', new.id;");
    const form = await approvedForm();
    const { result: opened, notices } = await withNotices(() => open(form));
    expect(opened, JSON.stringify(opened)).toMatchObject({ ok: true });
    const tried = notices.filter((message) => message.startsWith("c10206 try ")).map((message) => message.slice(11));
    expect(tried).toHaveLength(3);
    expect(new Set(tried).size).toBe(3);
    expect(tried[2]).toBe(opened.rows[0].id);
    expect((await caseOf(opened.rows[0].id)).reference).toBe(`GR-${year}-00003`);
  });

  it("re-raises any other unique violation unchanged, without a retry", async () => {
    await scriptSuffixes(["00011", "00012"]);
    await probeInserts(`raise exception using errcode = 'unique_violation', constraint = 'member_cases_pkey',
      message = 'duplicate key value violates unique constraint "member_cases_pkey"';`);
    const form = await approvedForm();
    expect(await open(form)).toMatchObject({ ok: false, code: "23505",
      message: 'duplicate key value violates unique constraint "member_cases_pkey"' });
    expect(Number((await row("select pg_catalog.nextval('pg_temp.c10206_suffix_draw') - 1 as draws")).draws)).toBe(1);
    expect((await row("select case_id from public.member_forms where id = $1", [form])).case_id).toBeNull();
    expect(Number((await row("select count(*) from public.member_cases where user_id = $1", [world.member.id])).count)).toBe(0);
  });

  it("still refuses a second open of the same form", async () => {
    const form = await approvedForm();
    expect(await open(form)).toMatchObject({ ok: true });
    expect(await open(form)).toMatchObject({ ok: false, code: "22023", message: "this form already has a case" });
    expect(Number((await row("select count(*) from public.member_cases where user_id = $1", [world.member.id])).count)).toBe(1);
  });

  it("keeps the function's settings, owner and grants", async () => {
    const fn = await row(`select p.prosecdef, p.provolatile, p.proconfig, pg_catalog.pg_get_userbyid(p.proowner) as owner,
        l.lanname, pg_catalog.pg_get_function_result(p.oid) as result,
        pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
        pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
        pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role,
        exists (select 1 from pg_catalog.aclexplode(p.proacl) a where a.grantee = 0) as public_execute
      from pg_catalog.pg_proc p join pg_catalog.pg_language l on l.oid = p.prolang
      where p.oid = 'public.open_form_as_case(uuid)'::regprocedure`);
    expect(fn).toEqual({
      prosecdef: true, provolatile: "v", proconfig: ["search_path=\"\""], owner: "postgres", lanname: "plpgsql", result: "uuid",
      authenticated: true, anon: false, service_role: false, public_execute: false,
    });
    expect((await row("select pg_catalog.md5(pg_catalog.pg_get_functiondef('public.open_form_as_case(uuid)'::regprocedure)) as md5")).md5)
      .toBe(INSTALLED_MD5);
    // The retried constraint is the member's (user_id, reference) one.
    expect((await row(`select pg_catalog.pg_get_constraintdef(oid) as def from pg_catalog.pg_constraint
      where conrelid = 'public.member_cases'::regclass and conname = 'member_cases_user_id_reference_key'`)).def).toBe("UNIQUE (user_id, reference)");
  });
});
