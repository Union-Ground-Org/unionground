// @vitest-environment node
// SEC-UG-PRESIDENT-CASE-REVIEW-USES-STALE-LEGACY-CHAPTER-20261111 (#8311):
// public.member_roles keeps one legacy row per person and role (the first
// chapter granted), and the revoke paths left it naming a chapter the person
// no longer held. mark_vp_case_reviewed and list_vp_case_reviews took their
// chapter from it, and the intake, mention and steward readers tested "is
// staff" on it. Each is run here as the people the audit named.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("President case review and staff readers use the selected workspace (#8311)", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "president-case-review-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values = [], user = null) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user
        ? { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" }
        : { role: "anon" })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows, value: rows[0] ? Object.values(rows[0])[0] : undefined };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.value;
  };
  const q = async (text, values = []) => (await c.query(text, values)).rows;

  async function person(chapters, { orgRoles = [], chapterRoles = [], selected = chapters[0] } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    for (const chapter of chapters) {
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    }
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, selected ?? null, `Proof ${user.id.slice(0, 6)}`]);
    for (const role of orgRoles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, user.id, role]);
    }
    // The legacy row names the FIRST chapter granted, as set_member_chapter_role leaves it.
    for (const [role, chapter] of chapterRoles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  const select = (user, chapter) => c.query("update public.member_profiles set chapter_id=$2 where id=$1", [user.id, chapter]);
  async function overdueCase(owner, chapter) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline)
      values ($1,$2,$3,'Overdue practice case','other',$4,$5,'Step 2','Article 5','active',current_date-3)`, [id, owner.id, `PRES-${id.slice(0, 8)}`, w.org, chapter]);
    return id;
  }
  const legacy = async (user, role) => (await q("select chapter_id from public.member_roles where user_id=$1 and role=$2", [user.id, role])).map((row) => row.chapter_id);

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `pres-review-a-${suffix}`, b: `pres-review-b-${suffix}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Cedar union')", [w.org, `pres-review-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98411), ($2,$2,$2,$3,98412)", [w.a, w.b, w.org]);
    w.admin = await person([w.a, w.b], { orgRoles: ["admin"], chapterRoles: [["admin", w.a], ["admin", w.b]] });
    // A President of both chapters; the legacy row names chapter A.
    w.president = await person([w.a, w.b], { chapterRoles: [["vp", w.a], ["vp", w.b]] });
    w.otherPresidentA = await person([w.a], { chapterRoles: [["vp", w.a]] });
    w.memberA = await person([w.a]);
    w.memberB = await person([w.b]);
    w.caseA = await overdueCase(w.memberA, w.a);
    w.caseB = await overdueCase(w.memberB, w.b);
  });
  afterEach(async () => { await c.query("rollback"); });

  describe("mark_vp_case_reviewed and list_vp_case_reviews", () => {
    it("refuses the old chapter's case to a President removed from it, with the same answer as an unknown id", async () => {
      await one("select public.revoke_member_chapter_membership($1, $2) as r", [w.president.id, w.a], w.admin);
      await select(w.president, w.b);
      const old = await call("select public.mark_vp_case_reviewed($1) as r", [w.caseA], w.president);
      const unknown = await call("select public.mark_vp_case_reviewed($1) as r", [randomUUID()], w.president);
      expect(old).toMatchObject({ ok: false, code: "P0002", message: "attention case not found" });
      expect(unknown).toMatchObject({ ok: false, code: old.code, message: old.message });
      expect(await q("select count(*)::int n from public.member_vp_case_reviews where case_id=$1", [w.caseA])).toEqual([{ n: 0 }]);
      // The President's own chapter still works, and the review is written there.
      expect(await one("select public.mark_vp_case_reviewed($1) as r", [w.caseB], w.president)).toMatchObject({ caseId: w.caseB });
      expect(await q("select chapter_id from public.member_vp_case_reviews where case_id=$1", [w.caseB])).toEqual([{ chapter_id: w.b }]);
    });

    it("works in the chapter the President has selected, and only there, before any removal", async () => {
      await select(w.president, w.b);
      expect(await call("select public.mark_vp_case_reviewed($1) as r", [w.caseA], w.president)).toMatchObject({ ok: false, code: "P0002" });
      expect(await one("select public.mark_vp_case_reviewed($1) as r", [w.caseB], w.president)).toMatchObject({ caseId: w.caseB });
      await select(w.president, w.a);
      expect(await one("select public.mark_vp_case_reviewed($1) as r", [w.caseA], w.president)).toMatchObject({ caseId: w.caseA });
    });

    it("matches the case's stored chapter, not the chapter its owner has selected since", async () => {
      // The owner of chapter A's case switches to chapter B; the case stays A's.
      await select(w.memberA, w.b);
      await select(w.president, w.b);
      expect(await call("select public.mark_vp_case_reviewed($1) as r", [w.caseA], w.president))
        .toMatchObject({ ok: false, code: "P0002", message: "attention case not found" });
      expect(await one("select public.mark_vp_case_reviewed($1) as r", [w.caseA], w.otherPresidentA)).toMatchObject({ caseId: w.caseA });
      expect(await q("select chapter_id from public.member_vp_case_reviews where case_id=$1", [w.caseA])).toEqual([{ chapter_id: w.a }]);
    });

    it("lists only the selected chapter's reviews for staff of two chapters of one organization", async () => {
      // The list is read on staff desks; a coordinator of both chapters reads
      // both chapters' cases, and the legacy row names chapter A.
      const lister = await person([w.a, w.b], { chapterRoles: [["coordinator", w.a], ["coordinator", w.b]], selected: w.b });
      await one("select public.mark_vp_case_reviewed($1) as r", [w.caseA], w.otherPresidentA);
      await select(w.president, w.b);
      await one("select public.mark_vp_case_reviewed($1) as r", [w.caseB], w.president);
      expect(await legacy(lister, "coordinator")).toEqual([w.a]);
      const listed = await one("select public.list_vp_case_reviews() as r", [], lister);
      expect(listed.map((row) => row.caseId)).toEqual([w.caseB]);
      await select(lister, w.a);
      expect((await one("select public.list_vp_case_reviews() as r", [], lister)).map((row) => row.caseId)).toEqual([w.caseA]);
    });
  });

  describe("revoke paths repoint or drop a stale legacy row", () => {
    it("repoints the row when a chapter membership is revoked and the role remains elsewhere", async () => {
      expect(await legacy(w.president, "vp")).toEqual([w.a]);
      await one("select public.revoke_member_chapter_membership($1, $2) as r", [w.president.id, w.a], w.admin);
      expect(await legacy(w.president, "vp")).toEqual([w.b]);
    });

    it("repoints the row when one chapter role is revoked, and drops it with the last one", async () => {
      await one("select public.set_member_chapter_role($1, $2, 'vp', false) as r", [w.president.id, w.a], w.admin);
      expect(await legacy(w.president, "vp")).toEqual([w.b]);
      await one("select public.set_member_chapter_role($1, $2, 'vp', false) as r", [w.president.id, w.b], w.admin);
      expect(await legacy(w.president, "vp")).toEqual([]);
    });

    it("repoints the row when a learning-period undo takes back one chapter role", async () => {
      expect(await legacy(w.president, "vp")).toEqual([w.a]);
      // The undo of a grant, applied as the dispatcher does once its check passed.
      const entry = { id: randomUUID(), target_id: `${w.president.id}:vp:${w.a}`, before_image: { granted: false } };
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.admin.id, session_id: w.admin.session, aal: "aal2" })]);
      await c.query("select private.learning_undo_chapter_role('apply', $1::jsonb)", [JSON.stringify(entry)]);
      expect(await q("select chapter_id from public.member_role_chapters where user_id=$1 and role='vp'", [w.president.id])).toEqual([{ chapter_id: w.b }]);
      expect(await legacy(w.president, "vp")).toEqual([w.b]);
    });

    it("repoints the row when SCIM deprovisions the person from the organization (no role left: dropped)", async () => {
      await c.query("select private.scim_revoke_organization_membership($1, $2)", [w.org, w.president.id]);
      expect(await legacy(w.president, "vp")).toEqual([]);
      expect(await q("select count(*)::int n from public.member_role_chapters where user_id=$1", [w.president.id])).toEqual([{ n: 0 }]);
    });
  });

  describe("other readers of the legacy chapter", () => {
    // A steward of chapter A who has chapter B selected as a plain member, and a
    // steward removed from chapter A whose legacy row still names it.
    beforeEach(async () => {
      w.stewardA = await person([w.a, w.b], { chapterRoles: [["steward", w.a]], selected: w.b });
      w.departed = await person([w.a, w.b], { chapterRoles: [["steward", w.a]], selected: w.b });
      await c.query("delete from public.member_role_chapters where user_id=$1", [w.departed.id]);
      await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [w.departed.id, w.a]);
      w.stewardB = await person([w.b], { chapterRoles: [["steward", w.b]] });
      w.stewardBOnA = await person([w.a, w.b], { chapterRoles: [["steward", w.b]], selected: w.a });
      w.coordinatorA = await person([w.a], { chapterRoles: [["coordinator", w.a]] });
    });

    it("offers as intake owners only staff of the caller's chapter, and refuses others as owner", async () => {
      const owners = await one("select coalesce(jsonb_agg(o.user_id order by o.user_id), '[]'::jsonb) as r from public.list_intake_triage_owners() o", [], w.stewardB);
      expect(owners).toContain(w.stewardB.id);
      expect(owners).toContain(w.stewardBOnA.id);
      expect(owners).not.toContain(w.stewardA.id);
      expect(owners).not.toContain(w.departed.id);
      const report = randomUUID();
      await c.query("insert into public.member_intake_reports(id,chapter_id,reporter_id,category,title,details,status) values ($1,$2,$3,'safety','Proof report','Proof details','new')", [report, w.b, w.memberB.id]);
      expect(await call("select public.triage_member_intake_report($1, 'triaged', $2) as r", [report, w.stewardA.id], w.stewardB))
        .toMatchObject({ ok: false, message: "intake owner must be same-chapter staff" });
      expect(await call("select public.triage_member_intake_report($1, 'triaged', $2) as r", [report, w.stewardB.id], w.stewardB)).toMatchObject({ ok: true });
    });

    it("uses the organization Steward's current assignment in each intake chapter", async () => {
      const scoped = await person([w.a, w.b], { orgRoles: ["steward"] });
      // Model backfilled unit assignments for the chapters that existed when
      // the organization Steward grant was made, then add a new chapter.
      await c.query("set local session_replication_role = replica");
      await c.query(`insert into private.organization_steward_unit_assignments(organization_id,user_id,role,chapter_id,unit_id,legacy_chapter_coverage)
        select $1,$2,'steward',u.chapter_id,u.id,false from private.chapter_units u
        where u.chapter_id = any($3::text[]) and u.is_default`, [w.org, scoped.id, [w.a, w.b]]);
      await c.query("set local session_replication_role = origin");
      await c.query("set constraints organization_steward_requires_units immediate");
      const ownerIds = (user) => one("select coalesce(jsonb_agg(user_id), '[]'::jsonb) as r from public.list_intake_triage_owners()", [], user);
      expect(await ownerIds(w.coordinatorA)).toContain(scoped.id);

      const newChapter = `${w.a}-added`;
      await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98413)", [newChapter, w.org]);
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [scoped.id, newChapter]);
      await select(scoped, newChapter);
      const coordinator = await person([newChapter], { chapterRoles: [["coordinator", newChapter]] });
      const member = await person([newChapter]);
      const unitSteward = await person([newChapter], { chapterRoles: [["steward", newChapter]] });
      const staffUnit = randomUUID();
      await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Staff unit')", [staffUnit, w.org, newChapter]);
      await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [unitSteward.id, newChapter, staffUnit]);
      // #12830: the reporter is in the unit steward's unit, so the steward reaches the report.
      await c.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3),($1,$2,$4)", [staffUnit, newChapter, unitSteward.id, member.id]);
      const report = await one("insert into public.member_intake_reports(category,title,details) values ('safety','Proof report','Proof details') returning id", [], member);
      const nextOwners = await ownerIds(coordinator);
      expect(nextOwners).toContain(coordinator.id);
      expect(nextOwners).toContain(unitSteward.id);
      expect(nextOwners).not.toContain(scoped.id);
      expect(await one("select id from public.member_intake_reports where id=$1", [report], unitSteward)).toBe(report);
      // #12339: a unit-limited steward names only staff in their own units.
      expect(await ownerIds(unitSteward)).toEqual([unitSteward.id]);
      expect(await call("select public.triage_member_intake_report($1, 'triaged', $2) as r", [report, coordinator.id], unitSteward))
        .toMatchObject({ ok: false, code: "22023", message: "intake owner must be staff in your unit" });
      expect(await one("select public.triage_member_intake_report($1, 'triaged', $2) as r", [report, unitSteward.id], unitSteward))
        .toMatchObject({ assigned_to: unitSteward.id });
    });

    it("limits a unit steward's intake owners to their own unit and leaves chapter-wide staff the chapter (#12339)", async () => {
      const chapter = `${w.a}-units`;
      await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98414)", [chapter, w.org]);
      const unitOne = randomUUID();
      const unitTwo = randomUUID();
      await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Unit one'),($2,$3,$4,'Unit two')", [unitOne, unitTwo, w.org, chapter]);
      const scopedSteward = async (unit) => {
        const steward = await person([chapter], { chapterRoles: [["steward", chapter]] });
        await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [steward.id, chapter, unit]);
        await c.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [unit, chapter, steward.id]);
        return steward;
      };
      const unitSteward = await scopedSteward(unitOne);
      const unitPeer = await scopedSteward(unitOne);
      const otherUnitSteward = await scopedSteward(unitTwo);
      const chapterSteward = await person([chapter], { chapterRoles: [["steward", chapter]] });
      const coordinator = await person([chapter], { chapterRoles: [["coordinator", chapter]] });
      const member = await person([chapter]);
      // #12830: the reporter is in unit one, so unit one's stewards reach the report.
      await c.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [unitOne, chapter, member.id]);
      const owners = async (user) => (await one("select coalesce(jsonb_agg(user_id), '[]'::jsonb) as r from public.list_intake_triage_owners()", [], user)).sort();
      const sorted = (...people) => people.map((person) => person.id).sort();

      expect(await owners(unitSteward)).toEqual(sorted(unitSteward, unitPeer));
      expect(await owners(otherUnitSteward)).toEqual(sorted(otherUnitSteward));
      const chapterList = sorted(unitSteward, unitPeer, otherUnitSteward, chapterSteward, coordinator);
      expect(await owners(chapterSteward)).toEqual(chapterList);
      expect(await owners(coordinator)).toEqual(chapterList);

      const report = await one("insert into public.member_intake_reports(category,title,details) values ('safety','Unit proof','Unit proof details') returning id", [], member);
      const triage = (user, status, owner) => call("select public.triage_member_intake_report($1, $2, $3) as r", [report, status, owner], user);
      // Another unit's staff and chapter-wide staff are outside a unit steward's scope.
      for (const outside of [otherUnitSteward, chapterSteward, coordinator]) {
        expect(await triage(unitSteward, "triaged", outside.id))
          .toMatchObject({ ok: false, code: "22023", message: "intake owner must be staff in your unit" });
      }
      expect(await q("select status, assigned_to from public.member_intake_reports where id=$1", [report])).toEqual([{ status: "new", assigned_to: null }]);
      expect(await triage(unitSteward, "triaged", unitPeer.id)).toMatchObject({ ok: true, value: { assigned_to: unitPeer.id } });
      // Chapter-wide staff may name any eligible owner who can reach the
      // report (#12830): not another unit's steward.
      expect(await triage(chapterSteward, "triaged", otherUnitSteward.id))
        .toMatchObject({ ok: false, code: "22023", message: "intake owner cannot reach this report" });
      expect(await triage(chapterSteward, "triaged", coordinator.id)).toMatchObject({ ok: true, value: { assigned_to: coordinator.id } });
      // Keeping that owner while changing the status is not a new assignment.
      expect(await triage(unitSteward, "in_progress", coordinator.id)).toMatchObject({ ok: true, value: { status: "in_progress", assigned_to: coordinator.id } });
      expect(await triage(unitSteward, "in_progress", null)).toMatchObject({ ok: true, value: { assigned_to: null } });
      // #12830: unit two's steward does not reach a unit one member's report at all.
      expect(await triage(otherUnitSteward, "in_progress", unitPeer.id))
        .toMatchObject({ ok: false, code: "22023", message: "intake report unavailable" });
    });

    it("keeps a unit steward to their own units' intake reports and leaves chapter-wide staff the chapter (#12830)", async () => {
      const chapter = `${w.a}-intake`;
      await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98415)", [chapter, w.org]);
      const unitOne = randomUUID();
      const unitTwo = randomUUID();
      await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Unit one'),($2,$3,$4,'Unit two')", [unitOne, unitTwo, w.org, chapter]);
      const inUnit = async (unit, user) => {
        await c.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [unit, chapter, user.id]);
        return user;
      };
      const scopedSteward = async (unit) => {
        const steward = await inUnit(unit, await person([chapter], { chapterRoles: [["steward", chapter]] }));
        await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [steward.id, chapter, unit]);
        return steward;
      };
      const unitSteward = await scopedSteward(unitOne);
      const otherUnitSteward = await scopedSteward(unitTwo);
      const chapterSteward = await person([chapter], { chapterRoles: [["steward", chapter]] });
      const coordinator = await person([chapter], { chapterRoles: [["coordinator", chapter]] });
      const memberOne = await inUnit(unitOne, await person([chapter]));
      const memberTwo = await inUnit(unitTwo, await person([chapter]));
      const file = (member, title) => one("insert into public.member_intake_reports(category,title,details) values ('workplace_issue',$1,'Unit scope proof') returning id", [title], member);
      const reportOne = await file(memberOne, "Unit one report");
      const reportTwo = await file(memberTwo, "Unit two report");
      const visible = async (user) => (await one("select coalesce(jsonb_agg(id order by title), '[]'::jsonb) as r from public.member_intake_reports where id = any($1::uuid[])", [[reportOne, reportTwo]], user));

      // Reads: each unit steward sees only their own unit's report; the
      // reporter keeps their own; chapter-wide staff see the chapter.
      expect(await visible(unitSteward)).toEqual([reportOne]);
      expect(await visible(otherUnitSteward)).toEqual([reportTwo]);
      expect(await visible(memberTwo)).toEqual([reportTwo]);
      expect(await visible(chapterSteward)).toEqual([reportOne, reportTwo]);
      expect(await visible(coordinator)).toEqual([reportOne, reportTwo]);

      // Triage and conversion of another unit's report get the unknown-id answer.
      const unknown = await call("select public.triage_member_intake_report($1, 'triaged', null) as r", [randomUUID()], unitSteward);
      expect(unknown).toMatchObject({ ok: false, code: "22023", message: "intake report unavailable" });
      expect(await call("select public.triage_member_intake_report($1, 'triaged', null) as r", [reportTwo], unitSteward))
        .toMatchObject({ ok: false, code: unknown.code, message: unknown.message });
      expect(await call("select public.convert_member_intake_report($1, 'case') as r", [reportTwo], unitSteward))
        .toMatchObject({ ok: false, code: unknown.code, message: unknown.message });
      expect(await q("select status, assigned_to, case_id from public.member_intake_reports where id=$1", [reportTwo]))
        .toEqual([{ status: "new", assigned_to: null, case_id: null }]);

      // The steward's own unit still works, as does chapter-wide staff on any unit.
      expect(await one("select public.triage_member_intake_report($1, 'triaged', $2) as r", [reportOne, unitSteward.id], unitSteward))
        .toMatchObject({ status: "triaged", assigned_to: unitSteward.id });
      expect(await one("select public.convert_member_intake_report($1, 'case') as r", [reportOne], unitSteward))
        .toMatchObject({ target: "case", report: { status: "in_progress", assigned_to: unitSteward.id } });
      // Chapter-wide staff cannot hand a report to a steward who could not reach it.
      expect(await call("select public.triage_member_intake_report($1, 'triaged', $2) as r", [reportTwo, unitSteward.id], chapterSteward))
        .toMatchObject({ ok: false, code: "22023", message: "intake owner cannot reach this report" });
      expect(await one("select public.triage_member_intake_report($1, 'triaged', $2) as r", [reportTwo, otherUnitSteward.id], chapterSteward))
        .toMatchObject({ status: "triaged", assigned_to: otherUnitSteward.id });
      expect(await one("select public.convert_member_intake_report($1, 'case') as r", [reportTwo], coordinator))
        .toMatchObject({ target: "case", report: { status: "in_progress", assigned_to: otherUnitSteward.id } });

      // An owner kept from before this rule, whose scope does not cover the
      // reporter, is left unassigned by conversion, as one who lost authority is.
      const reportThree = await file(memberTwo, "Unit two older report");
      await c.query("set local session_replication_role = replica");
      await c.query("update public.member_intake_reports set assigned_to=$2 where id=$1", [reportThree, unitSteward.id]);
      await c.query("set local session_replication_role = origin");
      const converted = await one("select public.convert_member_intake_report($1, 'case') as r", [reportThree], coordinator);
      expect(converted).toMatchObject({ target: "case", report: { status: "in_progress", assigned_to: null } });
      expect(await q("select steward_user_id, coordinator_user_id from public.member_cases where id=$1", [converted.targetId]))
        .toEqual([{ steward_user_id: null, coordinator_user_id: null }]);
    });

    it("keeps conversion available after the saved owner loses chapter authority", async () => {
      const caller = await person([w.b], { chapterRoles: [["coordinator", w.b]] });
      const previous = await person([w.b], { chapterRoles: [["coordinator", w.b]] });
      const report = await one("insert into public.member_intake_reports(category,title,details) values ('safety','Proof report','Proof details') returning id", [], w.memberB);
      await one("select public.triage_member_intake_report($1, 'triaged', $2) as r", [report, previous.id], caller);
      await c.query("delete from public.member_role_chapters where user_id=$1 and chapter_id=$2 and role='coordinator'", [previous.id, w.b]);
      const converted = await one("select public.convert_member_intake_report($1, 'case') as r", [report], caller);
      expect(converted).toMatchObject({ target: "case", report: { assigned_to: null, status: "in_progress" } });
      expect(await q("select coordinator_user_id from public.member_cases where id=$1", [converted.targetId]))
        .toEqual([{ coordinator_user_id: null }]);
    });

    it("lists and assigns an eligible owner in another workspace and copies ownership to the case", async () => {
      const caller = await person([w.b], { chapterRoles: [["coordinator", w.b]] });
      const assigned = await person([w.b, w.a], { chapterRoles: [["coordinator", w.b]] });
      const report = await one("insert into public.member_intake_reports(category,title,details) values ('safety','Proof report','Proof details') returning id", [], w.memberB);
      await one("select public.triage_member_intake_report($1, 'triaged', $2) as r", [report, assigned.id], caller);
      await one("select public.switch_my_chapter($1) as r", [w.a], assigned);
      expect(await q("select chapter_id from public.member_profiles where id=$1", [assigned.id])).toEqual([{ chapter_id: w.a }]);
      const listed = await one("select full_name from public.list_intake_triage_owners() where user_id=$1", [assigned.id], caller);
      expect(listed).toBe(`Proof ${assigned.id.slice(0, 6)}`);
      expect(await one("select public.triage_member_intake_report($1, 'in_progress', $2) as r", [report, assigned.id], caller))
        .toMatchObject({ assigned_to: assigned.id });
      const converted = await one("select public.convert_member_intake_report($1, 'case') as r", [report], caller);
      expect(converted).toMatchObject({ target: "case", report: { assigned_to: assigned.id, status: "in_progress" } });
      expect(await q("select chapter_id, coordinator_user_id, coordinator_name from public.member_cases where id=$1", [converted.targetId]))
        .toEqual([{ chapter_id: w.b, coordinator_user_id: assigned.id, coordinator_name: listed }]);
    });

    it("lists only the case chapter's current staff as mention candidates, and refuses a stale steward", async () => {
      const candidates = await one("select public.list_case_note_mention_candidates($1) as r", [w.caseA], w.coordinatorA);
      const ids = candidates.map((row) => row.userId);
      expect(ids).toContain(w.stewardA.id);
      expect(ids).not.toContain(w.departed.id);
      expect(ids).not.toContain(w.stewardB.id);
      expect(ids).not.toContain(w.stewardBOnA.id);
      expect(candidates.find((row) => row.userId === w.stewardA.id).roles).toEqual(["steward"]);
      expect(await call("select public.casework_add_case_note($1, 'Proof note', $2) as r", [w.caseA, [w.departed.id]], w.coordinatorA))
        .toMatchObject({ ok: false, code: "23514" });
      expect(await call("select public.casework_add_case_note($1, 'Proof note', $2) as r", [w.caseA, [w.stewardA.id]], w.coordinatorA)).toMatchObject({ ok: true });
    });

    it("takes the mention audience from the case's stored chapter after its owner moves to another chapter", async () => {
      // Chapter A's case owner selects chapter B; the case and its mentions stay A's.
      await select(w.memberA, w.b);
      const ids = (await one("select public.list_case_note_mention_candidates($1) as r", [w.caseA], w.coordinatorA)).map((row) => row.userId);
      expect(ids).toContain(w.stewardA.id);
      expect(ids).not.toContain(w.stewardB.id);
      // The case's own coordinator may mention people of chapter A only.
      expect(await call("select public.casework_add_case_note($1, 'Proof note', $2) as r", [w.caseA, [w.stewardB.id]], w.coordinatorA))
        .toMatchObject({ ok: false, code: "23514", message: "mentioned person is outside the case chapter" });
      expect(await call("select public.casework_add_case_note($1, 'Proof note', $2) as r", [w.caseA, [w.stewardA.id]], w.coordinatorA)).toMatchObject({ ok: true });
      // Until #15854 a coordinator of chapter B reached the case because its
      // owner had chapter B open. The case is chapter A's: it stays closed.
      const coordinatorB = await person([w.b], { chapterRoles: [["coordinator", w.b]] });
      for (const mentioned of [w.stewardA, w.stewardB]) {
        expect(await call("select public.casework_add_case_note($1, 'Proof note', $2) as r", [w.caseA, [mentioned.id]], coordinatorB))
          .toMatchObject({ ok: false, code: "42501" });
      }
    });

    it.each([
      ["authenticator", "chapter"],
      ["security key", "chapter"],
      ["security key", "organization"],
    ])("limits case note mentions with a %s and a %s steward grant (#9307)", async (method, grant) => {
      const orgRoles = grant === "organization" ? ["steward"] : [];
      const covered = await person([w.a], { orgRoles });
      const sibling = await person([w.a], { orgRoles });
      const broad = await person([w.a], { chapterRoles: [["coordinator", w.a]] });
      const coveredUnit = randomUUID();
      const siblingUnit = randomUUID();
      await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Proof shop A'), ($2,$3,$4,'Proof shop B')", [coveredUnit, siblingUnit, w.org, w.a]);
      if (grant === "organization") await migrateLegacyStewardFixtures(c);
      for (const [user, unit] of [[w.memberA, coveredUnit], [covered, coveredUnit], [sibling, siblingUnit]]) {
        await one("select public.set_chapter_access_member($1,$2,$3,null,true) as r", [w.a, user.id, unit], w.admin);
      }
      for (const [steward, unit] of [[covered, coveredUnit], [sibling, siblingUnit]]) {
        await one("select public.set_member_access_role($1,$2,'steward',true,$3,null) as r", [steward.id, w.a, unit], w.admin);
      }
      if (grant === "organization") {
        expect(await q("select unit_id, legacy_chapter_coverage from private.organization_steward_unit_assignments where user_id=$1 and chapter_id=$2", [covered.id, w.a])).toEqual([
          { unit_id: coveredUnit, legacy_chapter_coverage: false },
        ]);
        expect(await q("select role from public.member_role_chapters where user_id=$1 and chapter_id=$2", [covered.id, w.a])).toEqual([]);
      }
      let keySession;
      if (method === "security key") {
        expect(await q("select private.staff_mfa_required($1) required", [w.org])).toEqual([{ required: true }]);
        await c.query("update private.verified_key_policy set enabled=true, allow_staff=true where singleton");
        await c.query("delete from auth.mfa_factors where user_id=$1", [covered.id]);
        // Factor removal establishes a reset boundary; this key session starts after it.
        keySession = randomUUID();
        await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal1',clock_timestamp(),clock_timestamp())", [keySession, covered.id]);
        await c.query("insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values ($1,$2,'passkey',now(),now())", [randomUUID(), keySession]);
        const digest = () => randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
        await c.query("insert into private.verified_key_sessions(session_id,user_id,challenge_sha256,assertion_sha256,backup_eligible,backed_up) values ($1,$2,$3,$4,false,false)", [keySession, covered.id, digest(), digest()]);
        expect(await q("select private.verified_key_session($1,$2) verified", [covered.id, keySession])).toEqual([{ verified: true }]);
      }

      const candidates = async () => (await one("select public.list_case_note_mention_candidates($1) as r", [w.caseA], w.coordinatorA)).map((row) => row.userId);
      const write = (recipients) => call("select public.casework_add_case_note($1, 'Scoped proof note', $2) as r", [w.caseA, recipients], w.coordinatorA);
      const notes = () => q("select id from public.member_case_updates where case_id=$1", [w.caseA]);
      const notified = async () => (await q("select user_id from public.member_notifications where kind='cases' and user_id=any($1::uuid[]) order by user_id", [[covered.id, sibling.id, broad.id]])).map((row) => row.user_id);

      const ordinaryAudience = await candidates();
      expect(ordinaryAudience).toEqual(expect.arrayContaining([covered.id, broad.id]));
      expect(ordinaryAudience).not.toContain(sibling.id);
      expect(await write([covered.id, sibling.id])).toMatchObject({ ok: false, code: "23514" });
      expect(await notes()).toEqual([]);
      expect(await notified()).toEqual([]);

      const ordinaryNote = await write([covered.id, broad.id]);
      const ordinaryRecipients = [covered.id, broad.id].sort();
      expect(ordinaryNote).toMatchObject({ ok: true, value: { mentionedUserIds: expect.arrayContaining(ordinaryRecipients) } });
      expect(await notified()).toEqual(ordinaryRecipients);

      await c.query("update public.member_cases set steward_user_id=$2, coordinator_user_id=$3 where id=$1", [w.caseA, covered.id, w.coordinatorA.id]);
      await c.query("insert into private.case_identity_privacy(case_id) values ($1)", [w.caseA]);
      const privateAudience = await candidates();
      expect(privateAudience).toContain(covered.id);
      expect(privateAudience).not.toContain(broad.id);
      expect(await write([broad.id])).toMatchObject({ ok: false, code: "23514" });
      if (keySession) {
        await c.query("update auth.sessions set not_after=now()-interval '1 minute' where id=$1", [keySession]);
        expect(await candidates()).not.toContain(covered.id);
        expect(await write([covered.id])).toMatchObject({ ok: false, code: "23514" });
      }
      expect(await notes()).toEqual([{ id: ordinaryNote.value.id }]);
      expect(await notified()).toEqual(ordinaryRecipients);
    });

    it("drops a steward whose organization membership was revoked, though the chapter membership and role remain", async () => {
      await c.query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [w.org, w.stewardA.id]);
      expect((await q("select private.chapter_staff_roles($1, $2) as r", [w.stewardA.id, w.a]))[0].r).toEqual([]);
      const stewards = (await q("select steward_id from private.member_stewards_for_chapter($1)", [w.a])).map((row) => row.steward_id);
      expect(stewards).not.toContain(w.stewardA.id);
    });

    it("finds a chapter's stewards from current roles only (the steward-request notice reads this list)", async () => {
      const stewards = (await q("select steward_id from private.member_stewards_for_chapter($1)", [w.a])).map((row) => row.steward_id);
      expect(stewards).toContain(w.stewardA.id);
      expect(stewards).not.toContain(w.departed.id);
      expect(stewards).not.toContain(w.stewardBOnA.id);
      expect(stewards).not.toContain(w.stewardB.id);
    });
  });
});
