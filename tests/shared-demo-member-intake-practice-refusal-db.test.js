// @vitest-environment node
//
// BUG-UG-SAMPLE-MEMBER-VOICE-PRACTICE-20261222 (#15378). The website
// keeps a shared SAMPLE persona's chapter report in the visit. A page or phone
// build loaded before that change still sends the old three-column insert, so
// the database refuses it: every topic, from a first and a returning visit,
// with 42501 and hint shared-demo-practice-only and nothing stored. Ordinary
// reports, report history, chapter reading and triage, the PIN restriction and
// operator maintenance are unchanged, and the rollback restores the predecessor.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const forward = loadMigrationSql("shared_demo_member_intake_practice_refusal");
const inverse = readFileSync(new URL("../supabase/rollback/20261221017000_shared_demo_member_intake_practice_refusal.sql", import.meta.url), "utf8");
const flat = (sql) => stripComments(sql).replace(/\s+/g, " ").trim();
// The file without its own transaction lines, to run inside the proof's.
const body = (sql) => stripComments(sql).trim().replace(/^begin;/i, "").replace(/commit;$/i, "");

const TOPICS = ["workplace_issue", "safety", "question", "app_feedback", "other"];
const TRIGGER = "a01_guard_shared_demo_member_intake";
const REVIEWED = /\('(trigger|function)', '[^']+', '[^']*', '[^']+'\)/g;

