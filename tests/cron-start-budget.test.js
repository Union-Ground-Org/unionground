// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reviewedPreGateRead } from "../scripts/account-case-graph-inventory.mjs";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { PRODUCT_JOBS, staleAfterMsForCadence } from "../src/features/operations/jobRegistry.js";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const sql = stripComments(loadMigrationSql("stagger_cron_starts_and_dispatch_minutes"));
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const minuteTasks = ["member-messaging-dispatch", "casework-alert-escalation-tick", "casework-reminder-delivery-tick", "live-poll-schedule-tick", "casework-deadline-reminder-tick", "mi1-job-health-sync"];
const oldSchedules = {
  "notifications-dispatch-tick": "*/5 * * * *", "integration-webhooks-dispatch-tick": "*/5 * * * *", "ballot-choices-mix-recent": "*/5 * * * *",
  "appointment-reminders-tick": "*/10 * * * *", "workload-reminders-tick": "*/10 * * * *", "sso-identity-link-sweep": "*/10 * * * *",
  "issue-intelligence-weekly-digest": "*/10 13-23 * * 1", "analytics-usage-digest": "*/20 13-23 * * *",
  "ballot-notices-tick": "*/15 * * * *", "event-notices-tick": "*/15 * * * *", "chapter-leadership-claims-tick": "*/15 * * * *",
  "weekly-question-selection-tick": "17 * * * *", "survey-operations-sweep": "41 * * * *",
};
// #9446 parts 6b and 6c move three jobs to every zone's local hour after the
// stagger, and #16097 runs the event notices every 5 minutes; the stagger's own counts and checks read their schedules as the
// stagger left them.
const STAGGERED_THEN = {
  "deadline-notices-tick": "5 13 * * *",
  "issue-intelligence-weekly-digest": "8-58/10 13-23 * * 1",
  "analytics-usage-digest": "7-47/20 13-23 * * *",
  "event-notices-tick": "5-50/15 * * * *",
};
const asStaggered = (job) => ({ ...job, schedule: STAGGERED_THEN[job.jobname] ?? job.schedule });
const fieldMatches = (field, value) => field === "*" || field.split(",").some((part) => {
  const [range, step = "1"] = part.split("/");
  const [start, end] = range === "*" ? [0, 59] : range.split("-").map(Number);
  return value >= start && (end === undefined ? value === start : value <= end && (value - start) % Number(step) === 0);
});
const starts = (job, day, hour, minute) => {
  const [m, h, , , d] = job.schedule.split(" ");
  return job.active && fieldMatches(m, minute) && fieldMatches(h, hour) && fieldMatches(d, day);
};
const peak = (jobs) => {
  let max = 0;
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m++) {
    max = Math.max(max, jobs.filter((j) => starts(j, d, h, m)).length);
  }
  return max;
};

