// @vitest-environment node
// #16347, C1 and C2 (comment of December 26, 2026): cases change between two pages of
// the Coordinator's cases due this week. public.list_coordinator_due_cases gives each
// row the date it was sorted by, from the statement that sorted it, and the next page
// starts there. The older reader shows in each case what went wrong with the date of
// the case, or a date read later. Fictional people, one rolled-back transaction each.
// The undo is proven in tests/coordinator-due-list-order-db.test.js: one migration.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("a page of the due list names the date each row was sorted by (#16347, C1 and C2)", () => {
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
  const page = async (after = null, limit = 2) => (await db.query(
    "select due_on::text, (case_row).id, (case_row).reference from public.list_coordinator_due_cases($1,$2,$3)", [after?.due_on ?? null, after?.id ?? null, limit])).rows;
  const older = async (after = null, limit = 2) => (await db.query(
    "select id, deadline::text from public.list_coordinator_cases('due',$1,$2,$3)", [after?.deadline ?? null, after?.id ?? null, limit])).rows;
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "coordinator-due-list-page-proof" });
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

  // Six cases due on the days 1 to 6. The second is due by a step; its own date is far.
  const six = async () => {
    for (const day of [1, 3, 4, 5, 6]) await addCase(f.member, { id: id(day), ownDays: day });
    await addCase(f.member, { id: id(2), ownDays: 40 });
    await addStep(id(2), 2);
  };

  it("walks the list in the order and with the rows of the list, each with its own next deadline", async () => {
    await six();
    const days = {};
    for (const n of [1, 2, 3, 4, 5, 6]) days[id(n)] = await nextDueOn(id(n));
    await as(f.coordinator);
    const seen = [];
    for (let rows = await page(); rows.length; rows = rows.length < 2 ? [] : await page(rows.at(-1))) seen.push(...rows);
    expect(seen.map((row) => row.id)).toEqual([1, 2, 3, 4, 5, 6].map(id));
    for (const row of seen) expect([row.id, row.due_on]).toEqual([row.id, days[row.id]]);
    expect((await older(null, 200)).map((row) => row.id)).toEqual(seen.map((row) => row.id));
  });

  it("C1: a step moved to a later day after the page skips no case, and the moved case comes again at its new day", async () => {
    await six();
    await as(f.coordinator);
    const first = await page();
    expect(first.map((row) => row.id)).toEqual([id(1), id(2)]);
    await owner();
    await db.query("update public.casework_deadlines set due_at = due_at + interval '4 days' where case_id = $1", [id(2)]);
    const readLater = await nextDueOn(id(2));
    await as(f.coordinator);
    expect((await page(first[1], 10)).map((row) => row.id)).toEqual([3, 4, 5, 2, 6].map(id));
    // What the website did: the date read after the move.
    expect((await older({ deadline: readLater, id: id(2) }, 10)).map((row) => row.id)).toEqual([id(6)]);
  });

  it("C2: a last case that was closed loses no case and repeats none", async () => {
    await six();
    await as(f.coordinator);
    const first = await page();
    const ownDate = (await older())[1];
    await owner();
    await db.query("update public.member_cases set status = 'resolved' where id = $1", [id(2)]);
    await as(f.coordinator);
    expect((await page(first[1], 10)).map((row) => row.id)).toEqual([3, 4, 5, 6].map(id));
    // The older reader is sent the case's own date, or none. It starts again.
    for (const sent of [ownDate, { ...ownDate, deadline: null }]) {
      expect((await older(sent, 10)).map((row) => row.id)).toEqual([1, 3, 4, 5, 6].map(id));
    }
  });

  it("refuses a page that names only a day or only a case", async () => {
    await as(f.coordinator);
    for (const half of [{ due_on: "2026-12-30" }, { id: id(1) }]) {
      await db.query("savepoint half");
      await expect(page(half)).rejects.toMatchObject({ code: "22023" });
      await db.query("rollback to savepoint half");
    }
  });

  it("lists a case shared from another chapter as the older reader does, and not once the share ends", async () => {
    const away = await person(f.otherChapter, f.org);
    const shared = await addCase(away, { id: id(7), ownDays: 2 });
    await addCase(f.member, { id: id(1), ownDays: 1 });
    const both = async () => {
      await as(f.coordinator);
      return [(await page(null, 200)).map((row) => row.id), (await older(null, 200)).map((row) => row.id)];
    };
    expect(await both()).toEqual([[id(1)], [id(1)]]);
    await owner();
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.coordinator.id, f.otherChapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)", [f.coordinator.id, f.otherChapter]);
    await db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values($1,$2,$3,$4,$5,'Fictional reason')", [shared, f.org, f.otherChapter, f.coordinator.id, f.advisor.id]);
    const [mine, theirs] = await both();
    expect(mine).toEqual(theirs);
    expect(mine).toEqual([id(1), id(7)]);
    await owner();
    await db.query("update public.casework_access_grants set revoked_at = now(), revoked_by = $2 where case_id = $1", [shared, f.advisor.id]);
    expect(await both()).toEqual([[id(1)], [id(1)]]);
  });

  it("gives nobody else a row, and leaves a case out that the Coordinator may not open", async () => {
    await six();
    await owner();
    await db.query("set local session_replication_role = replica");
    await db.query("update public.member_cases set is_restricted=true, restriction_reason='Fictional reason', restricted_at=now(), restricted_by=$2 where id=$1", [id(1), f.advisor.id]);
    await db.query("set local session_replication_role = origin");
    await as(f.coordinator);
    expect((await page(null, 1)).map((row) => row.id)).toEqual([id(2)]);
    for (const other of [f.advisor, f.member]) {
      await as(other);
      expect((await db.query("select count(*)::int as n from private.coordinator_due_dates()")).rows).toEqual([{ n: 0 }]);
      await db.query("savepoint door");
      await expect(page()).rejects.toMatchObject({ code: "42501" });
      await db.query("rollback to savepoint door");
    }
  });
});
