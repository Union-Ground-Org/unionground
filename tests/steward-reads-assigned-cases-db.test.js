// @vitest-environment node
// #14648: a steward reads only the cases assigned
// to them by default, and a chapter's Admin may open steward reading to every
// unrestricted case in that chapter. Restricted cases and other chapters stay
// closed, a local breadth reaches only chapters that opened reading, and the
// shared steward conversation read follows the same rule.
//
// The offline half pins the migration (20261218226000). The live half builds
// two chapters of one organization on the owned disposable stack and reads
// through the real row-level security as each person.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, latestFnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const squash = (text) => text.replace(/\s+/g, " ").trim();
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("steward reads assigned cases by default migration (#14648)", () => {
  const raw = loadMigrationSql("steward_reads_assigned_cases_by_default");
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at the reserved stamp that checks every predecessor", () => {
    expect(findMigrationName("steward_reads_assigned_cases_by_default")).toBe("20261218226000_steward_reads_assigned_cases_by_default.sql");
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).toContain("('private.chapter_case_readable(public.member_cases)', 'source', '5f491c8b502ff6bd3c7e3256fc61538b')");
    expect(sql).toContain("('private.chapter_grievance_steward_scope(text,uuid)', 'definition', '9bad4054f8743d77fd0e105d437dc6d8')");
    expect(sql).toContain("('member_conversations', 'member_conversations_select', '2797039997ce456164846101cf039acf')");
    expect(sql).toContain("('member_messages', 'member_messages_select', '44a77e79fe705eef31939e4db772e385')");
  });

  it("turns the default off, carries every existing chapter's choice and gives a new chapter its row", () => {
    expect(sql).toContain("alter table private.chapter_access_policies alter column steward_grievances set default false;");
    // Existing chapters with no row get the value they have today; explicit rows are kept.
    expect(sql).toContain("insert into private.chapter_access_policies (chapter_id, steward_grievances, steward_breadth) select chapter.id, true, 'chapter' from public.chapters chapter on conflict (chapter_id) do nothing;");
    expect(sql).toContain("create trigger chapter_gets_access_policy after insert on public.chapters for each row execute function private.create_chapter_access_policy();");
    const trigger = squash(fnBody(raw, "private.create_chapter_access_policy"));
    expect(trigger).toContain("begin perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);");
    expect(trigger).toContain("insert into private.chapter_access_policies (chapter_id) values (new.id) on conflict (chapter_id) do nothing;");
  });

  it("fails closed in the core read, narrows the local breadth and shows off for a chapter with no row", () => {
    const readable = squash(latestFnBody("private.chapter_case_readable"));
    expect(readable).toContain("where policy.chapter_id=p_case.chapter_id),false)");
    expect(readable).toContain("not p_case.is_restricted");
    const scope = squash(latestFnBody("private.chapter_grievance_steward_scope"));
    expect(scope).toContain("join private.chapter_access_policies target_policy on target_policy.chapter_id=c.id and target_policy.steward_grievances");
    expect(squash(latestFnBody("public.get_chapter_access_workspace"))).toContain("pg_catalog.jsonb_build_object('steward_grievances',false,'steward_breadth','chapter')");
  });

  it("puts both steward conversation reads behind the same helper, and the contract pins it", () => {
    // Computed once per statement, as staff_visible_member_ids is.
    expect(sql).toContain("and ((steward_user_id is null) or (steward_user_id = ( select auth.uid() as uid)) or (user_id in ( select private.steward_conversation_member_ids() as steward_conversation_member_ids))))");
    expect(sql).toContain("and (conversation_id in ( select private.steward_conversation_ids() as steward_conversation_ids)))");
    const ids = squash(fnBody(raw, "private.steward_conversation_ids"));
    expect(ids).toContain("where membership.organization_id = private.current_member_organization() and membership.status = 'active')");
    expect(ids).toContain("and (conversation.steward_user_id is null or conversation.steward_user_id = (select auth.uid()) or conversation.user_id in (select private.steward_conversation_member_ids()));");
    expect(squash(fnBody(raw, "private.steward_conversation_member_ids"))).toContain("where membership.status = 'active' and membership.chapter_id in (select opened.chapter_id from opened);");
    const helper = contract.functions.find((row) => row.sig === "private.steward_conversation_member_ids()");
    expect(helper).toMatchObject({ secdef: true, exec: "authenticated" });
    const readable = contract.functions.find((row) => row.sig === "private.chapter_case_readable(p_case member_cases)");
    expect(readable.bodyContains).toEqual(expect.arrayContaining(["policy.chapter_id=p_case.chapter_id),false)"]));
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a steward reads assigned cases by default (#14648)", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-assigned-cases-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values, user, { asOwner = false } = {}) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
        { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      if (!asOwner) await c.query("set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows, value: rows[0] ? Object.values(rows[0])[0] : undefined };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result;
  };

  async function person(chapters, { orgRoles = [], chapterRoles = [] } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    for (const chapter of chapters) {
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    }
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapters[0], `Proof ${user.id.slice(0, 6)}`]);
    for (const role of orgRoles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, user.id, role]);
    }
    for (const [role, chapter] of chapterRoles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  async function memberCase(owner, chapter, { steward = null, restricted = false } = {}) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,steward_user_id,
        is_restricted,restriction_reason,restricted_at,restricted_by)
      values ($1,$2,$3,'Proof case','other',$4,$5,'Step 1','Article 2','active',$6,
        $7,case when $7 then 'Proof restriction' end,case when $7 then now() end,case when $7 then $8::uuid end)`,
      [id, owner.id, `STW-${id.slice(0, 8)}`, w.org, chapter, steward?.id ?? null, restricted, w.admin.id]);
    return id;
  }
  const readable = async (user, ids) => (await one("select array_agg(id order by id) as r from public.member_cases where id = any($1::uuid[])", [ids], user)).value ?? [];
  // What the Admin's page shows before reading is on (#15730): opening it says so.
  const CLOSED_READING = JSON.stringify({ steward_grievances: false, steward_breadth: "chapter" });
  const setPolicy = (user, chapter, open, breadth = "chapter") =>
    call("select public.set_chapter_access_policy($1,$2,$3) as r", [chapter, open, breadth], user);

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `stw-read-a-${suffix}`, b: `stw-read-b-${suffix}`, unitA: randomUUID(), unitB: randomUUID() };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Larch union')", [w.org, `stw-read-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98431), ($2,$2,$2,$3,98432)", [w.a, w.b, w.org]);
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Proof shop A'), ($2,$3,$5,'Proof shop B')", [w.unitA, w.unitB, w.org, w.a, w.b]);
    w.admin = await person([w.a, w.b], { orgRoles: ["admin"], chapterRoles: [["admin", w.a], ["admin", w.b]] });
    w.member = await person([w.a]);
    w.memberB = await person([w.b]);
    w.assigned = await person([w.a]);
    w.other = await person([w.a]);
    w.stewardB = await person([w.b]);
    for (const [user, chapter, unit] of [[w.member, w.a, w.unitA], [w.assigned, w.a, w.unitA], [w.other, w.a, w.unitA], [w.memberB, w.b, w.unitB], [w.stewardB, w.b, w.unitB]]) {
      await one("select public.set_chapter_access_member($1,$2,$3,null,true) as r", [chapter, user.id, unit], w.admin);
    }
    for (const [steward, chapter, unit] of [[w.assigned, w.a, w.unitA], [w.other, w.a, w.unitA], [w.stewardB, w.b, w.unitB]]) {
      await one("select public.set_member_access_role($1,$2,'steward',true,$3,null) as r", [steward.id, chapter, unit], w.admin);
    }
    w.caseAssigned = await memberCase(w.member, w.a, { steward: w.assigned });
    w.caseUnassigned = await memberCase(w.member, w.a);
    w.caseRestricted = await memberCase(w.member, w.a, { restricted: true });
    w.caseB = await memberCase(w.memberB, w.b);
    w.all = [w.caseAssigned, w.caseUnassigned, w.caseRestricted, w.caseB];
  });
  afterEach(async () => { await c.query("rollback"); });

  // #14690: an accepted backup receives a clock, never a new case permission.
  const ask = async (cover = w.other, owner = w.assigned) => {
    const result = await call("select public.save_steward_away($1,'request',null,$2,now(),now()+interval '1 day','Private note')",
      [w.a, cover.id], owner);
    if (!result.ok) return result;
    const { periods } = await coverage(owner);
    expect(periods).toHaveLength(1);
    return { ...result, value: periods[0].id };
  };
  const respond = (id, action, who) => call("select public.save_steward_away($1,$2,$3)", [w.a, action, id], who);
  const coverage = async (who) => (await one("select public.get_steward_away($1,$2)", [w.a, who !== w.member], who)).value;
  const route = async () => (await c.query("select private.steward_away_deadline_cover($1) as recipient", [w.caseAssigned])).rows[0].recipient;

  it("requires the same chapter, the invited Steward's consent and a non-overlapping period", async () => {
    expect(await ask(w.stewardB)).toMatchObject({ ok: false, message: "away_chapter" });
    expect(await ask(w.member)).toMatchObject({ ok: false, message: "away_chapter" });
    const request = await ask();
    expect(request, JSON.stringify(request)).toMatchObject({ ok: true });
    expect((await ask()).value).toBe(request.value);
    expect(await respond(request.value, "accept", w.assigned)).toMatchObject({ ok: false });
    expect(await coverage(w.member)).toEqual({ periods: [] });
    expect(await route()).toBeNull();
    expect(await ask(w.assigned, w.other)).toMatchObject({ ok: false, message: "away_overlap" });
    expect(await respond(request.value, "accept", w.other)).toMatchObject({ ok: true });
    expect(await route()).toBe(w.other.id);
    expect(await respond(request.value, "cancel", w.assigned)).toMatchObject({ ok: true });
    expect(await route()).toBeNull();
    expect((await c.query("select event_type from public.organization_audit_events where organization_id=$1 and event_type like 'steward_away_%' order by event_type", [w.org])).rows.map(r => r.event_type))
      .toEqual(["steward_away_accepted", "steward_away_cancelled", "steward_away_pending"]);
  });

  it.each(["pending", "accepted"])("lets the owner replace an ineligible backup on a %s request", async status => {
    const replacement = await person([w.a]);
    await one("select public.set_chapter_access_member($1,$2,$3,null,true)", [w.a, replacement.id, w.unitA], w.admin);
    await one("select public.set_member_access_role($1,$2,'steward',true,$3,null)", [replacement.id, w.a, w.unitA], w.admin);
    const { value: id } = await ask();
    if (status === "accepted") expect((await respond(id, "accept", w.other)).ok).toBe(true);
    await one("select public.set_member_access_role($1,$2,'steward',false,$3,null)", [w.other.id, w.a, w.unitA], w.admin);
    expect(await route()).toBeNull();
    expect(await coverage(w.member)).toEqual({ periods: [] });
    expect((await call("select public.get_steward_away($1,true)", [w.a], w.other)).ok).toBe(false);
    const { periods } = await coverage(w.assigned);
    expect(periods).toEqual([{ id, mine: true, status: "unavailable", active: false, start: expect.any(String), end: expect.any(String) }]);
    expect((await respond(id, "cancel", replacement)).ok).toBe(false);
    expect((await respond(id, "cancel", w.assigned)).ok).toBe(true);
    const next = await ask(replacement);
    expect((await respond(next.value, "accept", replacement)).ok).toBe(true);
    expect(await route()).toBe(replacement.id);
  });

  it("lets a backup cancel unavailable coverage only after the owner loses eligibility", async () => {
    const { value: id } = await ask();
    expect((await respond(id, "accept", w.other)).ok).toBe(true);
    expect((await respond(id, "cancel", w.other)).ok).toBe(false);
    await one("select public.set_member_access_role($1,$2,'steward',false,$3,null)", [w.assigned.id, w.a, w.unitA], w.admin);
    expect(await route()).toBeNull();
    expect((await coverage(w.other)).periods).toEqual([{ id, mine: false, status: "unavailable", active: false, start: expect.any(String), end: expect.any(String) }]);
    expect((await respond(id, "cancel", w.other)).ok).toBe(true);
    expect((await coverage(w.other)).periods).toEqual([]);
  });

  it("sends just the due dates and generic reminders, then returns to the assignee at the exclusive end", async () => {
    for (const key of ["features.notifications.steward_deadline_reminders", "features.casework.deadline_reminders"]) {
      await c.query("update public.platform_setting_definitions set release_at=null where key=$1", [key]);
      await c.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,$2,'true'::jsonb) on conflict(organization_id,setting_key) do update set value=excluded.value", [w.org,key]);
    }
    const notices = async (who) => (await c.query("select copy_key from public.member_notifications where user_id=$1 and (copy_key like 'deadline.staff.%' or copy_key in ('casework.deadline.reminder','steward.request.new')) order by copy_key", [who.id])).rows.map(r => r.copy_key);
    const { value: id } = await ask();
    expect(await respond(id, "accept", w.other)).toMatchObject({ ok: true });
    const { rows: [row] } = await c.query("update public.member_cases set deadline=private.local_day(time_zone,now())+1 where id=$1 returning deadline::text as due_day", [w.caseAssigned]);
    expect((await coverage(w.other)).dates).toEqual([row.due_day]);
    const member = await coverage(w.member);
    expect(member.periods).toHaveLength(1);
    expect(Object.keys(member.periods[0]).sort()).toEqual(["cover","end","steward"]);
    expect(await readable(w.other, w.all)).toEqual([]);
    await c.query("select private.staff_deadline_notice_sweep()");
    await c.query("select private.staff_deadline_notice_sweep()");
    await c.query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,reminder_at,status,created_by)
      values ($1,$2,$3,'hearing','Private label',now()+interval '8 days',now()-interval '1 minute','active',$4)`, [w.caseAssigned,w.org,w.a,w.assigned.id]);
    await c.query("select private.casework_sweep_deadline_reminders(200)");
    await one("select public.request_member_steward((select id from public.member_rights_lessons order by order_index,id limit 1))", [], w.member);
    expect(await notices(w.other)).toEqual(["casework.deadline.reminder", "deadline.staff.tomorrow", "steward.request.new"]);
    expect(await notices(w.assigned)).toEqual([]);
    await c.query("update private.steward_away_periods set starts_at=now()-interval '1 day',ends_at=now() where id=$1",[id]);
    expect((await coverage(w.other)).dates).toEqual([]);
    expect(await coverage(w.member)).toEqual({ periods: [] });
    await c.query("update public.member_cases set deadline=private.local_day(time_zone,now()) where id=$1", [w.caseAssigned]);
    await c.query("select private.staff_deadline_notice_sweep()");
    expect(await notices(w.assigned)).toEqual(["deadline.staff.today"]);
  });

  it("keeps protected cases out and follows a manual reassignment without restoring it at expiry", async () => {
    const { value: id } = await ask();
    expect(await respond(id, "accept", w.other)).toMatchObject({ ok: true });
    await c.query("update public.member_cases set steward_user_id=$1 where id=$2", [w.assigned.id,w.caseRestricted]);
    expect((await c.query("select private.steward_away_deadline_cover($1) as recipient",[w.caseRestricted])).rows[0].recipient).toBeNull();
    await c.query("insert into private.case_identity_privacy(case_id) values ($1)", [w.caseAssigned]);
    expect(await route()).toBeNull();
    await c.query("delete from private.case_identity_privacy where case_id=$1", [w.caseAssigned]);
    expect(await route()).toBe(w.other.id);
    await c.query("update public.member_cases set steward_user_id=$1 where id=$2", [w.other.id,w.caseAssigned]);
    expect(await route()).toBeNull();
    await c.query("update private.steward_away_periods set starts_at=now()-interval '1 day',ends_at=now() where id=$1",[id]);
    expect(await readable(w.other, w.all)).toEqual([w.caseAssigned]);
  });

  it("does not start early or keep routing after the backup loses the member's unit", async () => {
    const request = await one("select public.save_steward_away($1,'request',null,$2,now()+interval '1 hour',now()+interval '1 day')", [w.a, w.other.id], w.assigned);
    expect(request.value).toBe("pending");
    const { periods: [period] } = await coverage(w.other);
    expect(await respond(period.id, "accept", w.other)).toMatchObject({ ok: true, value: "accepted" });
    expect(await route()).toBeNull();
    await c.query("update private.steward_away_periods set starts_at=now() where id=$1", [period.id]);
    expect(await route()).toBe(w.other.id);
    const unit = randomUUID();
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Other shop')", [unit,w.org,w.a]);
    await one("select public.set_member_access_role($1,$2,'steward',true,$3,null)", [w.other.id,w.a,unit], w.admin);
    expect(await route()).toBeNull();
    expect(await coverage(w.member)).toEqual({ periods: [] });
  });

  it("gives a new chapter its own row with steward reading off", async () => {
    const rows = (await c.query("select chapter_id, steward_grievances, steward_breadth from private.chapter_access_policies where chapter_id = any($1) order by chapter_id", [[w.a, w.b]])).rows;
    expect(rows).toEqual([
      { chapter_id: w.a, steward_grievances: false, steward_breadth: "chapter" },
      { chapter_id: w.b, steward_grievances: false, steward_breadth: "chapter" },
    ]);
  });

  it("lets the assigned steward read their case and refuses every other case by default", async () => {
    expect(await readable(w.assigned, w.all)).toEqual([w.caseAssigned]);
    expect(await readable(w.other, w.all)).toEqual([]);
    expect(await readable(w.stewardB, w.all)).toEqual([]);
    // The member still reads their own cases, restricted included.
    expect((await readable(w.member, w.all)).sort()).toEqual([w.caseAssigned, w.caseUnassigned, w.caseRestricted].sort());
  });

  it("opens unrestricted cases of that chapter only, when the chapter's Admin turns reading on", async () => {
    expect(await setPolicy(w.other, w.a, true)).toMatchObject({ ok: false, code: "42501" });
    await one("select public.set_chapter_access_policy($1,true,'chapter',$2) as r", [w.a, CLOSED_READING], w.admin);
    const workspace = (await one("select public.get_chapter_access_workspace($1) as r", [w.a], w.admin)).value;
    expect(workspace.policy).toMatchObject({ steward_grievances: true, steward_breadth: "chapter" });
    expect((await readable(w.other, w.all)).sort()).toEqual([w.caseAssigned, w.caseUnassigned].sort());
    expect(await readable(w.stewardB, w.all)).toEqual([]);
    await one("select public.set_chapter_access_policy($1,false,'chapter') as r", [w.a], w.admin);
    expect(await readable(w.other, w.all)).toEqual([]);
  });

  it("keeps a whole-local steward out of a chapter that has not opened reading", async () => {
    // The local arm reaching an opened chapter is proven with a chapter-wide
    // local steward in tests/steward-scope-helpers-keep-their-plans-db.test.js.
    await one("select public.set_chapter_access_policy($1,true,'local',$2) as r", [w.b, CLOSED_READING], w.admin);
    const scope = async () => (await one("select private.chapter_grievance_steward_scope($1,$2) as r", [w.a, w.member.id], w.stewardB, { asOwner: true })).value;
    expect(await scope()).toBe(false);
    expect(await readable(w.stewardB, w.all)).toEqual([w.caseB]);
  });

  it("keeps the member's general steward thread for covering stewards and puts addressed threads under the case rule", async () => {
    // The assignment rule governs cases; the member's general
    // Chapter steward thread is not a case, so every covering steward keeps it.
    const general = (await c.query("insert into public.member_conversations(user_id,title) values($1,'General steward thread') returning id", [w.member.id])).rows[0].id;
    const withAssigned = (await c.query("insert into public.member_conversations(user_id,title,steward_user_id) values($1,'Thread with the assigned steward',$2) returning id", [w.member.id, w.assigned.id])).rows[0].id;
    const withOther = (await c.query("insert into public.member_conversations(user_id,title,steward_user_id) values($1,'Thread with another steward',$2) returning id", [w.member.id, w.other.id])).rows[0].id;
    const all = [general, withAssigned, withOther];
    for (const conversation of all) {
      await c.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,'member','Member','Proof message')", [conversation, w.member.id]);
    }
    const seen = async (user) => ({
      conversations: ((await one("select array_agg(id order by id) as r from public.member_conversations where id = any($1::uuid[])", [all], user)).value ?? []).sort(),
      messages: ((await one("select array_agg(distinct conversation_id) as r from public.member_messages where conversation_id = any($1::uuid[])", [all], user)).value ?? []).sort(),
    });
    const both = (ids) => ({ conversations: [...ids].sort(), messages: [...ids].sort() });
    // Off: the assigned steward reads every thread of the member; another
    // covering steward reads the general thread and the one with them, not
    // the thread addressed to the assigned steward.
    expect(await seen(w.assigned)).toEqual(both(all));
    expect(await seen(w.other)).toEqual(both([general, withOther]));
    expect(await seen(w.stewardB)).toEqual(both([]));
    await one("select public.set_chapter_access_policy($1,true,'chapter',$2) as r", [w.a, CLOSED_READING], w.admin);
    expect(await seen(w.other)).toEqual(both(all));
    expect(await seen(w.stewardB)).toEqual(both([]));
    expect(await seen(w.member)).toEqual(both(all));
  });
});