describe("shared demo chapter report refusal migration", () => {
  it("adds one insert-only guard that judges the caller, in one transaction", () => {
    const sql = flat(forward);
    expect(sourceTransactionProblem(forward)).toBeNull();
    expect(sql.match(/create trigger /g)).toHaveLength(1);
    expect(sql).toContain(`create trigger ${TRIGGER} before insert on public.member_intake_reports for each row execute function private.guard_shared_demo_member_intake();`);
    expect(sql).toContain("private.is_shared_demo_persona_user((select auth.uid()))");
    expect(sql).toContain("using errcode = '42501', hint = 'shared-demo-practice-only';");
    expect(sql).toContain("revoke all on function private.guard_shared_demo_member_intake() from public, anon, authenticated, service_role;");
    // Never a value from the submission, and no topic is let through.
    expect(sql).not.toMatch(/\bnew\.|app_feedback|\bcategory\b/);
  });

  it("rolls back exactly the two objects and review rows it added", () => {
    const sql = flat(inverse);
    expect(sourceTransactionProblem(inverse)).toBeNull();
    expect(sql).toContain(`drop trigger ${TRIGGER} on public.member_intake_reports restrict;`);
    expect(sql).toContain("drop function private.guard_shared_demo_member_intake() restrict;");
    expect(sql.match(REVIEWED)).toEqual(flat(forward).match(REVIEWED));
    expect(sql.match(REVIEWED)).toHaveLength(2);
    expect(sql).not.toMatch(/\b(?:cascade|truncate|update)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("shared demo chapter reports on a disposable database", () => {
  let client;
  const org = randomUUID();
  const chapter = `sd-voice-${org.slice(0, 8)}`;
  const people = {};
  let history;

  async function person(email, { maintenance = false } = {}) {
    const user = randomUUID();
    if (maintenance) await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, email ?? `${user}@example.invalid`]);
    const session = await visit(user);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), user]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    return { id: user, session };
  }
  async function visit(user) {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    return session;
  }
  const claims = (who) => client.query("select set_config('request.jwt.claims',$1,true)",
    [who ? JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" }) : "{}"]);

  // One API statement as a signed-in person, under row security. A refusal is
  // undone alone; a success stays for the rest of the test.
  async function as(who, text, values = []) {
    await client.query("savepoint api");
    try {
      await claims(who);
      await client.query("set local role authenticated");
      const { rows } = await client.query(text, values);
      await client.query("reset role");
      await claims(null);
      await client.query("release savepoint api");
      return { ok: true, rows };
    } catch (error) {
      await client.query("rollback to savepoint api");
      await client.query("release savepoint api");
      return { ok: false, code: error.code, hint: error.hint, message: error.message };
    }
  }
  // The insert every released client sends.
  const report = (who, topic, words = "Fictional words") => as(who,
    "insert into public.member_intake_reports(category,title,details) values($1,'Fictional report',$2) returning id, reporter_id, chapter_id, category, status, details", [topic, words]);
  const practiceOnly = (result, label) => expect(result, `${label}: ${JSON.stringify(result)}`)
    .toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
  const totals = async () => (await client.query(`select
    (select count(*)::int from public.member_intake_reports) reports,
    (select count(*)::int from private.app_feedback) feedback,
    (select count(*)::int from private.app_feedback_demo_sends) demo_sends`)).rows[0];
  // Each case leaves the shared fixtures as it found them.
  async function undone(run) {
    await client.query("savepoint one_case");
    try { await run(); } finally {
      await client.query("rollback to savepoint one_case");
      await client.query("release savepoint one_case");
    }
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-member-intake-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    const owner = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [owner, `${owner}@example.invalid`]);
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, chapter, owner]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9953)", [chapter, org]);
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [org]);
    people.shared = await person("darnell.foster@example.invalid", { maintenance: true });
    people.returning = { id: people.shared.id, session: await visit(people.shared.id) };
    people.member = await person();
    people.peer = await person();
    people.staff = await person();
    await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'coordinator',$2)", [org, people.staff.id]);
    // A report the persona's history already held, written as the seed writes it.
    await claims(people.shared);
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    const { rows } = await client.query("insert into public.member_intake_reports(category,title,details) values('app_feedback','Earlier report','Seeded words') returning id, reporter_id");
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    await claims(null);
    expect(rows[0].reporter_id).toBe(people.shared.id);
    history = rows[0].id;
  }, 180000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("installs one enabled origin trigger that no client role can call, with its review complete", async () => {
    const { rows } = await client.query(`select t.tgtype::int as type, t.tgenabled as enabled, t.tgqual is null as unconditional,
        t.tgfoid = 'private.guard_shared_demo_member_intake()'::regprocedure as guard
      from pg_trigger t where t.tgrelid='public.member_intake_reports'::regclass and t.tgname=$1`, [TRIGGER]);
    expect(rows).toEqual([{ type: 7, enabled: "O", unconditional: true, guard: true }]);
    const { rows: [grants] } = await client.query(`select bool_or(has_function_privilege(r,'private.guard_shared_demo_member_intake()','EXECUTE')) as callable
      from unnest(array['anon','authenticated','service_role']) r`);
    expect(grants.callable).toBe(false);
    const { rows: issues } = await client.query("select * from private.account_lifecycle_referential_action_trigger_issues()");
    expect(issues).toEqual([]);
  }, 90000);

  it("refuses every topic from a first and a returning visit and stores nothing", async () => {
    const before = await totals();
    for (const who of ["shared", "returning"]) {
      for (const topic of TOPICS) practiceOnly(await report(people[who], topic), `${who} ${topic}`);
      const own = await as(people[who], "select id, status, details from public.member_intake_reports");
      expect(own.rows).toEqual([{ id: history, status: "new", details: "Seeded words" }]);
    }
    expect(await totals()).toEqual(before);
  });

  it("refuses however the insert is made, and through a definer function, but only for a shared persona", () => undone(async () => {
    // The REST API inserts from json_to_recordset. A definer function changes
    // the role, never the request's own claims, so the caller is still judged.
    const insert = "insert into public.member_intake_reports(category,title,details)";
    await client.query(`create function public.sd_voice_probe() returns uuid language plpgsql security definer set search_path = ''
      as $probe$ declare made uuid; begin ${insert} values('safety','T','D') returning id into made; return made; end $probe$`);
    await client.query(`create function public.sd_voice_probe_outer() returns uuid language plpgsql security definer set search_path = ''
      as $probe$ begin return public.sd_voice_probe(); end $probe$`);
    await client.query("grant execute on function public.sd_voice_probe(), public.sd_voice_probe_outer() to authenticated");
    const forms = {
      "one selected row": [`${insert} select 'safety','T','D' returning id`, 1],
      "several selected rows": [`${insert} select 'safety','T' || n,'D' from generate_series(1,3) n returning id`, 3],
      "the REST form": [`${insert} select category,title,details from json_to_recordset('[{"category":"safety","title":"T","details":"D"}]'::json)
        as r(category text,title text,details text) returning id`, 1],
      "a definer function": ["select public.sd_voice_probe() id", 1],
      "nested definer functions": ["select public.sd_voice_probe_outer() id", 1],
    };
    const before = await totals();
    for (const [form, [text]] of Object.entries(forms)) practiceOnly(await as(people.shared, text), form);
    expect(await totals()).toEqual(before);
    for (const [form, [text, rows]] of Object.entries(forms)) {
      const stored = await as(people.member, text);
      expect(stored.rows, `${form}: ${JSON.stringify(stored)}`).toHaveLength(rows);
    }
    // No server function files a chapter report on someone's behalf today. The
    // one that takes a key (#16468) runs as the person who sends the report.
    const { rows: writers } = await client.query(`select p.oid::regprocedure::text as name, p.prosecdef as definer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public','private') and p.proname not like 'sd_voice_probe%' and p.prosrc ~* 'insert\\s+into\\s+(public\\.)?member_intake_reports'`);
    expect(writers).toEqual([{ name: "send_member_intake_report(text,text,text,uuid)", definer: false }]);
  }));

  it("stores an ordinary member's report on every topic for their own chapter staff only", () => undone(async () => {
    for (const topic of TOPICS) {
      expect(await report(people.member, topic, `Words on ${topic}`)).toMatchObject({ ok: true, rows: [
        { reporter_id: people.member.id, chapter_id: chapter, category: topic, status: "new", details: `Words on ${topic}` }] });
    }
    const seen = async (who) => (await as(who, "select id from public.member_intake_reports where chapter_id=$1", [chapter])).rows.length;
    expect(await seen(people.member)).toBe(TOPICS.length);
    expect(await seen(people.peer)).toBe(0);
    expect(await seen(people.staff)).toBe(TOPICS.length + 1);
  }));

  it("keeps triage of a shared persona's earlier report, and its history, working", () => undone(async () => {
    const triaged = await as(people.staff, "select public.triage_member_intake_report($1,'triaged',null) v", [history]);
    expect(triaged, JSON.stringify(triaged)).toMatchObject({ ok: true, rows: [{ v: { status: "triaged" } }] });
    expect((await as(people.returning, "select id, status, details from public.member_intake_reports")).rows)
      .toEqual([{ id: history, status: "triaged", details: "Seeded words" }]);
  }));

  it("leaves the PIN restriction its own answer", () => undone(async () => {
    await client.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [people.member.session, people.member.id]);
    expect(await report(people.member, "question")).toMatchObject({ ok: false, code: "42501", message: "step-up required" });
  }));

  it("restores the predecessor on rollback and refuses again once reapplied", () => undone(async () => {
    const review = async () => (await client.query("select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4")).rows;
    const installed = await review();
    const added = installed.filter((row) => row.object_name.includes("guard_shared_demo_member_intake"));
    expect(added).toHaveLength(2);
    await client.query(body(inverse));
    expect(await review()).toEqual(installed.filter((row) => !added.includes(row)));
    // The same request, from the same persona, is stored without the guard:
    // the refusals above are the guard's and not a fault in the request.
    expect(await report(people.returning, "safety")).toMatchObject({ ok: true, rows: [{ reporter_id: people.shared.id }] });
    await client.query(body(forward));
    practiceOnly(await report(people.returning, "safety"), "reapplied");
    expect(await review()).toEqual(installed);
  }), 180000);
});
