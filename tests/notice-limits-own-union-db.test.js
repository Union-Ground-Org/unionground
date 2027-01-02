// @vitest-environment node
// BUG-UG-EVENT-NOTICES-AND-AUTOMATIONS-STILL-ASK-THE-OPEN-CHAPTER-20261224 (#16077), line 2
//
// A person belongs to two unions and has one of them open. An email or a push
// counts against the union its notice is about. The cases run the real jobs, as
// pg_cron does, with nobody signed in, and saves of a signed-in sender.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the email and push limits of a notice are those of its own union", () => {
  let db;
  const tag = randomUUID().slice(0, 8);
  const org = { pine: randomUUID(), cedar: randomUUID() };
  const chapter = { pine: `lim-pine-${tag}`, cedar: `lim-cedar-${tag}` };
  const member = randomUUID();
  const pineSteward = randomUUID();
  const cedarSteward = randomUUID();
  const steward = { pine: pineSteward, cedar: cedarSteward };
  const outsider = randomUUID();
  const other = { pine: "cedar", cedar: "pine" };
  const unions = ["pine", "cedar"];

  const q = async (sql, values = []) => (await db.query(sql, values)).rows;
  const open = (person, union) => q("update public.member_profiles set chapter_id=$2 where id=$1", [person, union ? chapter[union] : null]);
  const limit = (union, key, value) => q(`insert into public.organization_setting_values(organization_id,setting_key,value)
    values ($1,$2,$3::jsonb) on conflict (organization_id,setting_key) do update set value=excluded.value`,
  [org[union], `limits.notifications.${key}`, JSON.stringify(value)]);
  // The day of a union is its own from 20261221067071 on, so the neighbours are filled as well.
  const fillDay = async (union) => {
    await limit(union, "organization_daily", 100);
    await q(`insert into private.organization_notification_outbound_counters(organization_id,day,shard,enqueued)
      select $1, (now() at time zone 'UTC')::date + d, 15, 100 from generate_series(-1,1) d
      on conflict (organization_id,day,shard) do update set enqueued=100`, [org[union]]);
  };
  const counted = async (union) => (await q(`select coalesce(sum(enqueued),0)::int n
    from private.organization_notification_outbound_counters where organization_id=$1`, [org[union]]))[0].n;
  const platformCounted = async () => (await q("select coalesce(sum(enqueued),0)::int n from private.notification_outbound_counters"))[0].n;
  const signIn = (person) => q("select set_config('request.jwt.claims',$1,true)", [person ? JSON.stringify({ sub: person, role: "authenticated" }) : ""]);
  const email = async (person, copyKey) => q(`select d.status, d.last_error, d.organization_id
    from public.member_notifications n left join public.member_notification_deliveries d on d.notification_id=n.id and d.channel='email'
    where n.user_id=$1 and n.copy_key=$2 order by d.created_at, d.id`, [person, copyKey]);
  const about = (union, person = member, key = "casework.reminder.due", kind = "cases") =>
    q("select private.notify_member_of_organization($1,$2,$3,'{}'::jsonb,$4)", [org[union], person, key, kind]);
  const plain = async (kind = "cases", person = member) => {
    const [{ id }] = await q("insert into public.member_notifications(user_id,kind,title,body) values ($1,$2,'Proof','Local only') returning id", [person, kind]);
    return (await q("select status,last_error,organization_id from public.member_notification_deliveries where notification_id=$1 and channel='email'", [id]))[0];
  };
  const caseDueTomorrow = async (union, withSteward = null) => {
    await open(member, union);
    const id = randomUUID();
    await q(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,steward_user_id)
      values ($1,$2,$3,'Proof case','other',$4,$5,'Step 1','Article 2','active',$6)`,
    [id, member, `LIM-${id.slice(0, 8)}`, org[union], chapter[union], withSteward]);
    await q("update public.member_cases set deadline=private.local_day(time_zone, now()) + 1 where id=$1", [id]);
    return id;
  };
  const alone = (work) => async (...args) => {
    await db.query("savepoint one_case");
    try {
      await signIn(null);
      await work(...args);
    } finally {
      await db.query("rollback to savepoint one_case");
      await db.query("reset role");
    }
  };
  const bothWays = [["pine", "cedar"], ["cedar", "pine"]];
  const everyWay = unions.flatMap((full) => unions.map((opened) => [full, opened]));

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "notice-limits-own-union-proof" });
    await db.connect();
    await db.query("begin");
    for (const id of [member, pineSteward, cedarSteward, outsider]) {
      await q("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [id, `${id}@example.invalid`]);
    }
    for (const [index, union] of unions.entries()) {
      await q("insert into public.organizations(id,slug,name,status,country,created_by) values ($1,$2,$2,'active','US',$3)", [org[union], `lim-${union}-${tag}`, member]);
      await q("insert into public.chapters(id,slug,name,organization_id,order_index) values ($1,$1,$1,$2,$3)", [chapter[union], org[union], 97300 + index]);
    }
    for (const [person, union] of [[member, "pine"], [member, "cedar"], [pineSteward, "pine"], [cedarSteward, "cedar"]]) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org[union], person]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [person, chapter[union]]);
      await open(person, union);
    }
    await q("update public.member_profiles set notification_prefs='{}', dnd_enabled=false where id=any($1)", [[member, pineSteward, cedarSteward, outsider]]);
    await q("update private.notification_controls set outbound_enabled=true where id");
  }, 120_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  describe("a filing-deadline reminder", () => {
    it.each(everyWay)("goes out for the other union while %s has used up its day and %s is open", alone(async (full, opened) => {
      await fillDay(full);
      await caseDueTomorrow(other[full]);
      await open(member, opened);
      const before = { full: await counted(full), free: await counted(other[full]) };
      await q("select private.case_deadline_notice_sweep()");
      expect(await email(member, "deadline.case.tomorrow")).toEqual([{ status: "pending", last_error: null, organization_id: org[other[full]] }]);
      // #16228: a deadline alert is in no union's day.
      expect(await counted(other[full])).toBe(before.free);
      expect(await counted(full)).toBe(before.full);
    }));

    // 20261221067087: the limit of a whole union never holds a deadline alert back.
    it.each(everyWay)("goes out for its own union %s even when that has used up its day, and counts for none, with %s open", alone(async (full, opened) => {
      await fillDay(full);
      await caseDueTomorrow(full);
      await open(member, opened);
      const before = await counted(full);
      await q("select private.case_deadline_notice_sweep()");
      expect(await email(member, "deadline.case.tomorrow")).toEqual([{ status: "pending", last_error: null, organization_id: org[full] }]);
      expect([await counted(full), await counted(other[full])]).toEqual([before, 0]);
    }));

    // Its own bound is one for the person over all unions (private.deadline_alert_slot), not a union's setting.
    it.each(unions)("is held back by no union's hourly or daily setting, with %s open", alone(async (opened) => {
      for (const union of unions) {
        await limit(union, "member_hourly", 1);
        await limit(union, "member_daily", 1);
      }
      await open(member, opened);
      for (const union of [...unions, ...unions]) await about(union, member, "deadline.private.reminder", "deadlines");
      const rows = await email(member, "deadline.private.reminder");
      expect(rows.every((row) => row.status === "pending")).toBe(true);
      expect(rows.map((row) => row.organization_id).sort()).toEqual([org.pine, org.pine, org.cedar, org.cedar].sort());
      // And it uses up nobody's hour.
      expect(await plain()).toEqual({ status: "pending", last_error: null, organization_id: org[opened] });
    }));
  });

  it.each(everyWay)("another notice stays without email when its own union %s has used up its day and %s is open, but arrives in the app", alone(async (full, opened) => {
    await fillDay(full);
    await open(member, opened);
    await about(full);
    await about(other[full]);
    expect((await email(member, "casework.reminder.due")).map((row) => [row.organization_id, row.last_error ?? row.status]).sort()).toEqual([
      [org[full], "rate limited: org day"], [org[other[full]], "pending"]].sort());
    expect(await counted(other[full])).toBe(1);
  }));

  describe("what one union sent a person does not use up the other's limits", () => {
    it.each(bothWays)("per hour and per day: %s full, %s free", alone(async (full, free) => {
      for (const key of ["member_hourly", "member_daily"]) {
        for (const union of unions) await limit(union, "member_hourly", key === "member_hourly" ? 1 : 60);
        for (const union of unions) await limit(union, "member_daily", key === "member_daily" ? 1 : 200);
        await q("delete from public.member_notification_deliveries where user_id=$1", [member]);
        await q("delete from public.member_notifications where user_id=$1", [member]);
        await open(member, full);
        await about(full);
        await about(full);
        await about(free);
        expect((await email(member, "casework.reminder.due")).map((row) => [row.status, row.last_error, row.organization_id]).sort()).toEqual([
          ["pending", null, org[full]], ["pending", null, org[free]],
          ["skipped", key === "member_hourly" ? "rate limited: recipient hour" : "rate limited: recipient day", org[full]],
        ].sort());
      }
    }));

    it.each(bothWays)("per week: %s full, %s free", alone(async (full, free) => {
      for (const union of unions) await limit(union, "member_weekly_nudges", 1);
      await open(member, full);
      for (const union of [full, full, free]) await about(union, member, "institutional.minutes.pre_event", "events");
      expect((await email(member, "institutional.minutes.pre_event")).map((row) => [row.organization_id, row.last_error ?? row.status]).sort()).toEqual([
        [org[full], "pending"], [org[full], "rate limited: weekly nudge cap"], [org[free], "pending"],
      ].sort());
    }));

    it.each(unions)("uses the size of the limit of the notice's union, with %s open", alone(async (opened) => {
      await limit(opened, "member_hourly", 1);
      await limit(other[opened], "member_hourly", 3);
      await open(member, opened);
      for (let turn = 0; turn < 4; turn += 1) await about(other[opened]);
      expect((await email(member, "casework.reminder.due")).filter((row) => row.status === "pending")).toHaveLength(3);
    }));

    it("counts a delivery from before this change for every union", alone(async () => {
      for (const union of unions) await limit(union, "member_hourly", 1);
      await open(member, "pine");
      await about("pine");
      await q("update public.member_notification_deliveries set organization_id=null where user_id=$1", [member]);
      await about("cedar");
      expect((await email(member, "casework.reminder.due")).filter((row) => row.last_error === "rate limited: recipient hour")).toHaveLength(1);
    }));
  });

  describe("which union a notice is about", () => {
    it.each(unions)("a notice without a union counts for the one its reader has open: %s", alone(async (opened) => {
      await open(member, opened);
      expect(await plain()).toEqual({ status: "pending", last_error: null, organization_id: org[opened] });
      expect([await counted(opened), await counted(other[opened])]).toEqual([1, 0]);
      await fillDay(opened);
      expect((await plain()).last_error).toBe("rate limited: org day");
    }));

    it("a notice without a union for a person without one counts for the platform", alone(async () => {
      const before = await platformCounted();
      expect(await plain("cases", outsider)).toEqual({ status: "pending", last_error: null, organization_id: null });
      expect(await platformCounted()).toBe(before + 1);
      expect([await counted("pine"), await counted("cedar")]).toEqual([0, 0]);
    }));

    it.each(bothWays)("a save in %s counts there while its reader has %s open", alone(async (sending, opened) => {
      await open(member, opened);
      await fillDay(opened);
      await signIn(steward[sending]);
      await q("select private.notify_member($1,'case.note.mention','{\"name\":\"A colleague\"}'::jsonb,'cases')", [member]);
      expect(await email(member, "case.note.mention")).toEqual([{ status: "pending", last_error: null, organization_id: org[sending] }]);
      // Written straight into the table, as the form functions do.
      expect(await plain("forms")).toEqual({ status: "pending", last_error: null, organization_id: org[sending] });
    }));

    it("a save of a sender whose union the reader does not belong to counts where the reader is", alone(async () => {
      await signIn(cedarSteward);
      expect((await plain("forms", pineSteward)).organization_id).toBe(org.pine);
    }));

    it("the union written on the notice comes first, and no name is left for the next notice", alone(async () => {
      await open(member, "pine");
      await about("cedar");
      expect((await plain()).organization_id).toBe(org.pine);
      const [{ id }] = await q("insert into public.member_notifications(user_id,kind,title,body,organization_id) values ($1,'forms','Proof','Local only',$2) returning id", [member, org.cedar]);
      expect(await q("select organization_id from public.member_notification_deliveries where notification_id=$1 and channel='email'", [id])).toEqual([{ organization_id: org.cedar }]);
    }));
  });

  describe("the scheduled jobs", () => {
    it.each(bothWays)("a Steward's deadline reminder names the case's union %s", alone(async (union, opened) => {
      // The case's Steward belongs to both unions and may read the case in this one.
      await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org[opened], steward[union]]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [steward[union], chapter[opened]]);
      await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$2)", [org[union], steward[union]]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), steward[union]]);
      await caseDueTomorrow(union, steward[union]);
      await open(steward[union], opened);
      await fillDay(opened);
      await q("select private.staff_deadline_notice_sweep()");
      const rows = await email(steward[union], "deadline.staff.tomorrow");
      expect(rows).toEqual([{ status: "pending", last_error: null, organization_id: org[union] }]);
    }));

    it.each(bothWays)("the deadline reminders of %s hand over their union, with %s open", alone(async (union, opened) => {
      await q("update public.platform_setting_definitions set release_at=null where key in ('features.rights.pay_and_proof_log','features.cases.wage_claim_deadlines')");
      await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$2)", [org[union], steward[union]]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), steward[union]]);
      const matter = await caseDueTomorrow(union);
      await q(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,reminder_at,created_by)
        values ($1,$2,$3,'response','Proof response',now()+interval '3 days','active',now()-interval '1 minute',$4)`, [matter, org[union], chapter[union], steward[union]]);
      await q("update public.member_cases set steward_user_id=$2 where id=$1", [matter, steward[union]]);
      const entry = randomUUID();
      await q(`insert into public.member_evidence_log_entries(id,user_id,organization_id,chapter_id,entry_kind,title,time_zone,work_date)
        values ($1,$2,$3,$4,'hours','Proof entry','America/Denver',private.local_day('America/Denver',now()) - 2)`, [entry, member, org[union], chapter[union]]);
      await open(member, opened);
      await q("select private.casework_sweep_deadline_reminders(200)");
      await q(`update private.evidence_filing_reminders set reminder_at=now()-interval '1 minute'
        where entry_id=$1 and due_on=(select min(due_on) from private.evidence_filing_reminders where entry_id=$1)`, [entry]);
      await q("delete from public.member_notifications where user_id=any($1)", [[member, steward[union]]]);
      await q("update public.casework_deadlines set reminder_disposition=null, reminder_sent_at=null where case_id=$1", [matter]);
      await q("create temporary table handed_over(copy_key text, union_id uuid) on commit drop");
      await q("grant insert on handed_over to public");
      await q(`create function pg_temp.keep_handed_over() returns trigger language plpgsql security definer as $f$ begin
        insert into pg_temp.handed_over values (new.copy_key, nullif(current_setting('private.notice_organization',true),'')::uuid); return new; end; $f$`);
      await q("create trigger zz_keep_handed_over after insert on public.member_notifications for each row execute function pg_temp.keep_handed_over()");
      await q("select private.casework_sweep_deadline_reminders(200)");
      expect(await q("select * from handed_over order by copy_key")).toEqual([
        { copy_key: "casework.deadline.reminder", union_id: org[union] },
        { copy_key: "deadline.private.reminder", union_id: org[union] }]);
      expect(await email(member, "deadline.private.reminder")).toEqual([{ status: "pending", last_error: null, organization_id: org[union] }]);
    }));

    it.each(bothWays)("both reminders of an appointment count for its union %s", alone(async (union, opened) => {
      await open(member, opened);
      await fillDay(opened);
      const booked = randomUUID();
      await q(`insert into public.member_appointments(id,user_id,steward_id,chapter_id,appointment_type,duration_minutes,starts_at,ends_at,routed_via)
        values ($1,$2,$3,$4,'office_hours',20,now()+interval '30 minutes',now()+interval '50 minutes','steward')`, [booked, member, steward[union], chapter[union]]);
      await q("select private.appointment_reminder_sweep()");
      for (const [person, key] of [[member, "appointment.reminder.day"], [member, "appointment.reminder.hour"], [steward[union], "appointment.reminder.hour.steward"]]) {
        expect(await email(person, key), key).toEqual([{ status: "pending", last_error: null, organization_id: org[union] }]);
      }
    }));

    it.each(bothWays)("a vote and an event count for their union %s", alone(async (union, opened) => {
      await open(member, opened);
      await fillDay(opened);
      const ballot = `lim-vote-${randomUUID().slice(0, 8)}`;
      await q(`insert into public.member_ballots(id,title,closes_at,active,order_index,chapter_id,campaign_state,created_by,published_at)
        values ($1,$1,now()+interval '3 days',true,97300,$2,'open',$3,now())`, [ballot, chapter[union], steward[union]]);
      await q("select private.notify_member($1,'vote.opened',jsonb_build_object('notice_ballot_id',$2::text),'votes')", [member, ballot]);
      expect((await email(member, "vote.opened")).map((row) => row.organization_id)).toEqual([org[union]]);

      const event = `lim-event-${randomUUID().slice(0, 8)}`;
      await q(`insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id)
        values ($1,'General meeting',now()+interval '2 days','Hall','Monthly meeting',$2,97300,$3)`, [event, `SG-${randomUUID().slice(0, 6).toUpperCase()}`, chapter[union]]);
      // The event is told while its own chapter is open; the other union's day stays full.
      await open(member, union);
      await q("select private.notify_member_event($1,$2,'reminder')", [member, event]);
      expect((await email(member, "event.reminder")).map((row) => [row.status, row.organization_id])).toEqual([["pending", org[union]]]);
      expect((await plain()).organization_id).toBe(org[union]);
    }));

    // #16097 sends these in portions; the job has nobody signed in and another chapter may be open.
    it.each(bothWays)("an event reminder, poll results and minutes before a meeting count for their union %s", alone(async (union, opened) => {
      await open(member, opened);
      await fillDay(opened);
      const event = `lim-three-${randomUUID().slice(0, 8)}`;
      const [poll, option, record] = [randomUUID(), randomUUID(), randomUUID()];
      await q("set local session_replication_role = replica");
      await q(`insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id)
        values ($1,'General meeting',now()+interval '20 hours','Hall','Monthly meeting',$2,97302,$3)`, [event, `SG-${randomUUID().slice(0, 6).toUpperCase()}`, chapter[union]]);
      await q("insert into public.member_event_rsvps(event_id,user_id,status) values ($1,$2,'going')", [event, member]);
      await q(`insert into public.organization_live_polls(id,organization_id,chapter_id,title,state,eligibility,results_visibility,created_by,opens_at,closed_at)
        values ($1,$2,$3,'Proof','closed','chapter','after_close',$4,now()-interval '1 hour',now())`, [poll, org[union], chapter[union], steward[union]]);
      await q("insert into public.organization_live_poll_options(id,organization_id,poll_id,label,sort_index) values ($1,$2,$3,'Yes',0)", [option, org[union], poll]);
      await q("insert into public.organization_live_poll_votes(organization_id,poll_id,option_id,voter_user_id) values ($1,$2,$3,$4)", [org[union], poll, option, member]);
      await q(`insert into public.chapter_records(id,chapter_id,record_type,title,body,occurred_at,created_by,lifecycle_status,visibility,version,published_at)
        values ($1,$2,'minutes','Minutes','Body',now(),$3,'published','chapter',1,now())`, [record, chapter[union], steward[union]]);
      await q("insert into private.meeting_minutes_event_notices(record_id,organization_id,chapter_id,event_id,audience,hours_before,status) values ($1,$2,$3,$4,'all_members',48,'scheduled')", [record, org[union], chapter[union], event]);
      await q("set local session_replication_role = origin");
      const before = [await counted(union), await counted(opened)];
      await q("select private.event_notice_sweep()");
      await q("select private.dispatch_minutes_pre_event_notices(50)");
      for (const key of ["event.reminder", "poll.results", "institutional.minutes.pre_event"]) {
        expect(await email(member, key), key).toEqual([{ status: "pending", last_error: null, organization_id: org[union] }]);
      }
      // Three for the member, and the minutes for the chapter's Steward.
      expect([await counted(union), await counted(opened)]).toEqual([before[0] + 4, before[1]]);
    }));

    it.each(bothWays)("a large event notice of %s counts once, there, and not for %s", alone(async (union, elsewhere) => {
      for (const one of unions) await limit(one, "member_hourly", 1);
      // The other union has used up its day and this person's hour.
      await about(elsewhere);
      await fillDay(elsewhere);
      const full = await counted(elsewhere);
      const event = `lim-crowd-${randomUUID().slice(0, 8)}`;
      await q(`insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id)
        values ($1,'General meeting',now()+interval '2 days','Hall','Monthly meeting',$2,97301,$3)`, [event, `SG-${randomUUID().slice(0, 6).toUpperCase()}`, chapter[union]]);
      await open(member, union);
      const tell = (change) => q("select private.notify_event_audience($1,$2,$3::uuid[])", [event, change, [member]]);
      await tell("created");
      expect(await email(member, "event.created")).toEqual([{ status: "pending", last_error: null, organization_id: org[union] }]);
      expect([await counted(union), await counted(elsewhere)]).toEqual([1, full]);
      await tell("rescheduled");
      expect(await email(member, "event.rescheduled")).toEqual([{ status: "skipped", last_error: "rate limited: recipient hour", organization_id: org[union] }]);
    }));

    it.each(bothWays)("a failed scheduled send in %s counts there with %s open", alone(async (union, opened) => {
      await open(member, union);
      const [{ id }] = await q(`insert into public.member_conversations(user_id,title,organization_id)
        values ($1,'Proof conversation',$2) returning id`, [member, org[union]]);
      await q(`insert into public.member_scheduled_messages(actor_id,conversation_id,recipient_id,sender_kind,body,scheduled_for)
        values ($1,$2,$1,'member','Proof message',now()+interval '1 day')`, [member, id]);
      await q("update public.member_scheduled_messages set scheduled_for=now()-interval '1 minute' where conversation_id=$1", [id]);
      await q("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values ($1,$2,'fixture','fixture')",
        [member, `https://fcm.googleapis.com/proof/${tag}`]);
      await open(member, opened);
      await fillDay(opened);
      const full = await counted(opened);
      const before = await counted(union);
      await q("select private.dispatch_due_member_messaging(100)");
      expect(await q("select status from public.member_scheduled_messages where conversation_id=$1", [id])).toEqual([{ status: "failed" }]);
      expect(await q(`select d.channel,d.status,d.organization_id from public.member_notifications n
        left join public.member_notification_deliveries d on d.notification_id=n.id
        where n.user_id=$1 and n.title='Scheduled message not sent' order by d.channel`, [member]))
        .toEqual(["email", "push"].map((channel) => ({ channel, status: "pending", organization_id: org[union] })));
      expect([await counted(union), await counted(opened)]).toEqual([before + 1, full]);
      expect((await plain()).organization_id).toBe(org[opened]);
    }));

    // Each of these knows the union and runs without a signed-in person, so it
    // names the union. A job that goes back to the plain function is caught here.
    it("all name the union of what they announce", async () => {
      const jobs = ["case_deadline_notice_sweep", "staff_deadline_notice_sweep", "casework_fire_due_reminders", "casework_flag_escalations",
        "casework_sweep_deadline_reminders", "casework_sweep_ulp_deadlines", "casework_detect_retaliation_timing", "appointment_reminder_sweep",
        "dispatch_due_here_reminders", "tell_notice", "engagement_follow_up_sweep", "notify_chapter_task_watchers"];
      const rows = await q(`select p.proname from pg_proc p where p.pronamespace='private'::regnamespace and p.proname=any($1)
        and p.prosrc ~ 'private\\.notify_member_of_organization(_deadline)?\\(' and p.prosrc !~ 'private\\.notify_member(_of_deadline)?\\(' order by 1`, [jobs]);
      expect(rows.map((row) => row.proname)).toEqual([...jobs].sort());
    });

    it("every function that makes an email or push writes down whose limits it used", async () => {
      const rows = await q(`select p.oid::regprocedure::text as name, text[1] as columns
        from pg_proc p, regexp_matches(p.prosrc, 'insert into public\\.member_notification_deliveries[^(]*\\(([^)]*)\\)', 'g') text
        where p.pronamespace in ('private'::regnamespace,'public'::regnamespace)`);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      expect(rows.filter((row) => !row.columns.includes("organization_id"))).toEqual([]);
    });
  });

  it.each(bothWays)("quiet hours hold back a notice of %s as before, with %s open", alone(async (union, opened) => {
    const claim = async () => {
      await q("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
      const [{ claimed }] = await q("select public.claim_notification_deliveries('email',500) as claimed");
      await signIn(null);
      return claimed.length;
    };
    await q("delete from public.member_notification_deliveries");
    await open(member, opened);
    await about(union, member, "institutional.minutes.pre_event", "events");
    await q("update public.member_profiles set dnd_enabled=true where id=$1", [member]);
    expect(await claim()).toBe(0);
    await q("update public.member_profiles set dnd_enabled=false where id=$1", [member]);
    expect(await claim()).toBe(1);
  }));

  it("the emergency stop and a switched-off topic still make nothing, and the notice arrives", alone(async () => {
    await open(member, "pine");
    await q("update public.member_profiles set notification_prefs='{\"cases\":false}' where id=$1", [member]);
    await about("cedar");
    await q("update public.member_profiles set notification_prefs='{}' where id=$1", [member]);
    await q("update private.notification_controls set outbound_enabled=false where id");
    await about("cedar");
    expect(await email(member, "casework.reminder.due")).toEqual([
      { status: null, last_error: null, organization_id: null }, { status: null, last_error: null, organization_id: null }]);
    expect(await counted("cedar")).toBe(0);
  }));

  // The condition for this file: a lookup that fails never costs the person their save.
  it("a task somebody assigns is saved, and told in the app, although the lookup of the notice's union fails", alone(async () => {
    await open(member, "pine");
    await q(`create or replace function private.notice_organization(notice public.member_notifications)
      returns uuid language plpgsql stable security definer set search_path = '' as $f$ begin raise exception 'forced for the proof'; end; $f$`);
    const warnings = [];
    const listen = (notice) => warnings.push(notice.message);
    db.on("notice", listen);
    await signIn(pineSteward);
    const task = randomUUID();
    await q("insert into public.chapter_workstreams(chapter_id,name,created_by) values ($1,'General',$2) on conflict do nothing", [chapter.pine, pineSteward]);
    await q(`insert into public.chapter_tasks(id,chapter_id,title,description,status,priority,workstream,assignee_id,progress,blocked,milestone,order_index,task_type)
      values ($1,$2,'Proof task','','to_do','medium','General',$3,0,false,false,0,'general')`, [task, chapter.pine, member]);
    db.off("notice", listen);
    expect(await q("select assignee_id from public.chapter_tasks where id=$1", [task])).toEqual([{ assignee_id: member }]);
    expect(await email(member, "task.assigned")).toEqual([{ status: null, last_error: null, organization_id: null }]);
    // The fault was really met, and is there for the operators to read.
    expect(warnings.filter((message) => message.includes("forced for the proof"))).toHaveLength(1);
  }));
});
