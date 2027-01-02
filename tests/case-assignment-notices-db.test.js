// @vitest-environment node
//
// #15811 (BUG-UNIONGROUND-CASE-ASSIGNMENT-TELLS-NOBODY-20261224): a case that
// is assigned, moved, taken away, claimed, handed over by an offboarding or
// opened for a member tells the people it concerns
// (*_case_assignment_notices.sql). #15837: a case opened from an approved form
// is its Steward's, in the same migration.
//
// Offline half: the texts are generic, both languages exist and match what the
// website recognizes. Live half (disposable loopback only, one rolled-back
// transaction per test): who is told for each event and what the caller is
// answered, that a retry or an unchanged save tells nobody again, and who is
// never told.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { loadMigrationSql } from "./helpers/migration.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const sql = loadMigrationSql("case_assignment_notices");
const KEYS = ["case.steward.assigned", "case.steward.ended", "case.coordinator.assigned", "case.coordinator.ended",
  "case.steward.several", "case.coordinator.several", "case.member.opened"];
// The member's notice of a change of Steward is #14158's, sent from the history
// row (private.notify_member_of_case_steward); these tests read both together.
const MEMBER_KEY = "case.steward_changed";
// #15869: the first Steward of a case is told in words of its own.
const FIRST_KEY = "case.steward_first";
const UNLISTED = "case.coordinator.assigned.unlisted";
const LEAVE = "00000000-0000-0000-0000-000000000000";
const texts = [...sql.matchAll(/\('(case\.[a-z._]+)', '(en|es)', '([^']+)', '([^']+)'\)/g)]
  .map(([, key, lang, title, body]) => ({ key, lang, title, body }));

