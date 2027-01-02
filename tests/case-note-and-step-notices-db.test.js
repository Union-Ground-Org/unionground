// @vitest-environment node
//
// #15867 (BUG-UNIONGROUND-STEWARD-NOT-TOLD-OF-AN-ASSIGNED-CASE-20261224): the
// member of a case is told when staff add a note to it and when it moves to
// another step (*_case_notices_for_members_and_coordinators.sql).
//
// Offline half: the texts exist in English and Spanish, name nothing and match
// what the website recognizes. Live half (disposable loopback only, one
// rolled-back transaction per test): who is told for each writer, that a
// repeated request tells nobody again, that one save sends one notice whatever
// it changes (the assignment's included), and who is never told.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { loadMigrationSql } from "./helpers/migration.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const sql = loadMigrationSql("case_notices_for_members_and_coordinators");
const NOTE = "case.member.note";
const STEP = "case.member.step";
const CHANGES = "case.member.changes";
const KEYS = [NOTE, STEP, CHANGES];
const texts = [...sql.matchAll(/\('(case\.[a-z._]+)', '(en|es)', '([^']+)', '([^']+)'\)/g)]
  .map(([, key, lang, title, body]) => ({ key, lang, title, body }))
  .filter(({ key }) => KEYS.includes(key));

