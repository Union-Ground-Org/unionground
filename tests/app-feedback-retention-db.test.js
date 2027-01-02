// @vitest-environment node
// #13905 area 6: signed-in App feedback goes after 12 months, demo feedback
// after 90 days, on the nightly retention job.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";

const forward = loadMigrationSql("app_feedback_retention");
const undo = readFileSync(new URL("../supabase/rollback/20261221031000_app_feedback_retention.sql", import.meta.url), "utf8");
// Both files run inside this suite's own rolled-back transaction.
const inside = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("App feedback retention on an owned disposable database", () => {
  let db;
  const [ana, ben] = [randomUUID(), randomUUID()];
  const words = "The same words from both";
  async function add(demo, age, { sender = ana, body = words, code = null } = {}) {
    const id = randomUUID();
    await db.query(`insert into private.app_feedback
      (id,sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo,created_at)
      values ($1,$2,$3,'Pulse','ios','1.0','iPhone','iOS','App','en','member','Fictional Union',$4,now() - $5::interval)`,
    [id, demo ? null : sender, body, demo, age]);
    if (code) await db.query("insert into private.app_feedback_demo_sends(feedback_id,visitor,sent_at) values ($1,$2,now() - $3::interval)", [id, randomUUID(), code]);
    return id;
  }
  const purge = async () => (await db.query("select private.purge_expired_app_feedback() v")).rows[0].v;
  const kept = async () => (await db.query("select id from private.app_feedback")).rows.map((row) => row.id).sort();
  const count = async (sql, values = []) => (await db.query(`select count(*)::int v from ${sql}`, values)).rows[0].v;
  // A large backlog, without the row triggers a real send would run.
  async function fill(demo, rows, { senders = `'${ana}'::uuid` } = {}) {
    await db.query("set local session_replication_role = replica");
    await db.query(`insert into private.app_feedback
      (sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo,created_at)
      select ${demo ? "null" : senders},'x','Pulse','web','1','PC','Linux','Firefox','en','member','Fictional Union',${demo},now() - interval '13 months'
      from generate_series(1,${rows}) n`);
    await db.query("set local session_replication_role = origin");
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "app-feedback-retention-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '15s'");
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [[ana, ben]]);
    expect(await count("private.app_feedback")).toBe(0);
  }, 30000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("applies 90 days to the demo and 12 months to everyone else, and neither one sooner", async () => {
    const keep = [
      await add(true, "89 days"), await add(true, "90 days"),
      // The same words at an age that ends demo feedback stay when signed in.
      await add(false, "91 days"), await add(false, "11 months 27 days"), await add(false, "12 months"),
      await add(false, "91 days", { sender: ben }),
    ].sort();
    await add(true, "90 days 1 second");
    await add(true, "12 months 1 day");
    await add(false, "12 months 1 second");
    await add(false, "3 years", { sender: ben });
    expect(await purge()).toBe(4);
    expect(await kept()).toEqual(keep);
    // A second run on the same night finds nothing more.
    expect(await purge()).toBe(0);
    expect(await kept()).toEqual(keep);
  });

  it("cannot mistake one kind for the other: the table refuses a row that is both or neither", async () => {
    for (const [sender, demo] of [[ana, true], [null, false]]) {
      await db.query("savepoint mixed");
      await expect(db.query(`insert into private.app_feedback
        (sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo)
        values ($1,'x','Pulse','web','1','PC','Linux','Firefox','en','member','Fictional Union',$2)`, [sender, demo]))
        .rejects.toMatchObject({ code: "23514", constraint: "app_feedback_identity" });
      await db.query("rollback to savepoint mixed");
    }
    const id = await add(false, "91 days");
    await expect(db.query("update private.app_feedback set demo = true where id = $1", [id]))
      .rejects.toMatchObject({ code: "23514", constraint: "app_feedback_identity" });
  });

  it("clears a demo visit's code after two days and expired tickets, and keeps the feedback itself", async () => {
    const old = await add(true, "3 days", { code: "2 days 1 second" });
    const young = await add(true, "1 day", { code: "1 day" });
    await add(true, "91 days", { code: "1 day" });
    await db.query(`insert into private.feedback_dispatch(operation,pack,generation,expires_at)
      values ('expired','{}','1',now() - interval '1 second'), ('open','{}','1',now() + interval '10 seconds')`);
    expect(await purge()).toBe(1);
    expect(await kept()).toEqual([old, young].sort());
    expect((await db.query("select feedback_id from private.app_feedback_demo_sends")).rows).toEqual([{ feedback_id: young }]);
    expect((await db.query("select operation from private.feedback_dispatch")).rows).toEqual([{ operation: "open" }]);
  });

  it("deletes nothing else: chapter reports under the old App feedback topic and the accounts stay", async () => {
    await db.query("set local session_replication_role = replica");
    await db.query(`insert into public.member_intake_reports(reporter_id,chapter_id,category,title,details,created_at)
      select $1,'retention-proof',topic,'Old report','For the chapter',now() - interval '3 years' from unnest(array['app_feedback','question']) topic`, [ana]);
    await db.query("set local session_replication_role = origin");
    await add(false, "3 years");
    await add(true, "3 years");
    // Every row the run deletes, by table, from the transaction's own counters.
    const deletes = async () => new Map((await db.query("select schemaname || '.' || relname t, n_tup_del::int n from pg_stat_xact_all_tables where n_tup_del > 0")).rows.map((row) => [row.t, row.n]));
    const before = await deletes();
    expect(await purge()).toBe(2);
    const changed = [...await deletes()].filter(([table, n]) => n !== (before.get(table) ?? 0)).map(([table]) => table);
    expect(changed).toEqual(["private.app_feedback"]);
    expect(await count("public.member_intake_reports where chapter_id = 'retention-proof'")).toBe(2);
    expect(await count("auth.users where id = any($1)", [[ana, ben]])).toBe(2);
  });

  it("removes at most 2,000 of each kind a night, oldest first, quickly on stale statistics", async () => {
    // Analyzed while empty but with pages in use, as after a cleared backlog:
    // the planner then expects one row, and the job must still be quick.
    await fill(true, 2100);
    await db.query("set local session_replication_role = replica");
    await db.query("delete from private.app_feedback");
    await db.query("set local session_replication_role = origin");
    await db.query("analyze private.app_feedback");
    expect((await db.query("select relpages > 0 and reltuples = 0 v from pg_class where oid = 'private.app_feedback'::regclass")).rows[0].v).toBe(true);
    await fill(true, 2100);
    await fill(false, 2100);
    const [demoOldest, signedOldest] = [await add(true, "5 years"), await add(false, "5 years")];
    await db.query("set local statement_timeout = '5s'");
    expect(await purge()).toBe(4000);
    expect(await count("private.app_feedback where id = any($1)", [[demoOldest, signedOldest]])).toBe(0);
    expect((await db.query("select demo, count(*)::int n from private.app_feedback group by demo order by demo")).rows)
      .toEqual([{ demo: false, n: 101 }, { demo: true, n: 101 }]);
    expect(await purge()).toBe(202);
    expect(await kept()).toEqual([]);
  }, 60000);

  it("fits in the lock table when every deleted row belongs to another person", async () => {
    await db.query("set local session_replication_role = replica");
    await db.query("insert into auth.users(id,email) select ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid, n || '@many.example.invalid' from generate_series(1,2000) n");
    await db.query("set local session_replication_role = origin");
    await fill(false, 2000, { senders: "('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid" });
    expect(await purge()).toBe(2000);
  }, 60000);

  it("leaves account deletion as it was: everything that person sent goes at once, demo feedback stays", async () => {
    await add(false, "1 day");
    const others = [await add(false, "1 day", { sender: ben }), await add(true, "1 day")].sort();
    await db.query("delete from auth.users where id = $1", [ana]);
    expect(await kept()).toEqual(others);
  });

  it("is closed to every API role and runs on the monitored nightly job beside the others", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await db.query("select has_function_privilege($1,'private.purge_expired_app_feedback()','execute') v", [role])).rows[0].v).toBe(false);
    }
    const { rows } = await db.query("select command from cron.job where active and jobname = 'union-ground-organization-retention'");
    expect(rows).toHaveLength(1);
    for (const call of ["purge_expired_app_feedback()", "purge_expired_client_problem_reports()", "purge_expired_client_error_reports()"]) {
      expect(rows[0].command.split(`select private.${call};`)).toHaveLength(2);
    }
    // The whole command is what the job runs, so it must be valid as one text.
    const gone = await add(true, "91 days");
    await db.query(rows[0].command);
    expect(await kept()).not.toContain(gone);
  });

  it("rolls back to exactly what was there, refuses while its periods are still owed, and applies again", async () => {
    // The nightly job as a set of statements: a later migration may have added its
    // own behind this one, and applying again puts this one last (#15601).
    const statements = (command) => command.split(";").map((part) => part.trim()).filter(Boolean).sort();
    const read = async () => (await db.query(`select
      to_regprocedure('private.purge_expired_app_feedback()') is not null purge,
      md5((select prosrc from pg_proc where oid = to_regprocedure('private.purge_expired_app_feedback()'))) body,
      (select command from cron.job where jobname = 'union-ground-organization-retention') command,
      obj_description('private.app_feedback'::regclass) feedback, obj_description('private.app_feedback_demo_sends'::regclass) codes,
      (select note from private.account_lifecycle_manifest where schema_name = 'private' and table_name = 'app_feedback') note`)).rows[0];
    const state = async () => {
      const row = await read();
      return { ...row, command: statements(row.command) };
    };
    const installed = await state();
    expect(installed.command).toContain("select private.purge_expired_app_feedback()");
    const release = "update private.app_feedback_release set ";
    const pack = `approved_pack = '{"release":1,"content":1,"versions":1}'`;
    for (const [prepare, message] of [
      [() => db.query(`${release} chapter_retired = true, ${pack}, enabled = true`), "app feedback release must be off, unretired and without a pack"],
      // Switched off again after a release: people still sent under it.
      [() => db.query(`${release} chapter_retired = true, ${pack}`), "app feedback release must be off, unretired and without a pack"],
      [() => db.query(`${release} ${pack}`), "app feedback release must be off, unretired and without a pack"],
      [() => add(false, "1 day"), "stored app feedback still needs its nightly deletion"],
      [() => add(true, "91 days"), "stored app feedback still needs its nightly deletion"],
    ]) {
      await db.query("savepoint owed");
      await prepare();
      await expect(db.query(inside(undo))).rejects.toMatchObject({ code: "55000", message });
      await db.query("rollback to savepoint owed");
    }
    expect(await state()).toEqual(installed);
    await db.query(inside(undo));
    const before = await state();
    expect(before).toMatchObject({ purge: false, body: null, command: installed.command.filter((part) => part !== "select private.purge_expired_app_feedback()") });
    expect(before.feedback).toContain("No retention period is selected here");
    expect(before.codes).toMatch(/removed by the next demo send\.$/u);
    await db.query(inside(forward));
    expect(await state()).toEqual(installed);
  });
});
