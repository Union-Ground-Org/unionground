// @vitest-environment node
// #15888: the Advisor's overdue count and the Coordinator's "due this week"
// (figure, trend and list) count a case by the deadline it runs to next, an
// open step's or its own, as the case screens do since #10235.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "desk_counts_follow_the_next_deadline";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Desk counts by the next deadline", () => {
  let db, f;
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (person = f.advisor, aal = "aal2") => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: person.id, session_id: person.session, aal, role: "authenticated" })]);
    await db.query("set local role authenticated");
  };
  const person = async (chapter, org, role = null, forOrganization = false) => {
    const value = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [value.id, `${value.id}@advisor-desk.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional local member' where id=$1", [value.id, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) values($1,$2,'active')", [value.id, org]);
    if (chapter) await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [value.id, chapter]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [value.session, value.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), value.id]);
    if (role && forOrganization) await db.query("insert into public.organization_role_grants(user_id,organization_id,role) values($1,$2,$3)", [value.id, org, role]);
    else if (role) for (const table of ["member_roles", "member_role_chapters"]) {
      await db.query(`insert into public.${table}(user_id,role,chapter_id) values($1,$2,$3)`, [value.id, role, chapter]);
    }
    return value;
  };
  // 25 members at once: a chapter at the small-group floor.
  const crowd = async (chapter, org, size) => {
    const ids = Array.from({ length: size }, () => randomUUID());
    await db.query("insert into auth.users(id,email) select id, id::text||'@advisor-desk.invalid' from unnest($1::uuid[]) id", [ids]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional crowd member' where id = any($1::uuid[])", [ids, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) select id,$2,'active' from unnest($1::uuid[]) id", [ids, org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id", [ids, chapter]);
    return ids;
  };
  const caseFor = async (member, { late = true, restricted = false, status = "active" } = {}) => {
    const id = randomUUID();
    await db.query(`insert into public.member_cases(id,user_id,reference,title,case_type,status,deadline,is_restricted,restriction_reason,restricted_at,restricted_by)
      values($1,$2,$3,'Fictional secret title','grievance',$4,(now() at time zone 'America/New_York')::date + $5::int,$6,
        case when $6 then 'Fictional reason' end,case when $6 then now() end,case when $6 then $7::uuid end)`,
    [id, member, `DESK-${id}`, status, late ? -2 : 5, restricted, f.advisor.id]);
    return id;
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "desk-counts-next-deadline-rollback" });
    await db.connect(); await db.query("begin");
    f = { a: randomUUID(), b: randomUUID() };
    Object.assign(f, { home: `desk-home-${f.b}`, far: `desk-far-${f.b}`, small: `desk-small-${f.b}`, foreign: `desk-foreign-${f.a}` });
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Cedar'),($2::uuid,$2::text,'Fictional Harbor')", [f.a, f.b]);
    for (const [id, name, org, order] of [[f.home, "Harbor home", f.b, 9971], [f.far, "Harbor far", f.b, 9972], [f.small, "Harbor small", f.b, 9973], [f.foreign, "Cedar chapter", f.a, 9974]]) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [id, name, org, order]);
    }
    f.advisor = await person(f.home, f.b, "advisor", true);
    f.farMembers = await crowd(f.far, f.b, 25);
    f.smallMember = await person(f.small, f.b);
    await as();
  }, 60000);
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  const value = async (sql, params = []) => (await db.query(sql, params)).rows[0].value;
  const overdue = async () => (await value("select public.get_advisor_overview() value")).atRisk;
  const step = async (id, days, status = "active", chapter = f.far) => value(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by)
    values($1,$2,$3,'response','Fictional step',now()+$4::int*interval '1 day',$5,$6) returning id value`, [id, f.b, chapter, days, status, f.advisor.id]);
  const caseDay = (id, days) => db.query("update public.member_cases set deadline=(now() at time zone 'America/New_York')::date+$2::int where id=$1", [id, days]);
  const kpis = () => value("select public.get_coordinator_kpis() value");
  const listed = async (after = [null, null], limit = 200) => (await db.query("select id, deadline::text from public.list_coordinator_cases('due',$1,$2,$3)", [...after, limit])).rows;
  const trend = async (unit = "week", periods = 3) => (await value("select public.get_coordinator_desk_trends($1,$2) value", [unit, periods])).figures.dueThisWeek;

  it("counts a case whose step is overdue while its own date is ahead as overdue for the Advisor, once, until staff record the step", async () => {
    await owner();
    const id = await caseFor(f.farMembers[0], { late: false });
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.advisor.id, f.far]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.advisor.id, f.far]);
    await step(id, 3); await step(id, -5, "met");
    await as(); expect(await overdue()).toMatchObject({ overdueCases: 0, countsStepDeadlines: true });
    await owner(); const late = await step(id, -3); await step(id, -2);
    await as(); expect((await overdue()).overdueCases).toBe(1);
    await owner(); await caseDay(id, -1);
    await as(); expect((await overdue()).overdueCases).toBe(1);
    await owner(); await db.query("update public.casework_deadlines set status='met' where case_id=$1", [id]); await db.query("update public.member_cases set deadline=null where id=$1", [id]);
    await as(); expect((await overdue()).overdueCases).toBe(0);
    await owner(); await db.query("update public.casework_deadlines set status='missed' where id=$1", [late]);
    await as(); expect((await overdue()).overdueCases).toBe(1);
    await owner(); await db.query("update public.member_cases set status='resolved' where id=$1", [id]);
    await as(); expect((await overdue()).overdueCases).toBe(0);
  });

  it("comes off and goes on again: the undo gives back the former reads and nothing else changes", async () => {
    await owner();
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    // The five definitions the undo expects to find, as the undo itself names them.
    const pins = [...undo.matchAll(/to_regprocedure\('([^']+)'\)\)\s+is distinct from '([0-9a-f]{32})'/gu)].map(([, read, md5]) => ({ read, md5 }));
    expect(pins).toHaveLength(5);
    await db.query("select set_config('search_path','',true)");
    const { rows } = await db.query("select pin.read, pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.read))) is distinct from pin.md5 as replaced from jsonb_to_recordset($1::jsonb) pin(read text, md5 text)", [JSON.stringify(pins)]);
    const replaced = rows.filter((row) => row.replaced).map((row) => row.read.split("(")[0]);
    if (replaced.length) {
      // A newer file stands on one of the reads: this undo must refuse.
      const later = laterMigrationsNaming(findMigrationName(FRAGMENT), replaced).flatMap((entry) => entry.hits);
      expect(later).toEqual(expect.arrayContaining(replaced));
      await expect(db.query(undo)).rejects.toMatchObject({ code: "55000" });
      return;
    }
    const after = await schemaDigest(db);
    await db.query(undo);
    const undone = await schemaDigest(db);
    expect(undone.functions).not.toBe(after.functions);
    expect({ ...undone, functions: "" }).toEqual({ ...after, functions: "" });
    expect((await db.query("select to_regprocedure('private.coordinator_due_case_ids()') is null as gone")).rows).toEqual([{ gone: true }]);
    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);

  describe("for the Grievance coordinator", () => {
    // 26 cases due by a step within the week, their own dates far ahead, and
    // one of each kind that is not due this week.
    beforeEach(async () => {
      await owner();
      f.coordinator = await person(f.far, f.b, "coordinator");
      f.due = [];
      for (let n = 0; n < 26; n += 1) {
        const id = await caseFor(f.farMembers[n % 25]); await caseDay(id, 40); await step(id, n % 7); f.due.push(id);
      }
      f.not = {};
      for (const [name, own, steps] of [["later", 40, [7]], ["overdue", 40, [-1]], ["overdueStepOwnDueSoon", 3, [-2]], ["met", 40, []], ["none", null, []]]) {
        const id = await caseFor(f.farMembers[0]); await (own == null ? db.query("update public.member_cases set deadline=null where id=$1", [id]) : caseDay(id, own));
        for (const days of steps) await step(id, days);
        if (name === "met") await step(id, 2, "met");
        f.not[name] = id;
      }
      // Another chapter's, seen nowhere.
      f.elsewhere = await caseFor(f.smallMember.id); await step(f.elsewhere, 2, "active", f.small);
      await as(f.coordinator);
    }, 60000);

    it("counts and lists the same cases, by a step or by the case's own date", async () => {
      expect(await kpis()).toMatchObject({ dueThisWeek: 26, openCases: 31, countsStepDeadlines: true });
      expect((await listed()).map((row) => row.id).sort()).toEqual([...f.due].sort());
      expect((await trend()).history.at(-1)).toBe(26);
      // A case with no step is due by its own date.
      await owner(); await db.query("update public.casework_deadlines set status='met' where case_id=$1", [f.due[0]]); await caseDay(f.due[0], 6);
      await as(f.coordinator); expect((await listed()).map((row) => row.id).sort()).toEqual([...f.due].sort());
      await owner(); await caseDay(f.due[0], 7);
      await as(f.coordinator); expect((await listed()).map((row) => row.id)).not.toContain(f.due[0]);
    });

    it("walks the list page by page without losing or repeating a case, one without its own date included", async () => {
      await owner(); await db.query("update public.member_cases set deadline=null where id = any($1::uuid[])", [f.due.slice(0, 5)]); for (const [n, id] of f.due.slice(5, 12).entries()) await caseDay(id, 20 + n);
      await as(f.coordinator);
      const seen = []; let after = [null, null];
      for (let page = 0; page < 10; page += 1) {
        const rows = await listed(after, 4); seen.push(...rows.map((row) => row.id));
        if (rows.length < 4) break;
        after = [rows.at(-1).deadline, rows.at(-1).id];
      }
      expect(seen).toHaveLength(26); expect([...seen].sort()).toEqual([...f.due].sort());
    });

    it("keeps a count under the floor hidden, and names no case to a person who is not a Coordinator", async () => {
      await owner(); await db.query("update public.casework_deadlines set status='waived' where case_id = any($1::uuid[])", [f.due.slice(0, 2)]);
      await as(f.coordinator); expect((await kpis()).dueThisWeek).toBeNull(); expect(await listed()).toHaveLength(24);
      expect([(await trend()).history.at(-1), (await trend()).reasons.at(-1)]).toEqual([null, "small_group"]);
      await as(f.advisor); expect(await value("select private.coordinator_due_case_page(null,null) value")).toEqual([]);
      await as({ id: f.farMembers[0], session: randomUUID() }); expect(await value("select private.coordinator_due_case_page(null,null) value")).toEqual([]);
    });

    it("leaves out a due case the Coordinator may not open, from the list as from the count", async () => {
      await owner(); await db.query("set local session_replication_role = replica");
      await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_at=now(),restricted_by=$2 where id=$1", [f.due[0], f.advisor.id]);
      await db.query("set local session_replication_role = origin");
      await as(f.coordinator);
      expect((await listed()).map((row) => row.id)).not.toContain(f.due[0]);
      expect((await kpis()).dueThisWeek).toBe(25);
    });

    // The trend reads a step as it was at the end of an earlier week.
    it("counts an earlier week by the steps as they were then", async () => {
      await owner();
      const weekEnd = await value("select (date_trunc('week', now() at time zone 'America/New_York') at time zone 'America/New_York')::text value");
      const history = async (ids, { created = "60 days", before, after, own = "200 days" }) => {
        await db.query("set local session_replication_role = replica");
        await db.query("update public.member_cases set created_at=$2::timestamptz-$3::interval,deadline=($2::timestamptz+$4::interval)::date where id = any($1::uuid[])", [ids, weekEnd, created, own]);
        await db.query("delete from private.casework_record_versions where case_id = any($1::uuid[])", [ids]);
        await db.query("update public.casework_deadlines set created_at=$2::timestamptz-$3::interval,due_at=$2::timestamptz+$4::interval,status=$5 where case_id = any($1::uuid[])", [ids, weekEnd, created, after.due, after.status]);
        if (before) await db.query(`insert into private.casework_record_versions(case_id,organization_id,chapter_id,record_table,record_id,op,old_row,new_row,at)
          select d.case_id,d.organization_id,d.chapter_id,'casework_deadlines',d.id::text,'UPDATE',
            to_jsonb(d)||jsonb_build_object('status',$3::text,'due_at',$2::timestamptz+$4::interval),to_jsonb(d),$2::timestamptz+interval '1 hour'
          from public.casework_deadlines d where d.case_id = any($1::uuid[])`, [ids, weekEnd, before.status, before.due]);
        await db.query("set local session_replication_role = origin");
      };
      const others = Object.values(f.not);
      await history(others, { after: { due: "300 days", status: "active" } });
      const lastWeek = async () => { await as(f.coordinator); const figure = await trend(); await owner(); return [figure.history.at(-2), figure.reasons.at(-2)]; };
      // Due three days after last week ended, and never changed since.
      await history(f.due, { after: { due: "3 days", status: "active" } });
      expect(await lastWeek()).toEqual([26, null]);
      // Recorded as met this week: it was still open when last week ended.
      await history(f.due, { before: { due: "3 days", status: "active" }, after: { due: "3 days", status: "met" } });
      expect(await lastWeek()).toEqual([26, null]);
      // Met before last week ended, or moved into that window only this week.
      await history(f.due, { after: { due: "3 days", status: "met" } });
      expect(await lastWeek()).toEqual([null, "small_group"]);
      await history(f.due, { before: { due: "30 days", status: "active" }, after: { due: "3 days", status: "active" } });
      expect(await lastWeek()).toEqual([null, "small_group"]);
      // Already overdue then, though the case's own date fell in the window.
      await history(f.due, { after: { due: "-2 days", status: "missed" }, own: "3 days" });
      expect(await lastWeek()).toEqual([null, "small_group"]);
    }, 60000);
  });

  describe("the Advisor's member count (#15883)", () => {
    const HIDDEN = [null, "small_group"];
    const figures = async () => Object.fromEntries(Object.entries((await value("select public.get_advisor_desk_trends('month', 3) value")).figures)
      .map(([key, figure]) => [key, [figure.history.at(-1), figure.reasons.at(-1)]]));
    const members = async () => (await figures()).membersCovered;
    const release = async () => value("select coalesce(jsonb_agg(to_jsonb(kept) order by to_jsonb(kept)::text), '[]'::jsonb) value from private.pulse_release_partitions kept where organization_id=$1", [f.b]);
    beforeEach(async () => { await owner(); await crowd(f.home, f.b, 40); });

    it("stays the current number after one person joined and after one left, for the whole local's Advisor and for the chapter's own", async () => {
      const chapterAdvisor = await person(f.home, f.b, "advisor");
      for (const reader of [f.advisor, chapterAdvisor]) { await as(reader); expect(await members()).toEqual([42, null]); }
      await owner(); const joined = await person(f.home, f.b);
      for (const reader of [f.advisor, chapterAdvisor]) { await as(reader); expect(await members()).toEqual([43, null]); }
      await owner(); await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [joined.id, f.home]);
      for (const reader of [f.advisor, chapterAdvisor]) { await as(reader); expect(await members()).toEqual([42, null]); }
    });

    it("gives the second chapter's number to an Advisor who belongs to both, and still holds back every other figure", async () => {
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.advisor.id, f.far]);
      await as(); expect(await members()).toEqual([41, null]);
      await owner(); await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.advisor.id, f.far]); await person(f.far, f.b, "steward"); await caseFor(f.farMembers[0]);
      await as(); expect(await figures()).toEqual({ membersCovered: [27, null], openGrievances: HIDDEN, resolvedGrievances: HIDDEN, stewardCount: HIDDEN, resolutionRate: HIDDEN });
    });

    it("counts the chapter's active members of this union, once each: not one who left the chapter, nor one the union removed, and one who has two chapters in both", async () => {
      const [left, removed, both] = [await person(f.home, f.b), await person(f.home, f.b), await person(f.home, f.b)];
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active'),($3,$2,'active')", [both.id, f.far, f.advisor.id]);
      await as(); expect(await members()).toEqual([44, null]);
      await owner(); await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [left.id, f.home]);
      await as(); expect(await members()).toEqual([43, null]);
      await owner(); await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [removed.id, f.b]);
      await as(); expect(await members()).toEqual([42, null]);
      await owner(); await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.advisor.id, f.far]);
      await as(); expect(await members()).toEqual([27, null]);
    });

    it("says that earlier periods are not recorded, and gives no number for them", async () => {
      await as(); const figure = (await value("select public.get_advisor_desk_trends('month', 3) value")).figures.membersCovered;
      expect(figure).toEqual({ unit: "count", goodWhen: "up", history: [null, null, 41], reasons: ["history_unavailable", "history_unavailable", null] });
    });

    it("stays hidden under 25 members, and under a higher minimum of the organization", async () => {
      await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where chapter_id=$1 and user_id in (select user_id from public.member_chapter_memberships where chapter_id=$1 and user_id<>$2 order by user_id limit 17)", [f.home, f.advisor.id]);
      await as(); expect(await members()).toEqual(HIDDEN);
      await owner(); await person(f.home, f.b);
      await as(); expect(await members()).toEqual([25, null]);
      await owner(); await db.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'limits.analytics.anonymity_floor','26'::jsonb)", [f.b]);
      await as(); expect(await members()).toEqual(HIDDEN);
    });

    // The test behind "Roles in the local", asked as this person.
    const opensNames = async (reader) => { await as(reader); await db.query("reset role"); return value("select private.advisor_reaches_chapter($1) value", [f.home]); };

    it("keeps today's rule for an Advisor limited to one unit, who cannot open the names", async () => {
      const unit = randomUUID(), limited = await person(f.home, f.b, "advisor");
      await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$2,$3,'Fictional unit','unit')", [unit, f.b, f.home]);
      const join = async (count) => { await owner(); const ids = await crowd(f.home, f.b, count); await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) select $1,$2,id from unnest($3::uuid[]) id", [unit, f.home, ids]); };
      await join(26);
      await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'advisor',$3)", [limited.id, f.home, unit]);
      expect([await opensNames(limited), await opensNames(f.advisor)]).toEqual([false, true]);
      await as(limited); expect(await members()).toEqual([27, null]);
      await join(1); await as(limited); expect(await members()).toEqual(HIDDEN);
      await as(); expect(await members()).toEqual([69, null]);
      await as(limited); expect(await members()).toEqual(HIDDEN);
    });

    it("keeps today's rule for an Admin who is not an Advisor", async () => {
      const admin = await person(f.home, f.b, "admin");
      await as(admin); expect(await members()).toEqual([42, null]);
      await owner(); await person(f.home, f.b);
      await as(admin); expect(await members()).toEqual(HIDDEN);
      await as(); expect(await members()).toEqual([43, null]);
    });

    it("keeps the same released groups as before, so nobody else's figure changes", async () => {
      await as(); await figures(); await owner(); const before = await release(); expect(before.length).toBeGreaterThan(0);
      await person(f.home, f.b);
      await as(); expect(await members()).toEqual([42, null]);
      await owner(); expect(await release()).toEqual(before);
    });
  });
});