describe("case note and step notices (offline)", () => {
  it("has every text in English and Spanish, with nothing to fill in", () => {
    expect(texts.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(KEYS.flatMap((key) => [`${key} en`, `${key} es`]).sort());
    for (const { title, body } of texts) expect(`${title} ${body}`).not.toMatch(/[{}]/);
  });

  it("shows each stored text in the reader's own language on the website", () => {
    const stored = texts.map(storedNoticeWords);
    for (const { key, title, body } of stored) {
      for (const lang of ["en", "es"]) {
        const shown = stored.find((text) => text.key === key && text.lang === lang);
        expect(notificationPresentation({ id: key, kind: "cases", copy_key: key, title, body }, { lang })).toEqual({ title: shown.title, body: shown.body });
      }
    }
  });

  it("changes no table, trigger or index", () => {
    expect(sql).not.toMatch(/\b(?:alter table|create table|create (?:constraint )?trigger|create (?:unique )?index)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("case note and step notices on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-note-and-step-notices-proof" });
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
  async function openCase(owner, { steward = null, coordinator = null } = {}) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,
        steward_user_id,coordinator_user_id,steward_name,coordinator_name,created_at)
      values ($1,$2,$3,'Shift swap refused','other',$4,$5,'Step 1','Article 5','active',current_date+10,$6,$7,$8,$9,now()-interval '1 day')`,
    [id, owner.id, `CAN-${id.slice(0, 8)}`, w.org, w.home, steward?.id ?? null, coordinator?.id ?? null, steward?.name ?? null, coordinator?.name ?? null]);
    return id;
  }
  const recipientIds = () => Object.values(w.people).map((user) => user.id);
  // Everything anybody was told about a case, except the staff's own notices.
  const told = async () => {
    // Only this test's people: other files leave committed rows behind.
    const rows = await q("select user_id, copy_key, kind, title, body from public.member_notifications where copy_key = any($1) and user_id = any($2) order by created_at, id",
      [[...KEYS, "case.steward_changed", "case.steward_first", "case.member.opened"], recipientIds()]);
    for (const row of rows) {
      expect(row.kind).toBe("cases");
      expect(`${row.title} ${row.body}`).not.toMatch(/Fictional|Shift swap|CAN-|Article|Step \d|fictional words/);
    }
    const names = new Map(Object.entries(w.people).map(([name, user]) => [user.id, name]));
    return rows.map((row) => `${names.get(row.user_id)}: ${row.copy_key}`).sort();
  };
  // A test is one transaction, and the rows of one transaction are one save to
  // the database. This ends a save: what was told before it is older.
  const nextSave = () => c.query("update public.member_notifications set created_at = created_at - interval '1 minute' where user_id = any($1)", [recipientIds()]);
  const stewardNote = (caseId, by = w.steward) => call(by, "select public.steward_add_case_note($1,'Some fictional words',null) as r", [caseId]);
  const coordinatorNote = (caseId) => call(w.coordinator, "select public.coordinator_add_case_note($1,'Some fictional words') as r", [caseId]);
  const mentionNote = (caseId, mentions = []) => call(w.coordinator, "select public.casework_add_case_note($1,'Some fictional words',$2) as r", [caseId, mentions]);
  const advance = (caseId, from, to, key = randomUUID(), by = w.coordinator) =>
    call(by, "select to_jsonb(public.casework_advance_step($1,$2,$3,'Heard',$4)) as r", [caseId, from, to, key]);
  const bulk = (caseIds, step, status = null) =>
    call(w.coordinator, "select public.casework_bulk_update_cases($1,'active',$2,$3,$4) as r", [caseIds, status, step, randomUUID()]);
  async function macro(actions) {
    const id = randomUUID();
    // Applying one asks for the role in the whole organization.
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2) on conflict do nothing", [w.org, w.coordinator.id]);
    await c.query("insert into public.casework_macros(id,organization_id,chapter_id,name,actions,active,created_by) values ($1,$2,$3,$6,$4,true,$5)",
      [id, w.org, w.home, JSON.stringify(actions), w.coordinator.id, `Fictional macro ${id}`]);
    return id;
  }
  const applyMacro = (id, caseIds) => call(w.coordinator, "select public.casework_apply_macro($1,$2,$3) as r", [id, caseIds, randomUUID()]);
  const ok = async (answer) => { const said = await answer; expect(said, JSON.stringify(said)).toMatchObject({ ok: true }); return said.value; };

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
    w.caseId = await openCase(w.member, { steward: w.steward, coordinator: w.coordinator });
  });
  afterEach(async () => { await c.query("rollback"); });

  it("tells the member of a note by their Steward or a Grievance coordinator, and nobody else", async () => {
    await ok(stewardNote(w.caseId));
    expect(await told()).toEqual([`member: ${NOTE}`]);
    await nextSave();
    await ok(coordinatorNote(w.caseId));
    await nextSave();
    await ok(mentionNote(w.caseId, [w.steward.id]));
    expect(await told()).toEqual([`member: ${NOTE}`, `member: ${NOTE}`, `member: ${NOTE}`]);
    // The Steward's mention is the notice they always had.
    expect(await q("select copy_key from public.member_notifications where user_id=$1 and kind='cases'", [w.steward.id])).toEqual([{ copy_key: "case.note.mention" }]);
  });

  // #16004 (20261221067218): a page can send a note under a key of its own. Every
  // such form is found here by its key, so one that forgets the notice, or sends
  // it again for the same note, fails without being named in this file.
  it("tells the member once of a note saved under a key, and not again when the same note is sent twice", async () => {
    const forms = await q(`select p.oid::regprocedure::text as form, p.proname as name, p.proargnames as args from pg_catalog.pg_proc p
      where p.pronamespace='public'::regnamespace and p.proname in ('steward_add_case_note','coordinator_add_case_note','casework_add_case_note')
        and 'p_operation_id' = any(p.proargnames) order by 1`);
    expect(forms.map((form) => form.name)).toContain("steward_add_case_note");
    for (const [at, { form, name, args }] of forms.entries()) {
      const given = { p_operation_id: randomUUID(), p_case_id: w.caseId, p_body: `Some fictional words ${at}`, p_occurred_on: null, p_mention_ids: [] };
      const by = name === "steward_add_case_note" ? w.steward : w.coordinator;
      const named = args.map((arg, n) => `${arg} => $${n + 1}`).join(", ");
      const send = () => call(by, `select to_jsonb(public.${name}(${named})) as r`, args.map((arg) => given[arg]));
      const once = Array(at + 1).fill(`member: ${NOTE}`);
      await ok(send());
      expect(await told(), form).toEqual(once);
      await nextSave();
      await ok(send());
      expect(await told(), form).toEqual(once);
      expect((await q("select count(*)::int as n from public.member_case_updates where case_id=$1", [w.caseId]))[0].n, form).toBe(at + 1);
    }
  });

  it("tells nobody of the member's own note, of a refused one, or of a staff member's note on their own case", async () => {
    await ok(call(w.member, "select public.add_my_case_update($1,'Some fictional words',null) as r", [w.caseId]));
    expect(await stewardNote(w.caseId, w.steward2)).toMatchObject({ ok: false, code: "42501" });
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.member.id, session_id: w.member.session, aal: "aal2" })]);
    await c.query("select private.notify_case_member($1,'case.member.note')", [w.caseId]);
    expect(await told()).toEqual([]);
  });

  it("tells the member once when the case moves a step, and not again for the same request", async () => {
    const key = randomUUID();
    await ok(advance(w.caseId, "Step 1", "Step 2", key));
    await nextSave();
    await ok(advance(w.caseId, "Step 1", "Step 2", key));
    expect(await advance(w.caseId, "Step 1", "Step 3")).toMatchObject({ ok: false, code: "PT409" });
    expect(await told()).toEqual([`member: ${STEP}`]);
  });

  it("tells the member when a move is taken back", async () => {
    const moved = await ok(advance(w.caseId, "Step 1", "Step 2"));
    await nextSave();
    await ok(call(w.coordinator, "select to_jsonb(public.casework_take_back_step($1,$2,'Moved by mistake')) as r", [w.caseId, moved.id]));
    expect(await told()).toEqual([`member: ${STEP}`, `member: ${STEP}`]);
  });

  it("tells each member once for a batch, and only where the step really changes", async () => {
    const second = await openCase(w.member, { steward: w.steward });
    const other = await openCase(w.bystander, { steward: w.steward });
    await ok(bulk([w.caseId, second, other], "Step 1"));
    await ok(bulk([w.caseId, second, other], null, "active"));
    expect(await told()).toEqual([]);
    await ok(bulk([w.caseId, second, other], "Step 2"));
    expect(await told()).toEqual([`bystander: ${STEP}`, `member: ${CHANGES}`]);
  });

  it("sends one notice when one save assigns the case, moves it and writes a note, in any order", async () => {
    const assign = { kind: "assign", stewardId: w.steward2.id, coordinatorId: w.coordinator.id };
    const step = { kind: "advance_step", step: "Step 2", outcome: "Heard" };
    const note = { kind: "add_note", body: "Some fictional words" };
    for (const actions of [[assign, step, note], [step, note, assign], [note, assign]]) {
      const id = await openCase(w.member, { steward: w.steward });
      await ok(applyMacro(await macro(actions), [id]));
      expect(await told()).toEqual([`member: ${CHANGES}`]);
      await c.query("delete from public.member_notifications where user_id = any($1)", [recipientIds()]);
    }
    // One change alone keeps its own words.
    const id = await openCase(w.member, { steward: w.steward });
    await ok(applyMacro(await macro([assign]), [id]));
    expect(await told()).toEqual(["member: case.steward_changed"]);
  });

  // #15869: the notice of a first Steward has a key of its own.
  it("sends one notice when one save gives a case its first Steward and writes a note, in either order", async () => {
    const assign = { kind: "assign", stewardId: w.steward2.id, coordinatorId: w.coordinator.id };
    const note = { kind: "add_note", body: "Some fictional words" };
    for (const actions of [[assign, note], [note, assign]]) {
      const id = await openCase(w.member);
      await ok(applyMacro(await macro(actions), [id]));
      expect(await told()).toEqual([`member: ${CHANGES}`]);
      await c.query("delete from public.member_notifications where user_id = any($1)", [recipientIds()]);
    }
    await ok(applyMacro(await macro([assign]), [await openCase(w.member)]));
    expect(await told()).toEqual(["member: case.steward_first"]);
  });

  it("sends one email for one save, and none when the person turned Cases off", async () => {
    await c.query("update private.notification_controls set outbound_enabled=true where id");
    const both = await macro([{ kind: "advance_step", step: "Step 2", outcome: "Heard" }, { kind: "add_note", body: "Some fictional words" }]);
    const sent = async () => (await q("select user_id, channel from public.member_notification_deliveries where user_id = any($1)", [[w.member.id, w.bystander.id]]));
    await ok(applyMacro(both, [w.caseId]));
    expect(await sent()).toEqual([{ user_id: w.member.id, channel: "email" }]);
    await c.query("update public.member_profiles set notification_prefs='{\"cases\":false}' where id=$1", [w.bystander.id]);
    await ok(stewardNote(await openCase(w.bystander, { steward: w.steward })));
    expect(await sent()).toHaveLength(1);
    expect(await told()).toEqual([`bystander: ${NOTE}`, `member: ${CHANGES}`]);
  });

  it("writes in the member's language", async () => {
    await c.query("update public.member_profiles set language='es' where id=$1", [w.member.id]);
    await ok(stewardNote(w.caseId));
    expect(await q("select title, body from public.member_notifications where copy_key=$1 and user_id=$2", [NOTE, w.member.id]))
      .toEqual([{ title: "Hay una nota nueva en tu asunto", body: "Abre Mis asuntos para leerla." }]);
  });

  // #15854: a member of two chapters has one open; the case belongs to the other.
  it("tells a member of two chapters, whichever they have open", async () => {
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [w.member.id, w.other]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [w.member.id, w.other]);
    await ok(coordinatorNote(w.caseId));
    await nextSave();
    await ok(advance(w.caseId, "Step 1", "Step 2"));
    expect(await told()).toEqual([`member: ${NOTE}`, `member: ${STEP}`]);
  });

  it("tells a member who has left the union, who still opens their own case, and nobody about a case that was undone", async () => {
    await c.query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [w.member.id]);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.coordinator.id, session_id: w.coordinator.session, aal: "aal2" })]);
    await c.query("select private.notify_case_member($1,'case.member.note')", [w.caseId]);
    expect(await told()).toEqual([`member: ${NOTE}`]);
    const undone = await openCase(w.bystander, { steward: w.steward });
    await c.query("update public.member_cases set learning_undone_at=now() where id=$1", [undone]);
    await c.query("select private.notify_case_member($1,'case.member.note')", [undone]);
    expect(await told()).toEqual([`member: ${NOTE}`]);
  });

  // #16455: a free-text next step that differs only by surrounding spaces
  // is refused as not a move and sends no notice.
  it("refuses and sends no notice when casework_advance_step differs only by surrounding spaces", async () => {
    expect(await advance(w.caseId, "Step 1", "Step 1 ")).toMatchObject({ ok: false, code: "22023" });
    expect(await told()).toEqual([]);
  });

  it("keeps both notice functions out of reach of a signed-in person", async () => {
    expect(await call(w.coordinator, "select private.notify_case_member($1,'case.member.note')", [w.caseId])).toMatchObject({ ok: false, code: "42501" });
    expect(await call(w.coordinator, "select private.merge_case_member_notices($1)", [w.member.id])).toMatchObject({ ok: false, code: "42501" });
  });
});
