// @vitest-environment node
// BUG-UG-REMINDERS-MISSED-WHILE-ANOTHER-CHAPTER-IS-OPEN-20261224 (#16047)
//
// A person can belong to several chapters and has one of them open. Three
// scheduled jobs asked whether the right chapter was the open one. These cases
// run the real jobs with no signed-in caller, as pg_cron does, for a person of
// two chapters: with either chapter open, and with a membership ended.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("scheduled reminders reach a person whichever chapter they have open", () => {
  let db;
  const tag = randomUUID().slice(0, 8);
  const union = randomUUID();
  const otherUnion = randomUUID();
  // north and south are chapters of one union, away is a chapter of another.
  // near shares a region with north; far does not.
  const north = `rem-north-${tag}`;
  const south = `rem-south-${tag}`;
  const near = `rem-near-${tag}`;
  const away = `rem-away-${tag}`;
  const member = randomUUID();
  const staff = randomUUID();
  const admin = randomUUID();
  const adminSession = randomUUID();

  const q = async (sql, values = []) => (await db.query(sql, values)).rows;
  const open = (person, chapter) => q("update public.member_profiles set chapter_id=$2 where id=$1", [person, chapter]);
  const leaveChapter = (person, chapter) => q(
    "update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [person, chapter]);
  const leaveUnion = async (person, organization) => {
    await q(`update public.member_chapter_memberships set status='revoked', revoked_at=now()
      where user_id=$1 and chapter_id in (select id from public.chapters where organization_id=$2)`, [person, organization]);
    await q("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1 and organization_id=$2", [person, organization]);
  };
  const notices = async (person, copyKey) => (await q(
    "select count(*)::int n from public.member_notifications where user_id=$1 and copy_key=$2", [person, copyKey]))[0].n;
  // Every case changes the same people, so each one is undone.
  const alone = (work) => async (...args) => {
    await db.query("savepoint one_case");
    try {
      await db.query("select set_config('request.jwt.claims','',true)");
      await work(...args);
    } finally {
      await db.query("rollback to savepoint one_case");
      await db.query("reset role");
    }
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "scheduled-reminders-any-open-chapter-proof" });
    await db.connect();
    await db.query("begin");
    for (const id of [member, staff, admin]) {
      await q("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [id, `${id}@example.invalid`]);
    }
    for (const [id, name] of [[union, "north"], [otherUnion, "away"]]) {
      await q("insert into public.organizations(id,slug,name,status,country,created_by) values ($1,$2,$2,'active','US',$3)", [id, `rem-${name}-org-${tag}`, admin]);
    }
    for (const [index, [chapter, organization, region]] of [[north, union, "East"], [south, union, "West"], [near, union, "East"], [away, otherUnion, "East"]].entries()) {
      await q("insert into public.chapters(id,slug,name,organization_id,region,order_index) values ($1,$1,$1,$2,$3,$4)", [chapter, organization, region, 98200 + index]);
    }
    for (const [person, organization, chapters] of [
      [member, union, [north, south]], [member, otherUnion, [away]],
      [staff, union, [north, south]], [staff, otherUnion, [away]],
      [admin, union, [north]],
    ]) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [organization, person]);
      for (const chapter of chapters) {
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [person, chapter]);
      }
    }
    for (const person of [member, staff, admin]) {
      await open(person, north);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), person]);
    }
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [adminSession, admin]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [union, admin]);
  }, 120_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  describe("filing deadlines of the pay and proof log", () => {
    const sweep = () => q("select private.casework_sweep_deadline_reminders(200)");
    const planned = (entry) => q("select due_on, processed_at from private.evidence_filing_reminders where entry_id=$1 order by due_on", [entry]);

    async function entryOf(workedDaysAgo = 2) {
      await q(`update public.platform_setting_definitions set release_at=null where key in
        ('features.rights.pay_and_proof_log','features.cases.wage_claim_deadlines')`);
      const entry = randomUUID();
      await q(`insert into public.member_evidence_log_entries(id,user_id,organization_id,chapter_id,entry_kind,title,time_zone,work_date)
        values ($1,$2,$3,$4,'hours','proof entry','America/New_York',private.local_day('America/New_York',now()) - $5::int)`,
      [entry, member, union, north, workedDaysAgo]);
      return entry;
    }
    const dueNow = (entry) => q(`update private.evidence_filing_reminders set reminder_at=now()-interval '1 minute'
      where entry_id=$1 and due_on=(select min(due_on) from private.evidence_filing_reminders where entry_id=$1)`, [entry]);

    it.each([
      ["the entry's chapter", () => north],
      ["another chapter of the union", () => south],
      ["a chapter of another union", () => away],
    ])("works out the filing date and reminds once with %s open", alone(async (_name, chapter) => {
      const entry = await entryOf();
      await open(member, chapter());
      await sweep();
      expect((await planned(entry)).length).toBeGreaterThan(0);
      expect(await notices(member, "deadline.private.reminder")).toBe(0);
      await dueNow(entry);
      await sweep();
      await sweep();
      expect(await notices(member, "deadline.private.reminder")).toBe(1);
      expect((await planned(entry)).filter((row) => row.processed_at)).toHaveLength(1);
    }));

    it.each([
      ["left the union", () => leaveUnion(member, union)],
      ["holds no chapter of the union any more", async () => { await leaveChapter(member, north); await leaveChapter(member, south); }],
    ])("does nothing for a person who %s", alone(async (_name, leave) => {
      const entry = await entryOf();
      await open(member, away);
      const before = await entryOf();
      await open(member, north);
      await sweep();
      await dueNow(before);
      await open(member, away);
      await leave();
      await q("delete from private.evidence_filing_reminders where entry_id=$1", [entry]);
      await sweep();
      expect(await planned(entry)).toEqual([]);
      expect((await planned(before)).every((row) => row.processed_at === null)).toBe(true);
      expect(await notices(member, "deadline.private.reminder")).toBe(0);
    }));

    it("tells nobody about a date that has passed or a reminder older than a day", alone(async () => {
      const passed = await entryOf(4000);
      const stale = await entryOf();
      await sweep();
      await q("update private.evidence_filing_reminders set reminder_at=now()-interval '25 hours', processed_at=null where entry_id=$1", [stale]);
      await q("update private.evidence_filing_reminders set processed_at=null where entry_id=$1", [passed]);
      await open(member, away);
      await sweep();
      expect(await notices(member, "deadline.private.reminder")).toBe(0);
      expect([...await planned(passed), ...await planned(stale)].every((row) => row.processed_at)).toBe(true);
    }));

    it("stays quiet while the organization has the log switched off", alone(async () => {
      const entry = await entryOf();
      await open(member, away);
      await q(`insert into public.organization_setting_values(organization_id,setting_key,value)
        values ($1,'features.rights.pay_and_proof_log','false'::jsonb)`, [union]);
      await sweep();
      expect(await planned(entry)).toEqual([]);
    }));
  });

  describe("events", () => {
    const sweep = () => q("select private.event_notice_sweep()");
    async function eventIn(chapter, { region = false, wholeUnion = false } = {}) {
      const id = `rem-event-${randomUUID().slice(0, 8)}`;
      await q(`insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id,is_public,is_public_across_agencies)
        values ($1,'Proof meeting',now()+interval '20 hours','Hall','Proof','SG-REM047',(select coalesce(max(order_index),0)+1 from public.member_events),$2,$3,$4)`,
      [id, chapter, region, wholeUnion]);
      await q("insert into public.member_event_rsvps(event_id,user_id,status) values ($1,$2,'going')", [id, member]);
      return id;
    }

    it.each([
      ["the event's chapter", () => north],
      ["another chapter of the union", () => south],
      ["a chapter of another union", () => away],
    ])("reminds a person who is going once with %s open", alone(async (_name, chapter) => {
      const event = await eventIn(north);
      await open(member, chapter());
      await sweep();
      await sweep();
      expect(await notices(member, "event.reminder")).toBe(1);
      expect((await q("select reminder_notice_sent_at is not null marked from public.member_events where id=$1", [event]))[0].marked).toBe(true);
    }));

    it("reminds a person of a region's event through the chapter that lies in the region", alone(async () => {
      await eventIn(near, { region: true });
      await open(member, south);
      await sweep();
      expect(await notices(member, "event.reminder")).toBe(1);
    }));

    it("still reminds a person who left the event's chapter when the event is open to their whole union", alone(async () => {
      await eventIn(north, { wholeUnion: true });
      await leaveChapter(member, north);
      await open(member, away);
      await sweep();
      expect(await notices(member, "event.reminder")).toBe(1);
    }));

    it("tells a person who is going that the event was cancelled while another chapter is open", alone(async () => {
      const event = await eventIn(north);
      await open(member, away);
      await q("select set_config('request.jwt.claims',$1,true)",
        [JSON.stringify({ sub: admin, role: "authenticated", session_id: adminSession, aal: "aal2" })]);
      await q("select public.cancel_member_event($1,null)", [event]);
      expect(await notices(member, "event.cancelled")).toBe(1);
    }));

    it("announces no cancelled event, and reminds once after it is restored", alone(async () => {
      const event = await eventIn(north);
      const asAdmin = async (statement) => {
        await q("select set_config('request.jwt.claims',$1,true)",
          [JSON.stringify({ sub: admin, role: "authenticated", session_id: adminSession, aal: "aal2" })]);
        await q(statement, [event]);
        await q("select set_config('request.jwt.claims','',true)");
      };
      await asAdmin("select public.cancel_member_event($1,null)");
      await sweep();
      expect(await notices(member, "event.reminder")).toBe(0);
      await asAdmin("select public.restore_member_event($1)");
      await sweep();
      await sweep();
      expect(await notices(member, "event.reminder")).toBe(1);
    }));

    it("sends the email of the reminder while another chapter is open", alone(async () => {
      await eventIn(north);
      await open(member, south);
      await q("update private.notification_controls set outbound_enabled=true where id");
      await q("update public.member_profiles set quiet_hours_timezone='America/New_York' where id=$1", [member]);
      await sweep();
      await q("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
      const [{ claimed }] = await q("select public.claim_notification_deliveries('email',500) claimed");
      const mine = claimed.filter((row) => row.email === `${member}@example.invalid`);
      expect(mine).toHaveLength(1);
      const [{ answer }] = await q("select public.get_event_notification_email($1,$2,$3,$4) answer",
        [mine[0].deliveryId, mine[0].attempt, mine[0].leaseEpoch, mine[0].email]);
      expect(answer).toMatchObject({ status: "authorized", title: "Proof meeting", change: "reminder" });
      // Once the person leaves the chapter, the same email is refused.
      await leaveChapter(member, north);
      const [{ later }] = await q("select public.get_event_notification_email($1,$2,$3,$4) later",
        [mine[0].deliveryId, mine[0].attempt, mine[0].leaseEpoch, mine[0].email]);
      expect(later).toEqual({ status: "refused" });
    }));

    it.each([
      ["the event's chapter", () => leaveChapter(member, north), () => south],
      ["the event's chapter while it is still the open one", () => leaveChapter(member, north), () => north],
      ["the union", () => leaveUnion(member, union), () => away],
    ])("sends nothing after the person left %s", alone(async (_name, leave, chapter) => {
      await eventIn(north);
      await open(member, chapter());
      await leave();
      await sweep();
      expect(await notices(member, "event.reminder")).toBe(0);
    }));

    it("never carries an event into another union, however widely it is shown", alone(async () => {
      await eventIn(away, { region: true, wholeUnion: true });
      await leaveUnion(member, otherUnion);
      await sweep();
      expect(await notices(member, "event.reminder")).toBe(0);
    }));
  });

  describe("organization automations", () => {
    const claims = () => q("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: admin, role: "authenticated", session_id: adminSession, aal: "aal2" })]);
    const steward = (chapter) => q(
      "insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [staff, chapter]);

    // One blocked task in the north chapter and one automation that acts on it.
    async function automation(actionKind) {
      await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [staff, north]);
      await steward(north);
      await claims();
      const task = randomUUID();
      await q("insert into public.chapter_workstreams(chapter_id,name,created_by) values ($1,'General',$2) on conflict do nothing", [north, admin]);
      await q(`insert into public.chapter_tasks(id,chapter_id,title,created_by,updated_by,workstream,status,priority,blocked)
        values ($1,$2,'Proof task',$3,$3,'General','to_do','medium',true)`, [task, north, admin]);
      await q("select public.set_organization_automation_enabled(true,'ENABLE AUTOMATION')");
      const [{ saved }] = await q("select public.mi1_save_automation_definition_v2($1::jsonb) saved", [JSON.stringify({
        schemaVersion: 2, name: "Proof automation", triggerKind: "blocked_task", thresholdDays: 0, taskPriority: "medium",
        cadence: "daily", conditions: { sourceId: task }, actionKind,
        actionConfig: actionKind === "assign_task" ? { assigneeId: staff } : { recipientId: staff },
      })]);
      const [{ version }] = await q("select version from public.organization_automation_definitions where id=$1", [saved.id]);
      await q("select public.mi1_submit_automation_definition($1,$2)", [saved.id, version]);
      await q("select public.mi1_review_automation_definition($1,$2,'approve')", [saved.id, version]);
      await q("select public.set_organization_automation_definition_status($1,'active',$2)", [saved.id, version]);
      await q("select set_config('request.jwt.claims','',true)");
      return { task, definition: saved.id };
    }
    async function run(definition) {
      await q("update public.organization_automation_definitions set next_run_at=now()-interval '1 minute' where id=$1", [definition]);
      await q("select private.run_due_organization_automations(50)");
      // A run that never reached the step would leave nothing to compare.
      expect((await q("select failure_code from public.organization_automation_runs where definition_id=$1 and failure_code is not null and failure_code<>'effect_write_failed'", [definition]))).toEqual([]);
      return q("select status, reason_code from public.organization_automation_effects where definition_id=$1 order by status", [definition]);
    }
    const noticed = async () => (await q(
      "select count(*)::int n from public.member_notifications where user_id=$1 and title='Automation needs your attention'", [staff]))[0].n;
    const assignee = async (task) => (await q("select assignee_id from public.chapter_tasks where id=$1", [task]))[0].assignee_id;

    const chapters = [
      ["the source's chapter", () => north],
      ["another chapter of the union", () => south],
      ["a chapter of another union", () => away],
    ];

    it.each(chapters)("notifies the recipient once with %s open", alone(async (_name, chapter) => {
      const { definition } = await automation("notify_in_app");
      await open(staff, chapter());
      expect(await run(definition)).toEqual([{ status: "created", reason_code: null }]);
      expect(await run(definition)).toHaveLength(1);
      expect(await noticed()).toBe(1);
    }));

    it.each(chapters)("gives the recipient the task with %s open", alone(async (_name, chapter) => {
      const { task, definition } = await automation("assign_task");
      await open(staff, chapter());
      expect(await run(definition)).toEqual([{ status: "created", reason_code: null }]);
      expect(await assignee(task)).toBe(staff);
      expect(await notices(staff, "task.assigned")).toBe(1);
    }));

    it.each([
      ["the role in the source's chapter", () => q("delete from public.member_role_chapters where user_id=$1 and chapter_id=$2", [staff, north])],
      ["the membership in the source's chapter", () => leaveChapter(staff, north)],
      ["the membership in the union", () => leaveUnion(staff, union)],
    ])("still fails as permission_lost once %s has ended", alone(async (_name, end) => {
      for (const kind of ["notify_in_app", "assign_task"]) {
        await db.query("savepoint one_kind");
        const { task, definition } = await automation(kind);
        // A role in another chapter of the union does not stand in for it.
        await steward(south);
        await open(staff, south);
        await end();
        expect(await run(definition)).toEqual([{ status: "failed", reason_code: "permission_lost" }]);
        expect(await noticed()).toBe(0);
        expect(await assignee(task)).toBeNull();
        await db.query("rollback to savepoint one_kind");
      }
    }));

    it("keeps a person's own assignment inside the chapter they have open", alone(async () => {
      const { task } = await automation("notify_in_app");
      await open(staff, south);
      await claims();
      await expect(q("update public.chapter_tasks set assignee_id=$2 where id=$1", [task, staff])).rejects.toMatchObject({ code: "22023" });
    }));
  });
});
