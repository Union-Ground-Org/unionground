// @vitest-environment node
// #14656: the President and Admin overdue lists
// show counts and case references only, with no member names or case titles,
// for restricted and unrestricted cases alike.
//
// The offline half pins the migration (20261218192000): one bounded
// transaction, both predecessors checked by their live digests, the overdue
// row reduced to id, reference, step and deadline with attentionTotal beside
// it, and President reviews reduced to the reference and step. The live half
// runs get_vp_overview as a President and as an Admin, and
// list_vp_case_reviews as an Admin, over an unrestricted and a restricted
// overdue case, and proves no member name, case title or case type reaches
// either payload.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, latestFnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const squash = (text) => text.replace(/\s+/g, " ").trim();
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("overdue lists migration (#14656)", () => {
  const raw = loadMigrationSql("overdue_lists_counts_and_references_only");
  const sql = stripComments(raw);
  const overview = squash(stripComments(fnBody(sql, "public.get_vp_overview")));
  const reviews = squash(stripComments(fnBody(sql, "public.list_vp_case_reviews")));

  it("is one bounded transaction at the reserved stamp that checks both predecessors", () => {
    expect(findMigrationName("overdue_lists_counts_and_references_only"))
      .toBe("20261218192000_overdue_lists_counts_and_references_only.sql");
    const statements = squash(sql);
    expect(statements.startsWith("begin;")).toBe(true);
    expect(statements.endsWith("commit;")).toBe(true);
    expect(statements).toContain("set local lock_timeout = '5s';");
    expect(statements).toContain("('public.get_vp_overview()', 'c144f2b3deae6b6498f455dcb84d994c')");
    expect(statements).toContain("('public.list_vp_case_reviews()', 'a54fcb1743b26b2dcb309125e4b5fc54')");
    expect(statements).toContain("raise exception 'unreviewed predecessor: %'");
    // create or replace keeps the signature, owner and grants.
    expect(statements).not.toMatch(/\b(grant|revoke|drop function|alter function|create policy|alter table)\b/);
  });

  it("sends an overdue row as its id, reference, step and deadline, with the full count beside the list", () => {
    expect(overview).toContain("stable security definer set search_path = ''");
    expect(overview).toContain("not public.member_has_role(array['vp', 'admin'])");
    expect(overview).toContain(
      "pg_catalog.jsonb_build_object( 'id', s.id, 'reference', s.reference, 'step', s.step, 'deadline', s.deadline) order by s.deadline, s.id)",
    );
    expect(overview).toContain("select c.id, c.reference, c.step, c.deadline, pg_catalog.count(*) over () as total from public.member_cases c");
    expect(overview).toContain("into attention, attention_total");
    expect(overview).toContain("'attentionTotal', attention_total,");
    expect(overview).not.toContain("'memberName'");
    expect(overview).not.toContain("member_name");
    expect(overview).not.toContain("p.full_name");
    expect(overview).not.toContain("'title', s.title");
    expect(overview).not.toContain("c.title");
    // The profile join still filters the rows to members this leader may see.
    expect(overview).toContain("join (select access_row.* from public.member_profiles access_row");
    expect(overview).toContain("limit 6");
  });

  it("names a reviewed case by its reference and step only", () => {
    expect(reviews).toContain("'caseReference', c.reference, 'caseStep', c.step )");
    for (const gone of ["caseTitle", "topicShown", "caseType", "private.case_row_title(", "private.case_row_topic_shown(", "c.title", "c.case_type"]) {
      expect(reviews).not.toContain(gone);
    }
    expect(reviews).toContain("member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])");
    expect(reviews).toContain("where v.chapter_id = caller_chapter");
  });

  it("still sends references only in the latest definitions, and the contract pins it", () => {
    // #15823 replaced get_vp_overview to send the whole overdue list; the
    // rows still hold no name or title. #16420 changed list_vp_case_reviews to
    // left-join member_profiles so a deleted reviewer's review stays listed.
    const latest = squash(stripComments(latestFnBody("public.get_vp_overview")));
    for (const gone of ["'memberName'", "p.full_name", "c.title", "s.title", "c.case_type"]) expect(latest).not.toContain(gone);
    const latestReviews = squash(stripComments(latestFnBody("public.list_vp_case_reviews")));
    // #16739: no step where it could tell the kind of a case.
    expect(latestReviews).toContain("'caseReference', c.reference, 'caseStep', case when private.chapter_has_separate_procedures(c.organization_id, c.chapter_id) then null else c.step end )");
    expect(latestReviews).toContain("left join (select access_row.* from public.member_profiles access_row");
    expect(latestReviews).toContain("order by v.reviewed_at desc, v.id desc");
    expect(latestReviews).toContain("member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])");
    expect(latestReviews).toContain("where v.chapter_id = caller_chapter");
    for (const gone of ["caseTitle", "topicShown", "caseType", "private.case_row_title(", "private.case_row_topic_shown(", "c.title", "c.case_type"]) {
      expect(latestReviews).not.toContain(gone);
    }
    const vp = contract.functions.find((row) => row.sig === "public.get_vp_overview()");
    expect(vp.bodyContains).toEqual(expect.arrayContaining(["'attentionTotal', attention_total,"]));
    expect(vp.bodyForbids).toEqual(expect.arrayContaining(["'memberName'", "p.full_name as member_name", "'title', s.title"]));
    const listed = contract.functions.find((row) => row.sig === "public.list_vp_case_reviews()");
    expect(listed.bodyContains).toEqual(expect.arrayContaining(["'caseReference', c.reference,", "left join (select access_row.* from public.member_profiles"]));
    expect(listed.bodyForbids).toEqual(expect.arrayContaining(["caseTitle", "topicShown", "caseType"]));
    expect(raw).toContain("'public.list_vp_case_reviews()'::regprocedure");
  });
});