describe("cron connection start budget", () => {
  it("is accepted by the hosted apply transaction guard", () => {
    expect(sourceTransactionProblem(loadMigrationSql("stagger_cron_starts_and_dispatch_minutes"))).toBeNull();
  });

  it("admits only this exact adapter source before the delegated graph gates", () => {
    // Ledger 1141 restated the adapter (a lock timeout is a skipped lock_busy
    // deferral); #13573 restated it with one bounded draft purge in the
    // messaging branch; #14376 restated it with one bounded wage/retaliation
    // filing-deadline sync in the deadline-reminder branch, in its own
    // exception block; #16151 restated it with the sweep for forms no Steward
    // can read, in its own block before the alert escalations. That is the
    // installed source.
    const raw = loadMigrationSql("forms_without_a_steward_reach_an_officer");
    const declaration = raw.indexOf("CREATE OR REPLACE FUNCTION private.run_minute_cron_task(p_job_name text)");
    const start = raw.indexOf("AS $function$", declaration) + "AS $function$".length;
    const source = raw.slice(start, raw.indexOf("$function$;", start));
    const name = "private.run_minute_cron_task";
    expect(reviewedPreGateRead({ name, source })).toBe(true);
    expect(reviewedPreGateRead({ name, source: `${source} ` })).toBe(false);
    expect(reviewedPreGateRead({ name: "private.other_adapter", source })).toBe(false);
    expect(source).not.toMatch(/\b(?:insert\s+into|update|delete\s+from)\s+(?:public|private)\./i);
    expect(source).toContain("when lock_not_available then\n      outcome := 'skipped'; failure := 'lock_busy';");
    // The task's own handlers: a lock timeout is caught before the catch-all.
    expect(source.indexOf("when lock_not_available then")).toBeLessThan(source.indexOf("when others then\n      outcome := 'failed'; failure := 'cron_failed';"));
    // The draft purge's failure is contained in its own block and never undoes the sends.
    expect(source).toContain("perform private.purge_expired_member_message_drafts(200);\n        exception when query_canceled or others then\n          raise warning 'Expired draft purge failed [%]', sqlstate;");
  });

  it("reduces the full-week maximum from seventeen starts to four and the minute jobs from six to one", () => {
    for (const job of contract.cron) expect(job.schedule.split(" ").slice(2, 4)).toEqual(["*", "*"]);
    const before = contract.cron.map((j) => ({ ...j, active: true, schedule: oldSchedules[j.jobname] ?? asStaggered(j).schedule }));
    expect(peak(before)).toBe(17);
    expect(peak(contract.cron)).toBe(4);
    expect(before.filter((j) => j.schedule === "* * * * *")).toHaveLength(6);
    expect(contract.cron.filter((j) => j.active && j.schedule === "* * * * *").map((j) => j.jobname)).toEqual(["mi1-job-health-sync"]);
  });

  it("never leaves people waiting for more than 5 minutes for the rest of an event or minutes notice (#16097)", () => {
    // 5-55/5 looks like every 5 minutes and leaves out the full hour, when most meetings begin.
    const job = contract.cron.find((j) => j.jobname === "event-notices-tick");
    const at = Array.from({ length: 24 * 60 }, (_, m) => m).filter((m) => starts(job, 1, Math.floor(m / 60), m % 60));
    const gaps = at.map((m, i) => (at[i + 1] ?? at[0] + 24 * 60) - m);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(5);
    const hole = { ...job, schedule: "5-55/5 * * * *" };
    expect(starts(hole, 1, 15, 0) || starts(hole, 1, 14, 59)).toBe(false);
  });

  it("keeps each staggered job's hourly frequency, hour/day eligibility and command", () => {
    for (const [name, old] of Object.entries(oldSchedules)) {
      const current = asStaggered(contract.cron.find((j) => j.jobname === name));
      expect(current.schedule.split(" ").slice(1)).toEqual(old.split(" ").slice(1));
      const minutes = (schedule) => Array.from({ length: 60 }, (_, m) => m).filter((m) => fieldMatches(schedule.split(" ")[0], m));
      expect(minutes(current.schedule)).toHaveLength(minutes(old).length);
      expect(minutes(current.schedule)).not.toContain(0);
      expect(sql).toContain(`schedule := '${current.schedule}') from cron.job j where j.jobname = '${name}'`);
      // The single sign-on sweep stays in the database; its screen is left out.
      if (name === "sso-identity-link-sweep") expect(PRODUCT_JOBS.some((j) => j.jobName === name)).toBe(false);
      else expect(PRODUCT_JOBS.find((j) => j.jobName === name).cadence).toBe(contract.cron.find((j) => j.jobname === name).schedule);
    }
    expect(sql).not.toMatch(/(?:update|insert into|delete from) cron\./i);
    // Alter only schedule/active on the original jobs; the command that selects
    // each current time window stays on its original definition.
    expect(sql.match(/command :=/g)).toHaveLength(1);
  });

  it("gives each task its own top-level statement deadline and transaction", () => {
    const command = sql.split("$dispatch$")[1];
    const blocks = command.match(/begin; set local statement_timeout = '8s'; set local lock_timeout = '3s';\s*select private.run_minute_cron_task\('[^']+'\);[ \t]+commit;/g);
    expect(blocks).toHaveLength(6);
    expect(command).not.toMatch(/^[ \t]*(?:begin|commit);[ \t]*$/m);
    for (const task of minuteTasks) {
      expect(contract.cron.find((job) => job.jobname === "mi1-job-health-sync").commandContains)
        .toContain(`select private.run_minute_cron_task('${task}'); commit;`);
    }
    expect([...command.matchAll(/run_minute_cron_task\('([^']+)'\)/g)].map((m) => m[1])).toEqual(minuteTasks);
    for (const name of minuteTasks.slice(0, -1)) expect(sql).toContain(`active := false) from cron.job j where j.jobname = '${name}'`);
    expect(fnBody(sql, "private.run_minute_cron_task(p_job_name text)")).toContain("when query_canceled then");
    expect(sql).toContain("from public, anon, authenticated, service_role");
    expect(sql).not.toMatch(/alter system|use_background_workers|(?:delete|truncate).*cron\.job_run_details/i);
  });

  it("preserves the latest health reader apart from adding direct mirror-task outcomes", () => {
    const old = stripComments(loadMigrationSql("learning_period_engine"));
    const reader = "public.list_organization_job_health()";
    expect(fnBody(sql, reader).replace("'member-messaging-dispatch', 'mi1-job-health-sync',", "'member-messaging-dispatch',")).toBe(fnBody(old, reader));
    expect(sql).not.toContain("create or replace function private.sync_organization_job_runs_from_cron_history");
    expect(PRODUCT_JOBS.find((j) => j.jobName === "mi1-job-health-sync").cadence).toBe("* * * * *");
  });

  it.each([["1-56/5 * * * *", 12], ["4-54/10 * * * *", 22], ["4-49/15 * * * *", 32], ["7-47/20 13-23 * * *", 42]])("retains missing-run thresholds for staggered cadence %s", (cadence, minutes) => {
    expect(staleAfterMsForCadence(cadence)).toBe(minutes * 60_000);
  });
});