describe("case assignment notices (offline)", () => {
  it("has every text in English and Spanish, with nothing to fill in", () => {
    expect(texts.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(KEYS.flatMap((key) => [`${key} en`, `${key} es`]).sort());
    for (const { title, body } of texts) expect(`${title} ${body}`).not.toMatch(/[{}]/);
  });

  it("shows each stored text in the reader's own language on the website", () => {
    const stored = texts.map(storedNoticeWords);
    for (const { key, title, body } of stored) {
      for (const lang of ["en", "es"]) {
        const shown = stored.find((text) => text.key === key && text.lang === lang);
        expect(notificationPresentation({ id: key, kind: "cases", copy_key: key, title, body }, { lang }))
          .toEqual({ title: shown.title, body: shown.body });
      }
    }
  });

  it("leaves the function that #9491 replaces alone, and changes no table", () => {
    expect(sql).not.toMatch(/function private\.assign_member_case_implementation\(p_case_id uuid/i);
    expect(sql).not.toMatch(/\b(?:alter table|create table|create (?:constraint )?trigger|create (?:unique )?index)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("case assignment notices on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-assignment-notices-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(user, text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      await c.query("set local role authenticated");
      const [row] = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, value: Object.values(row)[0] };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const assign = (caseId, steward, coordinator, by = w.coordinator) =>
    call(by, "select public.assign_member_case($1,$2,$3) as r", [caseId, steward?.id ?? steward, coordinator?.id ?? coordinator]);
  const assignFrom = (caseId, steward, expected, by = w.coordinator) =>
    call(by, "select public.assign_member_case($1,$2,$3,$4) as r", [caseId, steward?.id ?? steward, LEAVE, expected?.id ?? null]);

  async function person(name, roles = [], chapter = w.home) {
    const user = { id: randomUUID(), session: randomUUID(), name: `Fictional ${name}` };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapter, user.name]);
    for (const role of roles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
      if (role === "steward") {
        await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, chapter, w.units[chapter]]);
      }
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  async function openCase(owner, { steward = null, coordinator = null } = {}) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,
        steward_user_id,coordinator_user_id,steward_name,coordinator_name,created_at)
      values ($1,$2,$3,'Shift swap refused','other',$4,$5,'Step 1','Article 5','active',current_date+10,$6,$7,$8,$9,now()-interval '1 day')`,
    [id, owner.id, `CAN-${id.slice(0, 8)}`, w.org, w.home, steward?.id ?? null, coordinator?.id ?? null, steward?.name ?? null, coordinator?.name ?? null]);
    return id;
  }
  // Everything anybody was told, as "person: key".
  const told = async () => {
    const rows = await q("select user_id, copy_key, kind, title, body from public.member_notifications where copy_key = any($1) order by created_at, id", [[...KEYS, MEMBER_KEY, FIRST_KEY, UNLISTED, "case.member.changes"]]);
    for (const row of rows) {
      expect(row.kind).toBe("cases");
      expect(`${row.title} ${row.body}`).not.toMatch(/Fictional|Shift swap|CAN-|Article/);
    }
    const names = new Map(Object.entries(w.people).map(([name, user]) => [user.id, name]));
    return rows.map((row) => `${names.get(row.user_id)}: ${row.copy_key}`).sort();
  };

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), home: `notices-home-${suffix}`, other: `notices-other-${suffix}`, units: {} };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Alder union')", [w.org, `notices-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98711), ($2,$2,$2,$3,98712)", [w.home, w.other, w.org]);
    for (const chapter of [w.home, w.other]) {
      w.units[chapter] = (await q("select id from private.chapter_units where chapter_id=$1 and is_default", [chapter]))[0].id;
    }
    w.people = {
      coordinator: await person("Coordinator", ["coordinator"]),
      coordinator2: await person("Second Coordinator", ["coordinator"]),
      steward: await person("Steward", ["steward"]),
      steward2: await person("Second Steward", ["steward"]),
      member: await person("Member"),
      bystander: await person("Bystander"),
      outsider: await person("Outside Steward", ["steward"], w.other),
    };
    Object.assign(w, w.people);
    w.caseId = await openCase(w.member);
  });
  afterEach(async () => { await c.query("rollback"); });

  it("tells the new Steward and the member, and answers so", async () => {
    expect(await assignFrom(w.caseId, w.steward, null)).toEqual({ ok: true, value: { steward: "told", member: "told" } });
    expect(await told()).toEqual(["member: case.steward_first", "steward: case.steward.assigned"]);
  });

  it("tells the new Steward, the one before and the member when the case moves", async () => {
    const id = await openCase(w.member, { steward: w.steward, coordinator: w.coordinator });
    expect(await assignFrom(id, w.steward2, w.steward)).toEqual({ ok: true, value: { steward: "told", formerSteward: "told", member: "told" } });
    expect(await told()).toEqual(["member: case.steward_changed", "steward2: case.steward.assigned", "steward: case.steward.ended"]);
  });

  it("tells the Steward before and the member when the case is taken away", async () => {
    const id = await openCase(w.member, { steward: w.steward });
    expect(await assignFrom(id, null, w.steward)).toEqual({ ok: true, value: { formerSteward: "told", member: "told" } });
    expect(await told()).toEqual(["member: case.steward_changed", "steward: case.steward.ended"]);
  });

  it("tells nobody twice: not for the same save again, nor for a retry that still expects the old Steward", async () => {
    await assign(w.caseId, w.steward, LEAVE);
    expect(await assign(w.caseId, w.steward, LEAVE)).toEqual({ ok: true, value: {} });
    expect(await assignFrom(w.caseId, w.steward, null)).toMatchObject({ ok: false, code: "PT409" });
    expect(await told()).toEqual(["member: case.steward_first", "steward: case.steward.assigned"]);
  });

  // #15869: the page must never ask the coordinator to tell a member who has the notice.
  it("tells the member of a first Steward, then of a change, then of a first one again, and says each time that they were told", async () => {
    const later = () => c.query("update public.member_notifications set created_at = created_at - interval '1 minute'");
    const member = async () => (await q("select copy_key, title from public.member_notifications where user_id=$1 and kind='cases' order by created_at", [w.member.id]));
    expect(await assignFrom(w.caseId, w.steward, null)).toMatchObject({ ok: true, value: { steward: "told", member: "told" } });
    await later();
    expect(await assignFrom(w.caseId, w.steward2, w.steward)).toMatchObject({ ok: true, value: { steward: "told", member: "told" } });
    await later();
    expect(await assignFrom(w.caseId, null, w.steward2)).toMatchObject({ ok: true, value: { formerSteward: "told", member: "told" } });
    await later();
    expect(await assignFrom(w.caseId, w.steward, null)).toMatchObject({ ok: true, value: { steward: "told", member: "told" } });
    expect(await member()).toEqual([
      { copy_key: "case.steward_first", title: "Your issue has a committee member now" },
      { copy_key: "case.steward_changed", title: "There is a change of committee member on your issue" },
      { copy_key: "case.steward_changed", title: "There is a change of committee member on your issue" },
      { copy_key: "case.steward_first", title: "Your issue has a committee member now" },
    ]);
  });

  it("tells a Grievance coordinator who gets or loses a case, and not the member", async () => {
    const id = await openCase(w.member, { steward: w.steward, coordinator: w.coordinator2 });
    // The person saving takes the case over: they are not told about it.
    expect(await assign(id, LEAVE, w.coordinator)).toEqual({ ok: true, value: { coordinator: "self", formerCoordinator: "told" } });
    expect(await told()).toEqual(["coordinator2: case.coordinator.ended"]);
    expect(await assign(id, LEAVE, w.coordinator2)).toEqual({ ok: true, value: { coordinator: "told", formerCoordinator: "self" } });
    expect(await told()).toEqual(["coordinator2: case.coordinator.assigned", "coordinator2: case.coordinator.ended"]);
  });

  it("tells the member, and only them, when a Steward claims the case", async () => {
    // A Steward sees an unassigned case only where the chapter opened Steward reading.
    await c.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
    expect(await call(w.steward, "select public.claim_member_case($1) as r", [w.caseId])).toMatchObject({ ok: true, value: { assigned: true } });
    // Claiming it again answers the same and tells nobody.
    expect(await call(w.steward, "select public.claim_member_case($1) as r", [w.caseId])).toMatchObject({ ok: true, value: { assigned: true } });
    expect(await told()).toEqual(["member: case.steward_first"]);
  });

  it("tells nobody about a refused assignment", async () => {
    expect(await assign(w.caseId, w.outsider, LEAVE)).toMatchObject({ ok: false, code: "23514" });
    expect(await assign(w.caseId, w.steward, LEAVE, w.steward2)).toMatchObject({ ok: false, code: "42501" });
    expect(await told()).toEqual([]);
  });

  it("does not tell a former Steward who no longer works for the chapter, and says so", async () => {
    const id = await openCase(w.member, { steward: w.bystander });
    expect(await assignFrom(id, w.steward, w.bystander)).toEqual({ ok: true, value: { steward: "told", formerSteward: "not_told", member: "told" } });
    expect(await told()).toEqual(["member: case.steward_changed", "steward: case.steward.assigned"]);
  });

  // #15854: a member of two chapters has one open; the case belongs to the other.
  it("tells the staff of the case's chapter when the member has another chapter open", async () => {
    const id = await openCase(w.member, { steward: w.steward });
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [w.member.id, w.other]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [w.member.id, w.other]);
    expect(await assignFrom(id, w.outsider, w.steward)).toMatchObject({ ok: false });
    expect(await told()).toEqual([]);
    expect(await assignFrom(id, w.steward2, w.steward)).toEqual({ ok: true, value: { steward: "told", formerSteward: "told", member: "told" } });
    expect(await told()).toEqual(["member: case.steward_changed", "steward2: case.steward.assigned", "steward: case.steward.ended"]);
  });

  it("does not tell a holder who may not open the case", async () => {
    // No assignment can name such a person; the writer refuses on its own too.
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.coordinator.id, session_id: w.coordinator.session, aal: "aal2" })]);
    const [row] = await q("select private.notify_case_assignments($1::jsonb) as r",
      [JSON.stringify([{ caseId: w.caseId, before: {}, after: { stewardUserId: w.outsider.id } }])]);
    // Without a history row the member has no notice either, and the answer says so.
    expect(row.r).toEqual({ steward: "not_told", member: "not_told" });
    expect(await told()).toEqual([]);
  });

  it("sends one notice to a person with two parts, and none about an end to someone who keeps the case", async () => {
    const both = await person("Steward and Coordinator", ["steward", "coordinator"]);
    w.people.both = both;
    expect(await assign(w.caseId, both, both)).toEqual({ ok: true, value: { steward: "told", coordinator: "told", member: "told" } });
    expect(await told()).toEqual(["both: case.steward.assigned", "member: case.steward_first"]);
    await c.query("update public.member_notifications set created_at = created_at - interval '1 minute'");
    expect(await assign(w.caseId, w.steward, LEAVE)).toEqual({ ok: true, value: { steward: "told", member: "told" } });
    expect(await told()).toEqual(["both: case.steward.assigned", "member: case.steward_changed", "member: case.steward_first", "steward: case.steward.assigned"]);
  });

  it("writes in each person's language and keeps to their Cases setting", async () => {
    await c.query("update private.notification_controls set outbound_enabled=true where id");
    await c.query("update public.member_profiles set language='es' where id=$1", [w.member.id]);
    await c.query("update public.member_profiles set notification_prefs='{\"cases\":false}' where id=$1", [w.steward.id]);
    await assign(w.caseId, w.steward, LEAVE);
    expect((await q("select title, body from public.member_notifications where user_id=$1 and copy_key='case.steward_first'", [w.member.id])))
      .toEqual([{ title: "Tu asunto ya tiene un miembro del comité a cargo", body: "Abre Asuntos para ver quién lo lleva." }]);
    // The line in Notifications stays; the email follows the setting.
    const deliveries = await q("select user_id, channel from public.member_notification_deliveries where user_id = any($1)", [[w.member.id, w.steward.id]]);
    expect(deliveries).toEqual([{ user_id: w.member.id, channel: "email" }]);
    expect(await told()).toHaveLength(2);
  });

  // One person takes over two cases, another one; the member has two of them.
  it("sends one notice for each person when an offboarding moves many cases, and none to the one who leaves", async () => {
    const admin = await person("Admin", ["admin"]);
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [w.org, admin.id]);
    const steward3 = await person("Third Steward", ["steward"]);
    w.people.steward3 = steward3;
    const first = await openCase(w.member, { steward: w.steward, coordinator: w.coordinator });
    const second = await openCase(w.member, { steward: w.steward });
    const third = await openCase(w.bystander, { steward: w.steward });
    const { value: state } = await call(admin, "select public.preview_member_offboarding($1) as r", [w.steward.id]);
    const plan = {
      cases: [first, second].map((caseId) => ({ caseId, stewardUserId: w.steward2.id })).concat({ caseId: third, stewardUserId: steward3.id }), tasks: [],
      coverage: state.coverage.map((item) => ({ chapterId: item.chapterId, memberUserId: item.memberUserId, stewardUserId: w.steward2.id })),
    };
    expect(await call(admin, "select public.offboard_member($1,$2::jsonb,$3) as r", [w.steward.id, JSON.stringify(plan), state.fingerprint]))
      .toMatchObject({ ok: true, value: { offboarded: true, counts: { cases: 3 } } });
    expect(await told()).toEqual([
      "bystander: case.steward_changed", "member: case.steward_changed",
      "steward2: case.steward.several", "steward3: case.steward.assigned",
    ]);
  });

  // The page of an offboarding does not say who was told, so nobody may be left out in silence.
  it("tells a successor who has the case on no list of theirs, when an offboarding hands it to them", async () => {
    const admin = await person("Admin", ["admin"]);
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [w.org, admin.id]);
    // Coordinates the whole union and belongs to the other chapter only.
    const far = await person("Far Coordinator", [], w.other);
    w.people.far = far;
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$3)", [w.org, far.id, admin.id]);
    const id = await openCase(w.member, { coordinator: w.coordinator2 });
    const { value: state } = await call(admin, "select public.preview_member_offboarding($1) as r", [w.coordinator2.id]);
    const plan = { cases: [{ caseId: id, coordinatorUserId: far.id }], tasks: [], coverage: [] };
    expect(await call(admin, "select public.offboard_member($1,$2::jsonb,$3) as r", [w.coordinator2.id, JSON.stringify(plan), state.fingerprint])).toMatchObject({ ok: true, value: { offboarded: true } });
    expect(await told()).toEqual([`far: ${UNLISTED}`]);
    expect(await q("select title, body from public.member_notifications where user_id=$1 and copy_key=$2", [far.id, UNLISTED]))
      .toEqual([{ title: "An issue was assigned to you", body: "Your Issue queue does not list it. Ask the person who assigned it." }]);
  });

  // #15869: two cases of one member in one save, one gets its first Steward and one another Steward.
  it("says that there are several changes when one save does both to a member's cases, whichever comes first, and that they were told", async () => {
    const changed = await openCase(w.member, { steward: w.steward });
    for (const order of [[w.caseId, changed], [changed, w.caseId]]) {
      await c.query("savepoint one_order");
      for (const id of order) expect(await assign(id, w.steward2, LEAVE)).toMatchObject({ ok: true, value: { member: "told" } });
      expect((await told()).filter((row) => row.startsWith("member:"))).toEqual(["member: case.member.changes"]);
      await c.query("rollback to savepoint one_order");
    }
  });

  const openFor = (by, member, assignSelf) => call(by, `select public.open_member_case($1,'Shift swap refused','Other','',null,'What happened',
    current_date - 1,'A fair schedule','informal',$2) as r`, [member.id, assignSelf]);

  it("tells a member once that a Steward or a Grievance coordinator opened a case for them", async () => {
    expect(await openFor(w.steward, w.member, true)).toMatchObject({ ok: true, value: { assigned: true } });
    expect(await told()).toEqual(["member: case.member.opened"]);
    expect(await openFor(w.coordinator, w.bystander, false)).toMatchObject({ ok: true, value: { assigned: false } });
    expect(await told()).toEqual(["bystander: case.member.opened", "member: case.member.opened"]);
  });

  it("tells nobody about a case a member opens for themselves", async () => {
    expect(await openFor(w.member, w.member, false)).toMatchObject({ ok: true, value: { assigned: false } });
    expect(await told()).toEqual([]);
  });

  it("tells the reporter, and the Steward who gets the case, when somebody else makes it from a report", async () => {
    const report = randomUUID();
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.member.id, session_id: w.member.session, aal: "aal2" })]);
    await c.query(`insert into public.member_intake_reports(id,reporter_id,chapter_id,category,title,details,assigned_to)
      values ($1,$2,$3,'safety','Blocked exit','The back door is locked at night.',$4)`, [report, w.member.id, w.home, w.steward.id]);
    const made = await call(w.coordinator, "select public.convert_member_intake_report($1,'case') as r", [report]);
    expect(made, JSON.stringify(made)).toMatchObject({ ok: true, value: { target: "case" } });
    expect((await q("select steward_user_id from public.member_cases where id=$1", [made.value.targetId]))[0].steward_user_id).toBe(w.steward.id);
    expect(await told()).toEqual(["member: case.member.opened", "steward: case.steward.assigned"]);
    // The same request again answers the same case and tells nobody.
    expect(await call(w.coordinator, "select public.convert_member_intake_report($1,'case') as r", [report])).toMatchObject({ ok: true, value: { targetId: made.value.targetId } });
    expect(await told()).toHaveLength(2);
  });

  describe("a case opened from an approved form (#15837)", () => {
    const approved = async (answers = {}) => {
      const form = randomUUID();
      await c.query(`insert into public.member_forms(id,user_id,template_key,status,answers,organization_id)
        values ($1,$2,'grievance','approved',$3,$4)`, [form, w.member.id, JSON.stringify({ summary: "Overtime denied", articles: "Art. 12", ...answers }), w.org]);
      return form;
    };
    const openForm = (by, form) => call(by, "select public.open_form_as_case($1) as r", [form]);
    const made = async (id) => (await q(`select steward_user_id, steward_name, case_type, assigned_at is not null as assigned,
      incident_date::text as incident_date, deadline from public.member_cases where id=$1`, [id]))[0];

    it("is the approving Steward's, on their caseload, with a type the case form knows and the form's incident day", async () => {
      const [{ day }] = await q("select (current_date - 3)::text as day");
      const { ok, value: id } = await openForm(w.steward, await approved({ incident_date: day }));
      expect(ok).toBe(true);
      expect(await made(id)).toEqual({ steward_user_id: w.steward.id, steward_name: w.steward.name, case_type: "Other", assigned: true, incident_date: day, deadline: null });
      expect(await q("select actor_id, before_assignment ->> 'stewardUserId' as before, after_assignment ->> 'stewardUserId' as after from public.member_case_assignment_audit where case_id=$1", [id]))
        .toEqual([{ actor_id: w.steward.id, before: null, after: w.steward.id }]);
      // Steward reading is off in a new chapter: only the assignment opens the case to them.
      expect(await call(w.steward, "select count(*)::int as n from public.member_cases where id=$1", [id])).toEqual({ ok: true, value: 1 });
      expect(await call(w.steward2, "select count(*)::int as n from public.member_cases where id=$1", [id])).toEqual({ ok: true, value: 0 });
      // One notice to the member through notify_case_opened -> notify_member, with no case reference; none to the opening Steward.
      expect(await told()).toEqual(["member: case.member.opened"]);
      const rows = await q("select title, body, copy_key from public.member_notifications where user_id=$1 and kind='cases'", [w.member.id]);
      expect(rows).toEqual([{ title: "An issue was opened for you", body: "Open My issues to see it and who is on it.", copy_key: "case.member.opened" }]);
      expect(`${rows[0].title} ${rows[0].body}`).not.toMatch(/GR-\d{4}-\d{5}/);
    });

    it("respects the member's Cases setting when opening a case from a form (#16423)", async () => {
      await c.query("update private.notification_controls set outbound_enabled=true where id");
      await c.query("update public.member_profiles set notification_prefs='{\"cases\":false}' where id=$1", [w.member.id]);
      expect(await openForm(w.steward, await approved())).toMatchObject({ ok: true });
      expect(await told()).toEqual(["member: case.member.opened"]);
      expect(await q("select channel from public.member_notification_deliveries where user_id=$1", [w.member.id])).toEqual([]);
    });

    it("holds push during the member's quiet hours when urgent override is off and releases it once cleared (#16423)", async () => {
      await c.query("update private.notification_controls set outbound_enabled=true where id");
      await c.query(`insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key)
        values($1,$2,'fixture-key','fixture-auth')`, [w.member.id, `https://fcm.googleapis.com/fixture/${w.org}`]);
      await c.query(`update public.member_profiles set quiet_hours_timezone='Pacific/Honolulu', urgent_notifications_enabled=false,
        quiet_hours_start=((now() at time zone 'Pacific/Honolulu') - interval '1 hour')::time,
        quiet_hours_end=((now() at time zone 'Pacific/Honolulu') + interval '1 hour')::time where id=$1`, [w.member.id]);
      expect(await openForm(w.steward, await approved())).toMatchObject({ ok: true });
      const [{ id: deliveryId }] = await q("select id from public.member_notification_deliveries where user_id=$1 and channel='push'", [w.member.id]);
      const claimPush = async () => {
        await c.query("set local role service_role");
        const [{ v }] = await q("select public.claim_notification_deliveries('push', 200) v");
        await c.query("reset role");
        return v.filter((r) => r.deliveryId === deliveryId);
      };
      expect(await claimPush()).toEqual([]);
      await c.query("update public.member_profiles set quiet_hours_start=null, quiet_hours_end=null where id=$1", [w.member.id]);
      expect(await claimPush()).toHaveLength(1);
    });

    it("writes the form-opened case notice in Spanish without exposing the reference (#16423)", async () => {
      await c.query("update public.member_profiles set language='es' where id=$1", [w.member.id]);
      const { ok, value: id } = await openForm(w.steward, await approved());
      expect(ok).toBe(true);
      const [{ reference }] = await q("select reference from public.member_cases where id=$1", [id]);
      const rows = await q("select title, body, copy_key from public.member_notifications where user_id=$1 and kind='cases'", [w.member.id]);
      expect(rows).toEqual([{
        title: "Se abrió un asunto a tu nombre",
        body: "Abre Mis asuntos para verlo y saber quién está a cargo.",
        copy_key: "case.member.opened",
      }]);
      expect(`${rows[0].title} ${rows[0].body}`).not.toContain(reference);
    });

    it.each([["no date", undefined], ["not a date", "next week"], ["an impossible date", "2026-02-31"], ["a day far ahead", "2999-01-01"]])(
      "leaves the incident day empty for %s", async (_label, incident_date) => {
        const { ok, value: id } = await openForm(w.steward, await approved({ incident_date }));
        expect(ok).toBe(true);
        expect(await made(id)).toMatchObject({ incident_date: null, steward_user_id: w.steward.id });
      });

    it("takes another type the organization offers when Other is off", async () => {
      await c.query("update public.organization_case_types set active=false where organization_id=$1 and type_key='Other'", [w.org]);
      const { value: id } = await openForm(w.steward, await approved());
      const { case_type: type } = await made(id);
      expect(await q("select active from public.organization_case_types where organization_id=$1 and type_key=$2", [w.org, type])).toEqual([{ active: true }]);
      expect(["Account shut off", "Legal threat"]).not.toContain(type);
    });
  });

  it("keeps the notice writer out of reach of a signed-in person", async () => {
    expect(await call(w.coordinator, "select private.notify_case_assignments('[]') as r")).toMatchObject({ ok: false, code: "42501" });
  });
});
