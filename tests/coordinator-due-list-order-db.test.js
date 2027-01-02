// @vitest-environment node
// #16347 (BUG-UNIONGROUND-COORDINATOR-DUE-LIST-ORDER-BY-NEXT-DEADLINE-20261225):
// public.list_coordinator_cases('due', ...) orders and keyset-pages by the
// case's next deadline (step or case, earliest first), without skipping or
// duplicating rows across pages — for new cursors (next_due_on), old cursors
// (c.deadline, including null and later dates), same-day ties, and when the
// cursor row leaves the due list between pages. The last case takes the whole
// file back and puts it on again, the macro's notices of #16347 included.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "due_list_by_next_deadline_and_one_macro_notice";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Coordinator due-this-week list order and keyset paging (#16347)", () => {
  let db;
  let f;

  const owner = async () => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','',true)");
  };
  const as = async (person, aal = "aal2") => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: person.id, session_id: person.session, aal, role: "authenticated" }),
    ]);
    await db.query("set local role authenticated");
  };
  const person = async (chapter, org, role = null) => {
    const value = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [value.id, `${value.id}@due-order.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional member' where id=$1", [value.id, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) values($1,$2,'active')", [value.id, org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [value.id, chapter]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [value.session, value.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), value.id]);
    if (role) {
      for (const table of ["member_roles", "member_role_chapters"]) {
        await db.query(`insert into public.${table}(user_id,role,chapter_id) values($1,$2,$3)`, [value.id, role, chapter]);
      }
    }
    return value;
  };
  const addCase = async (member, { id = randomUUID(), ownDays = null, restricted = false } = {}) => {
    await db.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,status,deadline,time_zone,is_restricted,restriction_reason,restricted_at,restricted_by)
       values($1,$2,$3,'Fictional case','grievance','active',
         case when $4::int is null then null else (now() at time zone 'America/New_York')::date + $4::int end,
         'America/New_York',$5,
         case when $5 then 'Fictional reason' end,
         case when $5 then now() end,
         case when $5 then $6::uuid end)`,
      [id, member.id, `DUE-${id}`, ownDays, restricted, f.advisor.id],
    );
    return id;
  };
  const addStep = async (caseId, days, chapter = f.chapter) => {
    const dueAt = await db.query(
      "select (((now() at time zone 'America/New_York')::date + $1::int) + time '12:00') at time zone 'America/New_York' as ts",
      [days],
    );
    await db.query(
      `insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,time_zone,status,created_by)
       values($1,$2,$3,'response','Fictional step',$4,'America/New_York','active',$5)`,
      [caseId, f.org, chapter, dueAt.rows[0].ts, f.advisor.id],
    );
  };
  const nextDueOn = async (caseId) => {
    await owner();
    const { rows } = await db.query(
      "select (private.case_next_deadline(c.id, c.deadline, c.time_zone)).due_on::text as due_on from public.member_cases c where c.id = $1",
      [caseId],
    );
    return rows[0]?.due_on ?? null;
  };
  const listDue = async (afterDeadline = null, afterId = null, limit = 200) =>
    (await db.query("select id, deadline::text from public.list_coordinator_cases('due',$1,$2,$3)", [afterDeadline, afterId, limit])).rows;

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "coordinator-due-list-order-proof" });
    await db.connect();
    await db.query("begin");
    f = { org: randomUUID() };
    f.chapter = `due-ch-${f.org}`;
    f.otherChapter = `due-other-${f.org}`;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Due Org')", [f.org]);
    await db.query(
      "insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Due Home',$1,$3,9981),($2,'Due Other',$2,$3,9982)",
      [f.chapter, f.otherChapter, f.org],
    );
    f.advisor = await person(f.chapter, f.org, "advisor");
    f.coordinator = await person(f.chapter, f.org, "coordinator");
    f.member = await person(f.chapter, f.org);
  }, 60000);

  afterEach(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });

  it("orders due cases by next deadline (earliest step or case date) with id tie-break, including null case deadline first", async () => {
    // Fixed UUIDs so same-day tie order (id asc) is deterministic.
    const idNullStepDay0 = "00000000-0000-4000-8000-000000000010";
    const idFarStepDay1 = "00000000-0000-4000-8000-000000000020";
    const idTieDay2A = "00000000-0000-4000-8000-000000000030";
    const idTieDay2B = "00000000-0000-4000-8000-000000000040";
    const idOwnDay4 = "00000000-0000-4000-8000-000000000050";

    await addCase(f.member, { id: idOwnDay4, ownDays: 4 });
    await addCase(f.member, { id: idTieDay2B, ownDays: 2 });
    await addCase(f.member, { id: idTieDay2A, ownDays: 40 });
    await addStep(idTieDay2A, 2);
    await addCase(f.member, { id: idFarStepDay1, ownDays: 30 });
    await addStep(idFarStepDay1, 1);
    await addCase(f.member, { id: idNullStepDay0, ownDays: null });
    await addStep(idNullStepDay0, 0);

    const expected = [idNullStepDay0, idFarStepDay1, idTieDay2A, idTieDay2B, idOwnDay4];

    await as(f.coordinator);
    expect((await listDue()).map((r) => r.id)).toEqual(expected);

    // Page by page with NEW cursor (next_due_on, id) at limit 2: exact order, zero skips/dupes.
    const dueMap = new Map();
    for (const id of expected) dueMap.set(id, await nextDueOn(id));
    await as(f.coordinator);
    const seenNew = [];
    let after = [null, null];
    for (let page = 0; page < 10; page += 1) {
      const rows = await listDue(after[0], after[1], 2);
      seenNew.push(...rows.map((r) => r.id));
      if (rows.length < 2) break;
      const last = rows.at(-1);
      after = [dueMap.get(last.id), last.id];
    }
    expect(seenNew).toEqual(expected);

    // Page by page with OLD website cursor (c.deadline — null or 30/40 days out — and id): still exact order, zero skips/dupes.
    const seenOld = [];
    after = [null, null];
    for (let page = 0; page < 10; page += 1) {
      const rows = await listDue(after[0], after[1], 2);
      seenOld.push(...rows.map((r) => r.id));
      if (rows.length < 2) break;
      const last = rows.at(-1);
      after = [last.deadline, last.id];
    }
    expect(seenOld).toEqual(expected);
  });

  it("keeps paging without skipping when the cursor row is closed, handed over/removed, or moved to a later deadline between pages", async () => {
    const id1 = "00000000-0000-4000-8000-000000000101";
    const id2 = "00000000-0000-4000-8000-000000000102";
    const id3 = "00000000-0000-4000-8000-000000000103";
    const id4 = "00000000-0000-4000-8000-000000000104";

    await addCase(f.member, { id: id1, ownDays: 1 });
    await addCase(f.member, { id: id2, ownDays: 40 });
    await addStep(id2, 2);
    await addCase(f.member, { id: id3, ownDays: 3 });
    await addCase(f.member, { id: id4, ownDays: 5 });

    const id2Due = await nextDueOn(id2);

    // 1. Page 1 returns [id1, id2]. Close id2 between pages: nobody can tell any more which
    // deadline it was sorted by, whatever date an open page sends, its own one or none. The
    // list starts again, so id3 and id4 are shown. Going on from the own date, 40 days out,
    // or from no date left them out without a word.
    await as(f.coordinator);
    const page1 = await listDue(null, null, 2);
    expect(page1.map((r) => r.id)).toEqual([id1, id2]);

    await owner();
    await db.query("update public.member_cases set status='resolved' where id=$1", [id2]);
    await as(f.coordinator);
    for (const sent of [page1[1].deadline, null, id2Due]) {
      expect([sent, ...(await listDue(sent, id2, 10)).map((r) => r.id)]).toEqual([sent, id1, id3, id4]);
    }

    // 2. Reopen id2 and move its step deadline LATER (from day 2 to day 6) -> page 2 with (id2Due, id2) does NOT skip id3 or id4!
    await owner();
    await db.query("update public.member_cases set status='active' where id=$1", [id2]);
    await db.query("update public.casework_deadlines set due_at = due_at + interval '4 days' where case_id=$1", [id2]);
    await as(f.coordinator);
    expect((await listDue(id2Due, id2, 10)).map((r) => r.id)).toEqual([id3, id4, id2]);
  });

  it("gives the page of due cases to no non-coordinator, leaves restricted cases out, and still fills the page", async () => {
    const restrictedId = await addCase(f.member, { ownDays: 1, restricted: true });
    const visibleId = await addCase(f.member, { ownDays: 2 });

    await as(f.coordinator);
    const duePage = async () => (await db.query("select private.coordinator_due_case_page(null,null) page")).rows[0].page;
    expect(await duePage()).toContain(visibleId);
    // A case nobody may read takes no place on the page: one row asked, one row given.
    expect((await listDue(null, null, 1)).map((row) => row.id)).toEqual([visibleId]);
    expect((await listDue()).map((row) => row.id)).not.toContain(restrictedId);

    await as(f.advisor);
    expect(await duePage()).toEqual([]);

    await as(f.member);
    expect(await duePage()).toEqual([]);
  });

  it("keeps the order and the paging of the other two lists", async () => {
    const [far, near, none] = [await addCase(f.member, { ownDays: 30 }), await addCase(f.member, { ownDays: 20 }), await addCase(f.member)];
    await addStep(far, 1);
    await db.query("update public.member_cases set step='Arbitration' where id = any($1::uuid[])", [[far, near, none]]);
    await as(f.coordinator);
    for (const focus of ["all", "arbitration"]) {
      const page = async (after, id, limit) => (await db.query("select id, deadline::text from public.list_coordinator_cases($1,$2,$3,$4)", [focus, after, id, limit])).rows;
      const first = await page(null, null, 2);
      expect([focus, ...first.map((row) => row.id)]).toEqual([focus, near, far]);
      expect((await page(first[1].deadline, far, 2)).map((row) => row.id)).toEqual([none]);
    }
  });

  it("undoes and applies again with the same schema, and refuses over any other version", async () => {
    await owner();
    const forward = inTransaction(loadMigrationSql(FRAGMENT));
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    const pins = (sql) => [...sql.matchAll(/^ {4}\('([^']+)', '([0-9a-f]{32})', /gmu)].map(([, routine, md5]) => ({ routine, md5 }));
    const replaced = async (sql) => {
      await db.query("select set_config('search_path','pg_catalog',true)");
      return (await db.query("select pin.routine from jsonb_to_recordset($1::jsonb) pin(routine text, md5 text) where md5(pg_get_functiondef(to_regprocedure(pin.routine))) is distinct from pin.md5", [JSON.stringify(pins(sql))])).rows.map((row) => row.routine.split("(")[0]);
    };
    const newer = await replaced(undo);
    if (newer.length) {
      expect(laterMigrationsNaming(findMigrationName(FRAGMENT), newer).flatMap((entry) => entry.hits)).toEqual(expect.arrayContaining(newer));
      await expect(db.query(undo)).rejects.toMatchObject({ code: "55000" });
      return;
    }
    const after = await schemaDigest(db);
    await db.query(undo);
    expect(await replaced(forward)).toEqual([]);
    const undone = await schemaDigest(db);
    expect(undone.functions).not.toBe(after.functions);
    expect({ ...undone, functions: "" }).toEqual({ ...after, functions: "" });
    for (const { routine } of pins(forward)) {
      await db.query("savepoint drift");
      await db.query(`alter function ${routine} cost 4321`);
      await expect(db.query(forward)).rejects.toMatchObject({ code: "55000" });
      await db.query("rollback to savepoint drift");
    }
    await db.query(forward);
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);
});
