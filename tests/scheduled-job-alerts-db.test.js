// @vitest-environment node
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { SCHEDULED_JOB_STALE_AFTER_SECONDS } from "../api/_lib/scheduledJobAlerts.js";

// OPS-UG-SCHEDULED-JOB-FAILURES-RAISE-NO-OPERATOR-ALERT-20261115 (#8881).
// public.claim_scheduled_job_alerts, confirm_scheduled_job_alert and
// release_scheduled_job_alert on a disposable database: who may call them, a
// failing run, the 30-minute limit with its count, one recovery notice, a
// missed interval, a held feature's job, a refused post's release, and a post
// whose delivery was never confirmed. Everything runs inside one transaction
// that rolls back. now() is fixed inside a transaction, so the passage of time
// is simulated by moving the alert state's timestamps back.
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

const FAILING = "union-ground-organization-retention";
const WEEKLY = "mesh-agency-usage-aggregate-tick";
const HELD = "issue-intelligence-weekly-digest";
const LONG_RUN = "ballot-choices-mix";
const SILENT = "task-maintenance-daily";
const INTAKE = "intake-topic-send-dispatch-tick";
const CONTACT = "constant-contact-sync-tick";
const CALENDAR = "calendar-sync-tick";
const GOOGLE_PUSH = "google-activations-tick";
const ENGAGEMENT = "engagement-delivery-tick";
const EXPORTS = "organization-exports-tick";
const ANNOUNCEMENTS = "platform-announcements-dispatch-tick";
const SIGNATURE_OBSERVER = "private-upload-signature-observer-tick";
// A job of a left-out feature. The database keeps its recorder (#12637); no route here calls it.
const DUES_REMINDERS = "dues-reminders-dispatch-tick";
// A minute job (16-minute stale threshold) whose runs a planned migration's
// lock can defer (ledger 1141).
const DEFERRED = "casework-reminder-delivery-tick";
// A job that is not opt-in (25-minute threshold) whose every run is deferred
// (#12631).
const ONLY_DEFERRED = "workload-reminders-tick";
const JOBS = [FAILING, WEEKLY, HELD, LONG_RUN, SILENT, INTAKE, CONTACT, CALENDAR, GOOGLE_PUSH, ENGAGEMENT, EXPORTS, ANNOUNCEMENTS, SIGNATURE_OBSERVER, DEFERRED, ONLY_DEFERRED, DUES_REMINDERS];
// Each opt-in job's recorder and the threshold, in minutes, that
// api/_lib/scheduledJobAlerts.js sends for it.
const OPT_IN = [
  [INTAKE, "record_intake_topic_dispatch_run", 17],
  [CONTACT, "record_constant_contact_sync_run", 26 * 60],
  [CALENDAR, "record_calendar_sync_run", 26 * 60],
  [GOOGLE_PUSH, "record_google_activations_run", 30],
  [ENGAGEMENT, "record_engagement_delivery_run", 30],
  [EXPORTS, "record_organization_exports_run", 90],
  [ANNOUNCEMENTS, "record_platform_announcements_dispatch_run", 20],
  [SIGNATURE_OBSERVER, "record_private_upload_signature_observer_run", 20],
];

