// @vitest-environment node
//
// BUG-UG-CASEWORK-DEADLINE-REMINDER-AT-NEVER-FIRES-20261001 (CR-023)
//
// The Deadline center collected "Reminder (optional)" into
// casework_deadlines.reminder_at and nothing read it, and no passed deadline
// ever became 'missed'. The minute sweep now delivers each reminder once with
// case-free copy to the creator and the assigned staff, consumes a stale one
// silently, marks passed unmet deadlines missed after the organization's grace
// hours with an audit row, and staff can record met / waived / reopen.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const migration = readFileSync(
  new URL("../supabase/migrations/20261002143000_casework_deadline_reminders_missed.sql", import.meta.url),
  "utf8",
);
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("casework deadline reminders and missed marking (static)", () => {
  it("registers both switches ON and the grace limit at 0, and never rewrites existing rows at apply", () => {
    expect(migration).toMatch(/\('features\.casework\.deadline_reminders', 'boolean',[\s\S]*?'true', null, null, null, 1500, 'casework', false\)/);
    expect(migration).toMatch(/\('features\.casework\.mark_missed_deadlines', 'boolean',[\s\S]*?'true', null, null, null, 1510, 'casework', true\)/);
    expect(migration).toMatch(/\('limits\.casework\.deadline_missed_grace_hours', 'integer',[\s\S]*?'0', 0, 168, null, 1520, 'casework', false\)/);
    const code = migration.replace(/--[^\n]*/g, "");
    expect(code).not.toMatch(/^update\s+public\.casework_deadlines/im);
  });

  it("schedules the minute sweep and pins it in the database contract", () => {
    expect(migration).toContain(
      "perform cron.schedule('casework-deadline-reminder-tick', '* * * * *', 'select private.casework_sweep_deadline_reminders(200)')",
    );
    expect(contract.cron).toContainEqual(expect.objectContaining({
      jobname: "casework-deadline-reminder-tick",
      commandContains: ["private.casework_sweep_deadline_reminders(200)"],
    }));
    expect(contract.functions.map((entry) => entry.sig)).toEqual(expect.arrayContaining([
      "private.casework_sweep_deadline_reminders(p_limit integer)",
      "public.casework_set_deadline_status(p_deadline_id uuid, p_status text)",
    ]));
  });

  it("is registered in the required database proof lane", () => {
    expect(PROOF_FILES).toContain("tests/casework-deadline-reminders-db.test.js");
  });
});