// BUG-UG-PRESIDENT-OVERDUE-LIST-STOPS-AT-SIX-20261224 (#15823).
describe("the whole overdue list migration (#15823)", () => {
  const sql = squash(stripComments(loadMigrationSql("president_overdue_queue")));
  const overview = squash(stripComments(fnBody(loadMigrationSql("president_overdue_queue"), "public.get_vp_overview")));

  it("is one bounded transaction over the reviewed predecessor and changes no grant", () => {
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).toContain("is distinct from '54b1f8ebfd441b7e42a86215d25730f1'");
    expect(sql).not.toMatch(/\b(grant|revoke|drop function|alter function|create policy|alter table)\b/);
  });

  it("sends every overdue row with the ones not reviewed first, and keeps the six earliest deadlines", () => {
    // #16232 replaced only how the row knows whether a review still counts,
    // #16420 only the order that picks the latest vote, #15869 only added the step's name, and #16739 only
    // withholds the step where it could tell the kind of a case.
    const byPlannedEnd = "order by b.closes_at desc limit 1;";
    const byRealEnd = "order by case when least(b.closed_at, b.closes_at) <= pg_catalog.now() then least(b.closed_at, b.closes_at) end desc nulls last, b.closes_at desc, b.id limit 1;";
    expect(overview.split(byPlannedEnd)).toHaveLength(2);
    const fromBody = (text) => text.slice(text.indexOf(" declare "));
    const latest = squash(stripComments(latestFnBody("public.get_vp_overview")));
    const start = overview.indexOf("and (c.deadline is null or c.deadline >=");
    const end = overview.indexOf(") as reviewed");
    expect(fromBody(latest)).toBe(fromBody(`${overview.slice(0, start)}and private.president_review_counts(c.id, c.deadline, c.time_zone, review.reviewed_at) ${overview.slice(end)}`).replace(byPlannedEnd, byRealEnd)
      .replaceAll("'step', s.step,", "'step', s.step, 'stepName', s.step_name,").replace("c.step, next_deadline.due_on", "case when private.chapter_has_separate_procedures(c.organization_id, c.chapter_id) then null else c.step end as step, private.case_step_name(c.id, true) as step_name, next_deadline.due_on"));
    expect(overview).toContain("'reviewed', s.reviewed) order by s.reviewed, s.deadline, s.id), '[]'::jsonb), pg_catalog.count(*) into attention, attention_queue, attention_total");
    expect(overview).toContain("order by s.deadline, s.id) filter (where s.place <= 6)");
    expect(overview).toContain("where review.chapter_id = caller_chapter and review.case_id = c.id");
    expect(overview).toContain("'attentionQueue', attention_queue,");
    expect(overview).not.toContain("limit 6");
    const entry = contract.functions.find((row) => row.sig === "public.get_vp_overview()");
    expect(entry.bodyContains).toEqual(expect.arrayContaining(["'attentionQueue', attention_queue,"]));
  });

  it("calls a case overdue by the shared rule in the list and in the review", () => {
    const review = squash(stripComments(fnBody(loadMigrationSql("president_overdue_queue"), "public.mark_vp_case_reviewed")));
    for (const body of [overview, review]) {
      expect(body).toContain("private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline");
      expect(body).toContain("next_deadline.days < 0");
    }
    expect(overview).toContain("next_deadline.due_on as deadline");
  });
});