live("scheduled job alerts claim, limit, recover, confirm and release", () => {
  let client;
  let runSeq = 0;

  const asService = async (sql, params = []) => {
    await client.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
    await client.query("set local role service_role");
    // On a refusal the transaction is aborted; the caller's rollback to its
    // savepoint undoes the role, so it is reset here only after success.
    const { rows } = await client.query(sql, params);
    await client.query("reset role");
    return rows;
  };
  // A claim whose posts were not delivered (yet): the claims stay pending.
  const claimOnly = async (thresholds = SCHEDULED_JOB_STALE_AFTER_SECONDS) => {
    const [{ value }] = await asService("select public.claim_scheduled_job_alerts($1::jsonb) as value", [JSON.stringify(thresholds)]);
    return value.filter((alert) => JOBS.includes(alert.jobName));
  };
  const confirm = async (claimId) => (await asService("select public.confirm_scheduled_job_alert($1::uuid) as value", [claimId]))[0].value;
  const release = async (claimId) => (await asService("select public.release_scheduled_job_alert($1::uuid) as value", [claimId]))[0].value;
  // The RPC names here are fixed literals from OPT_IN, never supplied by callers.
  const recordOptIn = async (rpc, id, status) => (await asService(
    `select public.${rpc}($1::uuid, $2::text) as value`, [id, status],
  ))[0].value;
  const recordMonitor = async (id, status) => (await asService(
    "select public.record_scheduled_job_alerts_run($1::uuid, $2::text) as value", [id, status],
  ))[0].value;
  const optInClaims = async (job, minutes) => (await claimOnly({ [job]: minutes * 60 })).filter((item) => item.jobName === job);
  // A tick whose every post was delivered and confirmed, as the route does.
  const claim = async (thresholds) => {
    const alerts = await claimOnly(thresholds);
    for (const alert of alerts) expect(await confirm(alert.claimId)).toBe(true);
    return alerts;
  };
  const run = async (jobName, status, minutesAgo) => {
    runSeq += 1;
    await client.query(
      `insert into public.organization_job_runs (organization_id, job_name, run_id, status, started_at, finished_at, failure_code, redacted_summary)
       values (null, $1, $2, $3, now() - make_interval(secs => $4::double precision * 60),
               case when $3 = 'in_progress' then null else now() - make_interval(secs => $4::double precision * 60) end,
               case when $3 = 'failed' then 'proof_failure_code' end,
               case when $3 = 'failed' then 'Proof failure summary.' end)`,
      [jobName, `scheduled-job-alert-proof-${runSeq}`, status, minutesAgo],
    );
    return `scheduled-job-alert-proof-${runSeq}`;
  };
  // A run deferred by a lock wait, as the minute dispatcher and the cron
  // mirror record it (ledger 1141).
  const skip = async (jobName, minutesAgo) => {
    runSeq += 1;
    await client.query(
      `insert into public.organization_job_runs (organization_id, job_name, run_id, status, started_at, finished_at, failure_code)
       values (null, $1, $2, 'skipped', now() - make_interval(secs => $3::double precision * 60),
               now() - make_interval(secs => $3::double precision * 60), 'lock_busy')`,
      [jobName, `scheduled-job-alert-proof-${runSeq}`, minutesAgo],
    );
    return `scheduled-job-alert-proof-${runSeq}`;
  };
  // Simulates the given minutes passing since the last alert and the last
  // claim. Only those times move, so which runs fall inside the monitor's
  // watch does not change.
  const later = (minutes) => client.query(
    `update private.scheduled_job_alert_state set alerted_at = alerted_at - make_interval(mins => $1),
       claimed_at = claimed_at - make_interval(mins => $1)
     where job_name = any($2)`,
    [minutes, JOBS],
  );
  const state = async (jobName) => (await client.query(
    "select alerted_at is not null as alerted, open, alert_kind, claim_id, claim_pending from private.scheduled_job_alert_state where job_name = $1", [jobName],
  )).rows[0];

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "scheduled-job-alerts-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("delete from private.scheduled_job_alert_reported");
    await client.query("delete from private.scheduled_job_alert_state");
    await client.query("delete from public.organization_job_runs where job_name = any($1)", [JOBS]);
  });

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback");
    await client.end();
  });

  it("is executable by service_role only, and organizations cannot read its tables", async () => {
    const id = `${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}`;
    for (const role of ["anon", "authenticated"]) {
      for (const sql of [
        "select public.claim_scheduled_job_alerts('{}'::jsonb)",
        `select public.confirm_scheduled_job_alert('${id}')`,
        `select public.release_scheduled_job_alert('${id}')`,
        `select private.undo_scheduled_job_alert_claim('${id}')`,
        `select public.record_scheduled_job_alerts_run('${id}', 'in_progress')`,
        ...OPT_IN.map(([, rpc]) => `select public.${rpc}('${id}', 'in_progress')`),
        `select public.record_dues_reminders_dispatch_run('${id}', 'in_progress')`,
      ]) {
        await client.query("savepoint denied");
        await client.query(`set local role ${role}`);
        await expect(client.query(sql)).rejects.toMatchObject({ code: "42501" });
        await client.query("rollback to savepoint denied");
      }
      for (const table of ["private.scheduled_job_alert_state", "private.scheduled_job_alert_reported"]) {
        const [{ allowed }] = (await client.query("select has_table_privilege($1, $2, 'select') as allowed", [role, table])).rows;
        expect(allowed).toBe(false);
      }
    }
    const [{ allowed }] = (await client.query("select has_function_privilege('service_role', 'private.undo_scheduled_job_alert_claim(uuid)', 'execute') as allowed")).rows;
    expect(allowed).toBe(false);
    await client.query("savepoint missing_claim");
    await client.query("select set_config('request.jwt.claims','{}',true)");
    await expect(client.query("select public.claim_scheduled_job_alerts('{}'::jsonb)")).rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint missing_claim");
  });

  it("refuses thresholds for an unknown job or outside 60 seconds to two weeks", async () => {
    for (const bad of [[], { "not-a-job": 600 }, { [FAILING]: 59 }, { [FAILING]: 1209601 }, { [FAILING]: 90.5 }, { [FAILING]: "600" }, { [INTAKE]: "1020" }]) {
      await client.query("savepoint invalid");
      await expect(claimOnly(bad)).rejects.toMatchObject({ code: "22023" });
      await client.query("rollback to savepoint invalid");
    }
  });

  it("raises nothing for a job with no runs, even with a threshold", async () => {
    expect(await claim()).toEqual([]);
  });

  it.each(OPT_IN)("times a missed first %s run only from explicit enrollment, then recovers", async (job, rpc, minutes) => {
    await client.query("savepoint opt_in_first_run");
    try {
      const stateExists = async () => (await client.query(
        "select watched_since from private.scheduled_job_alert_state where job_name = $1", [job],
      )).rows[0]?.watched_since;
      expect((await claimOnly()).some((notice) => notice.jobName === job)).toBe(false);
      expect(await stateExists()).toBeUndefined();
      expect(await optInClaims(job, minutes)).toEqual([]);
      expect(await stateExists()).toBeInstanceOf(Date);
      await client.query("update private.scheduled_job_alert_state set watched_since = now() - make_interval(mins => $2) where job_name = $1", [job, minutes]);
      expect(await optInClaims(job, minutes)).toEqual([]);
      await client.query("update private.scheduled_job_alert_state set watched_since = watched_since - interval '1 second' where job_name = $1", [job]);
      const [first, ...rest] = await optInClaims(job, minutes);
      expect(rest).toEqual([]);
      expect(first).toMatchObject({ kind: "overdue", failures: 0, lastStartedAt: null });
      expect(Date.parse(first.watchedSince)).toBe((await stateExists()).getTime());
      expect(await release(first.claimId)).toBe(true);
      const [again] = await optInClaims(job, minutes);
      expect(again).toMatchObject({ kind: "overdue", lastStartedAt: null, watchedSince: first.watchedSince });
      expect(again.claimId).not.toBe(first.claimId);
      expect(await confirm(again.claimId)).toBe(true);
      await later(40);
      expect(await optInClaims(job, minutes)).toEqual([]);
      const id = "58915a6a-5853-463d-acb0-42f585f99baa";
      expect(await recordOptIn(rpc, id, "in_progress")).toBe(true);
      expect(await recordOptIn(rpc, id, "completed")).toBe(true);
      const [recovery] = await optInClaims(job, minutes);
      expect(recovery).toMatchObject({ kind: "recovered", failures: 0 });
      expect(recovery).not.toHaveProperty("watchedSince");
      expect(await confirm(recovery.claimId)).toBe(true);
      expect(await optInClaims(job, minutes)).toEqual([]);
    } finally {
      await client.query("rollback to savepoint opt_in_first_run");
    }
  });

  it.each(OPT_IN)("records one terminal %s outcome per observed start and offers only metadata", async (job, rpc, minutes) => {
    await client.query("savepoint opt_in_record");
    try {
      expect(await optInClaims(job, minutes)).toEqual([]);
      const id = "5d2a80e1-4e78-44fd-936b-fba73fca9315";
      expect(await recordOptIn(rpc, id, "failed")).toBe(false);
      expect(await recordOptIn(rpc, id, "in_progress")).toBe(true);
      expect(await recordOptIn(rpc, id, "in_progress")).toBe(true);
      expect(await recordOptIn(rpc, id, "failed")).toBe(true);
      expect(await recordOptIn(rpc, id, "failed")).toBe(true);
      expect(await recordOptIn(rpc, id, "completed")).toBe(false);
      expect((await claimOnly()).some((notice) => notice.jobName === job)).toBe(false);
      const [failed, ...rest] = await optInClaims(job, minutes);
      expect(rest).toEqual([]);
      expect(failed).toMatchObject({ jobName: job, kind: "failed", failures: 1 });
      expect(Object.keys(failed).sort()).toEqual(["claimId", "failures", "firstFailureAt", "jobName", "kind", "lastFailureAt", "lastStartedAt"]);
      expect(await confirm(failed.claimId)).toBe(true);
      expect(await optInClaims(job, minutes)).toEqual([]);
    } finally {
      await client.query("rollback to savepoint opt_in_record");
    }
  });

  it("records dues reminder runs under the Job health name the monitor already watches (#12637)", async () => {
    const failedId = "7c1f3e52-2b8d-4f0e-9a51-3d6c0b7e2a10";
    const completedId = "7c1f3e52-2b8d-4f0e-9a51-3d6c0b7e2a11";
    const record = async (id, status) => (await asService(
      "select public.record_dues_reminders_dispatch_run($1::uuid, $2::text) as value", [id, status],
    ))[0].value;
    const claimWithDues = () => claimOnly({ ...SCHEDULED_JOB_STALE_AFTER_SECONDS, [DUES_REMINDERS]: 26 * 60 * 60 });
    await client.query("savepoint dues_record");
    try {
      // This edition leaves dues out, so its monitor sends no threshold for the job.
      // The database still knows the name; it is asked here with one.
      expect(SCHEDULED_JOB_STALE_AFTER_SECONDS[DUES_REMINDERS]).toBeUndefined();
      expect((await claimWithDues()).some((notice) => notice.jobName === DUES_REMINDERS)).toBe(false);
      for (const status of ["skipped", "in-progress", null]) {
        await client.query("savepoint dues_invalid");
        await expect(record(failedId, status)).rejects.toMatchObject({ code: "22023" });
        await client.query("rollback to savepoint dues_invalid");
      }
      expect(await record(failedId, "failed")).toBe(false);
      expect(await record(failedId, "in_progress")).toBe(true);
      expect(await record(failedId, "in_progress")).toBe(true);
      expect(await record(failedId, "failed")).toBe(true);
      expect(await record(failedId, "failed")).toBe(true);
      expect(await record(failedId, "completed")).toBe(false);
      const { rows } = await client.query(`
        select run_id, status, finished_at >= started_at as coherent, failure_code, redacted_summary
        from public.organization_job_runs where job_name = $1 and organization_id is null
          and run_id = any($2) order by run_id`, [DUES_REMINDERS, [failedId, completedId]]);
      expect(rows).toEqual([
        { run_id: failedId, status: "failed", coherent: true, failure_code: "dues_reminders_dispatch_failed", redacted_summary: "Scheduled dues reminder dispatch failed." },
      ]);
      const [failed, ...rest] = (await claimWithDues()).filter((notice) => notice.jobName === DUES_REMINDERS);
      expect(rest).toEqual([]);
      expect(failed).toMatchObject({ kind: "failed", failures: 1 });
      expect(await confirm(failed.claimId)).toBe(true);
      await later(40);
      expect(await record(completedId, "in_progress")).toBe(true);
      expect(await record(completedId, "completed")).toBe(true);
      const [recovery] = (await claimWithDues()).filter((notice) => notice.jobName === DUES_REMINDERS);
      expect(recovery).toMatchObject({ kind: "recovered", failures: 0 });
      expect(await confirm(recovery.claimId)).toBe(true);
      await client.query(
        "update public.organization_job_runs set started_at = started_at - interval '27 hours', finished_at = finished_at - interval '27 hours' where job_name = $1",
        [DUES_REMINDERS],
      );
      await later(40);
      const [overdue] = (await claimWithDues()).filter((notice) => notice.jobName === DUES_REMINDERS);
      expect(overdue).toMatchObject({ kind: "overdue", failures: 0 });
      expect(overdue).not.toHaveProperty("watchedSince");
    } finally {
      await client.query("rollback to savepoint dues_record");
    }
  });

  it("records the monitor's own completed and failed runs without making them alert candidates", async () => {
    const failedId = "d6e8f9ef-d1cf-4def-9703-6155be553c14";
    const completedId = "d6e8f9ef-d1cf-4def-9703-6155be553c15";
    const monitor = "scheduled-job-alerts-tick";
    await client.query("savepoint monitor_record");
    try {
      expect(await recordMonitor(failedId, "failed")).toBe(false);
      expect(await recordMonitor(failedId, "in_progress")).toBe(true);
      expect(await recordMonitor(failedId, "in_progress")).toBe(true);
      expect(await recordMonitor(failedId, "failed")).toBe(true);
      expect(await recordMonitor(failedId, "failed")).toBe(true);
      expect(await recordMonitor(failedId, "completed")).toBe(false);
      expect(await recordMonitor(completedId, "in_progress")).toBe(true);
      expect(await recordMonitor(completedId, "completed")).toBe(true);
      const { rows } = await client.query(`
        select run_id, status, finished_at >= started_at as coherent, failure_code, redacted_summary
        from public.organization_job_runs where job_name = $1 and organization_id is null
          and run_id = any($2) order by run_id`, [monitor, [failedId, completedId]]);
      expect(rows).toEqual([
        { run_id: failedId, status: "failed", coherent: true, failure_code: "scheduled_job_alerts_failed", redacted_summary: "Scheduled job alert monitor failed." },
        { run_id: completedId, status: "completed", coherent: true, failure_code: null, redacted_summary: null },
      ]);
      const sql = "select public.claim_scheduled_job_alerts($1::jsonb) as value";
      const [{ value }] = await asService(sql, [JSON.stringify(SCHEDULED_JOB_STALE_AFTER_SECONDS)]);
      expect(value.some(({ jobName }) => jobName === monitor)).toBe(false);
      await expect(asService(sql, [JSON.stringify({ [monitor]: 1_200 })])).rejects.toMatchObject({ code: "22023" });
    } finally {
      await client.query("rollback to savepoint monitor_record");
    }
  });

  it("alerts a failing run once, with its count and times, and ignores failures from before the monitor watched", async () => {
    await run(FAILING, "failed", 45);
    await run(FAILING, "completed", 20);
    await run(FAILING, "failed", 5);
    const [alert, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ jobName: FAILING, kind: "failed", failures: 1 });
    expect(alert.firstFailureAt).toBe(alert.lastFailureAt);
    expect(Object.keys(alert).sort()).toEqual(["claimId", "failures", "firstFailureAt", "jobName", "kind", "lastFailureAt", "lastStartedAt"]);
    expect(JSON.stringify(alert)).not.toMatch(/proof_failure_code|Proof failure summary/);
    expect(await state(FAILING)).toMatchObject({ alerted: true, open: true, alert_kind: "failed", claim_pending: false, claim_id: null });
  });

  it("holds further failures for 30 minutes, then alerts once with the count since the last alert", async () => {
    await run(FAILING, "failed", 3);
    await run(FAILING, "failed", 2);
    expect(await claim()).toEqual([]);
    await later(29);
    expect(await claim()).toEqual([]);
    await later(2);
    const [alert, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ jobName: FAILING, kind: "failed", failures: 2 });
    expect(Date.parse(alert.firstFailureAt)).toBeLessThan(Date.parse(alert.lastFailureAt));
  });

  it("re-raises an alert whose post was refused, and a release only undoes its own pending claim", async () => {
    await later(31);
    await run(FAILING, "failed", 1);
    const [first] = await claimOnly();
    expect(first).toMatchObject({ kind: "failed", failures: 1 });
    expect(await release(first.claimId)).toBe(true);
    expect(await release(first.claimId)).toBe(false);
    expect(await confirm(first.claimId)).toBe(false);
    const [again] = await claimOnly();
    expect(again).toMatchObject({ kind: "failed", failures: 1, firstFailureAt: first.firstFailureAt });
    expect(again.claimId).not.toBe(first.claimId);
    expect(await release(first.claimId)).toBe(false);
    expect(await confirm(again.claimId)).toBe(true);
    // A confirmed alert can no longer be released.
    expect(await release(again.claimId)).toBe(false);
  });

  it("sends one recovery notice when the alerted job next completes", async () => {
    await later(10);
    // Newer than the failed run a minute ago, so it is the job's newest run.
    await run(FAILING, "completed", 0.5);
    const [notice, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({ jobName: FAILING, kind: "recovered", failures: 0 });
    expect(await state(FAILING)).toMatchObject({ open: false });
    await later(40);
    expect(await claim()).toEqual([]);
  });

  // #9024: recovery compares when the run finished.
  // A run already in progress when the alert was raised, that then completes,
  // closes the alert; by start time it never could.
  it("closes an alert when a run that was already in progress at the alert completes", async () => {
    await run(LONG_RUN, "failed", 20);
    const inProgress = await run(LONG_RUN, "in_progress", 15);
    const [alert] = await claim();
    expect(alert).toMatchObject({ jobName: LONG_RUN, kind: "failed", failures: 1 });
    await later(10);
    // The run started 15 minutes ago, before the alert (10 minutes ago), and finishes now.
    expect(await claim()).toEqual([]);
    await client.query("update public.organization_job_runs set status = 'completed', finished_at = now() - interval '1 minute' where run_id = $1", [inProgress]);
    const [notice, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({ jobName: LONG_RUN, kind: "recovered" });
    expect(await state(LONG_RUN)).toMatchObject({ open: false });
  });

  it("alerts a missed interval once per stalled run, then recovers when the job runs again", async () => {
    await run(WEEKLY, "completed", 8 * 24 * 60);
    const [overdue, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(overdue).toMatchObject({ jobName: WEEKLY, kind: "overdue", failures: 0 });
    await later(31);
    expect(await claim()).toEqual([]);
    // Under its threshold the same stall is not overdue at all.
    await client.query("update private.scheduled_job_alert_state set overdue_for = null where job_name = $1", [WEEKLY]);
    expect(await claim({ ...SCHEDULED_JOB_STALE_AFTER_SECONDS, [WEEKLY]: 1209600 })).toEqual([]);
    await later(5);
    await run(WEEKLY, "completed", 1);
    const [notice] = await claim();
    expect(notice).toMatchObject({ jobName: WEEKLY, kind: "recovered" });
  });

  // #9024: a post that timed out is never
  // confirmed. Its claim holds the job for 30 minutes and is then undone, so
  // the same stall, or the same failures, are offered again: not before, and
  // never silenced for good.
  it("offers an unconfirmed overdue alert again after 30 minutes, and not before", async () => {
    await run(SILENT, "completed", 3 * 24 * 60);
    const [overdue, ...rest] = await claimOnly();
    expect(rest).toEqual([]);
    expect(overdue).toMatchObject({ jobName: SILENT, kind: "overdue" });
    expect(await state(SILENT)).toMatchObject({ claim_pending: true });
    await later(29);
    expect(await claimOnly()).toEqual([]);
    await later(2);
    const [again, ...more] = await claimOnly();
    expect(more).toEqual([]);
    expect(again).toMatchObject({ jobName: SILENT, kind: "overdue", lastStartedAt: overdue.lastStartedAt });
    expect(again.claimId).not.toBe(overdue.claimId);
    expect(await confirm(overdue.claimId)).toBe(false);
    expect(await confirm(again.claimId)).toBe(true);
    // Once delivered, the same stall is not offered again.
    await later(40);
    expect(await claim()).toEqual([]);
  });

  it("offers unconfirmed failures again after 30 minutes with the same count, and not before", async () => {
    await run(SILENT, "failed", 2);
    await run(SILENT, "failed", 1);
    const [failed] = await claimOnly();
    expect(failed).toMatchObject({ jobName: SILENT, kind: "failed", failures: 2 });
    await later(29);
    await run(SILENT, "failed", 0.5);
    expect(await claimOnly()).toEqual([]);
    await later(2);
    const [again] = await claimOnly();
    expect(again).toMatchObject({ jobName: SILENT, kind: "failed", failures: 3, firstFailureAt: failed.firstFailureAt });
    expect(await confirm(again.claimId)).toBe(true);
  });

  it("alerts a held feature's job like any other", async () => {
    await run(HELD, "failed", 4);
    const [alert] = await claim();
    expect(alert).toMatchObject({ jobName: HELD, kind: "failed", failures: 1 });
  });

  it("counts a run that was recorded in progress and failed later, exactly once", async () => {
    const recorded = await run(HELD, "in_progress", 3);
    await later(31);
    expect(await claim()).toEqual([]);
    await client.query("update public.organization_job_runs set status = 'failed', finished_at = now() where run_id = $1", [recorded]);
    const [alert, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ jobName: HELD, kind: "failed", failures: 1 });
    await later(31);
    expect(await claim()).toEqual([]);
  });

  it("raises no failure for a lock_busy skip and takes none as a run, so a long block becomes overdue (ledger 1141)", async () => {
    const lastRun = await run(DEFERRED, "completed", 5);
    for (const minutesAgo of [4, 3, 2, 1]) await skip(DEFERRED, minutesAgo);
    expect(await claim()).toEqual([]);
    // The block outlasts the minute job's 16-minute threshold: its last real
    // run started 20 minutes ago and only skips came since.
    await client.query(
      "update public.organization_job_runs set started_at = now() - interval '20 minutes', finished_at = now() - interval '20 minutes' where run_id = $1",
      [lastRun],
    );
    const [overdue, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(overdue).toMatchObject({ jobName: DEFERRED, kind: "overdue", failures: 0 });
    expect(new Date(overdue.lastStartedAt).getTime()).toBeLessThan(Date.now() - 19 * 60_000);
    await later(5);
    await skip(DEFERRED, 0.75);
    expect(await claim()).toEqual([]);
    await run(DEFERRED, "completed", 0.5);
    const [notice, ...after] = await claim();
    expect(after).toEqual([]);
    expect(notice).toMatchObject({ jobName: DEFERRED, kind: "recovered" });
    expect(await state(DEFERRED)).toMatchObject({ open: false });
  });

  it("makes a job whose every run is deferred overdue from its first deferral (#12631)", async () => {
    // The monitor watched every job from 30 minutes before this proof's first
    // claim; now() is fixed for the whole proof transaction.
    await skip(ONLY_DEFERRED, 20);
    await skip(ONLY_DEFERRED, 10);
    expect(await claim()).toEqual([]);
    const firstSkip = await skip(ONLY_DEFERRED, 28);
    const [overdue, ...rest] = await claim();
    expect(rest).toEqual([]);
    expect(overdue).toMatchObject({ jobName: ONLY_DEFERRED, kind: "overdue", failures: 0, lastStartedAt: null });
    const [{ started }] = (await client.query(
      "select started_at as started from public.organization_job_runs where run_id = $1", [firstSkip],
    )).rows;
    expect(new Date(overdue.watchedSince).getTime()).toBe(started.getTime());
    // The same block is reported once.
    await later(31);
    expect(await claim()).toEqual([]);
    await run(ONLY_DEFERRED, "completed", 1);
    const [notice, ...after] = await claim();
    expect(after).toEqual([]);
    expect(notice).toMatchObject({ jobName: ONLY_DEFERRED, kind: "recovered" });
  });

  it("leaves every run as it was", async () => {
    const [{ count }] = (await client.query("select count(*)::integer as count from public.organization_job_runs where run_id like 'scheduled-job-alert-proof-%'")).rows;
    expect(count).toBe(runSeq);
    const [{ failed }] = (await client.query("select count(*)::integer as failed from public.organization_job_runs where run_id like 'scheduled-job-alert-proof-%' and status = 'failed'")).rows;
    expect(failed).toBe(11);
  });
});

// OPS-UG-REPEATED-UNFINISHED-JOB-RUNS-20261212 (#14225). A job that
// records a start every few minutes but never records an outcome kept a start
// younger than its threshold, so it never went overdue. Each case runs the
// real recorders (and the #12637 three), then moves the recorded times back,
// because now() is fixed inside the proof transaction. Every case rolls back
// to its own savepoint.
const UNFINISHED = [
  // [job, recorder, threshold in minutes, enrolled by threshold (opt-in)]
  [CALENDAR, "record_calendar_sync_run", 26 * 60, true],
  [CONTACT, "record_constant_contact_sync_run", 26 * 60, true],
  [ENGAGEMENT, "record_engagement_delivery_run", 30, true],
  [GOOGLE_PUSH, "record_google_activations_run", 30, true],
  [EXPORTS, "record_organization_exports_run", 90, true],
  [INTAKE, "record_intake_topic_dispatch_run", 17, true],
  ["platform-announcements-dispatch-tick", "record_platform_announcements_dispatch_run", 20, true],
  ["private-upload-signature-observer-tick", "record_private_upload_signature_observer_run", 20, true],
  ["dues-reminders-dispatch-tick", "record_dues_reminders_dispatch_run", 26 * 60, false],
];
const UNFINISHED_JOBS = [...UNFINISHED.map(([job]) => job), DEFERRED, "scheduled-job-alerts-tick"];
const OVERDUE_KEYS = ["claimId", "failures", "firstFailureAt", "jobName", "kind", "lastFailureAt", "lastStartedAt"];

live("scheduled job alerts: runs that keep starting without finishing (#14225)", () => {
  let client;
  let seq = 0;
  const uuid = () => {
    seq += 1;
    return `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  };
  const asService = async (sql, params = []) => {
    await client.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
    await client.query("set local role service_role");
    const { rows } = await client.query(sql, params);
    await client.query("reset role");
    return rows;
  };
  const claimFor = async (thresholds) => {
    const [{ value }] = await asService("select public.claim_scheduled_job_alerts($1::jsonb) as value", [JSON.stringify(thresholds)]);
    return value.filter((alert) => UNFINISHED_JOBS.includes(alert.jobName));
  };
  const confirm = async (claimId) => (await asService("select public.confirm_scheduled_job_alert($1::uuid) as value", [claimId]))[0].value;
  const release = async (claimId) => (await asService("select public.release_scheduled_job_alert($1::uuid) as value", [claimId]))[0].value;
  // The RPC names are fixed literals from UNFINISHED, never supplied by callers.
  const record = async (rpc, id, status) => (await asService(`select public.${rpc}($1::uuid, $2::text) as value`, [id, status]))[0].value;
  const startedAgo = (job, id, minutes) => client.query(
    `update public.organization_job_runs set started_at = now() - make_interval(secs => $3::double precision * 60)
     where job_name = $1 and run_id = $2`, [job, id, minutes]);
  const finishedAgo = (job, id, minutes) => client.query(
    `update public.organization_job_runs set finished_at = now() - make_interval(secs => $3::double precision * 60)
     where job_name = $1 and run_id = $2`, [job, id, minutes]);
  // A start recorded by the job's own recorder, minutes ago.
  const start = async (job, rpc, minutes) => {
    const id = uuid();
    expect(await record(rpc, id, "in_progress")).toBe(true);
    await startedAgo(job, id, minutes);
    return id;
  };
  // A run that started and ended, by the recorder, at the given times.
  const finished = async (job, rpc, status, startMinutes, endMinutes = startMinutes) => {
    const id = await start(job, rpc, startMinutes);
    expect(await record(rpc, id, status)).toBe(true);
    await finishedAgo(job, id, endMinutes);
    return id;
  };
  const startedAt = async (job, id) => (await client.query(
    "select started_at from public.organization_job_runs where job_name = $1 and run_id = $2", [job, id],
  )).rows[0].started_at;
  // The job's state row exists (a claim with its threshold made it); its
  // watch began the given minutes ago.
  const watchedFor = (job, minutes) => client.query(
    "update private.scheduled_job_alert_state set watched_since = now() - make_interval(secs => $2::double precision * 60) where job_name = $1",
    [job, minutes]);
  const later = (minutes) => client.query(
    `update private.scheduled_job_alert_state set alerted_at = alerted_at - make_interval(mins => $1),
       claimed_at = claimed_at - make_interval(mins => $1) where job_name = any($2)`,
    [minutes, UNFINISHED_JOBS]);
  // What the job's recorder wrote beside its runs, which no alert may carry.
  const recordedDetail = async (job) => (await client.query(
    `select distinct x from public.organization_job_runs r,
       lateral (values (r.run_id), (r.failure_code), (r.redacted_summary), (r.organization_id::text)) v(x)
     where r.job_name = $1 and x is not null`, [job],
  )).rows.map(({ x }) => x);
  const thresholdsFor = (job, minutes) => ({ ...SCHEDULED_JOB_STALE_AFTER_SECONDS, [job]: minutes * 60 });
  const inCase = async (name, body) => {
    await client.query(`savepoint ${name}`);
    try { await body(); } finally { await client.query(`rollback to savepoint ${name}`); }
  };
  // Enrolls (opt-in) or first watches the job, with nothing yet to report.
  const watch = async (job, minutes, watchedMinutes) => {
    expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
    await watchedFor(job, watchedMinutes);
  };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "scheduled-job-alerts-unfinished-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("delete from private.scheduled_job_alert_reported");
    await client.query("delete from private.scheduled_job_alert_state");
    await client.query("delete from public.organization_job_runs where job_name = any($1)", [UNFINISHED_JOBS]);
  });

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback");
    await client.end();
  });

  it.each(UNFINISHED)("alerts %s once when starts after a completed run never finish, then recovers", async (job, rpc, minutes) => {
    await inCase("unfinished_after_success", async () => {
      await watch(job, minutes, 6 * minutes);
      await finished(job, rpc, "completed", 3 * minutes, 3 * minutes - 1);
      // Starts at an even spacing from twice the threshold ago to a minute ago;
      // the newest is always younger than the threshold.
      const ids = [];
      for (let step = 0; step < 6; step += 1) ids.push(await start(job, rpc, 2 * minutes - step * ((2 * minutes - 1) / 5)));
      const [overdue, ...rest] = await claimFor(thresholdsFor(job, minutes));
      expect(rest).toEqual([]);
      expect(overdue).toMatchObject({ jobName: job, kind: "overdue", failures: 0 });
      expect(Object.keys(overdue).sort()).toEqual([...OVERDUE_KEYS, "unfinishedSince"].sort());
      expect(Date.parse(overdue.unfinishedSince)).toBe((await startedAt(job, ids[0])).getTime());
      expect(Date.parse(overdue.lastStartedAt)).toBe((await startedAt(job, ids[5])).getTime());
      expect(await confirm(overdue.claimId)).toBe(true);
      // More unfinished starts do not raise one alert per start.
      await later(40);
      const newest = await start(job, rpc, 0.5);
      expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
      await later(40);
      expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
      // The newest run finishes: one recovery notice.
      expect(await record(rpc, newest, "completed")).toBe(true);
      await finishedAgo(job, newest, 0.25);
      const [notice, ...after] = await claimFor(thresholdsFor(job, minutes));
      expect(after).toEqual([]);
      expect(notice).toMatchObject({ jobName: job, kind: "recovered", failures: 0 });
      expect(notice).not.toHaveProperty("unfinishedSince");
      expect(await confirm(notice.claimId)).toBe(true);
    });
  });

  it.each(UNFINISHED)("times %s starts with no finished run from no earlier than the watch began", async (job, rpc, minutes, optIn) => {
    await inCase("unfinished_never_finished", async () => {
      await watch(job, minutes, 0.5 * minutes);
      // Starts from before the watch began; none ever finishes.
      for (const ago of [3 * minutes, 2 * minutes, 0.4 * minutes, 1]) await start(job, rpc, ago);
      // First-run enrollment holds: under the threshold since the watch began.
      expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
      await watchedFor(job, minutes + 1);
      const [overdue, ...rest] = await claimFor(thresholdsFor(job, minutes));
      expect(rest).toEqual([]);
      expect(overdue).toMatchObject({ jobName: job, kind: "overdue", failures: 0 });
      const [{ watched }] = (await client.query("select watched_since as watched from private.scheduled_job_alert_state where job_name = $1", [job])).rows;
      expect(Date.parse(overdue.unfinishedSince)).toBe(watched.getTime());
      expect(overdue).not.toHaveProperty("watchedSince");
      expect(await release(overdue.claimId)).toBe(true);
      // A released claim is offered again with the same clock.
      const [again] = await claimFor(thresholdsFor(job, minutes));
      expect(again).toMatchObject({ kind: "overdue", unfinishedSince: overdue.unfinishedSince });
      expect(again.claimId).not.toBe(overdue.claimId);
      expect(await confirm(again.claimId)).toBe(true);
      if (optIn) {
        // Without its threshold an opt-in job is not watched at all.
        await later(40);
        expect((await claimFor(SCHEDULED_JOB_STALE_AFTER_SECONDS)).some((alert) => alert.jobName === job)).toBe(false);
      }
    });
  });

  it.each(UNFINISHED)("keeps a single stalled %s run, a healthy overlap and a late finish as before", async (job, rpc, minutes) => {
    await inCase("unfinished_unchanged", async () => {
      await watch(job, minutes, 6 * minutes);
      await finished(job, rpc, "completed", 4 * minutes, 4 * minutes - 1);
      // A single stalled run: overdue from its own start, with no new key.
      const stalled = await start(job, rpc, 2 * minutes);
      const [overdue] = await claimFor(thresholdsFor(job, minutes));
      expect(overdue).toMatchObject({ jobName: job, kind: "overdue" });
      expect(Object.keys(overdue).sort()).toEqual(OVERDUE_KEYS);
      expect(Date.parse(overdue.lastStartedAt)).toBe((await startedAt(job, stalled)).getTime());
      expect(await confirm(overdue.claimId)).toBe(true);
      await later(40);
      // A late finish: the stalled run completes after later runs started, and
      // the runs that started before it finished are not counted against it.
      // Older than the threshold so using the stalled run's start would alert.
      const overlapping = await start(job, rpc, 1.5 * minutes);
      expect(await record(rpc, stalled, "completed")).toBe(true);
      await finishedAgo(job, stalled, 0.5 * minutes);
      await start(job, rpc, 0.3 * minutes);
      expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
      // A healthy overlap: an earlier run still going while a later one completes.
      expect(await record(rpc, overlapping, "completed")).toBe(true);
      await finishedAgo(job, overlapping, 0.2 * minutes);
      await start(job, rpc, 0.1 * minutes);
      // The newest run is still going: no alert, and no recovery notice until a
      // newest run completes (the recovered rule is unchanged).
      expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
      await later(40);
      expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
    });
  });

  // Both transitions begin with a confirmed alert keyed to a single start.
  const confirmStall = async (job, rpc, minutes, ago) => {
    const stalled = await start(job, rpc, ago);
    const [first, ...rest] = await claimFor(thresholdsFor(job, minutes));
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ jobName: job, kind: "overdue" });
    expect(Date.parse(first.lastStartedAt)).toBe((await startedAt(job, stalled)).getTime());
    expect(await confirm(first.claimId)).toBe(true);
  };

  it("does not repeat a confirmed pre-enrollment stall after new starts (ledger 1808)", async () => {
    await inCase("unfinished_enrollment", async () => {
      const rpc = "record_platform_announcements_dispatch_run";
      const thresholds = thresholdsFor(ANNOUNCEMENTS, 20);
      // At the second check enrollment was 35 minutes ago; the run was then 40 minutes old.
      await confirmStall(ANNOUNCEMENTS, rpc, 20, 75);
      await watchedFor(ANNOUNCEMENTS, 35);
      await later(35);
      await start(ANNOUNCEMENTS, rpc, 15);
      await start(ANNOUNCEMENTS, rpc, 1);
      expect(await claimFor(thresholds)).toEqual([]);
    });
  });

  it("keeps a confirmed newest-start alert across the #14225 upgrade (ledger 1811)", async () => {
    await inCase("unfinished_upgrade", async () => {
      const rpc = "record_platform_announcements_dispatch_run";
      const thresholds = thresholdsFor(ANNOUNCEMENTS, 20);
      await watch(ANNOUNCEMENTS, 20, 150);
      await finished(ANNOUNCEMENTS, rpc, "completed", 120);
      // Claim with just the newest stall to reproduce the old body's confirmed key.
      await confirmStall(ANNOUNCEMENTS, rpc, 20, 60);
      await later(35);
      // Backfill the older member of the same series before the first upgraded check.
      await start(ANNOUNCEMENTS, rpc, 90);
      await start(ANNOUNCEMENTS, rpc, 1);
      expect(await claimFor(thresholds)).toEqual([]);
      // Once a run finishes, a brand new unfinished stall series still raises one fresh overdue alert.
      const fin = await finished(ANNOUNCEMENTS, rpc, "completed", 0.5, 0.4);
      const [recovered] = await claimFor(thresholds);
      expect(recovered).toMatchObject({ jobName: ANNOUNCEMENTS, kind: "recovered" });
      expect(await confirm(recovered.claimId)).toBe(true);
      // Move the completion and prior alert back so a fresh stall series after it ages past 20 minutes.
      await client.query(
        `update public.organization_job_runs
            set started_at = started_at - interval '60 minutes',
                finished_at = finished_at - interval '60 minutes'
          where job_name = $1`,
        [ANNOUNCEMENTS],
      );
      await client.query(
        `update private.scheduled_job_alert_state
            set overdue_for = overdue_for - interval '60 minutes',
                alerted_at = alerted_at - interval '60 minutes',
                watched_since = watched_since - interval '60 minutes'
          where job_name = $1`,
        [ANNOUNCEMENTS],
      );
      const freshFirst = await start(ANNOUNCEMENTS, rpc, 35);
      await start(ANNOUNCEMENTS, rpc, 1);
      const [freshOverdue, ...extra] = await claimFor(thresholds);
      expect(extra).toEqual([]);
      expect(freshOverdue).toMatchObject({ jobName: ANNOUNCEMENTS, kind: "overdue", failures: 0 });
      expect(Date.parse(freshOverdue.unfinishedSince)).toBe((await startedAt(ANNOUNCEMENTS, freshFirst)).getTime());
      expect(fin).toBeTruthy();
    });
  });

  it("uses bounded partial index probes for effective finish and open runs on long histories (ledger 1810)", async () => {
    await inCase("unfinished_plan_1810", async () => {
      // Seed 10,000 completed/failed rows plus 3 open runs for one job and analyze
      // so the planner sees a realistic history instead of a tiny page scan.
      await client.query(
        `insert into public.organization_job_runs (organization_id, job_name, run_id, status, started_at, finished_at)
         select null, $1, 'plan-hist-' || g,
                case when g % 20 = 0 then 'failed' else 'completed' end,
                now() - make_interval(mins => 10050 - g),
                case when g % 50 = 0 then null else now() - make_interval(mins => 10050 - g) + interval '5 seconds' end
         from generate_series(1, 10000) g`,
        [ANNOUNCEMENTS],
      );
      await client.query(
        `insert into public.organization_job_runs (organization_id, job_name, run_id, status, started_at, finished_at)
         values (null, $1, 'plan-open-1', 'in_progress', now() - interval '35 minutes', null),
                (null, $1, 'plan-open-2', 'in_progress', now() - interval '10 minutes', null),
                (null, $1, 'plan-open-3', 'in_progress', now() - interval '1 minute', null)`,
        [ANNOUNCEMENTS],
      );
      await client.query("analyze public.organization_job_runs");
      const explain = async (sql, params) => {
        const { rows } = await client.query(`explain (analyze, buffers, format json) ${sql}`, params);
        return rows[0]["QUERY PLAN"][0];
      };
      const collectNodeTypes = (node) => [
        node["Node Type"],
        ...(node.Plans ?? []).flatMap(collectNodeTypes),
      ];
      const assertLimitOverOrderedIndexScan = (planRoot, expectedIndex) => {
        const root = planRoot.Plan;
        expect(root["Node Type"]).toBe("Limit");
        expect(root["Actual Rows"]).toBeLessThanOrEqual(1);
        expect(root.Plans).toHaveLength(1);
        const child = root.Plans[0];
        expect(["Index Scan", "Index Only Scan", "Index Scan Backward", "Index Only Scan Backward"]).toContain(child["Node Type"]);
        expect(child["Index Name"]).toBe(expectedIndex);
        const allTypes = collectNodeTypes(root);
        for (const forbidden of ["Sort", "Seq Scan", "Bitmap Heap Scan", "Bitmap Index Scan"]) {
          expect(allTypes, `${expectedIndex}: ${JSON.stringify(allTypes)}`).not.toContain(forbidden);
        }
      };
      const finishPlan = await explain(
        `select coalesce(r.finished_at, r.started_at)
         from public.organization_job_runs r
         where r.job_name = $1 and r.status in ('completed', 'failed')
         order by coalesce(r.finished_at, r.started_at) desc
         limit 1`,
        [ANNOUNCEMENTS],
      );
      assertLimitOverOrderedIndexScan(finishPlan, "organization_job_runs_job_effective_finish_idx");
      const openAfterFinishPlan = await explain(
        `select r.started_at
         from public.organization_job_runs r
         where r.job_name = $1 and r.status = 'in_progress' and r.started_at > now() - interval '45 minutes'
         order by r.started_at asc
         limit 1`,
        [ANNOUNCEMENTS],
      );
      assertLimitOverOrderedIndexScan(openAfterFinishPlan, "organization_job_runs_job_in_progress_idx");
      const openNoFinishPlan = await explain(
        `select r.started_at
         from public.organization_job_runs r
         where r.job_name = $1 and r.status = 'in_progress'
         order by r.started_at asc
         limit 1`,
        [ANNOUNCEMENTS],
      );
      assertLimitOverOrderedIndexScan(openNoFinishPlan, "organization_job_runs_job_in_progress_idx");
    });
  });

  it.each(UNFINISHED)("counts an ordinary %s failure once and restarts the clock after it", async (job, rpc, minutes) => {
    await inCase("unfinished_after_failure", async () => {
      await watch(job, minutes, 6 * minutes);
      await finished(job, rpc, "completed", 4 * minutes, 4 * minutes - 1);
      await start(job, rpc, 3 * minutes);
      await start(job, rpc, 2.5 * minutes);
      await finished(job, rpc, "failed", 0.8 * minutes, 0.7 * minutes);
      await start(job, rpc, 0.5 * minutes);
      await start(job, rpc, 1);
      const [failed, ...rest] = await claimFor(thresholdsFor(job, minutes));
      expect(rest).toEqual([]);
      expect(failed).toMatchObject({ jobName: job, kind: "failed", failures: 1 });
      expect(failed).not.toHaveProperty("unfinishedSince");
      expect(Object.keys(failed).sort()).toEqual(OVERDUE_KEYS);
      const detail = await recordedDetail(job);
      expect(detail.length).toBeGreaterThan(2);
      for (const value of detail) expect(JSON.stringify(failed)).not.toContain(value);
      expect(await confirm(failed.claimId)).toBe(true);
      // The failure was a finished run: starts after it are younger than the
      // threshold, and the dead runs before it do not make the job overdue.
      await later(40);
      expect(await claimFor(thresholdsFor(job, minutes))).toEqual([]);
    });
  });

  it("measures overdue past deferred runs from the first unfinished start, not a skip (ledger 1141)", async () => {
    await inCase("unfinished_with_skips", async () => {
      expect(await claimFor(SCHEDULED_JOB_STALE_AFTER_SECONDS)).toEqual([]);
      const insert = (status, minutes) => client.query(
        `insert into public.organization_job_runs (organization_id, job_name, run_id, status, started_at, finished_at, failure_code)
         values (null, $1, $2, $3, now() - make_interval(secs => $4::double precision * 60),
                 case when $3 = 'in_progress' then null else now() - make_interval(secs => $4::double precision * 60) end,
                 case when $3 = 'skipped' then 'lock_busy' end)`,
        [DEFERRED, `unfinished-proof-${uuid()}`, status, minutes]);
      await insert("completed", 40);
      for (const [status, ago] of [["in_progress", 20], ["skipped", 15], ["in_progress", 10], ["skipped", 5], ["in_progress", 1]]) await insert(status, ago);
      const [overdue, ...rest] = await claimFor(SCHEDULED_JOB_STALE_AFTER_SECONDS);
      expect(rest).toEqual([]);
      expect(overdue).toMatchObject({ jobName: DEFERRED, kind: "overdue", failures: 0 });
      const [{ now }] = (await client.query("select now() as now")).rows;
      expect(now.getTime() - Date.parse(overdue.unfinishedSince)).toBe(20 * 60_000);
      expect(now.getTime() - Date.parse(overdue.lastStartedAt)).toBe(60_000);
      expect(await confirm(overdue.claimId)).toBe(true);
    });
  });

  it("never makes the monitor's own unfinished runs an alert candidate", async () => {
    await inCase("unfinished_monitor", async () => {
      for (let step = 0; step < 6; step += 1) {
        const id = uuid();
        expect((await asService("select public.record_scheduled_job_alerts_run($1::uuid, 'in_progress') as value", [id]))[0].value).toBe(true);
        await startedAgo("scheduled-job-alerts-tick", id, 120 - step * 20);
      }
      expect((await claimFor(SCHEDULED_JOB_STALE_AFTER_SECONDS)).some(({ jobName }) => jobName === "scheduled-job-alerts-tick")).toBe(false);
      await client.query("savepoint monitor_threshold");
      await expect(claimFor({ "scheduled-job-alerts-tick": 1_200 })).rejects.toMatchObject({ code: "22023" });
      await client.query("rollback to savepoint monitor_threshold");
    });
  });

  it("keeps organization rows, run ids and failure text out of every unfinished-run alert", async () => {
    await inCase("unfinished_redaction", async () => {
      const [job, rpc, minutes] = UNFINISHED.find(([name]) => name === ENGAGEMENT);
      await watch(job, minutes, 6 * minutes);
      await finished(job, rpc, "failed", 3 * minutes, 3 * minutes - 1);
      const confirmed = await claimFor(thresholdsFor(job, minutes));
      for (const alert of confirmed) expect(await confirm(alert.claimId)).toBe(true);
      await later(40);
      const ids = [];
      for (const ago of [2 * minutes, minutes, 1]) ids.push(await start(job, rpc, ago));
      const [overdue, ...rest] = await claimFor(thresholdsFor(job, minutes));
      expect(rest).toEqual([]);
      expect(overdue).toMatchObject({ kind: "overdue" });
      const text = JSON.stringify(overdue);
      const detail = await recordedDetail(job);
      for (const id of ids) expect(detail).toContain(id);
      for (const value of detail) expect(text).not.toContain(value);
      expect(text).not.toMatch(/organization_id|failure_code|redacted_summary/i);
      expect(Object.keys(overdue).sort()).toEqual([...OVERDUE_KEYS, "unfinishedSince"].sort());
    });
  });
});
