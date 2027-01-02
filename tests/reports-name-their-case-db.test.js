// @vitest-environment node
//
//
// (#16466), first file. The list of private cases gives a Steward the id of a
// hidden case without its member. With an ordinary, a restricted and a
// hidden-identity case this proves, as a signed-in Steward who covers the
// member, that the calls on a report give its case only to its member and to
// whoever may open it, that asking again for a case that is not shown is
// answered like any report that already became something else, and that the
// list of shared pay proof already keeps to the same rule. Every person is
// fictional and every write rolls back.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { CLOSED, KINDS, closedCaseFixture } from "./helpers/closed-case-fixture.js";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "reports_name_their_case_only_to_who_may_open_it";
const NAME = findMigrationName(FRAGMENT);
const undoSql = readFileSync(new URL(`../supabase/rollback/${NAME}`, import.meta.url), "utf8");
const HANDLED = { refused: "22023", message: "intake report already converted to another target" };
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

describe("the migration file", () => {
  it("passes the hosted transaction parser, both ways, and opens one private helper", () => {
    const sql = loadMigrationSql(FRAGMENT);
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(sourceTransactionProblem(undoSql)).toBeNull();
    expect([...sql.matchAll(/^grant execute on function ([\w.]+)/gmu)].map((match) => match[1]))
      .toEqual(["private.intake_report_case_shown", "public.list_intake_report_cases"]);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the case of a report follows who may open the case", () => {
  let client, org, chapter, people, cases, reports, entries, claim, ask, value, named, opens, linked, shared;

  beforeAll(async () => {
    ({ client, org, chapter, people, cases, reports, entries, claim, ask, value, named, opens, linked, shared } = await closedCaseFixture("report-case-proof"));
  }, 120000);

  // One failed test leaves nothing behind for the next one.
  beforeEach(() => client.query("savepoint each_test"));
  afterEach(() => client.query("rollback to savepoint each_test"));

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("starts from three cases of one member, two of them closed to the covering Steward", async () => {
    expect(await opens("peer")).toEqual(["ordinary"]);
    expect(await opens("steward")).toEqual([...KINDS].sort());
    expect(await opens("coordinator")).toEqual([...KINDS].sort());
    // The other half of the join: the hidden case is listed by id, without a name.
    const listed = JSON.stringify(await value("peer", "select public.list_private_grievance_summaries() v"));
    expect(listed).toContain(cases.hidden);
    expect(listed).not.toContain(people.owner.id);
  });

  it("links a report to its case for the member and for whoever may open that case, and for nobody else", async () => {
    expect(await linked("peer")).toEqual(["ordinary"]);
    for (const label of ["owner", "steward", "coordinator"]) expect(await linked(label), label).toEqual([...KINDS].sort());
  });

  it("shows a shared entry of a closed case like an entry without a case", async () => {
    const rows = Object.fromEntries((await shared("peer")).map((entry) => [named(entries, entry.id), entry]));
    expect(Object.keys(rows).sort()).toEqual([...KINDS, "none"].sort());
    expect(rows.ordinary.attachedCaseId).toBe(cases.ordinary);
    const bare = ({ attachedCaseId, attachedAt, attachedCase, files }) => ({ attachedCaseId, attachedAt, attachedCase, files: files.length });
    for (const kind of CLOSED) expect(bare(rows[kind]), kind).toEqual(bare(rows.none));
    for (const entry of await shared("steward")) expect(entry.attachedCaseId).toBe(cases[named(entries, entry.id)] ?? null);
  });

  it("lets the Steward work on such a report, and never answers with its case", async () => {
    for (const kind of CLOSED) {
      const saved = await value("peer", "select public.triage_member_intake_report($1,'triaged') v", [reports[kind]]);
      expect(saved, kind).toMatchObject({ id: reports[kind], status: "triaged", case_id: null });
    }
    expect(await value("peer", "select public.triage_member_intake_report($1,'triaged') v", [reports.ordinary])).toMatchObject({ case_id: cases.ordinary });
    const count = async () => (await client.query("select count(*)::int n from public.member_cases where organization_id=$1", [org])).rows[0].n;
    const before = await count();
    // Word for word the answer for a report that became a task.
    await client.query("savepoint task");
    await client.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [chapter]);
    await claim(people.peer);
    await client.query("set local role authenticated");
    await client.query("select public.convert_member_intake_report($1,'task')", [reports.none]);
    await client.query("reset role");
    const handled = await value("peer", "select public.convert_member_intake_report($1,'case') v", [reports.none]);
    await client.query("rollback to savepoint task");
    expect(handled).toEqual(HANDLED);
    for (const kind of CLOSED) for (const target of ["case", "task"]) {
      expect(await value("peer", "select public.convert_member_intake_report($1,$2) v", [reports[kind], target]), `${kind} ${target}`).toEqual(handled);
    }
    expect(await count()).toBe(before);
    for (const label of ["peer", "steward"]) {
      expect(await value(label, "select public.convert_member_intake_report($1,'case') v", [reports.ordinary]), label).toMatchObject({ targetId: cases.ordinary });
    }
    expect(await value("steward", "select public.convert_member_intake_report($1,'case') v", [reports.hidden])).toMatchObject({ targetId: cases.hidden });
  });

  it.each([
    ["select public.convert_member_intake_report($1,'case') v", false],
    ["select public.convert_steward_intake_report($1,'case',$2) v", true],
  ])("opens a case the Steward may not open afterwards, as before, and repeats the answer to them alone: %s", async (sql, scoped) => {
    await client.query("savepoint conversion");
    // Grievance reading is off and the report belongs to the assigned Steward,
    // so the case goes to them and the Steward who opened it cannot open it.
    await client.query("update private.chapter_access_policies set steward_grievances=false where chapter_id=$1", [chapter]);
    await client.query("update public.member_intake_reports set assigned_to=$1 where id=$2", [people.steward.id, reports.none]);
    const params = scoped ? [reports.none, chapter] : [reports.none];
    await claim(people.peer);
    await client.query("set local role authenticated");
    const made = (await client.query(sql, params)).rows[0].v;
    await client.query("reset role");
    expect(made).toMatchObject({ target: "case", targetId: expect.any(String) });
    expect((await ask("peer", "select id from public.member_cases")).map((row) => row.id)).not.toContain(made.targetId);
    expect(await ask("peer", "select 1 from public.list_intake_report_cases() where report_id=$1", [reports.none])).toEqual([]);
    expect(await value("peer", sql, params)).toMatchObject({ target: "case", targetId: made.targetId });
    expect(await value("other", sql, params)).toEqual(HANDLED);
    await client.query("savepoint closing");
    await client.query("insert into private.case_identity_privacy(case_id) values($1)", [made.targetId]);
    expect(await value("peer", sql, params)).toEqual(HANDLED);
    await client.query("rollback to savepoint closing");
    // Only somebody who may work the case restricts it: its Steward does.
    await claim(people.steward);
    await client.query("update public.member_cases set is_restricted=true,restriction_reason='Proof restriction',restricted_at=now(),restricted_by=$2 where id=$1", [made.targetId, people.steward.id]);
    expect(await value("peer", sql, params)).toEqual(HANDLED);
    await client.query("rollback to savepoint conversion");
  });

  it("keeps the answer of everybody who may open the case, and of whoever opened it after they lose it", async () => {
    const convert = "select public.convert_member_intake_report($1,'case') v";
    for (const label of ["steward", "coordinator"]) for (const kind of KINDS) {
      expect(await value(label, convert, [reports[kind]]), `${label} ${kind}`).toMatchObject({ targetId: cases[kind] });
      expect(await value(label, "select public.triage_member_intake_report($1,'triaged') v", [reports[kind]]), `${label} ${kind}`).toMatchObject({ case_id: cases[kind] });
    }
    await client.query("savepoint losing");
    // The peer opens the case and can open it, then grievance reading is switched off.
    await claim(people.peer);
    await client.query("set local role authenticated");
    const made = (await client.query(convert, [reports.none])).rows[0].v;
    await client.query("reset role");
    await client.query("update public.member_cases set steward_user_id=$2 where id=$1", [made.targetId, people.steward.id]);
    expect((await ask("peer", "select id from public.member_cases")).map((row) => row.id)).toContain(made.targetId);
    await client.query("update private.chapter_access_policies set steward_grievances=false where chapter_id=$1", [chapter]);
    expect(await opens("peer")).toEqual([]);
    expect(await value("peer", convert, [reports.none])).toMatchObject({ targetId: made.targetId });
    // The ordinary case was opened by no person: its history names nobody.
    expect((await client.query("select actor from private.casework_record_versions where case_id=$1 and record_table='member_cases' and op='INSERT'", [cases.ordinary])).rows).toEqual([{ actor: null }]);
    expect(await value("peer", convert, [reports.ordinary])).toEqual(HANDLED);
    await client.query("rollback to savepoint losing");
  });

  it("answers no session without its second step and no restricted PIN session", async () => {
    const list = "select * from public.list_intake_report_cases()";
    await client.query("savepoint sessions");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: people.steward.id, session_id: people.steward.session, aal: "aal1" })]);
    await client.query("set local role authenticated");
    await client.query("savepoint first_step");
    await expect(client.query(list)).rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint first_step");
    await client.query("reset role");
    await client.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [people.steward.session, people.steward.id]);
    expect(await ask("steward", list)).toMatchObject({ refused: "42501" });
    await client.query("rollback to savepoint sessions");
  });

  it("opens the link again when the case opens", async () => {
    await client.query("savepoint opened");
    await client.query("delete from private.case_identity_privacy where case_id=$1", [cases.hidden]);
    expect(await linked("peer")).toEqual(["hidden", "ordinary"]);
    await client.query("rollback to savepoint opened");
  });

  it("comes off and goes on again: the undo restores both calls and nothing else changes", async () => {
    const functions = ["public.triage_member_intake_report", "private.convert_member_intake_report_implementation", "public.list_intake_report_cases"];
    if (laterMigrationsNaming(NAME, functions).some((entry) => entry.hits.length > 0)) return;
    await client.query("savepoint cycle");
    const answered = () => value("peer", "select public.triage_member_intake_report($1,'triaged') v", [reports.hidden]);
    const after = await schemaDigest(client);
    await client.query("set constraints all immediate").catch(async () => { await client.query("rollback to savepoint cycle"); });
    await client.query(inTransaction(undoSql));
    expect(await answered()).toMatchObject({ case_id: cases.hidden });
    expect(await ask("peer", "select * from public.list_intake_report_cases()")).toMatchObject({ refused: "42883" });
    await client.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect(await schemaDigest(client)).toEqual(after);
    expect(await answered()).toMatchObject({ case_id: null });
    await client.query("rollback to savepoint cycle");
  }, 60000);

  it("refuses to go on over a changed call", async () => {
    await client.query("savepoint drift");
    await client.query("create or replace function public.triage_member_intake_report(p_report_id uuid, p_status text, p_assigned_to uuid default null) returns jsonb language sql as $f$ select null::jsonb $f$");
    await expect(client.query(inTransaction(loadMigrationSql(FRAGMENT)))).rejects.toMatchObject({ code: "55000" });
    await client.query("rollback to savepoint drift");
  });
});