// REQ-UG-PRESIDENT-REVIEWS-KEEP-EARLIER-REVIEWS-20261224 (#16232).
describe("the earlier President reviews migration (#16232)", () => {
  const sql = squash(stripComments(loadMigrationSql("president_reviews_keep_earlier")));

  it("takes the one-row rule off, adds a row for each review and changes no grant", () => {
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("is distinct from '260c28ee8c01f13f41a9c38dce79ac7a'");
    expect(sql).toContain("drop constraint member_vp_case_reviews_chapter_id_case_id_key;");
    // The one right it touches is taking the new helper from every API role.
    expect(sql.match(/\brevoke\b[^;]*;/g)).toEqual(["revoke all on function private.president_review_counts(uuid, date, text, timestamptz) from public, anon, authenticated, service_role;"]);
    expect(sql).not.toMatch(/\b(grant|drop function|create policy|on conflict|delete from|update public)\b/);
  });

  it("decides in one place, for the list and for the button, whether a review still counts", () => {
    for (const [name, review] of [["public.get_vp_overview", "review"], ["public.mark_vp_case_reviewed", "earlier"]]) {
      const body = squash(stripComments(latestFnBody(name)));
      expect(body).toContain(`private.president_review_counts(c.id, c.deadline, c.time_zone, ${review}.reviewed_at)`);
      expect(body).not.toContain(`${review}.reviewed_at))`);
    }
    // Not every writer sets a deadline's updated_at, and the sweep does.
    // #16420: also matches INSERT versions so restored or lock-delayed steps reopen review.
    const helperBody = squash(stripComments(latestFnBody("private.president_review_counts")));
    expect(helperBody).not.toContain("updated_at");
    expect(helperBody).toContain("v.op = 'INSERT'");
  });

  it("refuses the undo while a case has more than one review", () => {
    const undo = squash(stripComments(readFileSync("supabase/rollback/20261221067203_president_reviews_keep_earlier.sql", "utf8")));
    expect(undo).toContain("group by chapter_id, case_id having pg_catalog.count(*) > 1 ) then raise exception 'refusing to discard earlier President reviews'");
    expect(undo).toContain("drop function private.president_review_counts(uuid, date, text, timestamptz);");
    expect(undo).not.toMatch(/\bdelete from\b/);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("overdue lists carry counts and case references only (#14656)", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "overdue-lists-references-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values, user) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
        { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      await c.query("set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return rows[0] ? Object.values(rows[0])[0] : undefined;
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      throw error;
    }
  }

  async function person(name, { orgRoles = [], chapterRoles = [], org = w.org, chapter = w.chapter } = {}) {
    const user = { id: randomUUID(), session: randomUUID(), name };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapter, name]);
    for (const role of orgRoles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, user.id, role]);
    }
    for (const role of chapterRoles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, w.chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, w.chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  // Days late count from the case zone's day, New York here: current_date is the
  // UTC day, tomorrow from 7 PM Eastern.
  async function overdueCase(owner, { title, restricted = false, daysLate }) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,
        is_restricted,restriction_reason,restricted_at,restricted_by)
      values ($1,$2,$3,$4,'Harassment',$5,$6,'Step 2','Article 5','active',(now() at time zone 'America/New_York')::date-$7::int,
        $8,case when $8 then 'Proof restriction' end,case when $8 then now() end,case when $8 then $9::uuid end)`,
      [id, owner.id, `OVD-${id.slice(0, 8)}`, title, w.org, w.chapter, daysLate, restricted, w.admin.id]);
    return id;
  }

  const FORBIDDEN = () => [w.memberOne.name, w.memberTwo.name, "Topic one names the member", "Topic two is restricted", "Harassment"];
  const expectNoIdentity = (payload) => {
    const text = JSON.stringify(payload);
    for (const needle of FORBIDDEN()) expect(text, `leaked ${needle}`).not.toContain(needle);
  };

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), chapter: `overdue-refs-${suffix}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Juniper union')", [w.org, `overdue-refs-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98421)", [w.chapter, w.org]);
    w.admin = await person(`Admin Juniper ${suffix}`, { orgRoles: ["admin"], chapterRoles: ["admin"] });
    w.president = await person(`President Juniper ${suffix}`, { chapterRoles: ["vp"] });
    w.memberOne = await person(`Member Alder ${suffix}`);
    w.memberTwo = await person(`Member Birch ${suffix}`);
    w.caseOne = await overdueCase(w.memberOne, { title: "Topic one names the member", daysLate: 4 });
    w.caseTwo = await overdueCase(w.memberTwo, { title: "Topic two is restricted", restricted: true, daysLate: 2 });
  });
  afterEach(async () => { await c.query("rollback"); });

  for (const role of ["president", "admin"]) {
    it(`gives the ${role} each overdue case as its reference, step and deadline only, restricted or not`, async () => {
      const result = await call("select public.get_vp_overview() as r", [], w[role]);
      expect(result.attention.length).toBeGreaterThan(0);
      expectNoIdentity(result.attention);
      expect(result.attentionTotal).toBe(result.attention.length);
      for (const row of result.attention) expect(Object.keys(row).sort()).toEqual(["deadline", "id", "reference", "step", "stepName"]);
      // Whatever the leadership gate admits, no row says more than this.
      const ids = result.attention.map((row) => row.id);
      expect(ids.every((id) => [w.caseOne, w.caseTwo].includes(id))).toBe(true);
    });
  }

  it("lists both overdue cases to the President, earliest deadline first, and counts them", async () => {
    const result = await call("select public.get_vp_overview() as r", [], w.president);
    expect(result.attention.map((row) => row.id)).toEqual([w.caseOne, w.caseTwo]);
    expect(result.attentionTotal).toBe(2);
    expect(result.attention[0]).toMatchObject({ reference: `OVD-${w.caseOne.slice(0, 8)}`, step: "Step 2" });
  });

  it("counts every overdue case beyond the six it lists", async () => {
    for (let index = 0; index < 6; index += 1) await overdueCase(w.memberOne, { title: "Topic one names the member", daysLate: 10 + index });
    const result = await call("select public.get_vp_overview() as r", [], w.president);
    expect(result.attention).toHaveLength(6);
    expect(result.attentionTotal).toBe(8);
    expectNoIdentity(result);
  });

  // #15823: the six earliest deadlines stayed on the list after a review, so
  // the seventh and eighth case could never be seen or reviewed.
  it("sends every overdue case, and puts the ones still to review first", async () => {
    for (let index = 0; index < 6; index += 1) await overdueCase(w.memberOne, { title: "Topic one names the member", daysLate: 10 + index });
    const before = await call("select public.get_vp_overview() as r", [], w.president);
    const byDeadline = before.attentionQueue.map((row) => row.id);
    expect(byDeadline).toHaveLength(8);
    expect(before.attentionQueue.every((row) => row.reviewed === false)).toBe(true);
    expect(before.attention.map((row) => row.id)).toEqual(byDeadline.slice(0, 6));
    // The two latest deadlines, the restricted case among them, are past the six.
    expect(byDeadline.slice(6)).toEqual([w.caseOne, w.caseTwo]);

    for (const id of byDeadline.slice(0, 6)) await call("select public.mark_vp_case_reviewed($1) as r", [id], w.president);
    for (const role of ["president", "admin"]) {
      const after = await call("select public.get_vp_overview() as r", [], w[role]);
      expect(after.attentionQueue.map((row) => row.id)).toEqual([w.caseOne, w.caseTwo, ...byDeadline.slice(0, 6)]);
      expect(after.attentionQueue.map((row) => row.reviewed)).toEqual([false, false, true, true, true, true, true, true]);
      expect(after.attentionTotal).toBe(8);
      expect(after.attention.map((row) => row.id)).toEqual(byDeadline.slice(0, 6));
      expectNoIdentity(after);
      for (const row of after.attentionQueue) expect(Object.keys(row).sort()).toEqual(["deadline", "id", "reference", "reviewed", "step", "stepName"]);
    }

    // The seventh case can now be reviewed, and the list says so.
    await call("select public.mark_vp_case_reviewed($1) as r", [w.caseOne], w.president);
    const last = await call("select public.get_vp_overview() as r", [], w.president);
    expect(last.attentionQueue.filter((row) => !row.reviewed).map((row) => row.id)).toEqual([w.caseTwo]);
  });

  // #15869: a row says what the union calls the step, but never by that the kind of a case.
  describe("the name of the step", () => {
    const procedure = async (chapter, caseType, steps, org = w.org) => {
      const id = randomUUID();
      await c.query("insert into public.casework_procedures(id,organization_id,chapter_id,case_type,name) values ($1,$2,$3,$4,'Fictional procedure')", [id, org, chapter, caseType]);
      for (const [position, [key, label]] of steps.entries()) {
        await c.query(`insert into public.casework_procedure_steps(procedure_id,organization_id,position,key,label,deadline_rule)
          values ($1,$2,$3,$4,$5,'{"kind":"none","count":0,"from":"step_entry"}')`, [id, org, position, key, label]);
      }
      return id;
    };
    const quietly = async (text, values) => {
      await c.query("set local session_replication_role = replica");
      await c.query(text, values);
      await c.query("set local session_replication_role = origin");
    };
    const at = (id, step, caseType) => quietly("update public.member_cases set step=$2, case_type=$3 where id=$1", [id, step, caseType]);
    const reviewed = async () => { for (const id of [w.caseOne, w.caseTwo]) await call("select public.mark_vp_case_reviewed($1) as r", [id], w.president); };
    // What the President and the Admin get: the names by case in the overview, in both of its lists, and in the reviews.
    // The reviews hold the cases a person may open: here all of the Admin's, and no other row for the President.
    const names = async () => {
      const [overview, forAdmin] = [await call("select public.get_vp_overview() as r", [], w.president), await call("select public.get_vp_overview() as r", [], w.admin)];
      const [reviews, forPresident] = [await call("select public.list_vp_case_reviews() as r", [], w.admin), await call("select public.list_vp_case_reviews() as r", [], w.president)];
      expect(forAdmin.attentionQueue).toEqual(overview.attentionQueue);
      expect(reviews).toEqual(expect.arrayContaining(forPresident));
      expectNoIdentity([overview, forAdmin, reviews, forPresident]);
      const queue = Object.fromEntries(overview.attentionQueue.map((row) => [row.id, row.stepName]));
      const steps = Object.fromEntries(overview.attentionQueue.map((row) => [row.id, row.step]));
      for (const row of overview.attention) expect([row.stepName, row.step]).toEqual([queue[row.id], steps[row.id]]);
      return { queue, steps, reviews: Object.fromEntries(reviews.map((row) => [row.caseId, row.stepName])), reviewSteps: Object.fromEntries(reviews.map((row) => [row.caseId, row.caseStep])), sent: JSON.stringify([overview, forAdmin, reviews, forPresident]) };
    };
    const both = (one, two) => ({ [w.caseOne]: one, [w.caseTwo]: two });

    it("is sent with the step where one procedure holds for every kind of case, restricted or not, and never for a closed case", async () => {
      const [unknown, typed] = [await overdueCase(w.memberOne, { title: "Topic one names the member", daysLate: 6 }), await overdueCase(w.memberOne, { title: "Topic one names the member", daysLate: 7 })];
      await at(w.caseOne, "step_1", "Harassment"); await at(w.caseTwo, "step_1", "Pay"); await at(unknown, "step_9", "Pay"); await at(typed, "Loudermill", "Pay");
      const none = { [unknown]: null, [typed]: null };
      await reviewed();
      expect(await names()).toMatchObject({ queue: { ...both(null, null), ...none }, reviews: both(null, null) });

      // Another union's procedure, one of another chapter for one kind of case and a retired one change nothing here.
      const [other, chapter] = [randomUUID(), `overdue-side-${randomUUID().slice(0, 8)}`];
      await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Rowan union')", [other, `overdue-other-${other.slice(0, 8)}`]);
      await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98422)", [chapter, w.org]);
      await procedure(null, null, [["step_1", "Name of another union"]], other);
      await procedure(null, "Pay", [["step_1", "Pay talk of another union"]], other);
      await procedure(chapter, "Pay", [["step_1", "Pay talk of another chapter"]]);
      await quietly("update public.casework_procedures set active=false where id=$1", [await procedure(w.chapter, "Pay", [["step_1", "Retired pay talk"]])]);
      const general = await procedure(null, null, [["step_1", "First talk"], ["step_2", "Board"]]);
      const [stored, storedReviews] = [{ ...both("step_1", "step_1"), [unknown]: "step_9", [typed]: "Loudermill" }, both("step_1", "step_1")];
      expect(await names()).toMatchObject({ queue: { ...both("First talk", "First talk"), ...none }, steps: stored, reviews: both("First talk", "First talk"), reviewSteps: storedReviews });

      await c.query("update public.casework_procedure_steps set label='Talk with the director' where procedure_id=$1 and key='step_1'", [general]);
      await quietly("update public.member_cases set status='resolved' where id=$1", [w.caseOne]);
      expect(await names()).toMatchObject({ queue: { [w.caseTwo]: "Talk with the director" }, reviews: both(null, "Talk with the director"), reviewSteps: storedReviews });
    });

    // A step called "Harassment interview" would tell the kind of the case, and so would its key, which
    // the editor makes from the name (#16739), and a step or a name that is missing for one kind only. caseTwo is
    // restricted.
    it("is sent for no case at all, and no step either, once the chapter has a separate procedure for one kind of case", async () => {
      await at(w.caseOne, "first-talk", "Pay"); await at(w.caseTwo, "harassment-interview", "Harassment");
      await procedure(null, null, [["first-talk", "First talk"], ["harassment-interview", "Second talk"]]);
      await reviewed();
      const open = { queue: both("First talk", "Second talk"), steps: both("first-talk", "harassment-interview"), reviews: both("First talk", "Second talk"), reviewSteps: both("first-talk", "harassment-interview") };
      // One procedure for every kind: the step and its name go out, whatever the union calls them.
      expect(await names()).toMatchObject(open);
      for (const chapter of [w.chapter, null]) {
        const separate = await procedure(chapter, "Harassment", [["harassment-interview", "Harassment interview"]]);
        const got = await names();
        expect(got, String(chapter)).toMatchObject({ queue: both(null, null), steps: both(null, null), reviews: both(null, null), reviewSteps: both(null, null) });
        expect(got.sent).not.toMatch(/interview|talk/iu);
        // Nobody leaves the question open; if somebody did, the answer is the strict one.
        expect((await c.query("select private.case_step_name($1,null) as n", [w.caseTwo])).rows[0].n).toBeNull();
        await quietly("update public.casework_procedures set active=false where id=$1", [separate]);
      }
      expect(await names()).toMatchObject(open);
    });

    it("is looked up by nobody from outside", async () => {
      for (const role of ["anon", "authenticated", "service_role"]) {
        for (const lookup of ["private.case_step_name(uuid,boolean)", "private.chapter_has_separate_procedures(uuid,text)"]) {
          expect((await c.query("select has_function_privilege($1,$2,'execute') as may", [role, lookup])).rows[0].may, `${role} ${lookup}`).toBe(false);
        }
      }
    });
  });

  // private.case_next_deadline, the Steward tiles' rule (#10235): an open step
  // past due makes the case overdue although its own date is still ahead.
  it("lists a case whose step is overdue, dated by that step, and lets the President review it", async () => {
    const stepCase = async (daysFromNow, status = "active") => {
      const id = await overdueCase(w.memberTwo, { title: "Topic two is restricted", daysLate: -20 });
      await c.query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by)
        values ($1,$2,$3,'response','Fictional step name',now()+$4::int*interval '1 day',$5,$6)`, [id, w.org, w.chapter, daysFromNow, status, w.admin.id]);
      return id;
    };
    const late = await stepCase(-40);
    const notYet = await stepCase(3);
    const done = await stepCase(-3, "met");
    const result = await call("select public.get_vp_overview() as r", [], w.president);
    expect(result.attentionTotal).toBe(3);
    expect(result.attentionQueue.map((row) => row.id)).toEqual([late, w.caseOne, w.caseTwo]);
    expect(result.attention.map((row) => row.id)).toEqual([late, w.caseOne, w.caseTwo]);
    const [{ day }] = (await c.query("select due_on::text as day from private.case_next_deadline($1,current_date+20,'America/New_York')", [late])).rows;
    expect(result.attentionQueue[0].deadline).toBe(day);
    expect(Object.keys(result.attentionQueue[0]).sort()).toEqual(["deadline", "id", "reference", "reviewed", "step", "stepName"]);
    expect(JSON.stringify(result)).not.toContain("Fictional step name");
    expect((await call("select public.mark_vp_case_reviewed($1) as r", [late], w.president)).caseId).toBe(late);
    for (const id of [notYet, done]) await expect(call("select public.mark_vp_case_reviewed($1) as r", [id], w.president)).rejects.toMatchObject({ code: "P0002" });
    expect((await call("select public.get_vp_overview() as r", [], w.president)).attentionQueue.at(-1)).toMatchObject({ id: late, reviewed: true });
  });

  // A missed step stays the case's earliest deadline, so the row alone cannot
  // show that a second one has passed.
  it("asks for a new review when another deadline of the case has passed since the last one", async () => {
    const reviewedDaysAgo = async (id, days) => {
      await c.query("set local session_replication_role = replica");
      await c.query("update public.member_vp_case_reviews set reviewed_at=now()-$2::int*interval '1 day', reviewed_by=$3 where case_id=$1", [id, days, w.admin.id]);
      await c.query("set local session_replication_role = origin");
    };
    // Each step was on the case long before any review of it.
    const step = async (id, daysAgo, status) => {
      await c.query("set local session_replication_role = replica");
      await c.query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by,created_at)
        values ($1,$2,$3,'response','Fictional step name',now()-$4::int*interval '1 day',$5,$6,now()-interval '60 days')`, [id, w.org, w.chapter, daysAgo, status, w.admin.id]);
      await c.query("set local session_replication_role = origin");
    };
    const reviewed = async (id) => (await call("select public.get_vp_overview() as r", [], w.president)).attentionQueue.find((row) => row.id === id).reviewed;
    const mark = (id) => call("select public.mark_vp_case_reviewed($1) as r", [id], w.president);

    // The case's own date passed 4 days ago. A review 2 days ago covers it and
    // keeps its reviewer and time when it is marked again.
    await mark(w.caseOne);
    await reviewedDaysAgo(w.caseOne, 2);
    expect(await reviewed(w.caseOne)).toBe(true);
    expect((await mark(w.caseOne)).reviewedBy).toBe(w.admin.id);
    // A review 9 days ago does not.
    await reviewedDaysAgo(w.caseOne, 9);
    expect(await reviewed(w.caseOne)).toBe(false);
    expect((await mark(w.caseOne)).reviewedBy).toBe(w.president.id);
    expect(await reviewed(w.caseOne)).toBe(true);

    // A step missed 20 days ago, reviewed 10 days ago; another passes 3 days ago.
    const late = await overdueCase(w.memberTwo, { title: "Topic two is restricted", daysLate: -20 });
    await step(late, 20, "missed");
    await mark(late);
    await reviewedDaysAgo(late, 10);
    expect(await reviewed(late)).toBe(true);
    await step(late, 3, "met");
    expect(await reviewed(late)).toBe(true);
    await step(late, 3, "active");
    expect(await reviewed(late)).toBe(false);
    expect((await mark(late)).reviewedBy).toBe(w.president.id);
    expect(await reviewed(late)).toBe(true);
    // #16232: the review it replaced stays readable, newest first, with its
    // own reviewer and time and nothing that names the member. Marking the case
    // again while the newest review counts adds none. (list_vp_case_reviews
    // filters cases by chapter_case_staff_readable, so Admin reads the list
    // here, as in the test below.)
    expect((await mark(late)).reviewedBy).toBe(w.president.id);
    const history = (await call("select public.list_vp_case_reviews() as r", [], w.admin)).filter((row) => row.caseId === late);
    expect(history.map((row) => row.reviewedBy)).toEqual([w.president.id, w.admin.id]);
    expect(Date.parse(history[0].reviewedAt) - Date.parse(history[1].reviewedAt)).toBeGreaterThan(9 * 86_400_000);
    expect(history.every((row) => row.reviewerName)).toBe(true);
    for (const row of history) expect(Object.keys(row).sort()).toEqual(["caseId", "caseReference", "caseStep", "reviewedAt", "reviewedBy", "reviewerName", "stepName"]);
    expectNoIdentity(history);
  });

  // BUG-UG-PRESIDENT-REVIEW-STANDS-FOR-A-DEADLINE-ENTERED-LATE-20261224:
  // every deadline here has a day before the review, so its day alone says
  // that a President has seen it.
  it("asks for a new review when a passed deadline is entered, moved or opened again after the last one", async () => {
    const asReplica = async (text, values) => {
      await c.query("set local session_replication_role = replica");
      const { rows } = await c.query(text, values);
      await c.query("set local session_replication_role = origin");
      return rows;
    };
    // On the case, and in its history, since long before the review.
    const stepCase = async (daysAgo, status) => {
      const id = await overdueCase(w.memberOne, { title: "Topic one names the member", daysLate: 9 });
      const [{ id: stepId }] = await asReplica(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by,created_at)
        values ($1,$2,$3,'response','Fictional step name',now()-$4::int*interval '1 day',$5,$6,now()-interval '60 days') returning id`, [id, w.org, w.chapter, daysAgo, status, w.admin.id]);
      return { id, stepId };
    };
    const reviewedTwoDaysAgo = async (id) => {
      await call("select public.mark_vp_case_reviewed($1) as r", [id], w.president);
      await asReplica("update public.member_vp_case_reviews set reviewed_at=now()-interval '2 days', reviewed_by=$2 where case_id=$1", [id, w.admin.id]);
      expect(await reviewed(id)).toBe(true);
    };
    const reviewed = async (id) => (await call("select public.get_vp_overview() as r", [], w.president)).attentionQueue.find((row) => row.id === id).reviewed;
    // The list and the button agree: the button adds a review only when the
    // list asks for one.
    const agrees = async (id, stillCounts) => {
      expect(await reviewed(id)).toBe(stillCounts);
      const { reviewedBy } = await call("select public.mark_vp_case_reviewed($1) as r", [id], w.president);
      expect(reviewedBy).toBe(stillCounts ? w.admin.id : w.president.id);
    };

    const entered = await stepCase(12, "active");
    await reviewedTwoDaysAgo(entered.id);
    await c.query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by)
      values ($1,$2,$3,'response','Fictional step name',now()-interval '6 days','active',$4)`, [entered.id, w.org, w.chapter, w.admin.id]);
    await agrees(entered.id, false);

    // As the filing window sync moves one: without touching updated_at.
    const moved = await stepCase(-5, "active");
    await reviewedTwoDaysAgo(moved.id);
    await c.query("update public.casework_deadlines set due_at=now()-interval '6 days' where id=$1", [moved.stepId]);
    await agrees(moved.id, false);

    const openedAgain = await stepCase(6, "met");
    await reviewedTwoDaysAgo(openedAgain.id);
    await c.query("update public.casework_deadlines set status='active', updated_at=now() where id=$1", [openedAgain.stepId]);
    await agrees(openedAgain.id, false);

    const ownDate = await stepCase(12, "active");
    await reviewedTwoDaysAgo(ownDate.id);
    await c.query("update public.member_cases set deadline=deadline-3 where id=$1", [ownDate.id]);
    await agrees(ownDate.id, false);

    // #16420: a passed step restored by learning_undo_casework
    // (keeping its old created_at from before the review) writes an INSERT row in
    // private.casework_record_versions with clock_timestamp() > reviewed_at.
    const restored = await stepCase(12, "active");
    await asReplica("delete from public.casework_deadlines where id=$1", [restored.stepId]);
    await reviewedTwoDaysAgo(restored.id);
    await c.query(`insert into public.casework_deadlines(id,case_id,organization_id,chapter_id,kind,label,due_at,status,created_by,created_at)
      values ($1,$2,$3,$4,'response','Fictional step name',now()-interval '12 days','active',$5,now()-interval '60 days')`, [restored.stepId, restored.id, w.org, w.chapter, w.admin.id]);
    await agrees(restored.id, false);

    // Nothing new to see: the sweep marks the passed step missed, and a note
    // of another kind changes the case.
    const swept = await stepCase(6, "active");
    await reviewedTwoDaysAgo(swept.id);
    await c.query("update public.casework_deadlines set status='missed', updated_at=now() where id=$1", [swept.stepId]);
    await c.query("update public.member_cases set articles='Article 6' where id=$1", [swept.id]);
    await agrees(swept.id, true);
  });

  // Planted cases that are not this President's: another chapter's, restricted
  // and not, and another organization's. The restricted cases of their own
  // chapter, one with its member's identity kept private, are theirs to
  // review, and each stays a reference like every other.
  it("lists exactly the overdue cases this President may review, and counts no other", async () => {
    const elsewhere = { org: randomUUID(), chapter: `overdue-far-${randomUUID().slice(0, 8)}`, sibling: `overdue-sib-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Rowan union')", [elsewhere.org, elsewhere.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98422),($3,$3,$3,$4,98423)", [elsewhere.chapter, elsewhere.org, elsewhere.sibling, w.org]);
    const plant = async (owner, org, chapter, restricted = false) => {
      const id = randomUUID();
      await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,is_restricted,restriction_reason,restricted_at,restricted_by)
        values ($1,$2,$3,'Planted elsewhere','Harassment',$4,$5,'Step 2','Article 5','active',current_date-30,$6,case when $6 then 'Proof restriction' end,case when $6 then now() end,case when $6 then $7::uuid end)`, [id, owner.id, `OVD-${id.slice(0, 8)}`, org, chapter, restricted, w.admin.id]);
      return id;
    };
    // Each case belongs to a real member there: a case takes its chapter from
    // its member's own profile.
    const sibling = await person("Fictional Sibling Member", { chapter: elsewhere.sibling });
    const foreign = await person("Fictional Rowan Member", { org: elsewhere.org, chapter: elsewhere.chapter });
    const planted = [await plant(sibling, w.org, elsewhere.sibling), await plant(sibling, w.org, elsewhere.sibling, true), await plant(foreign, elsewhere.org, elsewhere.chapter)];
    const identityKept = await overdueCase(w.memberTwo, { title: "Topic two is restricted", restricted: true, daysLate: 1 });
    await c.query("insert into private.case_identity_privacy(case_id) values ($1)", [identityKept]);
    const own = [w.caseOne, w.caseTwo, identityKept].sort();
    const result = await call("select public.get_vp_overview() as r", [], w.president);
    const listed = result.attentionQueue.map((row) => row.id);
    for (const id of planted) expect(listed).not.toContain(id);
    expect(listed.sort()).toEqual(own);
    expect(result.attentionTotal).toBe(3);
    expectNoIdentity(result);
    // The rest of the rule says the same: each listed case is one this
    // President may mark reviewed, each planted one is refused, and none of
    // their case files opens to them (that stays with the coordinators).
    for (const id of own) expect((await call("select public.mark_vp_case_reviewed($1) as r", [id], w.president)).caseId).toBe(id);
    for (const id of planted) await expect(call("select public.mark_vp_case_reviewed($1) as r", [id], w.president)).rejects.toMatchObject({ code: "P0002" });
    const files = await call("select count(*)::int as r from public.member_cases where id = any($1::uuid[])", [[...own, ...planted]], w.president);
    expect(files).toBe(0);
  });

  it("sends empty lists while the two-step sign-in is missing", async () => {
    await c.query("update auth.sessions set aal='aal1' where user_id=$1", [w.president.id]);
    await c.query("delete from auth.mfa_factors where user_id=$1", [w.president.id]);
    const result = await call("select public.get_vp_overview() as r", [], w.president).catch((error) => ({ refused: error.code }));
    if (!result.refused) expect([result.attention, result.attentionQueue, result.attentionTotal]).toEqual([[], [], 0]);
    else expect(result.refused).toBe("42501");
  });

  it("names a reviewed overdue case to Admin by its reference and step only", async () => {
    await call("select public.mark_vp_case_reviewed($1) as r", [w.caseOne], w.president);
    await call("select public.mark_vp_case_reviewed($1) as r", [w.caseTwo], w.president);
    const listed = await call("select public.list_vp_case_reviews() as r", [], w.admin);
    expect(listed.map((row) => row.caseId).sort()).toEqual([w.caseOne, w.caseTwo].sort());
    expectNoIdentity(listed);
    for (const row of listed) {
      expect(Object.keys(row).sort()).toEqual(["caseId", "caseReference", "caseStep", "reviewedAt", "reviewedBy", "reviewerName", "stepName"]);
      expect(row.caseStep).toBe("Step 2");
    }
  });

  // #16420: when the newer reviewer's account is deleted (reviewed_by
  // becomes null), list_vp_case_reviews must still return the newer review
  // first with null attribution instead of falling back to an earlier review.
  it("keeps a former reviewer's newer review first with null attribution (#16420)", async () => {
    const secondPresident = await person(`President Former ${randomUUID().slice(0, 8)}`, { chapterRoles: ["vp"] });
    await call("select public.mark_vp_case_reviewed($1) as r", [w.caseOne], w.president);
    await c.query("set local session_replication_role = replica");
    await c.query("update public.member_vp_case_reviews set reviewed_at=now()-interval '15 days' where case_id=$1", [w.caseOne]);
    await c.query("set local session_replication_role = origin");
    await call("select public.mark_vp_case_reviewed($1) as r", [w.caseOne], secondPresident);
    await c.query("delete from auth.users where id=$1", [secondPresident.id]);

    const overview = await call("select public.get_vp_overview() as r", [], w.admin);
    expect(overview.attentionQueue.find((row) => row.id === w.caseOne)?.reviewed).toBe(true);
    const history = (await call("select public.list_vp_case_reviews() as r", [], w.admin)).filter((row) => row.caseId === w.caseOne);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ caseId: w.caseOne, reviewedBy: null, reviewerName: null, caseStep: "Step 2" });
    expect(history[1]).toMatchObject({ caseId: w.caseOne, reviewedBy: w.president.id, reviewerName: w.president.name, caseStep: "Step 2" });
    expectNoIdentity(history);
    for (const row of history) expect(Object.keys(row).sort()).toEqual(["caseId", "caseReference", "caseStep", "reviewedAt", "reviewedBy", "reviewerName", "stepName"]);
  });
});
