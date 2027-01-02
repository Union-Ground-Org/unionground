// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

// REQ-UG-STEWARD-MEMBER-CONTACT-LOG-20261218 (#14668):
// a steward who covers a member logs a contact in the chapter Contact Log
// (public.save_chapter_contact_log, contact kind 'member') and reads that
// member's history (public.list_member_contact_log). Staff with reach read it;
// the member, a steward of another unit, another chapter or another tenant do
// not.
describe.skipIf(!process.env.SUPABASE_DB_URL)("steward member contact log on an owned disposable database", () => {
  let db;
  const f = { users: {}, sessions: new Map() };
  const query = (sql, args) => db.query(sql, args);
  async function person(name, tenant, home, { role = null, email = null } = {}) {
    const id = randomUUID(), session = randomUUID();
    f.users[name] = id; f.sessions.set(id, session);
    await query("insert into auth.users(id,email) values($1,$2)", [id, email ?? `${id}@example.invalid`]);
    await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [tenant, id]);
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, home]);
    await query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, home, `Fictional ${name}`]);
    if (role) await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [tenant, id, role]);
    return id;
  }
  async function cover(name, home, unit) {
    const id = f.users[name];
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [id, home]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [id, home]);
    await scopeFixtureSteward(db, id, home, unit);
  }
  async function as(name, sql, args = []) {
    const actor = f.users[name];
    await query("savepoint contact_call");
    try {
      await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor, role: "authenticated", session_id: f.sessions.get(actor), aal: "aal2" })]);
      await query("set local role authenticated");
      const value = (await query(sql, args)).rows[0]?.v;
      await query("reset role"); await query("release savepoint contact_call");
      return { ok: true, value };
    } catch (error) {
      await query("rollback to savepoint contact_call"); await query("release savepoint contact_call");
      return { ok: false, code: error.code, message: error.message, hint: error.hint };
    }
  }
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-member-contact-proof" });
    await db.connect(); await query("begin");
    f.org = randomUUID(); f.foreignOrg = randomUUID();
    f.chapter = `contacts-${f.org}`; f.elsewhere = `contacts-other-${f.org}`; f.away = `contacts-foreign-${f.org}`;
    await query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Contacts Local'),($2::uuid,$2::text,'Fictional Other Local')", [f.org, f.foreignOrg]);
    for (const [home, tenant] of [[f.chapter, f.org], [f.elsewhere, f.org], [f.away, f.foreignOrg]]) {
      await query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9971)", [home, tenant]);
    }
    f.unit = randomUUID(); f.otherUnit = randomUUID();
    for (const id of [f.unit, f.otherUnit]) await query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1::uuid,$2,$3,$1::text,'unit')", [id, f.org, f.chapter]);
    await person("member", f.org, f.chapter);
    await person("plain", f.org, f.chapter);
    await person("steward", f.org, f.chapter, { role: "steward" });
    await person("uncovered", f.org, f.chapter, { role: "steward" });
    await person("otherChapter", f.org, f.elsewhere, { role: "steward" });
    await person("foreign", f.foreignOrg, f.away, { role: "steward" });
    await person("coordinator", f.org, f.chapter, { role: "coordinator" });
    // #14793: reads the chapter Contact Log but not the member's intake reports.
    await person("admin", f.org, f.chapter, { role: "admin" });
    await cover("steward", f.chapter, f.unit);
    await cover("uncovered", f.chapter, f.otherUnit);
    const quiet = (await query("select id from private.chapter_units where chapter_id=$1 limit 1", [f.elsewhere])).rows[0].id;
    await cover("otherChapter", f.elsewhere, quiet);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [f.unit, f.chapter, f.users.member]);
    f.case = randomUUID();
    await query(`insert into public.member_cases(id,user_id,reference,title,case_type,articles,step,steward_user_id,status,organization_id,chapter_id)
      values ($1,$2,'CL-1','Fictional schedule question','Other','','Intake',$3,'active',$4,$5)`, [f.case, f.users.member, f.users.steward, f.org, f.chapter]);
    await query("select set_config('request.jwt.claims','',true)");
  }, 60_000);
  beforeEach(async () => { await query("savepoint contact_case"); });
  afterEach(async () => { await query("rollback to savepoint contact_case"); });
  afterAll(async () => { if (db) { await query("rollback").catch(() => {}); await db.end(); } });

  const log = (name, fields = {}) => as(name, "select public.save_chapter_contact_log(null,'member',$1,$2,$3,null,$4::timestamptz,null,$5,$6,null,false) v", [
    fields.channel ?? "phone", fields.purpose ?? "Schedule change", fields.summary ?? "Called about the new rota",
    fields.at ?? new Date(Date.now() - 3600_000).toISOString(), fields.member ?? f.users.member, fields.caseId ?? null,
  ]);
  const history = (name, member = f.users.member) => as(name, "select public.list_member_contact_log($1) v", [member]);

  it("lets the member's own steward log a contact and read it with the case, and staff with reach read it", async () => {
    const logged = await log("steward", { caseId: f.case, channel: "in_person", purpose: "  Break room talk  " });
    expect(logged, JSON.stringify(logged)).toMatchObject({ ok: true });
    const mine = await history("steward");
    expect(mine.value).toEqual({ canLog: true, contacts: [expect.objectContaining({
      channel: "in_person", purpose: "Break room talk", summary: "Called about the new rota", chapterId: f.chapter,
      caseId: f.case, caseReference: "CL-1", byYou: true, authorName: "Fictional steward",
    })] });
    const coordinator = await history("coordinator");
    expect(coordinator.value.canLog).toBe(true);
    expect(coordinator.value.contacts).toEqual([expect.objectContaining({ byYou: false, authorName: "Fictional steward" })]);
  });

  it("never shows the history to the member, a plain member, another unit's steward, another chapter or another tenant", async () => {
    expect((await log("steward")).ok).toBe(true);
    // The member reads an empty history about themselves, and so does every
    // caller without reach; none of them may log.
    for (const name of ["member", "plain", "uncovered", "otherChapter", "foreign"]) {
      expect(await history(name), name).toEqual({ ok: true, value: { canLog: false, contacts: [] } });
    }
  });

  it("refuses a log by anyone who does not cover the member", async () => {
    for (const name of ["member", "plain", "uncovered", "otherChapter", "foreign"]) {
      expect(await log(name), name).toMatchObject({ ok: false, code: "42501" });
    }
    expect((await query("select count(*)::int n from public.chapter_contact_log where subject_user_id=$1", [f.users.member])).rows[0].n).toBe(0);
  });

  it("drops archived entries", async () => {
    const logged = await log("steward");
    await query("update public.chapter_contact_log set archived_at=now() where id=$1", [logged.value.id]);
    expect((await history("steward")).value.contacts).toEqual([]);
  });

  it("keeps a member's history inside the caller's organization", async () => {
    const logged = await log("steward");
    expect(logged.ok, JSON.stringify(logged)).toBe(true);
    // An entry about the same person kept by another tenant, written as that
    // tenant's own row (the fixture skips the write triggers to plant it).
    await query("set local session_replication_role=replica");
    await query(`insert into public.chapter_contact_log
      (organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at,created_by)
      values ($1,$2,$3,'member','phone','Foreign tenant entry','Kept by another local',now() - interval '2 hours',$4)`,
      [f.foreignOrg, f.away, f.users.member, f.users.foreign]);
    await query("set local session_replication_role=origin");
    for (const name of ["steward", "coordinator"]) {
      const read = await history(name);
      expect(read.value.contacts.map((row) => row.purpose), name).toEqual(["Schedule change"]);
    }
    expect(await history("foreign"), "foreign").toEqual({ ok: true, value: { canLog: false, contacts: [] } });
  });

  // #14793: a contact may name one of the subject member's own workplace issues.
  // The report's own write triggers stamp it from a signed-in reporter; the
  // fixture plants it as the reporter's row with them skipped.
  const issue = async (reporter, { category = "workplace_issue", chapter = f.chapter, status = "new", title = "Unsafe ladder" } = {}) => {
    await query("set local session_replication_role=replica");
    const id = (await query(
      "insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,$3,$4,'Fictional details',$5) returning id",
      [chapter, f.users[reporter], category, title, status])).rows[0].id;
    await query("set local session_replication_role=origin");
    return id;
  };
  const logIssue = (name, issueId, member = f.users.member) => as(name,
    "select public.save_chapter_contact_log(null,'member','phone','Issue follow-up','Called about the ladder',null,now() - interval '1 hour',null,$1,null,null,false,$2) v",
    [member, issueId]);

  it("links the member's own workplace issue, keeps it on the version and shows it only to a reader of the issue", async () => {
    const ladder = await issue("member");
    const logged = await logIssue("steward", ladder);
    expect(logged, JSON.stringify(logged)).toMatchObject({ ok: true, value: { workplace_issue_id: ladder } });
    const version = (await query("select workplace_issue_id from public.chapter_contact_log_versions where contact_id=$1", [logged.value.id])).rows;
    expect(version).toEqual([{ workplace_issue_id: ladder }]);
    for (const name of ["steward", "coordinator"]) {
      const read = await history(name);
      expect(read.value.contacts, name).toEqual([expect.objectContaining({ workplaceIssueId: ladder, workplaceIssueTitle: "Unsafe ladder" })]);
    }
    // The chapter Admin reads the entry but may not read the issue.
    const admin = await history("admin");
    expect(admin.value.contacts).toEqual([expect.objectContaining({ purpose: "Issue follow-up", workplaceIssueId: null, workplaceIssueTitle: null })]);
  });

  it("refuses another member's issue, an intake that is not a workplace issue and one from another chapter", async () => {
    const foreignMember = await issue("plain");
    const question = await issue("member", { category: "question" });
    const elsewhere = await issue("member", { chapter: f.elsewhere });
    for (const [label, id] of [["another member's", foreignMember], ["a question", question], ["another chapter's", elsewhere], ["an unknown", randomUUID()]]) {
      expect(await logIssue("steward", id), label).toMatchObject({ ok: false, code: "42501", message: "workplace issue is outside this contact" });
    }
    expect((await query("select count(*)::int n from public.chapter_contact_log where subject_user_id=$1", [f.users.member])).rows[0].n).toBe(0);
  });

  it("keeps the link on an edit that does not send it, and clears it when the entry moves to another member", async () => {
    const ladder = await issue("member");
    const logged = await logIssue("coordinator", ladder);
    expect(logged.ok, JSON.stringify(logged)).toBe(true);
    const edit = (member) => as("coordinator",
      "select public.save_chapter_contact_log($1,'member','phone','Issue follow-up','Edited note',null,now() - interval '1 hour',null,$2,null,null,false) v",
      [logged.value.id, member]);
    expect(await edit(f.users.member)).toMatchObject({ ok: true, value: { summary: "Edited note", workplace_issue_id: ladder } });
    expect(await edit(f.users.plain)).toMatchObject({ ok: true, value: { workplace_issue_id: null } });
    const versions = (await query("select version, workplace_issue_id from public.chapter_contact_log_versions where contact_id=$1 order by version", [logged.value.id])).rows;
    expect(versions).toEqual([{ version: 1, workplace_issue_id: ladder }, { version: 2, workplace_issue_id: ladder }, { version: 3, workplace_issue_id: ladder }]);
  });
});
