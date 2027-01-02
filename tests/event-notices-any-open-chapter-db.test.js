// @vitest-environment node
// BUG-UNIONGROUND-EVENT-NOTICES-AND-AUTOMATIONS-STILL-ASK-THE-OPEN-CHAPTER-20261224 (#16077)
//
// Beside the scheduled reminders of #16047, these asked which chapter a person
// has open: the notices of a changed time and of an undone cancellation, the
// recipient of an automation, and the appointments that a scheduled automation
// finds. Each case has a person of two chapters.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("event notices and automations whichever chapter a person has open", () => {
  let db;
  const tag = randomUUID().slice(0, 8);
  const union = randomUUID();
  const otherUnion = randomUUID();
  // north and south are chapters of one union, away is a chapter of another;
  // near shares a region with north, south does not.
  const north = `any-north-${tag}`;
  const south = `any-south-${tag}`;
  const near = `any-near-${tag}`;
  const away = `any-away-${tag}`;
  const people = Object.fromEntries(["admin", "member", "staff", "stranger"].map((name) => [name, { id: randomUUID(), session: randomUUID() }]));
  const { admin, member, staff, stranger } = people;

  const q = async (sql, values = []) => (await db.query(sql, values)).rows;
  const open = (person, chapter) => q("update public.member_profiles set chapter_id=$2 where id=$1", [person.id, chapter]);
  const leave = (person, chapter) => q(
    "update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [person.id, chapter]);
  const nobody = () => q("select set_config('request.jwt.claims','',true)");
  const as = async (person, sql, values = []) => {
    await q("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: person.id, role: "authenticated", session_id: person.session, aal: "aal2" })]);
    await db.query("set local role authenticated");
    const rows = await q(sql, values);
    await db.query("reset role");
    await nobody();
    return rows[0]?.v;
  };
  const refusal = async (work) => {
    await db.query("savepoint refused");
    const code = await work().then(() => null, (error) => error.code);
    await db.query("rollback to savepoint refused");
    await db.query("reset role");
    return code;
  };
  const notices = async (person, change) => (await q(
    "select count(*)::int n from public.member_notifications where user_id=$1 and copy_key=$2", [person.id, `event.${change}`]))[0].n;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "event-notices-any-open-chapter-proof" });
    await db.connect();
    await db.query("begin");
    for (const { id } of Object.values(people)) {
      await q("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [id, `${id}@example.invalid`]);
    }
    for (const [id, name] of [[union, "north"], [otherUnion, "away"]]) {
      await q("insert into public.organizations(id,slug,name,status,country,created_by) values ($1,$2,$2,'active','US',$3)", [id, `any-${name}-org-${tag}`, admin.id]);
    }
    for (const [index, [chapter, organization, region]] of [[north, union, "East"], [south, union, "West"], [near, union, "East"], [away, otherUnion, "East"]].entries()) {
      await q("insert into public.chapters(id,slug,name,organization_id,region,order_index) values ($1,$1,$1,$2,$3,$4)", [chapter, organization, region, 98300 + index]);
    }
    for (const [person, organization, chapters] of [
      [member, union, [north, south]], [member, otherUnion, [away]], [staff, union, [north, south]],
      [admin, union, [north, south]], [stranger, otherUnion, [away]],
    ]) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [organization, person.id]);
      for (const chapter of chapters) {
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [person.id, chapter]);
      }
    }
    for (const person of Object.values(people)) {
      await open(person, person === stranger ? away : north);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), person.id]);
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [person.session, person.id]);
    }
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [union, admin.id]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [staff.id, north]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [staff.id, north]);
  }, 120_000);
  beforeEach(() => db.query("savepoint one_case"));
  afterEach(async () => { await db.query("rollback to savepoint one_case"); await db.query("reset role"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  const chapters = [
    ["the event's chapter", north],
    ["another chapter of the union", south],
    ["a chapter of another union", away],
  ];
  const id = () => `any-event-${randomUUID().slice(0, 8)}`;
  // Both generations of the two writers: released apps still use the first.
  const writers = [
    ["the first writer", "public.create_member_event", "public.update_member_event"],
    ["the current writer", "public.create_member_event_model", "public.update_member_event_model"],
  ];
  const create = async (writer, { region = false } = {}) => {
    const event = id();
    await as(admin, `select ${writer}(p_id=>$1,p_title=>'Proof meeting',p_starts_at=>now()+interval '3 days',p_location=>'Hall',p_summary=>'Proof',
      p_check_in_code=>null,p_is_public=>$2,p_is_public_across_agencies=>false) v`, [event, region]);
    return event;
  };
  const going = (event, person = member) => q("insert into public.member_event_rsvps(event_id,user_id,status) values ($1,$2,'going')", [event, person.id]);
  const move = (writer, event) => as(admin, `select ${writer}(p_id=>$1,p_starts_at=>now()+interval '4 days') v`, [event]);

  describe.each(writers)("%s of events", (_writer, creates, updates) => {
    it.each(chapters)("tells a person who is going about a changed time with %s open", async (_name, chapter) => {
      const event = await create(creates);
      await going(event);
      await open(member, chapter);
      await move(updates, event);
      expect(await notices(member, "rescheduled")).toBe(1);
    });

    it("follows a region's event through any chapter in the region, and never into another union", async () => {
      const event = await create(creates, { region: true });
      await leave(member, north);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [member.id, near]);
      await open(member, south);
      await going(event);
      await going(event, stranger);
      await move(updates, event);
      expect(await notices(member, "rescheduled")).toBe(1);
      expect(await notices(stranger, "rescheduled")).toBe(0);
    });

    it("does not tell a person who is going but left the chapter", async () => {
      const event = await create(creates);
      await going(event);
      await leave(member, north);
      await move(updates, event);
      expect(await notices(member, "rescheduled")).toBe(0);
    });
  });

  describe("a learning period", () => {
    it.each(chapters)("tells everybody who was told of a cancellation that it was undone, with %s open", async (_name, chapter) => {
      const event = await create("public.create_member_event_model");
      await going(event);
      await open(member, chapter);
      await releaseLearningPeriodHold(db);
      await as(admin, "select public.start_organization_learning_period() v");
      await as(admin, "select public.cancel_member_event($1,null) v", [event]);
      expect(await notices(member, "cancelled")).toBe(1);
      const [entry] = await q("select id, version from private.learning_action_journal where target_id=$1 and action_kind='event_cancel'", [event]);
      expect(await as(admin, "select public.undo_my_learning_action($1,$2) v", [entry.id, entry.version])).toMatchObject({ status: "undone" });
      expect((await q("select cancelled_at from public.member_events where id=$1", [event]))[0].cancelled_at).toBeNull();
      expect(await notices(member, "restored")).toBe(1);
      expect(await notices(admin, "restored")).toBe(0);
    });

    it("tells a person who left the chapter meanwhile nothing", async () => {
      const event = await create("public.create_member_event_model");
      await going(event);
      await releaseLearningPeriodHold(db);
      await as(admin, "select public.start_organization_learning_period() v");
      await as(admin, "select public.cancel_member_event($1,null) v", [event]);
      await leave(member, north);
      const [entry] = await q("select id, version from private.learning_action_journal where target_id=$1 and action_kind='event_cancel'", [event]);
      await as(admin, "select public.undo_my_learning_action($1,$2) v", [entry.id, entry.version]);
      expect(await notices(member, "restored")).toBe(0);
    });
  });

  describe("automations", () => {
    const save = (spec) => as(admin, "select public.mi1_save_automation_definition_v2($1::jsonb) v", [JSON.stringify({
      schemaVersion: 2, name: `Proof ${randomUUID().slice(0, 8)}`, thresholdDays: 0, taskPriority: "medium", cadence: "daily", conditions: {}, ...spec,
    })]);
    const notify = (person, conditions = {}) => save({ triggerKind: "blocked_task", actionKind: "notify_in_app", actionConfig: { recipientId: person.id }, conditions });

    it.each([["the chapter", north], ["another chapter", south]])("saves a recipient who has %s open", async (_name, chapter) => {
      await open(staff, chapter);
      expect(await notify(staff, { chapterId: north })).toMatchObject({ id: expect.any(String) });
      expect(await notify(staff)).toMatchObject({ id: expect.any(String) });
    });

    it("saves nobody without a role in the chapter, or who left it", async () => {
      expect(await refusal(() => notify(staff, { chapterId: south }))).toBe("42501");
      expect(await refusal(() => notify(member))).toBe("42501");
      await leave(staff, north);
      expect(await refusal(() => notify(staff))).toBe("42501");
    });

    const appointmentIn = async (chapter) => (await q(
      `insert into public.member_appointments(user_id,steward_id,chapter_id,appointment_type,duration_minutes,starts_at,ends_at,status,routed_via)
       values ($1,$2,$3,'office_hours',30,now()+interval '1 day',now()+interval '1 day'+interval '30 minutes','confirmed','steward') returning id`,
      [member.id, staff.id, chapter]))[0].id;
    async function appointmentAutomation() {
      await as(admin, "select public.set_organization_automation_enabled(true,'ENABLE AUTOMATION') v");
      const saved = await save({ triggerKind: "appointment_upcoming", thresholdDays: 2, actionKind: "create_standard_task", actionConfig: {} });
      await as(admin, "select public.mi1_submit_automation_definition($1,$2) v", [saved.id, saved.version]);
      await as(admin, "select public.mi1_review_automation_definition($1,$2,'approve',null) v", [saved.id, saved.version]);
      await as(admin, "select public.set_organization_automation_definition_status($1,'active',$2) v", [saved.id, saved.version]);
      return saved.id;
    }
    async function run(definition) {
      await q("update public.organization_automation_definitions set next_run_at=now()-interval '1 minute' where id=$1", [definition]);
      await q("select private.run_due_organization_automations(50)");
      return q("select mode, candidates_count, status, failure_code from public.organization_automation_runs where definition_id=$1", [definition]);
    }

    it.each([["the appointment's chapter", north], ["another chapter", south]])("finds an appointment on schedule while its approver has %s open", async (_name, chapter) => {
      await appointmentIn(north);
      const definition = await appointmentAutomation();
      await open(admin, chapter);
      expect(await run(definition)).toEqual([expect.objectContaining({ mode: "scheduled", candidates_count: 1, failure_code: null })]);
    });

    it("finds none once the approver has left the appointment's chapter", async () => {
      await appointmentIn(north);
      const definition = await appointmentAutomation();
      await open(admin, south);
      await leave(admin, north);
      expect((await run(definition))[0]).toMatchObject({ candidates_count: 0 });
    });

    it("shows a signed-in person no more appointments than before", async () => {
      const appointment = await appointmentIn(north);
      const visible = async (claims) => {
        await q("select set_config('request.jwt.claims',$1,true)", [claims]);
        const [{ v }] = await q("select private.automation_v3_source_visible($1,$2,'appointment',$3) v", [admin.id, union, appointment]);
        await nobody();
        return v;
      };
      const signedIn = JSON.stringify({ sub: admin.id, role: "authenticated", session_id: admin.session, aal: "aal2" });
      expect(await visible(signedIn)).toBe(true);
      await open(admin, south);
      expect(await visible(signedIn)).toBe(false);
      expect(await visible("")).toBe(true);
    });
  });
});
