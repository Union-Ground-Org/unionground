// @vitest-environment node
// REQ-UNIONGROUND-EMPLOYER-INFORMATION-REQUESTS-20261218 (#14674), slice 1:
// information requests to the employer, their case scope, the desk list of
// due requests and the staff deadline notice that reminds before the due day.
//
// The offline half pins the migration. The live half runs each case in its
// own rolled-back transaction on the owned disposable stack.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn, undoText } from "./helpers/files-standing-on.js";
import { filesAfterCaseWords, findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "employer_information_requests";
const STAMP = "20261220215000";
const squash = (text) => text.replace(/\s+/g, " ").trim();

describe("the information request migration (#14674)", () => {
  const raw = loadMigrationSql(STEM);
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at its stamp that guards the sweep it extends", () => {
    expect(findMigrationName(STEM)).toBe(`${STAMP}_${STEM}.sql`);
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("raise exception 'unreviewed predecessor: private.staff_deadline_notice_sweep'");
    expect(sql).toContain("private.account_lifecycle_referential_action_trigger_issues()");
  });

  it("keeps the tables read-only to API roles and writes only through gated RPCs", () => {
    expect(sql).toContain("revoke all on table public.casework_information_requests from public, anon, authenticated, service_role;");
    expect(sql).toContain("grant select on table public.casework_information_requests to authenticated, service_role;");
    for (const name of ["casework_log_information_request", "casework_record_information_response", "casework_withdraw_information_request"]) {
      const body = squash(stripComments(fnBody(raw, `public.${name}`)));
      expect(body, name).toMatch(/^create function public\.[a-z_]+\([^)]*\) returns jsonb language plpgsql security definer set search_path = '' as \$function\$ begin perform private\.lock_case_graph\(array\[auth\.uid\(\)\], array\[\]::uuid\[\]\);/);
      expect(body, name).toContain("perform private.casework_require_mfa();");
      expect(body, name).toContain("private.casework_staff_can_access(");
      expect(body, name).toContain("insert into public.casework_audit_events");
    }
  });

  it("adds the information request source to the staff deadline notices with the same stages and copy", () => {
    const sweep = squash(stripComments(fnBody(raw, "private.staff_deadline_notice_sweep")));
    expect(sweep).toContain("select 'information_request', r.id, c.id,");
    expect(sweep).toContain("from public.casework_information_requests r");
    expect(sweep).toContain("where r.status = 'open'");
    expect(sweep).toContain("'deadline.staff.today' when 2 then 'deadline.staff.tomorrow' else 'deadline.staff.days'");
    expect(sql).toContain("check (source in ('member_case', 'casework_deadline', 'information_request'))");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("information requests on a case (#14674)", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "employer-information-requests-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values, user, { aal = "aal2" } = {}) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
        { role: "authenticated", sub: user.id, session_id: user.session, aal })]);
      await c.query("set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows, value: rows[0] ? Object.values(rows[0])[0] : undefined };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message, hint: error.hint };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.value;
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

  async function memberCase(owner, chapter, { steward = null } = {}) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,steward_user_id)
      values ($1,$2,$3,'Proof case','other',$4,$5,'Step 1','Article 2','active',$6)`,
    [id, owner.id, `EIR-${id.slice(0, 8)}`, w.org, chapter, steward?.id ?? null]);
    return id;
  }
  const today = async () => (await c.query("select private.local_day(private.record_time_zone($1, $2, null), now())::text d", [w.org, w.a])).rows[0].d;
  const shift = async (days) => (await c.query("select ($1::date + $2::int)::text d", [await today(), days])).rows[0].d;
  const log = (user, caseId, asked, sentOn, dueOn, opts) => call(
    "select public.casework_log_information_request($1, $2, $3::date, $4::date) as r", [caseId, asked, sentOn, dueOn], user, opts);

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `eir-a-${suffix}`, b: `eir-b-${suffix}`, unitA: randomUUID(), unitB: randomUUID() };
    await c.query("insert into public.organizations(id,slug,name,time_zone) values ($1,$2,'Fictional Juniper union','America/Chicago')", [w.org, `eir-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98481), ($2,$2,$2,$3,98482)", [w.a, w.b, w.org]);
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
    w.case = await memberCase(w.member, w.a, { steward: w.assigned });
    w.caseB = await memberCase(w.memberB, w.b, { steward: w.stewardB });
  });
  afterEach(async () => { await c.query("rollback"); });

  it("lets the assigned steward log a request, with its audit row and the chapter's zone", async () => {
    // The group's own zone applies once group time zones are released; while
    // that switch is held every record keeps New York's.
    await c.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
    const sentOn = await shift(-2);
    const dueOn = await shift(5);
    const logged = (await log(w.assigned, w.case, "Attendance records for March", sentOn, dueOn)).value;
    expect(logged).toMatchObject({ caseId: w.case, asked: "Attendance records for March", sentOn, dueOn, status: "open", overdue: false, timeZone: "America/Chicago", files: [] });
    const audit = (await c.query("select event_type, actor_user_id from public.casework_audit_events where entity_id = $1", [logged.id])).rows;
    expect(audit).toEqual([{ event_type: "information_request_logged", actor_user_id: w.assigned.id }]);
    const listed = await one("select public.casework_list_information_requests($1) as r", [w.case], w.assigned);
    expect(listed.map((row) => row.id)).toEqual([logged.id]);
  });

  it("refuses staff outside the case's scope, the member, and a session without MFA", async () => {
    const sentOn = await shift(-1);
    const dueOn = await shift(9);
    expect(await log(w.other, w.case, "Seniority list", sentOn, dueOn)).toMatchObject({ ok: false, code: "P0002" });
    expect(await log(w.stewardB, w.case, "Seniority list", sentOn, dueOn)).toMatchObject({ ok: false, code: "P0002" });
    expect(await log(w.member, w.case, "Seniority list", sentOn, dueOn)).toMatchObject({ ok: false });
    expect((await log(w.assigned, w.case, "Seniority list", sentOn, dueOn, { aal: "aal1" })).ok).toBe(false);
    const logged = (await log(w.assigned, w.case, "Seniority list", sentOn, dueOn)).value;
    // The member reads their case's requests; staff in another chapter do not.
    expect(await one("select count(*)::int as n from public.casework_information_requests where id = $1", [logged.id], w.member)).toBe(1);
    expect(await one("select count(*)::int as n from public.casework_information_requests where id = $1", [logged.id], w.stewardB)).toBe(0);
    expect(await call("select public.casework_list_information_requests($1) as r", [w.case], w.stewardB)).toMatchObject({ ok: false, code: "P0002" });
  });

  it("explains a refused day or text beside the field", async () => {
    expect(await log(w.assigned, w.case, "Payroll", await shift(1), await shift(5))).toMatchObject({ ok: false, code: "22023", hint: "sent_on_not_future" });
    expect(await log(w.assigned, w.case, "Payroll", await shift(-1), await shift(-2))).toMatchObject({ ok: false, code: "22023", hint: "due_on_after_sent_on" });
    expect(await log(w.assigned, w.case, "No", await shift(-1), await shift(2))).toMatchObject({ ok: false, code: "22023", hint: "asked_length:3-2000" });
  });

  it("records the response with this case's files only, once, and withdraws an open request", async () => {
    const logged = (await log(w.assigned, w.case, "Discipline file", await shift(-3), await shift(4))).value;
    const fileOther = randomUUID();
    await c.query(`insert into public.member_case_files(id,case_id,user_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at)
      values ($1,$2,$3,$4,'other.pdf','application/pdf',10,$3,now())`, [fileOther, w.caseB, w.memberB.id, `${w.memberB.id}/${w.caseB}/${fileOther}/other.pdf`]);
    const fileHere = randomUUID();
    await c.query(`insert into public.member_case_files(id,case_id,user_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at)
      values ($1,$2,$3,$4,'records.pdf','application/pdf',10,$3,now())`, [fileHere, w.case, w.member.id, `${w.member.id}/${w.case}/${fileHere}/records.pdf`]);
    const respond = (files, day) => call("select public.casework_record_information_response($1, $2::date, $3, $4::uuid[]) as r",
      [logged.id, day, "Received the discipline file", files], w.assigned);
    expect(await respond([fileOther], await today())).toMatchObject({ ok: false, code: "22023", hint: "file_ids_same_case" });
    // An archived document of the same case is not current, so it is refused too.
    const fileArchived = randomUUID();
    await c.query(`insert into public.member_case_files(id,case_id,user_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,archived_at,archived_by)
      values ($1,$2,$3,$4,'old.pdf','application/pdf',10,$3,now(),now(),$3)`, [fileArchived, w.case, w.member.id, `${w.member.id}/${w.case}/${fileArchived}/old.pdf`]);
    expect(await respond([fileArchived], await today())).toMatchObject({ ok: false, code: "22023", hint: "file_ids_same_case" });
    expect(await respond([fileHere], await shift(-4))).toMatchObject({ ok: false, code: "22023", hint: "answered_on_between_sent_and_today" });
    const answered = (await respond([fileHere], await today())).value;
    expect(answered).toMatchObject({ status: "answered", responseNote: "Received the discipline file", files: [{ id: fileHere, name: "records.pdf" }] });
    expect(await respond([], await today())).toMatchObject({ ok: false, code: "55000" });
    const second = (await log(w.assigned, w.case, "Overtime log", await shift(-1), await shift(3))).value;
    const withdrawn = await one("select public.casework_withdraw_information_request($1) as r", [second.id], w.assigned);
    expect(withdrawn.status).toBe("withdrawn");
    const events = (await c.query("select event_type from public.casework_audit_events where case_id = $1 and entity_type = 'information_request' order by created_at, event_type", [w.case])).rows.map((r) => r.event_type);
    expect(events).toEqual(expect.arrayContaining(["information_request_logged", "information_request_answered", "information_request_withdrawn"]));
  });

  it("lists due and overdue open requests on the desk for staff who may work the case", async () => {
    const overdue = (await log(w.assigned, w.case, "Schedule records", await shift(-10), await shift(-1))).value;
    const soon = (await log(w.assigned, w.case, "Training records", await shift(-1), await shift(6))).value;
    await log(w.assigned, w.case, "Later records", await shift(-1), await shift(20));
    const desk = await one("select public.list_due_information_requests() as r", [], w.assigned);
    expect(desk.truncated).toBe(false);
    const due = desk.rows;
    expect(due.map((row) => [row.id, row.overdue, row.caseId])).toEqual([[overdue.id, true, w.case], [soon.id, false, w.case]]);
    // A desk row names the case the neutral way other case rows do (#7015):
    // its reference, type and step, and the topic only when it is shown.
    const { rows: [kase] } = await c.query("select reference, case_type, step from public.member_cases where id = $1", [w.case]);
    expect(due[0]).toMatchObject({ reference: kase.reference, caseType: kase.case_type, step: kase.step, topicShown: false });
    expect(due[0].title).not.toBe("Proof case");
    expect(await one("select public.list_due_information_requests() as r", [], w.other)).toEqual({ rows: [], truncated: false });
    expect(await one("select public.list_due_information_requests() as r", [], w.stewardB)).toEqual({ rows: [], truncated: false });
  });

  it("reminds the assigned steward the day before it is due, once", async () => {
    await c.query("update public.platform_setting_definitions set release_at = null where key = 'features.notifications.steward_deadline_reminders'");
    await c.query("insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'features.notifications.steward_deadline_reminders', 'true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value", [w.org]);
    const logged = (await log(w.assigned, w.case, "Payroll records", await shift(-2), await shift(1))).value;
    const notices = async () => (await c.query("select copy_key from public.member_notifications where user_id = $1 and copy_key like 'deadline.staff.%' order by created_at", [w.assigned.id])).rows.map((r) => r.copy_key);
    const before = (await notices()).length;
    await c.query("select private.staff_deadline_notice_sweep()");
    expect((await notices()).slice(before)).toEqual(["deadline.staff.tomorrow"]);
    const mark = (await c.query("select stage from private.staff_deadline_notice_marks where source = 'information_request' and deadline_id = $1", [logged.id])).rows;
    expect(mark).toEqual([{ stage: 2 }]);
    await c.query("select private.staff_deadline_notice_sweep()");
    expect((await notices()).length).toBe(before + 1);
  });

  it("rolls back to the sweep as it was, with no information requests, and applies again", async () => {
    const strip = (text) => text.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
    const forward = strip(loadMigrationSql(STEM));
    const inverse = strip(readFileSync(`supabase/rollback/${STAMP}_${STEM}.sql`, "utf8"));
    const state = async () => (await c.query(`select md5(pg_get_functiondef('private.staff_deadline_notice_sweep()'::regprocedure)) sweep,
      md5(pg_get_functiondef('private.demo_seed_case_graph_digest(uuid)'::regprocedure)) digest,
      md5(pg_get_functiondef('private.demo_seed_case_activity(uuid)'::regprocedure)) activity,
      to_regclass('public.casework_information_requests') is not null requests,
      to_regclass('public.casework_information_request_files') is not null files,
      to_regprocedure('public.list_due_information_requests()') is not null due,
      pg_get_constraintdef((select oid from pg_constraint where conname = 'staff_deadline_notice_marks_source_check')) like '%information_request%' marks`)).rows[0];
    await c.query("reset role");
    // #16097 with #16077 sends the event reminders of #16047 in portions and edits both deadline sweeps where they
    // stand. Unwind it first, replay it last.
    const sweeps = async () => (await c.query("select string_agg(md5(prosrc), ',' order by oid) as body from pg_proc where proname in ('staff_deadline_notice_sweep','casework_sweep_deadline_reminders')")).rows[0].body;
    const named = await sweeps();
    const portions = "event_poll_and_minutes_notices_in_portions";
    const eventSweep = async () => (await c.query("select md5(prosrc) as body from pg_proc where oid = 'private.event_notice_sweep()'::regprocedure")).rows[0].body;
    const inPortions = await eventSweep();
    // What stands on it (#16791 and later): out before it, and back after it.
    const onPortions = filesStandingOn(portions);
    for (const name of onPortions) await c.query(strip(undoText(name)));
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(portions)}`, "utf8")));
    expect(await eventSweep()).not.toBe(inPortions);
    expect(await sweeps()).not.toBe(named);
    // #16532 changes the undo of a reminder that #9446 restated. It comes off first and goes back on last.
    const postingRule = "channel_reminders_conversation_unions_and_topic_rule";
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(postingRule)}`, "utf8")));
    // #16047 extends the case reminder sweep after #14376. It comes off first and goes back on last.
    const anyChapter = "scheduled_reminders_reach_any_open_chapter";
    const caseSweep = async () => (await c.query("select md5(pg_get_functiondef('private.casework_sweep_deadline_reminders(integer)'::regprocedure)) as body")).rows[0].body;
    const newestSweep = await caseSweep();
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(anyChapter)}`, "utf8")));
    expect(await caseSweep()).not.toBe(newestSweep);
    // #16029 replaces private.notify_stewards_of_request() after #14690. Unwind it first, replay it last.
    const alertRetention = "open_emergency_alert_stays_with_its_union_stewards";
    const notifySender = async () => (await c.query("select md5(pg_get_functiondef('private.notify_stewards_of_request()'::regprocedure)) as body")).rows[0].body;
    const withAlertRetention = await notifySender();
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(alertRetention)}`, "utf8")));
    // #9446 gives the staff sweep a form that takes the local hour. Unwind it first, replay it last.
    const clocks = "group_clocks_for_notices_reports_and_reminders";
    const hourly = async () => (await c.query("select md5(pg_get_functiondef('private.staff_deadline_notice_sweep(integer)'::regprocedure)) as body")).rows[0].body;
    // #16132 gives its alerts the time of the deadline, on top of that.
    const ownLimit = "deadline_alerts_have_their_own_limit";
    const withDeadline = await hourly();
    // #15743 replaces the queue those alerts go through, on top of both.
    const largeChapters = "large_chapters_read_and_notify_in_time";
    const queue = async () => (await c.query("select md5(pg_get_functiondef('private.enqueue_notification_deliveries()'::regprocedure)) as body")).rows[0].body;
    const lastQueue = await queue();
    // #16459 replaces the case reader of #15743, on top of everything here. It stays
    // out: nothing below reads it, and #15743's own text is what comes back.
    const coveredChapters = "coordinator_queue_lists_every_covered_chapter";
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(coveredChapters)}`, "utf8")));
    // #15725 replaces the saved chart figures of #9446. It stays out too: nothing below reads them.
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName("pulse_charts_hide_one_person_and_never_say_zero_cases")}`, "utf8")));
    // #15981 lets two of its searches find a name without its accents, on top of that.
    const nameSearches = "name_searches_find_accents";
    // #16125 and #16131 replace the case history of #15743, so they go off before it and come back after it.
    const caseWords = "case_words_and_changes_ask_who_can_open_the_case";
    // What stands on them goes off first, newest first.
    for (const name of [...filesAfterCaseWords()].reverse()) await c.query(strip(readFileSync(`supabase/rollback/${name}`, "utf8")));
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(caseWords)}`, "utf8")));
    // #16383 changes one of those searches again.
    const accentAlone = "name_searches_accent_typed_alone";
    const veryLarge = "name_searches_in_a_very_large_chapter";
    const nothingLeft = "name_searches_nothing_left_after_folding";
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(nothingLeft)}`, "utf8")));
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(veryLarge)}`, "utf8")));
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(accentAlone)}`, "utf8")));
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(nameSearches)}`, "utf8")));
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(largeChapters)}`, "utf8")));
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(ownLimit)}`, "utf8")));
    const withHour = await hourly();
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName(clocks)}`, "utf8")));
    // #9491 adds an audit event after #14690 and #14376, so it goes before them and comes back after them.
    const placements = findMigrationName("group_placements_and_settings_screen");
    await c.query(strip(readFileSync(`supabase/rollback/${placements}`, "utf8")));
    // #14376 extends the same case reminder sweep as #14690. Restore it first.
    const filing = "standalone_log_filing_reminders";
    const reminder = async () => (await c.query("select pg_get_functiondef('private.casework_sweep_deadline_reminders(integer)'::regprocedure) as body")).rows[0].body;
    const withFiling = await reminder();
    await c.query(strip(readFileSync('supabase/rollback/' + findMigrationName(filing), "utf8")));
    const withCoverage = await reminder();
    expect(withCoverage).not.toBe(withFiling);
    // #14690 also replaces the staff sweep. Unwind and replay it in order.
    const covered = await state();
    await c.query(strip(readFileSync(`supabase/rollback/${findMigrationName("steward_away_coverage")}`, "utf8")));
    // #15919 extends the case reset's two readers. This migration's own text
    // goes in for the undo; the later text comes back at the end.
    const readers = async () => (await c.query(`select pg_get_functiondef(oid) as body from pg_proc
      where oid in ('private.demo_seed_case_graph_digest(uuid)'::regprocedure, 'private.demo_seed_case_activity(uuid)'::regprocedure) order by proname`)).rows.map((row) => row.body);
    const laterReaders = await readers();
    const ownReaders = forward.match(/CREATE OR REPLACE FUNCTION private\.demo_seed_case_(?:graph_digest|activity)\([\s\S]*?\$function\$;/g);
    expect(ownReaders).toHaveLength(2);
    for (const own of ownReaders) await c.query(own);
    const installed = await state();
    expect(installed).toMatchObject({ sweep: "91a70b73afc02f565b9bafd58f234199", requests: true, files: true, due: true, marks: true });
    // The case reset's readers cover both new tables on top of the settlement (#14671).
    expect([installed.digest, installed.activity]).not.toContain("a3f02454b9f735de72ffa8b395952633");
    await log(w.assigned, w.case, "Payroll records", await shift(-2), await shift(1));
    await c.query("reset role");
    await c.query(inverse);
    // Back to the settlement state #14671 (20261220213000) left.
    expect(await state()).toEqual({ sweep: "69e1c0f51da2b3fcc7d7a3410abd3260", digest: "a3f02454b9f735de72ffa8b395952633",
      activity: "585ae2083b4e702342666cb75b05fdb8", requests: false, files: false, due: false, marks: false });
    await c.query(forward);
    expect(await state()).toEqual(installed);
    await c.query(strip(loadMigrationSql("steward_away_coverage")));
    for (const later of laterReaders) await c.query(later);
    expect(await state()).toEqual(covered);
    expect(await reminder()).toBe(withCoverage);
    await c.query(strip(loadMigrationSql(filing)));
    await c.query(strip(readFileSync(`supabase/migrations/${placements}`, "utf8")));
    expect(await reminder()).toBe(withFiling);
    await c.query(strip(loadMigrationSql(clocks)));
    expect(await hourly()).toBe(withHour);
    expect(withDeadline).not.toBe(withHour);
    await c.query(strip(loadMigrationSql(ownLimit)));
    await c.query(strip(loadMigrationSql(largeChapters)));
    await c.query(strip(loadMigrationSql(nameSearches)));
    await c.query(strip(loadMigrationSql(accentAlone)));
    await c.query(strip(loadMigrationSql(veryLarge)));
    await c.query(strip(loadMigrationSql(nothingLeft)));
    await c.query(strip(loadMigrationSql(caseWords)));
    for (const name of filesAfterCaseWords()) await c.query(strip(loadMigrationSql(name)));
    expect(await queue()).toBe(lastQueue);
    expect(await hourly()).toBe(withDeadline);
    await c.query(strip(loadMigrationSql(alertRetention)));
    expect(await notifySender()).toBe(withAlertRetention);
    await c.query(strip(loadMigrationSql(anyChapter)));
    expect(await caseSweep()).toBe(newestSweep);
    await c.query(strip(loadMigrationSql(postingRule)));
    await c.query(strip(loadMigrationSql(portions)));
    for (const name of [...onPortions].reverse()) await c.query(strip(loadMigrationSql(name)));
    expect(await eventSweep()).toBe(inPortions);
    expect(await sweeps()).toBe(named);
  }, 60_000); // several migrations are undone and applied again
});
