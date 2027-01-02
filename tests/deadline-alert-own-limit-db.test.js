// @vitest-environment node
// BUG-UNIONGROUND-DEADLINE-ALERT-DROPPED-WHEN-OTHER-NOTICES-USED-THE-HOUR-20261224 (#16132, first a line of #15900)
//
// A person gets at most 12 emails and pushes an hour and 50 a day over all
// kinds. A deadline alert that comes after them is marked skipped and never
// sent. A deadline alert counts only against other deadline alerts, and one
// that has no place now goes out later, until its deadline, instead of never.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a deadline alert and the limits on outgoing notices", () => {
  let db;
  const union = randomUUID();
  const chapter = `deadline-limit-${union.slice(0, 8)}`;
  const member = randomUUID();
  const q = async (sql, values = []) => (await db.query(sql, values)).rows;
  // The way every producer makes a notice; the trigger under test makes its deliveries.
  const tell = async (kind, times = 1) => {
    const ids = [];
    for (let index = 0; index < times; index += 1) {
      ids.push((await q("insert into public.member_notifications(user_id,title,body,kind) values ($1,'Proof','Proof',$2) returning id", [member, kind]))[0].id);
    }
    return ids.at(-1);
  };
  // The same, for an alert that knows its deadline.
  const alert = async (until, times = 1) => {
    for (let index = 0; index < times; index += 1) {
      await q("select private.notify_member_of_deadline($1,'deadline.case.tomorrow','{}'::jsonb,now()+$2::interval)", [member, until]);
    }
  };
  // Alerts that are already written, each with one email at that time: many at once.
  const placed = async (times, after) => {
    await q("update private.notification_controls set outbound_enabled=false where id");
    await q(`with notice as (
        insert into public.member_notifications(user_id,title,body,kind) select $1,'Proof','Proof','deadlines' from generate_series(1,$2::int) returning id)
      insert into public.member_notification_deliveries(notification_id,user_id,channel,created_at,next_attempt_at)
      select id,$1,'email',now()+$3::interval,now()+$3::interval from notice`, [member, times, after]);
    await q("update private.notification_controls set outbound_enabled=true where id");
  };
  // A full day of alerts from that hour on: 60, 60, 60 and 20.
  const fullDay = async (from) => { for (const [hour, times] of [[0, 60], [1, 60], [2, 60], [3, 20]]) await placed(times, `${from + hour} hours`); };
  // Minutes from now at which each email of a deadline alert goes out.
  const planned = async () => (await q(`select d.status, d.last_error, round(extract(epoch from d.next_attempt_at-now())/60)::int as minutes, count(*)::int as n
    from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id
    where d.user_id=$1 and n.kind='deadlines' and d.channel='email' group by 1,2,3 order by 1,3`, [member]));
  const claim = async () => {
    await q("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
    const [{ claimed }] = await q("select public.claim_notification_deliveries('email',500) claimed");
    await q("select set_config('request.jwt.claims','',true)");
    return claimed.filter((row) => row.email === `${member}@example.invalid`).length;
  };
  const email = async (notice) => (await q(
    "select status, last_error, next_attempt_at > now() as later from public.member_notification_deliveries where notification_id=$1 and channel='email'", [notice]))[0];
  const older = (interval) => q("update public.member_notification_deliveries set created_at=created_at-$2::interval, next_attempt_at=next_attempt_at-$2::interval where user_id=$1", [member, interval]);
  // The organization has sent all it may on its own day (#9446).
  const organizationDayUsed = () => q(`insert into private.organization_notification_outbound_counters(organization_id,day,shard,enqueued)
    values ($1,private.local_day(private.record_time_zone($1,null,null)),0,private.organization_limit($1,'limits.notifications.organization_daily'))
    on conflict (organization_id,day,shard) do update set enqueued=excluded.enqueued`, [union]);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "deadline-alert-own-limit-proof" });
    await db.connect();
    await q("begin");
    await q("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [member, `${member}@example.invalid`]);
    await q("insert into public.organizations(id,slug,name,status,country,created_by) values ($1,$2,$2,'active','US',$3)", [union, chapter, member]);
    await q("insert into public.chapters(id,slug,name,organization_id,order_index) values ($1,$1,$1,$2,98410)", [chapter, union]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [union, member]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [member, chapter]);
    await q("update public.member_profiles set chapter_id=$2 where id=$1", [member, chapter]);
    await q("update private.notification_controls set outbound_enabled=true where id");
  }, 60_000);
  beforeEach(() => db.query("savepoint one_case"));
  afterEach(() => db.query("rollback to savepoint one_case"));
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it("goes out when nothing else used the hour (control)", async () => {
    expect(await email(await tell("deadlines"))).toMatchObject({ status: "pending", last_error: null, later: false });
  });

  it("goes out after other notices used up the hour, which still holds back the next other notice", async () => {
    await tell("cases", 12);
    expect(await email(await tell("cases"))).toMatchObject({ status: "skipped", last_error: "rate limited: recipient hour" });
    expect(await email(await tell("deadlines"))).toMatchObject({ status: "pending", later: false });
  });

  it("goes out after other notices used up the day", async () => {
    for (let round = 0; round < 5; round += 1) { await tell("cases", 10); await older("2 hours"); }
    expect(await email(await tell("cases"))).toMatchObject({ status: "skipped", last_error: "rate limited: recipient day" });
    expect(await email(await tell("deadlines"))).toMatchObject({ status: "pending", later: false });
  });

  it("goes out after the organization used up its day", async () => {
    await organizationDayUsed();
    expect(await email(await tell("cases"))).toMatchObject({ status: "skipped", last_error: "rate limited: org day" });
    expect(await email(await tell("deadlines"))).toMatchObject({ status: "pending", later: false });
  });

  it("counts in no other notice's hour or day", async () => {
    await tell("deadlines", 40);
    expect(await email(await tell("cases"))).toMatchObject({ status: "pending", later: false });
    await tell("cases", 11);
    expect(await email(await tell("cases"))).toMatchObject({ status: "skipped", last_error: "rate limited: recipient hour" });
  });

  it("waits for the next free hour past 60 alerts, and goes out then, once", async () => {
    await alert("3 days", 150);
    expect(await planned()).toEqual([{ status: "pending", last_error: null, minutes: 0, n: 60 }, { status: "pending", last_error: null, minutes: 60, n: 60 },
      { status: "pending", last_error: null, minutes: 120, n: 30 }]);
    expect(await claim()).toBe(60);
    expect(await claim()).toBe(0);
    await older("61 minutes");
    expect(await claim()).toBe(60);
    await older("61 minutes");
    expect(await claim()).toBe(30);
    await older("61 minutes");
    expect(await claim()).toBe(0);
    expect((await q("select count(*)::int n from public.member_notification_deliveries where user_id=$1 and channel='email'", [member]))[0].n).toBe(150);
  });

  it("sends at most 200 in a day, the rest on the next one", async () => {
    await alert("3 days", 210);
    expect((await planned()).map(({ minutes, n }) => [minutes, n])).toEqual([[0, 60], [60, 60], [120, 60], [180, 20], [24 * 60, 10]]);
  });

  // The dispatcher takes no row older than 48 hours, counted from when it may go.
  it("still sends an alert that had to wait three days", async () => {
    for (const day of [0, 1, 2]) await fullDay(day * 24);
    await alert("5 days", 10);
    await q("update public.member_notification_deliveries set status='sent' where user_id=$1 and created_at<now()+interval '72 hours'", [member]);
    expect(await planned()).toContainEqual({ status: "pending", last_error: null, minutes: 72 * 60, n: 10 });
    await older("72 hours 1 minute");
    expect(await claim()).toBe(10);
  }, 60_000);

  it("sends an alert due today ahead of the ones that wait, and never too many at once", async () => {
    await placed(60, "0 hours");
    await placed(60, "1 hour");
    await placed(30, "2 hours");
    await alert("90 minutes");
    expect((await planned())[0]).toMatchObject({ status: "pending", minutes: 0, n: 61 });
    // 120 in the hour is the end of that; the next one goes out at its deadline.
    await alert("90 minutes", 60);
    expect((await planned()).map(({ status, minutes, n }) => [status, minutes, n])).toEqual([["pending", 0, 120], ["pending", 60, 60], ["pending", 90, 1], ["pending", 120, 30]]);
  });

  it("is never dropped: without a free time it goes out at its deadline, or 24 hours from now", async () => {
    for (const day of [0, 1]) await fullDay(day * 24);
    // The next free time is 48 hours away.
    await alert("5 days");
    expect((await planned()).at(-1)).toMatchObject({ status: "pending", minutes: 48 * 60, n: 1 });
    await alert("30 hours");
    await alert("-2 hours");
    await tell("deadlines");
    const waiting = await planned();
    expect(waiting.every((row) => row.status === "pending" && row.last_error === null)).toBe(true);
    expect(waiting.find((row) => row.minutes === 30 * 60)).toMatchObject({ n: 1 });
    expect(waiting.find((row) => row.minutes === 24 * 60)).toMatchObject({ n: 62 });
    expect(waiting.reduce((sum, row) => sum + row.n, 0)).toBe(404);
    // The time belongs to one notice only.
    expect((await q("select current_setting('private.deadline_alert_until',true) v"))[0].v).toBe("");
  }, 60_000);

  it("goes out at its deadline at the latest when both bounds are used up", async () => {
    // 120 in the last hour, 460 in the day; the next free time is 22 hours away.
    await placed(120, "0 hours");
    await placed(340, "-2 hours");
    await alert("10 hours");
    expect((await planned()).find((row) => row.minutes === 10 * 60)).toEqual({ status: "pending", last_error: null, minutes: 600, n: 1 });
  }, 60_000);

  it("does not take a busy morning for a job that ran away", async () => {
    const runs = () => q("select redacted_summary from public.organization_job_runs where run_id like 'deadline-alert-overrun:%'");
    await q("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values ($1,'https://fcm.googleapis.com/proof/busy-morning','fixture-key','fixture-auth')", [member]);
    await alert("3 days", 31);
    expect((await q("select count(*)::int n from public.member_notification_deliveries where user_id=$1", [member]))[0].n).toBe(62);
    expect(await runs()).toEqual([]);
    await alert("3 days", 29);
    expect(await runs()).toEqual([]);
    await alert("3 days");
    expect(await runs()).toEqual([{ redacted_summary: "61 for one person, latest deadline.case.tomorrow" }]);
  });

  it("tells the operators the union, the kind and the count when one person gets more than 60, and names nobody", async () => {
    const runs = () => q("select job_name, status, failure_code, redacted_summary, organization_id, finished_at is not null finished from public.organization_job_runs where run_id like 'deadline-alert-overrun:%'");
    await alert("3 days", 60);
    expect(await runs()).toEqual([]);
    await alert("3 days", 30);
    expect(await runs()).toEqual([{ job_name: "deadline-notices-tick", status: "failed", failure_code: "deadline_alert_overrun",
      redacted_summary: "90 for one person, latest deadline.case.tomorrow", organization_id: union, finished: true }]);
    await q("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
    const [{ claimed }] = await q("select public.claim_scheduled_job_alerts('{}'::jsonb) claimed");
    expect(JSON.stringify(claimed)).toContain("deadline-notices-tick");
    expect(JSON.stringify([claimed, await runs()])).not.toContain(member);
    await q("select set_config('request.jwt.claims','',true)");
  });

  it("still sends the alert when the operators' record cannot be written", async () => {
    await alert("3 days", 60);
    await q("alter table public.organization_job_runs rename to organization_job_runs_away");
    await alert("90 minutes");
    expect((await planned())[0]).toMatchObject({ status: "pending", minutes: 0, n: 61 });
  });

  it("goes by push as well, at the same time and once", async () => {
    await q("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values ($1,'https://fcm.googleapis.com/proof/deadline-alert','fixture-key','fixture-auth')", [member]);
    await alert("3 days", 31);
    const rows = await q("select channel, count(*)::int n, count(distinct notification_id)::int notices from public.member_notification_deliveries where user_id=$1 group by 1 order by 1", [member]);
    expect(rows).toEqual([{ channel: "email", n: 31, notices: 31 }, { channel: "push", n: 31, notices: 31 }]);
    expect((await planned()).map(({ minutes, n }) => [minutes, n])).toEqual([[0, 30], [60, 1]]);
  });

  it("treats a general notice about a deadline as a deadline alert, and a case notice not", async () => {
    const is = async (kind, key) => (await q("select private.is_deadline_alert($1,$2) v", [kind, key]))[0].v;
    expect([await is("deadlines", null), await is("general", "bid.results.posted"), await is("general", "member_support.steward_changed"),
      await is("cases", null), await is("general", null), await is(null, null)]).toEqual([true, true, false, false, false, false]);
    await tell("cases", 12);
    const [{ id }] = await q("insert into public.member_notifications(user_id,title,body,kind,copy_key) values ($1,'Proof','Proof','general','bid.results.posted') returning id", [member]);
    expect(await email(id)).toMatchObject({ status: "pending", later: false });
  });

  it("stays off for a person who switched deadline alerts off", async () => {
    await q("update public.member_profiles set notification_prefs=coalesce(notification_prefs,'{}'::jsonb)||'{\"deadlines\":false}'::jsonb where id=$1", [member]);
    expect(await email(await tell("deadlines"))).toBeUndefined();
  });

  // #16228: an alert can wait, so the choice counts when it goes out.
  const choose = (kind, on) => q("update public.member_profiles set notification_prefs=coalesce(notification_prefs,'{}'::jsonb)||jsonb_build_object($2::text,$3::boolean) where id=$1", [member, kind, on]);

  it("does not send a waiting alert after the person switched deadline alerts off, and sends it once they are on again", async () => {
    await alert("3 days", 70);
    expect(await claim()).toBe(60);
    await older("61 minutes");
    await tell("cases");
    await choose("deadlines", false);
    // Only the case notice, whose own choice is still on.
    expect(await claim()).toBe(1);
    expect(await claim()).toBe(0);
    await choose("deadlines", true);
    expect(await claim()).toBe(10);
  });

  it("asks for the choice about deadlines and for no other one", async () => {
    await alert("3 days");
    await choose("cases", false);
    expect(await claim()).toBe(1);
  });

  it("leaves the union's day to everybody else when one person gets very many", async () => {
    const used = async () => Number((await q("select coalesce(sum(enqueued),0) n from private.organization_notification_outbound_counters where organization_id=$1", [union]))[0].n);
    await alert("3 days", 130);
    expect(await used()).toBe(0);
    expect(await email(await tell("cases"))).toMatchObject({ status: "pending", later: false });
    expect(await used()).toBe(1);
  });

  it("does not raise the operators' record again for alerts that were made hours ago and still wait", async () => {
    const runs = async () => (await q("select count(*)::int n from public.organization_job_runs where run_id like 'deadline-alert-overrun:%'"))[0].n;
    await placed(90, "5 hours");
    await q("update public.member_notifications set created_at=now()-interval '3 hours' where user_id=$1", [member]);
    await alert("3 days");
    expect(await runs()).toBe(0);
    await alert("3 days", 60);
    expect(await runs()).toBe(1);
  });

  it("keeps the end of the case's last day as the limit of its alert", async () => {
    const caseId = randomUUID();
    await q(`insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status,time_zone,deadline)
      values ($1,$2,$3,$4,'DL-1','Proof case','Grievance','intake','active','America/New_York',private.local_day('America/New_York',now())+1)`, [caseId, member, union, chapter]);
    // The last free time lies one hour before that day ends, then one hour after it.
    const full = async (hours) => {
      await tell("deadlines", 60);
      await q(`update public.member_notification_deliveries set created_at=private.local_day_start('America/New_York',private.local_day('America/New_York',now())+2)-$2::interval
        where user_id=$1`, [member, hours]);
      await q("select private.case_deadline_notice_sweep(null::integer)");
      return (await q(`select d.status from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id
        where d.user_id=$1 and n.copy_key='deadline.case.tomorrow' and d.channel='email'`, [member]))[0]?.status;
    };
    expect(await full("2 hours")).toBe("pending");
    expect((await q(`select d.next_attempt_at = private.local_day_start('America/New_York',private.local_day('America/New_York',now())+2) - interval '1 hour' as ok
      from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id
      where d.user_id=$1 and n.copy_key='deadline.case.tomorrow' and d.channel='email'`, [member]))[0].ok).toBe(true);
    // One hour later than that would be past the end: it goes out at the end.
    await q("update public.member_cases set deadline_notice_1_sent_at=null where id=$1", [caseId]);
    await q("delete from public.member_notifications where user_id=$1", [member]);
    expect(await full("30 minutes")).toBe("pending");
    expect((await q(`select d.next_attempt_at = private.local_day_start('America/New_York',private.local_day('America/New_York',now())+2) as ok
      from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id
      where d.user_id=$1 and n.copy_key='deadline.case.tomorrow' and d.channel='email'`, [member]))[0].ok).toBe(true);
  });
});
