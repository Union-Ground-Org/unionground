// @vitest-environment node
//
// BUG-UG-NEW-CASE-TOLD-TO-NO-COORDINATOR-20261224 (#15900): the
// Grievance coordinators who cover a new case in its own chapter hear of it
// (*_case_notices_for_members_and_coordinators.sql).
//
// Offline half: the texts exist in English and Spanish, name nothing and match
// what the website recognizes. Live half (disposable loopback only, one
// rolled-back transaction per test): who is told for each way a case begins,
// who is never told, and that one hour brings one notice.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { loadMigrationSql } from "./helpers/migration.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const sql = loadMigrationSql("case_notices_for_members_and_coordinators");
const QUEUE = "case.queue.new";
const QUEUE_OTHER = "case.queue.new.other_chapter";
const WAITING = "case.waiting.new";
const WAITING_OTHER = "case.waiting.new.other_chapter";
const KEYS = [QUEUE, QUEUE_OTHER, WAITING, WAITING_OTHER];
const texts = [...sql.matchAll(/\('(case\.[a-z._]+)', '(en|es)', '([^']+)', '([^']+)'\)/g)]
  .map(([, key, lang, title, body]) => ({ key, lang, title, body }))
  .filter(({ key }) => KEYS.includes(key));

describe("new case notices (offline)", () => {
  it("has every text in English and Spanish, with nothing to fill in", () => {
    expect(texts.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(KEYS.flatMap((key) => [`${key} en`, `${key} es`]).sort());
    for (const { title, body } of texts) expect(`${title} ${body}`).not.toMatch(/[{}]/);
  });

  it("shows each stored text in the reader's own language on the website", () => {
    const stored = texts.map(storedNoticeWords);
    for (const { key, title, body } of stored) {
      for (const lang of ["en", "es"]) {
        const shown = stored.find((text) => text.key === key && text.lang === lang);
        expect(notificationPresentation({ id: key, kind: "cases", copy_key: key, title, body, source_chapter_id: "hhs" }, { lang, chapterId: key.endsWith(".other_chapter") ? "wor" : "hhs" })).toEqual({ title: shown.title, body: shown.body });
      }
    }
    // #16739: whatever text the server chose, the website goes by the chapter that is
    // open. Only in the case's own chapter does it send the reader to the queue.
    const qEn = stored.find((t) => t.key === QUEUE && t.lang === "en");
    const qOtherEn = stored.find((t) => t.key === QUEUE_OTHER && t.lang === "en");
    const qOtherEs = stored.find((t) => t.key === QUEUE_OTHER && t.lang === "es");
    expect(notificationPresentation({ id: "1", kind: "cases", copy_key: QUEUE, title: qEn.title, body: qEn.body, source_chapter_id: "hhs" }, { chapterId: "wor", lang: "en" }))
      .toEqual({ title: qOtherEn.title, body: qOtherEn.body });
    expect(notificationPresentation({ id: "2", kind: "cases", copy_key: QUEUE_OTHER, title: qOtherEn.title, body: qOtherEn.body, source_chapter_id: "hhs" }, { chapterId: "wor", lang: "es" }))
      .toEqual({ title: qOtherEs.title, body: qOtherEs.body });
    expect(notificationPresentation({ id: "2", kind: "cases", copy_key: QUEUE_OTHER, title: qOtherEn.title, body: qOtherEn.body, source_chapter_id: "hhs" }, { chapterId: "hhs", lang: "en" }))
      .toEqual({ title: qEn.title, body: qEn.body });
  });

  it("changes no table, trigger or index", () => {
    expect(sql).not.toMatch(/\b(?:alter table|create table|create (?:constraint )?trigger|create (?:unique )?index)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("new case notices on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "new-case-notices-proof" });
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
  const endRole = async (user, role) => {
    await c.query("delete from public.member_role_chapters where user_id=$1 and role=$2", [user.id, role]);
    await c.query("delete from public.member_roles where user_id=$1 and role=$2", [user.id, role]);
  };
  const file = (by, member = by, assignSelf = false) => call(by, `select public.open_member_case($1,'Shift swap refused','Other','Article 5',null,'What happened',
    current_date - 1,'A fair schedule','informal',$2) as r`, [member.id, assignSelf]);

  // Everybody who was told of a new case, as "person: key".
  const told = async () => {
    const rows = await q("select user_id, copy_key, kind, title, body from public.member_notifications where copy_key = any($1)", [KEYS]);
    for (const row of rows) {
      expect(row.kind).toBe("cases");
      expect(`${row.title} ${row.body}`).not.toMatch(/Fictional|Shift swap|GR-|Article/);
    }
    const names = new Map(Object.entries(w.people).map(([name, user]) => [user.id, name]));
    return rows.map((row) => `${names.get(row.user_id)}: ${row.copy_key}`).sort();
  };
  const BOTH = [`coordinator2: ${QUEUE}`, `coordinator: ${QUEUE}`];

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), home: `newcase-home-${suffix}`, other: `newcase-other-${suffix}`, units: {} };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Alder union')", [w.org, `newcase-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98721), ($2,$2,$2,$3,98722)", [w.home, w.other, w.org]);
    for (const chapter of [w.home, w.other]) {
      w.units[chapter] = (await q("select id from private.chapter_units where chapter_id=$1 and is_default", [chapter]))[0].id;
    }
    w.people = {
      coordinator: await person("Coordinator", ["coordinator"]),
      coordinator2: await person("Second Coordinator", ["coordinator"]),
      steward: await person("Steward", ["steward"]),
      member: await person("Member"),
      elsewhere: await person("Other Coordinator", ["coordinator"], w.other),
    };
    Object.assign(w, w.people);
  });
  afterEach(async () => { await c.query("rollback"); });

  it("tells every Grievance coordinator of the chapter when a member files a case, and nobody else", async () => {
    await c.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
    expect(await file(w.member)).toMatchObject({ ok: true, value: { assigned: false } });
    expect(await told()).toEqual(BOTH);
  });

  it("tells them when an older app files through create_member_case", async () => {
    expect(await call(w.member, "select public.create_member_case('Shift swap refused',null,'Other','') as r")).toMatchObject({ ok: true });
    expect(await told()).toEqual(BOTH);
  });

  // private.casework_reminder_owner_can_read did not know this person (#15900).
  // #16455: a coordinator with another chapter open gets the other-chapter
  // copy and the notice carries the case's chapter in source_chapter_id.
  it("tells a coordinator for the whole union, without a role in the chapter", async () => {
    const whole = await person("Whole Union Coordinator", [], w.other);
    w.people.whole = whole;
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [w.org, whole.id]);
    await file(w.member);
    expect(await told()).toEqual([...BOTH, `whole: ${QUEUE_OTHER}`]);
    const chapters = await q("select user_id, copy_key, source_chapter_id from public.member_notifications where copy_key = any($1) and user_id = $2", [KEYS, whole.id]);
    expect(chapters).toEqual([{ user_id: whole.id, copy_key: QUEUE_OTHER, source_chapter_id: w.home }]);
  });

  // #16455: when the only Grievance coordinator covering
  // the chapter is the member who filed the case, covering Stewards ARE told so
  // the waiting case reaches someone else.
  it("tells covering Stewards when the only Grievance coordinator is the member who filed the case", async () => {
    await endRole(w.coordinator2, "coordinator");
    await c.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
    expect(await file(w.coordinator)).toMatchObject({ ok: true, value: { assigned: false } });
    expect(await told()).toEqual([`steward: ${WAITING}`]);
  });

  it("tells whoever covers the case's own chapter after the member opened another one", async () => {
    const { value } = await file(w.member);
    await c.query("delete from public.member_notifications where copy_key = any($1)", [KEYS]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [w.member.id, w.other]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [w.member.id, w.other]);
    await c.query("select private.notify_new_case($1)", [value.caseId]);
    expect(await told()).toEqual(BOTH);
  });

  it("does not tell whoever files the case, also a coordinator with a case of their own", async () => {
    await file(w.coordinator);
    expect(await told()).toEqual([`coordinator2: ${QUEUE}`]);
  });

  it("tells the coordinators when a Steward opens a case for a member, once, and not the Steward or the member", async () => {
    expect(await file(w.steward, w.member, true)).toMatchObject({ ok: true, value: { assigned: true } });
    expect(await told()).toEqual(BOTH);
  });

  it("does not tell a coordinator who opens the case for a member", async () => {
    await file(w.coordinator, w.member);
    expect(await told()).toEqual([`coordinator2: ${QUEUE}`]);
  });

  it("does not tell a coordinator who holds the case already: they have the notice of the assignment", async () => {
    const { value } = await file(w.member);
    await c.query("delete from public.member_notifications where copy_key = any($1)", [KEYS]);
    await c.query("update public.member_cases set coordinator_user_id=$2, coordinator_name=$3 where id=$1", [value.caseId, w.coordinator.id, w.coordinator.name]);
    await c.query("select private.notify_new_case($1)", [value.caseId]);
    expect(await told()).toEqual([`coordinator2: ${QUEUE}`]);
  });

  it("tells the coordinators of a case made from an approved form and from a report", async () => {
    const form = randomUUID();
    await c.query(`insert into public.member_forms(id,user_id,template_key,status,answers,organization_id)
      values ($1,$2,'grievance','approved',$3,$4)`, [form, w.member.id, JSON.stringify({ summary: "Overtime denied", articles: "Art. 12" }), w.org]);
    expect(await call(w.steward, "select public.open_form_as_case($1) as r", [form])).toMatchObject({ ok: true });
    expect(await told()).toEqual(BOTH);
    await c.query("delete from public.member_notifications where copy_key = any($1)", [KEYS]);
    const report = randomUUID();
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.member.id, session_id: w.member.session, aal: "aal2" })]);
    await c.query(`insert into public.member_intake_reports(id,reporter_id,chapter_id,category,title,details,assigned_to)
      values ($1,$2,$3,'safety','Blocked exit','The back door is locked at night.',$4)`, [report, w.member.id, w.home, w.steward.id]);
    expect(await call(w.coordinator, "select public.convert_member_intake_report($1,'case') as r", [report])).toMatchObject({ ok: true });
    expect(await told()).toEqual([`coordinator2: ${QUEUE}`]);
  });

  describe("without a Grievance coordinator", () => {
    beforeEach(async () => { await endRole(w.coordinator, "coordinator"); await endRole(w.coordinator2, "coordinator"); });

    it("tells the Stewards where the chapter opened Steward reading", async () => {
      await c.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
      await file(w.member);
      expect(await told()).toEqual([`steward: ${WAITING}`]);
      // The same person finds it in the list the notice leads to.
      expect((await call(w.steward, "select public.list_unassigned_chapter_cases() as r")).value).toHaveLength(1);
    });

    it("tells nobody where a Steward may not read it", async () => {
      await file(w.member);
      expect(await told()).toEqual([]);
      expect((await call(w.steward, "select public.list_unassigned_chapter_cases() as r")).value).toEqual([]);
    });

    it("tells no Steward of a case that has one", async () => {
      await c.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
      w.people.steward2 = await person("Second Steward", ["steward"]);
      await file(w.steward, w.member, true);
      expect(await told()).toEqual([]);
    });
  });

  // Where the union asks its staff for a second sign-in step, whoever has none
  // cannot open the case. One coordinator without it must not keep the Stewards
  // from hearing of it.
  describe("with one Grievance coordinator who has no second sign-in step", () => {
    beforeEach(async () => {
      await endRole(w.coordinator2, "coordinator");
      await c.query("delete from auth.mfa_factors where user_id=$1", [w.coordinator.id]);
      await c.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
    });
    const requireStaffMfa = (required) => c.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values (true,$1,$2)", [w.org, required]);

    it("tells the Stewards, not the coordinator, where the union requires it", async () => {
      await requireStaffMfa(true);
      expect(await file(w.member)).toMatchObject({ ok: true });
      expect(await told()).toEqual([`steward: ${WAITING}`]);
    });

    it("tells the coordinator where the union does not", async () => {
      await requireStaffMfa(false);
      expect(await file(w.member)).toMatchObject({ ok: true });
      expect(await told()).toEqual([`coordinator: ${QUEUE}`]);
    });
  });

  it("tells of a restricted case only a coordinator who was given access to it", async () => {
    const { value } = await file(w.member);
    await c.query("delete from public.member_notifications where copy_key = any($1)", [KEYS]);
    await c.query("alter table public.member_cases disable trigger user");
    await c.query("update public.member_cases set is_restricted=true, restriction_reason='Confidential test case', restricted_at=now(), restricted_by=$2 where id=$1", [value.caseId, w.coordinator.id]);
    await c.query("alter table public.member_cases enable trigger user");
    await c.query("select private.notify_new_case($1)", [value.caseId]);
    expect(await told()).toEqual([]);
  });

  it("sends one notice an hour while it is unread, and another once it is read or older", async () => {
    await file(w.member);
    const second = await person("Second Member");
    await file(second);
    expect(await told()).toEqual(BOTH);
    await c.query("update public.member_notifications set read_at=now() where user_id=$1 and copy_key=$2", [w.coordinator.id, QUEUE]);
    await c.query("update public.member_notifications set created_at=now()-interval '61 minutes' where user_id=$1 and copy_key=$2", [w.coordinator2.id, QUEUE]);
    await file(await person("Third Member"));
    expect(await told()).toEqual([BOTH[0], BOTH[0], BOTH[1], BOTH[1]]);
  });

  it("leaves a deadline alert its email in an hour with many new cases", async () => {
    await c.query("update private.notification_controls set outbound_enabled=true where id");
    for (let n = 0; n < 13; n += 1) await file(await person(`Member ${n}`));
    await c.query("select private.notify_member($1,'deadline.staff.today','{}'::jsonb,'deadlines')", [w.coordinator.id]);
    expect(await q("select n.copy_key, d.channel, d.status from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id where d.user_id=$1 order by n.copy_key", [w.coordinator.id]))
      .toEqual([{ copy_key: QUEUE, channel: "email", status: "pending" }, { copy_key: "deadline.staff.today", channel: "email", status: "pending" }]);
  });

  // the new notices must never cost anybody a deadline alert. Needs
  // 20261221067150 (#16132), where deadline alerts have a limit of their own.
  it("leaves a deadline alert its email after new-case and assignment notices used up the hour", async () => {
    await c.query("update private.notification_controls set outbound_enabled=true where id");
    for (let n = 0; n < 13; n += 1) {
      const opened = await file(await person(`Burst Member ${n}`));
      expect(await call(w.coordinator2, "select public.assign_member_case($1,'00000000-0000-0000-0000-000000000000',$2) as r", [opened.value.caseId, w.coordinator.id]))
        .toMatchObject({ ok: true, value: { coordinator: "told" } });
    }
    const emails = (key) => q(`select d.status, d.last_error, count(*)::int as n from public.member_notification_deliveries d
      join public.member_notifications n on n.id=d.notification_id where d.user_id=$1 and n.copy_key=$2 and d.channel='email'
      group by 1,2 order by 1`, [w.coordinator.id, key]);
    // One notice of new cases and eleven assignments fill the hour's twelve; the other two are held back.
    expect(await emails(QUEUE)).toEqual([{ status: "pending", last_error: null, n: 1 }]);
    expect(await emails("case.coordinator.assigned")).toEqual([
      { status: "pending", last_error: null, n: 11 }, { status: "skipped", last_error: "rate limited: recipient hour", n: 2 }]);
    await c.query("select private.notify_member_of_deadline($1,'deadline.staff.today','{}'::jsonb,now()+interval '3 hours')", [w.coordinator.id]);
    expect(await emails("deadline.staff.today")).toEqual([{ status: "pending", last_error: null, n: 1 }]);
    expect(await q("select d.next_attempt_at <= now() as at_once from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id where d.user_id=$1 and n.copy_key='deadline.staff.today'", [w.coordinator.id]))
      .toEqual([{ at_once: true }]);
  });

  it("writes in each person's language and keeps to their Cases setting", async () => {
    await c.query("update private.notification_controls set outbound_enabled=true where id");
    await c.query("update public.member_profiles set language='es' where id=$1", [w.coordinator.id]);
    await c.query("update public.member_profiles set notification_prefs='{\"cases\":false}' where id=$1", [w.coordinator2.id]);
    await file(w.member);
    expect(await q("select title from public.member_notifications where user_id=$1 and copy_key=$2", [w.coordinator.id, QUEUE])).toEqual([{ title: "Hay un asunto nuevo en tu Cola de asuntos" }]);
    expect(await q("select user_id from public.member_notification_deliveries where user_id = any($1)", [[w.coordinator.id, w.coordinator2.id]])).toEqual([{ user_id: w.coordinator.id }]);
    expect(await told()).toEqual(BOTH);
  });

  // #16455 proof (1): notify_member uses default created_at = now() (constant
  // for the transaction), so the chapter stamp always matches the row just written;
  // a second case in that chapter within the hour adds none, while another chapter adds one.
  it("stamps source_chapter_id on the transaction's row, skips a second in the same chapter, and notifies for another chapter", async () => {
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [w.org, w.coordinator.id]);
    await file(w.member);
    const first = await q(
      "select copy_key, source_chapter_id, created_at = now() as same_tx_now from public.member_notifications where user_id=$1 and copy_key = any($2) order by source_chapter_id",
      [w.coordinator.id, KEYS],
    );
    expect(first).toEqual([{ copy_key: QUEUE, source_chapter_id: w.home, same_tx_now: true }]);
    // Second case in the same chapter within the hour adds none.
    expect(await file(await person("Second Home Member", [], w.home))).toMatchObject({ ok: true });
    const afterSame = await q(
      "select copy_key, source_chapter_id from public.member_notifications where user_id=$1 and copy_key = any($2) order by source_chapter_id",
      [w.coordinator.id, KEYS],
    );
    expect(afterSame).toEqual([{ copy_key: QUEUE, source_chapter_id: w.home }]);
    // A case in another chapter adds one with that chapter's stamp, leaving the first untouched.
    expect(await file(await person("Other Chapter Member", [], w.other))).toMatchObject({ ok: true });
    const afterOther = await q(
      "select copy_key, source_chapter_id from public.member_notifications where user_id=$1 and copy_key = any($2) order by source_chapter_id",
      [w.coordinator.id, KEYS],
    );
    expect(afterOther).toEqual([
      { copy_key: QUEUE, source_chapter_id: w.home },
      { copy_key: QUEUE_OTHER, source_chapter_id: w.other },
    ].sort((a, b) => a.source_chapter_id.localeCompare(b.source_chapter_id)));
  });

  // #16455 proof (2): when notify_member skips the insert (stress ledger),
  // no new row is added and no pre-existing row's source_chapter_id is changed.
  it("inserts no row and leaves existing rows untouched when notify_member skips a stress-ledger reader", async () => {
    const [{ id: existingId }] = await q(
      `insert into public.member_notifications(user_id, title, body, kind, copy_key, source_chapter_id, created_at, read_at)
       values ($1, 'Earlier notice', 'Body', 'cases', $2, $3, now() - interval '5 minutes', now() - interval '4 minutes') returning id`,
      [w.coordinator.id, QUEUE, w.other],
    );
    const stressRun = randomUUID();
    await c.query(
      `insert into private.member_stress_runs(id,dataset_version,target_ref,member_count,login_count,config_hash,state,protected_snapshot)
       values($1,'new-case-notices-proof','local-disposable',1,0,repeat('a',64),'ledgered','{}')`,
      [stressRun],
    );
    await c.query(
      `insert into private.member_stress_ledger(run_id,ordinal,user_id,email,login_capable)
       values($1,1,$2,'new-case-notices-proof@example.invalid',false)`,
      [stressRun, w.coordinator.id],
    );
    expect(await file(w.member)).toMatchObject({ ok: true });
    const rows = await q(
      "select id, copy_key, source_chapter_id, title from public.member_notifications where user_id=$1 and copy_key = any($2)",
      [w.coordinator.id, KEYS],
    );
    expect(rows).toEqual([{ id: existingId, copy_key: QUEUE, source_chapter_id: w.other, title: "Earlier notice" }]);
  });

  it("keeps the notice writers out of reach of a signed-in person", async () => {
    expect(await call(w.coordinator, "select private.notify_new_case(gen_random_uuid()) as r")).toMatchObject({ ok: false, code: "42501" });
  });
});