const ID = {
  org: "50902216-0000-4000-8000-000000000001",
  steward: "50902216-0000-4000-8000-000000000101",
  coordinator: "50902216-0000-4000-8000-000000000102",
  member: "50902216-0000-4000-8000-000000000103",
  case: "50902216-0000-4000-8000-000000000301",
};
const SESSION = {
  [ID.steward]: "50902216-0000-4000-8000-000000000201",
  [ID.coordinator]: "50902216-0000-4000-8000-000000000202",
  [ID.member]: "50902216-0000-4000-8000-000000000203",
};
// Holds no membership, so no case access: a reminder addressed only to them
// has no eligible recipient.
const OUTSIDER = "50902216-0000-4000-8000-000000000204";
const CHAPTER = "deadline-reminder-proof";
const REFERENCE = "DEADLINE-REMINDER-PROOF";
const LABEL = "Step 2 response from the director";
const COPY = {
  en: { title: "An issue deadline reminder is due", body: "Open Issue work to review the deadline on your issue list." },
  es: { title: "Tienes un recordatorio sobre el plazo de un asunto", body: "Abre Seguimiento de asuntos para revisar el plazo en tu lista de asuntos." },
};
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("casework deadline reminders and missed marking on a disposable database", () => {
  let db;

  async function as(userId, sql, params = []) {
    await db.query("savepoint as_user");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        sub: userId, role: "authenticated", session_id: SESSION[userId], aal: "aal2",
      })]);
      await db.query("set local role authenticated");
      const rows = (await db.query(sql, params)).rows;
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims', '', true)");
      await db.query("release savepoint as_user");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint as_user");
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims', '', true)");
      throw error;
    }
  }
  const sweep = async () => (await db.query("select private.casework_sweep_deadline_reminders(200) n")).rows[0].n;
  const notices = async (userId) => (await db.query(
    "select id, title, body, kind from public.member_notifications where user_id = $1 and title = any($2::text[])",
    [userId, [COPY.en.title, COPY.es.title]],
  )).rows;
  const deadline = async (id) => (await db.query(
    "select status, reminder_disposition as disposition, reminder_sent_at is not null as sent from public.casework_deadlines where id = $1", [id],
  )).rows[0];
  const insertDeadline = async ({ due, reminder = null, status = "active", createdBy = ID.steward }) => (await db.query(
    `insert into public.casework_deadlines(case_id, organization_id, chapter_id, kind, label, due_at, status, reminder_at, created_by)
     values ($1, $2, $3, 'response', $4, now() + $5::interval, $6, case when $7::text is null then null else now() + $7::interval end, $8)
     returning id`,
    [ID.case, ID.org, CHAPTER, LABEL, due, status, reminder, createdBy],
  )).rows[0].id;
  const setSetting = (key, value) => db.query(
    `insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, $3::jsonb)
     on conflict (organization_id, setting_key) do update set value = excluded.value`,
    [ID.org, key, JSON.stringify(value)],
  );
  const clearSetting = (key) => db.query(
    "delete from public.organization_setting_values where organization_id = $1 and setting_key = $2", [ID.org, key],
  );

  beforeAll(async () => {
    db = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "casework-deadline-reminders-proof",
    });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    // Only this proof's deadlines are due or passed inside the transaction.
    await db.query("update public.casework_deadlines set reminder_disposition = 'expired' where reminder_disposition is null and reminder_at is not null");
    await db.query("update public.casework_deadlines set status = 'met' where status in ('active', 'extended') and due_at < now() + interval '30 days'");
    await db.query("insert into auth.users(id, email) values ($1, 'deadline-outsider@example.invalid')", [OUTSIDER]);
    for (const id of [ID.steward, ID.coordinator, ID.member]) {
      await db.query("insert into auth.users(id, email) values ($1, $2)", [id, `deadline-${id.slice(-3)}@example.invalid`]);
      await db.query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [SESSION[id], id]);
      await db.query(
        `insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at)
         values (gen_random_uuid(), $1, 'deadline-proof-totp', 'totp', 'verified', now(), now())`,
        [id],
      );
    }
    await db.query(
      "insert into public.organizations(id, slug, name, created_by) values ($1, 'deadline-reminder-proof-org', 'Deadline reminder proof', $2)",
      [ID.org, ID.steward],
    );
    await db.query(
      "insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values ($1, $1, $1, $2, false, 9925)",
      [CHAPTER, ID.org],
    );
    for (const id of [ID.steward, ID.coordinator, ID.member]) {
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [ID.org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [id, CHAPTER]);
      await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [id, CHAPTER]);
    }
    await db.query("update public.member_profiles set language = 'es' where id = $1", [ID.coordinator]);
    await db.query(
      "insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'steward', $2), ($1, $3, 'coordinator', $2)",
      [ID.org, ID.steward, ID.coordinator],
    );
    await db.query(
      `insert into public.member_cases(id, user_id, reference, title, case_type, step, status, steward_user_id, coordinator_user_id)
       values ($1, $2, $3, 'Deadline reminder proof case', 'other', 'Intake', 'active', $4, $5)`,
      [ID.case, ID.member, REFERENCE, ID.steward, ID.coordinator],
    );

    // #8589: committed data gives every steward grant its migration

    // assignments; an organization grant reaches only chapters it has one in.

    await migrateLegacyStewardFixtures(db);
  }, 60_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("keeps the sweep internal and the status routine narrowly granted", async () => {
    const rows = (await db.query(
      `select p.oid::regprocedure::text signature, p.prosecdef,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') authenticated,
         has_function_privilege('anon', p.oid, 'EXECUTE') anon
       from pg_catalog.pg_proc p where p.oid = any($1::regprocedure[]) order by 1`,
      [["private.casework_sweep_deadline_reminders(integer)", "public.casework_set_deadline_status(uuid,text)"]],
    )).rows;
    expect(rows).toEqual([
      { signature: "casework_set_deadline_status(uuid,text)", prosecdef: true, authenticated: true, anon: false },
      { signature: "private.casework_sweep_deadline_reminders(integer)", prosecdef: true, authenticated: false, anon: false },
    ]);
  });

  it("delivers a due reminder once to the creator and the assigned staff, in their language, without case detail", async () => {
    const id = await insertDeadline({ due: "2 days", reminder: "-5 minutes" });
    const stewardBefore = await notices(ID.steward);
    const coordinatorBefore = await notices(ID.coordinator);
    expect(await sweep()).toBe(2);
    const steward = (await notices(ID.steward)).filter((row) => !stewardBefore.some((old) => old.id === row.id));
    const coordinator = (await notices(ID.coordinator)).filter((row) => !coordinatorBefore.some((old) => old.id === row.id));
    expect(steward.map(({ title, body, kind }) => ({ title, body, kind }))).toEqual([{ ...COPY.en, kind: "deadlines" }]);
    expect(coordinator.map(({ title, body, kind }) => ({ title, body, kind }))).toEqual([{ ...COPY.es, kind: "deadlines" }]);
    for (const row of [...steward, ...coordinator]) {
      for (const text of [row.title, row.body]) {
        expect(text).not.toContain(REFERENCE);
        expect(text).not.toContain(LABEL);
      }
    }
    expect(await notices(ID.member)).toEqual([]);
    expect(await deadline(id)).toEqual({ status: "active", disposition: "sent", sent: true });
    expect(await sweep()).toBe(0);
  });

  it("records a stale reminder expired, never sent, and sends no notice", async () => {
    const id = await insertDeadline({ due: "3 days", reminder: "-2 days" });
    const before = (await notices(ID.steward)).length;
    expect(await sweep()).toBe(0);
    expect(await deadline(id)).toEqual({ status: "active", disposition: "expired", sent: false });
    expect((await notices(ID.steward)).length).toBe(before);
  });

  it("records a fresh reminder on an already passed deadline expired, not sent", async () => {
    const id = await insertDeadline({ due: "-1 minute", reminder: "-5 minutes" });
    const before = (await notices(ID.steward)).length;
    await sweep();
    expect(await deadline(id)).toMatchObject({ disposition: "expired", sent: false });
    expect((await notices(ID.steward)).length).toBe(before);
    await db.query("update public.casework_deadlines set status = 'waived' where id = $1", [id]);
  });

  it("records a reminder that went stale while switched off as suppressed, not sent", async () => {
    await setSetting("features.casework.deadline_reminders", false);
    const id = await insertDeadline({ due: "5 days", reminder: "-30 hours" });
    expect(await sweep()).toBe(0);
    expect(await deadline(id)).toEqual({ status: "active", disposition: "suppressed", sent: false });
    await clearSetting("features.casework.deadline_reminders");
  });

  it("records no_recipient when nobody listed can open the case, and sends nothing", async () => {
    await db.query("update public.member_cases set steward_user_id = null, coordinator_user_id = null where id = $1", [ID.case]);
    try {
      const id = await insertDeadline({ due: "6 days", reminder: "-1 minute", createdBy: OUTSIDER });
      expect(await sweep()).toBe(0);
      expect(await deadline(id)).toEqual({ status: "active", disposition: "no_recipient", sent: false });
      expect(await notices(OUTSIDER)).toEqual([]);
    } finally {
      await db.query("update public.member_cases set steward_user_id = $2, coordinator_user_id = $3 where id = $1", [ID.case, ID.steward, ID.coordinator]);
    }
  });

  it("refuses a sent time without a sent disposition", async () => {
    const id = await insertDeadline({ due: "7 days" });
    await db.query("savepoint bad_disposition");
    await expect(db.query("update public.casework_deadlines set reminder_disposition = 'expired', reminder_sent_at = now() where id = $1", [id]))
      .rejects.toMatchObject({ code: "23514" });
    await db.query("rollback to savepoint bad_disposition");
  });

  it("holds a fresh reminder while reminders are switched off and sends it once they are back on", async () => {
    await setSetting("features.casework.deadline_reminders", false);
    const id = await insertDeadline({ due: "4 days", reminder: "-1 minute" });
    expect(await sweep()).toBe(0);
    expect(await deadline(id)).toEqual({ status: "active", disposition: null, sent: false });
    await clearSetting("features.casework.deadline_reminders");
    expect(await sweep()).toBe(2);
    expect(await deadline(id)).toEqual({ status: "active", disposition: "sent", sent: true });
  });

  it("marks a passed unmet deadline missed with one audit row, after the grace hours", async () => {
    await setSetting("limits.casework.deadline_missed_grace_hours", 24);
    const id = await insertDeadline({ due: "-1 hour" });
    await sweep();
    expect((await deadline(id)).status).toBe("active");
    await clearSetting("limits.casework.deadline_missed_grace_hours");
    expect(await sweep()).toBe(1);
    expect((await deadline(id)).status).toBe("missed");
    const audit = (await db.query(
      "select event_type, entity_type, actor_user_id, metadata from public.casework_audit_events where entity_id = $1",
      [id],
    )).rows;
    expect(audit).toEqual([{
      event_type: "deadline_decided", entity_type: "deadline", actor_user_id: null,
      metadata: { decision: "missed", automatic: true, kind: "response" },
    }]);
    expect(await sweep()).toBe(0);
  });

  it("keeps a missed deadline on the overdue tile and in the next-action queue until it is resolved", async () => {
    // Two days overdue, so its due date is before today in every time zone.
    const id = await insertDeadline({ due: "-2 days" });
    await sweep();
    expect((await deadline(id)).status).toBe("missed");
    const { rows: [expected] } = await db.query(
      `select count(*)::int as n, count(*) filter (where status = 'missed')::int as missed
         from public.casework_deadlines
        where case_id = $1 and kind = 'response' and status in ('active', 'extended', 'missed') and due_at < now()`,
      [ID.case],
    );
    expect(expected.missed).toBeGreaterThan(0);
    const tile = await as(ID.steward, "select kind, deadline_count::int as n from public.casework_dashboard_overdue_deadlines()");
    // One deadline per active case, the one private.case_next_deadline
    // selects (#10235): the case's earliest open response deadline.
    expect(expected.n).toBeGreaterThan(0);
    expect(tile).toEqual([{ kind: "response", n: 1 }]);
    const [{ value: queue }] = await as(ID.steward, "select public.get_case_queue_next_actions('steward', 50) as value");
    const risk = (queue.items ?? []).filter((item) => item.kind === "deadline_risk" && item.caseId === ID.case);
    expect(risk).toHaveLength(1);
    expect(risk[0].days).toBeLessThan(0);
    // Resolving every overdue deadline takes the case off both surfaces.
    await db.query("update public.casework_deadlines set status = 'met' where case_id = $1 and due_at < now() and status in ('active', 'extended', 'missed')", [ID.case]);
    expect(await as(ID.steward, "select kind from public.casework_dashboard_overdue_deadlines()")).toEqual([]);
  });

  it("leaves passed deadlines alone while missed marking is switched off", async () => {
    await setSetting("features.casework.mark_missed_deadlines", false);
    const id = await insertDeadline({ due: "-2 hours" });
    expect(await sweep()).toBe(0);
    expect((await deadline(id)).status).toBe("active");
    await clearSetting("features.casework.mark_missed_deadlines");
    await db.query("update public.casework_deadlines set status = 'waived' where id = $1", [id]);
  });

  it("lets assigned staff record met, waived or reopened, audited, and refuses members and bad values", async () => {
    const id = await insertDeadline({ due: "-3 hours" });
    await sweep();
    expect((await deadline(id)).status).toBe("missed");
    const [{ met }] = await as(ID.steward, "select (public.casework_set_deadline_status($1, 'met')).status met", [id]);
    expect(met).toBe("met");
    const audit = (await db.query(
      "select actor_user_id, metadata from public.casework_audit_events where entity_id = $1 order by id",
      [id],
    )).rows;
    expect(audit.at(-1)).toEqual({ actor_user_id: ID.steward, metadata: { decision: "met", previousStatus: "missed" } });
    await expect(as(ID.steward, "select public.casework_set_deadline_status($1, 'missed')", [id])).rejects.toMatchObject({ code: "22023" });
    await expect(as(ID.member, "select public.casework_set_deadline_status($1, 'waived')", [id])).rejects.toMatchObject({ code: "P0002" });
    const [{ waived }] = await as(ID.coordinator, "select (public.casework_set_deadline_status($1, 'waived')).status waived", [id]);
    expect(waived).toBe("waived");
    // Reopening a passed deadline is honest: the next sweep records it missed again.
    await as(ID.steward, "select public.casework_set_deadline_status($1, 'active')", [id]);
    await sweep();
    expect((await deadline(id)).status).toBe("missed");
  });

  const requestExtension = async (id, interval, key = null) => (await as(
    ID.member,
    `select extension.id, extension.status, extension.requested_due_at
       from public.casework_request_deadline_extension($1, now() + $2::interval, 'Waiting on the requested records', coalesce($3::uuid, gen_random_uuid())) extension`,
    [id, interval, key],
  ))[0];
  const approveExtension = (id) => as(ID.coordinator,
    "select extension.id, extension.status from public.casework_decide_deadline_extension($1, 'approved') extension", [id]);
  const deadlineState = async (id) => (await db.query(
    "select status, due_at from public.casework_deadlines where id = $1", [id],
  )).rows[0];
  const extensionState = async (id) => (await db.query(
    "select status, decided_by from public.casework_deadline_extensions where id = $1", [id],
  )).rows[0];
  const extensionAuditCount = async (id, eventType) => (await db.query(
    "select count(*)::int n from public.casework_audit_events where entity_id = $1 and event_type = $2", [id, eventType],
  )).rows[0].n;

  it.each(["30 days", "31 days"])("refuses an approval when the deadline already moved to %s", async (currentDue) => {
    const deadlineId = await insertDeadline({ due: "20 days" });
    const extension = await requestExtension(deadlineId, "30 days");
    // A pending request from before this repair can have a stale date.
    await db.query("update public.casework_deadlines set due_at = now() + $2::interval, status = 'extended' where id = $1", [deadlineId, currentDue]);
    const before = await deadlineState(deadlineId);
    await expect(approveExtension(extension.id)).rejects.toMatchObject({ code: "22023" });
    expect(await deadlineState(deadlineId)).toEqual(before);
    expect(await extensionState(extension.id)).toEqual({ status: "requested", decided_by: null });
  });

  it("approves one later date and closes the other pending requests on that deadline", async () => {
    const deadlineId = await insertDeadline({ due: "20 days" });
    const otherDeadline = await insertDeadline({ due: "20 days" });
    const earlier = await requestExtension(deadlineId, "30 days");
    const chosen = await requestExtension(deadlineId, "40 days");
    const later = await requestExtension(deadlineId, "50 days");
    const unrelated = await requestExtension(otherDeadline, "30 days");
    const expected = { status: "extended", due_at: chosen.requested_due_at };

    expect(await approveExtension(chosen.id)).toEqual([{ id: chosen.id, status: "approved" }]);
    expect(await deadlineState(deadlineId)).toEqual(expected);
    for (const sibling of [earlier, later]) {
      expect(await extensionState(sibling.id)).toEqual({ status: "denied", decided_by: ID.coordinator });
    }
    expect(await extensionState(unrelated.id)).toEqual({ status: "requested", decided_by: null });
    expect(await approveExtension(earlier.id)).toEqual([{ id: earlier.id, status: "denied" }]);
    expect(await approveExtension(later.id)).toEqual([{ id: later.id, status: "denied" }]);
    expect(await approveExtension(chosen.id)).toEqual([{ id: chosen.id, status: "approved" }]);
    expect(await deadlineState(deadlineId)).toEqual(expected);
  });

  const reminderOf = async (id) => (await db.query(
    `select (extract(epoch from due_at - reminder_at) / 3600)::int as hours_ahead, reminder_disposition as disposition, reminder_sent_at is not null as sent,
       reminder_at > now() as ahead from public.casework_deadlines where id = $1`, [id])).rows[0];
  const extendTo = async (id, interval) => {
    const asked = await requestExtension(id, interval);
    expect((await approveExtension(asked.id))[0].status).toBe("approved");
    return asked;
  };

  it("reminds once more for the date of an approved extension after the old date was reminded, and only once (#15633)", async () => {
    const id = await insertDeadline({ due: "71 hours", reminder: "-1 hour" });
    const before = (await notices(ID.steward)).length;
    expect(await sweep()).toBeGreaterThan(0);
    expect((await notices(ID.steward)).length).toBe(before + 1);
    await extendTo(id, "20 days");
    expect(await reminderOf(id)).toEqual({ hours_ahead: 72, disposition: null, sent: false, ahead: true });
    expect(await sweep()).toBe(0);
    await db.query("update public.casework_deadlines set reminder_at = now() - interval '1 minute' where id = $1", [id]);
    expect(await sweep()).toBeGreaterThan(0);
    expect((await notices(ID.steward)).length).toBe(before + 2);
    expect((await deadline(id)).disposition).toBe("sent");
    expect(await sweep()).toBe(0);
    expect((await notices(ID.steward)).length).toBe(before + 2);
  });

  it("moves a reminder that was not sent yet to the new date, and keeps none where staff set none (#15633)", async () => {
    const waiting = await insertDeadline({ due: "10 days", reminder: "5 days" });
    await extendTo(waiting, "30 days");
    expect(await reminderOf(waiting)).toEqual({ hours_ahead: 120, disposition: null, sent: false, ahead: true });
    const without = await insertDeadline({ due: "10 days" });
    await extendTo(without, "30 days");
    expect(await reminderOf(without)).toEqual({ hours_ahead: null, disposition: null, sent: false, ahead: null });
    // The time ahead that staff chose has passed for the new date as well: the day before it.
    const long = await insertDeadline({ due: "1 day", reminder: "-10 days" });
    await extendTo(long, "3 days");
    expect(await reminderOf(long)).toEqual({ hours_ahead: 24, disposition: null, sent: false, ahead: true });
    expect(await sweep()).toBe(0);
  });

  it("leaves the reminder alone when an extension is denied, and sends none once the extended deadline is settled (#15633)", async () => {
    const denied = await insertDeadline({ due: "10 days", reminder: "5 days" });
    const asked = await requestExtension(denied, "30 days");
    await as(ID.coordinator, "select public.casework_decide_deadline_extension($1, 'denied')", [asked.id]);
    expect(await reminderOf(denied)).toEqual({ hours_ahead: 120, disposition: null, sent: false, ahead: true });
    for (const settled of ["met", "waived"]) {
      const id = await insertDeadline({ due: "10 days", reminder: "5 days" });
      await extendTo(id, "30 days");
      await as(ID.steward, "select public.casework_set_deadline_status($1, $2)", [id, settled]);
      await db.query("update public.casework_deadlines set reminder_at = now() - interval '1 minute' where id = $1", [id]);
      const told = (await notices(ID.steward)).length;
      expect(await sweep()).toBe(0);
      expect((await notices(ID.steward)).length).toBe(told);
    }
  });

  it("returns the denied receipt without another write when staff approve a closed sibling", async () => {
    const deadlineId = await insertDeadline({ due: "20 days" });
    const first = await requestExtension(deadlineId, "30 days");
    const second = await requestExtension(deadlineId, "40 days");
    await approveExtension(second.id);
    const deadlineBefore = await deadlineState(deadlineId);
    const readExtension = async () => (await db.query(
      "select * from public.casework_deadline_extensions where id = $1", [first.id],
    )).rows[0];
    const denied = await readExtension();
    const decisions = await extensionAuditCount(first.id, "deadline_decided");
    expect(denied.status).toBe("denied");
    expect(await approveExtension(first.id)).toEqual([{ id: first.id, status: "denied" }]);
    expect(await deadlineState(deadlineId)).toEqual(deadlineBefore);
    expect(await readExtension()).toEqual(denied);
    expect(await extensionAuditCount(first.id, "deadline_decided")).toBe(decisions);
  });

  it.each(["met", "waived"])("refuses a new request and an existing approval on a deadline already %s", async (status) => {
    const deadlineId = await insertDeadline({ due: "20 days" });
    const extension = await requestExtension(deadlineId, "30 days");
    await db.query("update public.casework_deadlines set status = $2 where id = $1", [deadlineId, status]);
    const before = await deadlineState(deadlineId);
    await expect(requestExtension(deadlineId, "40 days")).rejects.toMatchObject({ code: "22023" });
    await expect(approveExtension(extension.id)).rejects.toMatchObject({ code: "22023" });
    expect(await deadlineState(deadlineId)).toEqual(before);
  });

  it.each(["met", "waived"])("closes pending requests when staff mark the deadline %s", async (status) => {
    const deadlineId = await insertDeadline({ due: "20 days" });
    const key = (await db.query("select gen_random_uuid() as id")).rows[0].id;
    const first = await requestExtension(deadlineId, "30 days", key);
    const requests = [first, await requestExtension(deadlineId, "40 days")];
    const before = await deadlineState(deadlineId);
    await as(ID.steward, "select public.casework_set_deadline_status($1, $2)", [deadlineId, status]);
    expect(await deadlineState(deadlineId)).toEqual({ ...before, status });
    for (const extension of requests) {
      expect(await extensionState(extension.id)).toEqual({ status: "denied", decided_by: ID.steward });
    }
    expect(await requestExtension(deadlineId, "30 days", key)).toEqual({ ...first, status: "denied" });
  });

  it("refuses a reused key for a different deadline or requested date", async () => {
    const deadlineId = await insertDeadline({ due: "20 days" });
    const otherDeadlineId = await insertDeadline({ due: "20 days" });
    const key = (await db.query("select gen_random_uuid() as id")).rows[0].id;
    const receipt = await requestExtension(deadlineId, "30 days", key);

    await expect(requestExtension(otherDeadlineId, "30 days", key)).rejects.toMatchObject({ code: "22023" });
    await expect(requestExtension(deadlineId, "40 days", key)).rejects.toMatchObject({ code: "22023" });
    expect(await extensionAuditCount(receipt.id, "deadline_requested")).toBe(1);
  });

  it.each(["met", "waived"])("replays a request without another audit write before and after the deadline is %s", async (status) => {
    const deadlineId = await insertDeadline({ due: "20 days" });
    const key = (await db.query("select gen_random_uuid() as id")).rows[0].id;
    const receipt = await requestExtension(deadlineId, "30 days", key);
    const countRequests = () => extensionAuditCount(receipt.id, "deadline_requested");
    expect(await countRequests()).toBe(1);
    expect(await requestExtension(deadlineId, "30 days", key)).toEqual(receipt);
    expect.soft(await countRequests()).toBe(1);

    await as(ID.steward, "select public.casework_set_deadline_status($1, $2)", [deadlineId, status]);
    const replay = await requestExtension(deadlineId, "30 days", key);
    expect(replay).toEqual({ ...receipt, status: "denied" });
    expect(await countRequests()).toBe(1);
  });
});
