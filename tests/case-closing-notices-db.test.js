// @vitest-environment node
//
// #16618 (BUG-UNIONGROUND-GRIEVANCE-CLOSES-WITH-NOBODY-TOLD-20261228): every way
// staff close or reopen a case tells its member and its Steward, once each, and
// answers who was told (*_closing_a_case_tells_both_and_a_missing_deadline_is_listed.sql).
//
// Offline half: the texts exist in English and Spanish and name nothing. Live half
// (disposable loopback only): each closing path for the member, the Steward and a
// case with no Steward; a repeated press; an older page; two people at once on two
// connections; who may not be told; the notice that opens its case; the undo.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { helperFirst, parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";
import { findMigrationName, loadMigrationSql, migrationFiles } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const FRAGMENT = "closing_a_case_tells_both_and_a_missing_deadline_is_listed";
const sql = loadMigrationSql(FRAGMENT);
const undoSql = readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8");
const inTransaction = (text) => text.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const texts = [...sql.matchAll(/\('(case\.[a-z._]+)', '(en|es)', '([^']+)', '([^']+)'\)/g)].map(([, key, lang, title, body]) => ({ key, lang, title, body }));
const REPLACED = ["public.coordinator_update_case(uuid,text,text,date,text,text)", "public.coordinator_move_case_deadline_earlier(uuid,date,date,text,text,text)",
  "public.coordinator_record_case_outcome(uuid,text,text)", "public.casework_bulk_update_cases(uuid[],text,text,text,uuid)", "public.casework_apply_macro(uuid,uuid[],uuid)", "private.learning_undo_case(text,jsonb)",
  "public.get_case_queue_next_actions(text,integer)"]; // the last one is the part for #16621, in the same file

describe("closing notices (offline)", () => {
  it("has every text in English and Spanish, with nothing to fill in and no word about a case", () => {
    const keys = [...new Set(texts.map(({ key }) => key))];
    expect(keys).toHaveLength(9);
    expect(texts.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(keys.flatMap((key) => [`${key} en`, `${key} es`]).sort());
    for (const { title, body } of texts) expect(`${title} ${body}`).not.toMatch(/[{}]|\d/);
  });

  it("shows each stored text in the reader's own language on the website", () => {
    const stored = texts.map(storedNoticeWords);
    for (const { key, title, body } of stored) for (const lang of ["en", "es"]) {
      const shown = stored.find((text) => text.key === key && text.lang === lang);
      expect(notificationPresentation({ id: key, kind: "cases", copy_key: key, title, body }, { lang })).toEqual({ title: shown.title, body: shown.body });
    }
  });

  // The rule the installed functions are held to (account-lifecycle-manifest-db):
  // nothing, not even a declared value, comes before the case lock.
  it("takes the case lock before anything else in every function that takes it", () => {
    const locking = [...parseFunctions(sql), ...parseFunctions(undoSql)].filter(({ source }) => source.includes("private.lock_case_graph("));
    expect(locking).toHaveLength(22);
    expect(locking.filter(({ source }) => !helperFirst(source)).map(({ name }) => name)).toEqual([]);
  });

  it("changes no table, trigger, index or policy", () => {
    expect(sql).not.toMatch(/\b(?:alter table|create table|create (?:constraint )?trigger|create (?:unique )?index|(?:create|alter) policy)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const connect = async (name) => {
  const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
  await db.connect();
  return db;
};
const claims = (user) => JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" });

async function person(c, w, name, roles = [], { chapter = w.home, wholeUnion = true } = {}) {
  const user = { id: randomUUID(), session: randomUUID(), name: `Fictional ${name}` };
  await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
  await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
  await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
  await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapter, user.name]);
  for (const role of roles) {
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    if (role === "steward") await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, w.home, w.unit]);
    // Macros ask for the role in the whole organization.
    if (role === "coordinator" && wholeUnion) await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [w.org, user.id]);
  }
  await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
  await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
  return user;
}
// Older than this transaction, so that a save gives the row a new version.
async function openCase(c, w, owner, { steward = null, stewardName = steward?.name ?? null, status = "active", deadline = 10 } = {}) {
  const id = randomUUID();
  await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,
      steward_user_id,coordinator_user_id,steward_name,coordinator_name,created_at,updated_at)
    values ($1,$2,$3,'Shift swap refused','other',$4,$5,'Step 1','Article 5',$6,current_date+$7::int,$8,$9,$10,$11,now()-interval '2 days',now()-interval '1 day')`,
  [id, owner.id, `CAN-${id.slice(0, 8)}`, w.org, w.home, status, deadline, steward?.id ?? null, w.coordinator.id, stewardName, w.coordinator.name]);
  return id;
}
async function world(c) {
  const suffix = randomUUID().slice(0, 8);
  const w = { org: randomUUID(), home: `closing-${suffix}` };
  await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional union ' || $2)", [w.org, w.home]);
  await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98713)", [w.home, w.org]);
  w.unit = (await c.query("select id from private.chapter_units where chapter_id=$1 and is_default", [w.home])).rows[0].id;
  w.people = {
    coordinator: await person(c, w, "Coordinator", ["coordinator"]), coordinator2: await person(c, w, "Second Coordinator", ["coordinator"]),
    steward: await person(c, w, "Steward", ["steward"]), steward2: await person(c, w, "Second Steward", ["steward"]),
    member: await person(c, w, "Member"), member2: await person(c, w, "Second Member"),
  };
  Object.assign(w, w.people);
  return w;
}

live("closing and reopening a case on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => { c = await connect("case-closing-notices-proof"); });
  afterAll(async () => { await c?.end(); });
  beforeEach(async () => { await c.query("begin"); w = await world(c); w.caseId = await openCase(c, w, w.member, { steward: w.steward }); });
  afterEach(async () => { await c.query("rollback"); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(user, text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [claims(user)]);
      await c.query("set local role authenticated");
      const [row] = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, value: row && Object.values(row)[0] };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const ok = async (answer) => { const said = await answer; expect(said, JSON.stringify(said)).toMatchObject({ ok: true }); return said.value; };
  const ids = () => Object.values(w.people).map((user) => user.id);
  const told = async () => {
    const rows = await q("select user_id, copy_key, kind, title, body from public.member_notifications where user_id = any($1) and copy_key like 'case.%'", [ids()]);
    for (const row of rows) {
      expect(row.kind).toBe("cases");
      expect(`${row.title} ${row.body}`).not.toMatch(/Fictional|Shift swap|CAN-|Article|Step \d|fictional words/);
    }
    const names = new Map(Object.entries(w.people).map(([name, user]) => [user.id, name]));
    return rows.map((row) => `${names.get(row.user_id)}: ${row.copy_key}`).sort();
  };
  // One test is one transaction and one save has one time: what was told before is older.
  const nextSave = async () => {
    await c.query("update public.member_notifications set created_at = created_at - interval '1 minute' where user_id = any($1)", [ids()]);
  };
  const version = async (id = w.caseId) => (await q("select updated_at::text as v from public.member_cases where id=$1", [id]))[0].v;
  const statusOf = async (id = w.caseId) => (await q("select status from public.member_cases where id=$1", [id]))[0].status;
  const bulk = (list, from, to, by = w.coordinator) => call(by, "select public.casework_bulk_update_cases($1,$2,$3,null,$4) as r", [list, from, to, randomUUID()]);
  const bulkTold = (list, from, to, versions = {}, by = w.coordinator) => call(by, "select public.casework_bulk_update_cases($1,$2,$3,null,$4,$5) as r", [list, from, to, randomUUID(), JSON.stringify(versions)]);
  const update = (status, by = w.coordinator, id = w.caseId) => call(by, "select public.coordinator_update_case(p_case_id=>$1,p_status=>$2,p_reason=>'Some fictional words') as r", [id, status]);
  const outcome = (kind = "settled", summary = "Some fictional words", id = w.caseId) => call(w.coordinator, "select public.coordinator_record_case_outcome($1,$2,$3) as r", [id, kind, summary]);
  async function macro(actions) {
    const id = randomUUID();
    await c.query("insert into public.casework_macros(id,organization_id,chapter_id,name,actions,active,created_by) values ($1,$2,$3,$6,$4,true,$5)", [id, w.org, w.home, JSON.stringify(actions), w.coordinator.id, `Fictional macro ${id}`]);
    return id;
  }
  const apply = (id, list, key = randomUUID()) => call(w.coordinator, "select public.casework_apply_macro($1,$2,$3) as r", [id, list, key]);
  const CLOSE = { kind: "set_status", status: "resolved" };
  const REOPEN = { kind: "set_status", status: "active" };
  const BOTH = ["member: case.member.closed", "steward: case.steward.closed"];
  const answer = (change, member = "told", steward = "told", caseId = w.caseId) => ({ caseId, change, member, steward });

  it("tells the member and the Steward once when one case is closed from the list, and once when it is reopened", async () => {
    expect(await ok(bulk([w.caseId], "active", "resolved"))).toBe(1);
    expect(await told()).toEqual(BOTH);
    await nextSave();
    expect(await bulk([w.caseId], "active", "resolved")).toMatchObject({ ok: false, code: "PT409" });
    expect(await told()).toEqual(BOTH);
    expect(await ok(bulkTold([w.caseId], "resolved", "active"))).toEqual({ count: 1, told: [answer("reopened")] });
    expect(await told()).toEqual([...BOTH, "member: case.member.reopened", "steward: case.steward.reopened"].sort());
  });

  it("tells both when the status is saved on the case, also beside an earlier deadline, and not for another change", async () => {
    expect((await ok(update("resolved"))).told).toEqual([answer("closed")]);
    expect(await told()).toEqual(BOTH);
    await nextSave();
    expect((await ok(update("resolved"))).told).toEqual([]);
    expect((await ok(call(w.coordinator, "select public.coordinator_update_case(p_case_id=>$1,p_articles=>'Article 6',p_reason=>'Some fictional words') as r", [w.caseId]))).told).toEqual([]);
    expect(await told()).toEqual(BOTH);
    const other = await openCase(c, w, w.member2, { steward: w.steward2 });
    expect((await ok(call(w.coordinator, "select public.coordinator_move_case_deadline_earlier($1,current_date+10,current_date+5,'Some fictional words','resolved') as r", [other]))).told)
      .toEqual([answer("closed", "told", "told", other)]);
    expect(await told()).toEqual([...BOTH, "member2: case.member.closed", "steward2: case.steward.closed"].sort());
  });

  it("tells both when an outcome closes the case, nobody for the same outcome again, and only the member of a later one", async () => {
    expect((await ok(outcome())).told).toEqual([answer("resolved")]);
    const first = ["member: case.resolved", "steward: case.steward.closed"];
    expect(await told()).toEqual(first);
    await nextSave();
    expect((await ok(outcome())).told).toEqual([]);
    expect(await told()).toEqual(first);
    expect((await ok(outcome("denied"))).told).toEqual([answer("outcome", "told", null)]);
    expect(await told()).toEqual(["member: case.member.outcome", ...first].sort());
  });

  it("does not send a second closing notice when the outcome follows the status", async () => {
    await ok(update("resolved"));
    await nextSave();
    await ok(outcome());
    expect(await told()).toEqual(["member: case.member.closed", "member: case.member.outcome", "steward: case.steward.closed"]);
  });

  it("tells each person once for several cases, and about each case what happened", async () => {
    const second = await openCase(c, w, w.member, { steward: w.steward });
    const third = await openCase(c, w, w.member2, { steward: w.steward });
    const alone = await openCase(c, w, w.member2);
    const typed = await openCase(c, w, w.member2, { stewardName: "A name without an account" });
    const said = await ok(bulkTold([w.caseId, second, third, alone, typed], "active", "resolved"));
    expect(said.count).toBe(5);
    expect(new Map(said.told.map((row) => [row.caseId, row]))).toEqual(new Map([
      [w.caseId, answer("closed")], [second, answer("closed", "told", "told", second)], [third, answer("closed", "told", "told", third)],
      [alone, answer("closed", "told", "none", alone)], [typed, answer("closed", "told", "not_told", typed)],
    ]));
    expect(await told()).toEqual(["member2: case.member.closed.several", "member: case.member.closed.several", "steward: case.steward.closed.several"]);
  });

  it("tells both once when a macro closes cases, whatever else it does, and nobody again for the same press", async () => {
    const everything = await macro([{ kind: "assign", stewardId: w.steward2.id, coordinatorId: w.coordinator.id }, { kind: "advance_step", step: "Step 2", outcome: "Heard" },
      { kind: "add_note", body: "Some fictional words" }, CLOSE]);
    const key = randomUUID();
    const said = await ok(apply(everything, [w.caseId], key));
    // The Steward at the end of the press is the assigned one.
    expect(said).toMatchObject({ caseCount: 1, actionsApplied: 4, told: [answer("closed")] });
    expect(await told()).toEqual(["member: case.member.closed", "steward2: case.steward.assigned", "steward2: case.steward.closed", "steward: case.steward.ended"]);
    await nextSave();
    expect(await ok(apply(everything, [w.caseId], key))).toMatchObject({ actionsApplied: 0, actionsSkipped: 4, told: [] });
    expect(await told()).toHaveLength(4);
  });

  it("tells nobody of a macro that closes a case and opens it again, and keeps the word about another case", async () => {
    expect((await ok(apply(await macro([CLOSE, REOPEN]), [w.caseId]))).told).toEqual([]);
    expect(await told()).toEqual([]);
    const closed = await openCase(c, w, w.member, { steward: w.steward, status: "resolved" });
    const said = await ok(apply(await macro([{ kind: "add_note", body: "Some fictional words" }, CLOSE]), [w.caseId, closed]));
    expect(said.told).toEqual([answer("closed")]);
    expect(await told()).toEqual(["member: case.member.changes", ...BOTH].sort());
  });

  it("never tells whoever closes the case, and says who could not be told", async () => {
    expect(await ok(bulkTold([w.caseId], "active", "resolved", {}, w.steward))).toEqual({ count: 1, told: [answer("closed", "told", "self")] });
    expect(await told()).toEqual(["member: case.member.closed"]);
    // This Steward no longer works for the chapter and may not open the case.
    const left = await openCase(c, w, w.member2, { steward: w.steward2 });
    for (const table of ["private.chapter_role_scopes", "public.member_role_chapters", "public.member_roles"]) await c.query(`delete from ${table} where user_id=$1`, [w.steward2.id]);
    expect((await ok(update("resolved", w.coordinator, left))).told).toEqual([answer("closed", "told", "not_told", left)]);
    expect(await told()).toEqual(["member2: case.member.closed", "member: case.member.closed"]);
  });

  it("writes in each person's language and respects their choice not to get mail about cases", async () => {
    await c.query("update private.notification_controls set outbound_enabled=true where id");
    await c.query("update public.member_profiles set language='es', notification_prefs='{\"cases\":false}' where id=$1", [w.member.id]);
    await ok(update("resolved"));
    expect(await q("select title, body from public.member_notifications where user_id=$1 and kind='cases'", [w.member.id])).toEqual([{ title: "Tu asunto se cerró", body: "Abre Mis asuntos para verlo. Si tiene plazos, siguen corriendo." }]);
    expect((await q("select distinct d.user_id from public.member_notification_deliveries d join public.member_notifications n on n.id = d.notification_id where d.user_id = any($1) and n.kind = 'cases'", [ids()])).map((row) => row.user_id)).toEqual([w.steward.id]);
  });

  it("refuses a save from an older version of the case, writes nothing and tells nobody", async () => {
    const seen = await version();
    const byVersion = (status, at) => call(w.coordinator, "select public.coordinator_update_case($1,$3::timestamptz,$2,null,'-infinity','Some fictional words',null) as r", [w.caseId, status, at]);
    const outcomeAt = (at) => call(w.coordinator, "select public.coordinator_record_case_outcome($1,$2::timestamptz,'settled','Some fictional words') as r", [w.caseId, at]);
    const earlier = (at) => call(w.coordinator, "select public.coordinator_move_case_deadline_earlier($1,$2::timestamptz,current_date+10,current_date+5,'Some fictional words','resolved',null) as r", [w.caseId, at]);
    // A colleague saves between the look and the press.
    await ok(call(w.coordinator2, "select public.coordinator_update_case(p_case_id=>$1,p_articles=>'Article 7',p_reason=>'Some fictional words') as r", [w.caseId]));
    const events = async () => (await q("select (select count(*) from public.coordinator_case_audit where case_id=$1)::int + (select count(*) from public.casework_audit_events where case_id=$1)::int as n", [w.caseId]))[0].n;
    const before = await events();
    for (const stale of [await byVersion("resolved", seen), await outcomeAt(seen), await earlier(seen), await bulkTold([w.caseId], "active", "resolved", { [w.caseId]: seen })]) {
      expect(stale).toEqual({ ok: false, code: "PT409", message: "case changed" });
    }
    expect([await statusOf(), await events(), await told()]).toEqual(["active", before, []]);
    expect(await q("select 1 from public.member_case_outcomes where case_id=$1", [w.caseId])).toEqual([]);
    const now = await version();
    expect(await byVersion("resolved", now)).toMatchObject({ ok: true });
    expect(await told()).toEqual(BOTH);
    // Whoever may not reach the case is refused as by the save itself.
    for (const by of [w.member2, w.steward2]) {
      const [keyed, plain] = [await call(by, "select public.coordinator_record_case_outcome($1,$2::timestamptz,'settled','x') as r", [w.caseId, seen]), await call(by, "select public.coordinator_record_case_outcome($1,'settled','x') as r", [w.caseId])];
      expect(keyed).toEqual(plain);
      expect(keyed.ok).toBe(false);
    }
  });

  // private.coordinator_case_for_update lets a coordinator save without a post in the
  // case's own chapter in three situations. Each of them is compared as well.
  describe("for a coordinator without a post in the case's chapter", () => {
    let outside;
    beforeEach(async () => {
      w.away = `${w.home}-away`;
      await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98715)", [w.away, w.org]);
      outside = w.people.outside = await person(c, w, "Outside Coordinator", ["coordinator"], { chapter: w.away, wholeUnion: false });
    });
    const memberOpens = () => c.query("update public.member_profiles set chapter_id=$2 where id=$1", [w.member.id, w.away]);
    const memberJoins = () => c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [w.member.id, w.away]);
    const asked = async (by, fn) => {
      await c.query("select set_config('request.jwt.claims', $1, true)", [claims(by)]);
      return (await q(`select private.${fn} as r from public.member_cases c where c.id=$1`, [w.caseId]))[0].r;
    };
    const saves = {
      status: (at) => ["select public.coordinator_update_case($1,$2::timestamptz,'resolved',null,'-infinity','Some fictional words',null) as r", [w.caseId, at]],
      earlier: (at) => ["select public.coordinator_move_case_deadline_earlier($1,$2::timestamptz,current_date+10,current_date+5,'Some fictional words',null,null) as r", [w.caseId, at]],
      outcome: (at) => ["select public.coordinator_record_case_outcome($1,$2::timestamptz,'settled','Some fictional words') as r", [w.caseId, at]],
    };
    // #15869: the form that is told which date the person saw, without a version.
    const sawDate = (by, id, saw, to) => call(by, "select public.coordinator_update_case($1,null,current_date+$2::int,null,null,current_date+$3::int,'Some fictional words',null) as r", [id, saw, to]);
    async function compared() {
      // Not the shared staff rule, only the one of the save itself.
      expect([await asked(outside, "casework_staff_can_access(c.id)"), await asked(outside, "coordinator_covers_case(c)")]).toEqual([false, true]);
      const seen = (await q("select (updated_at - interval '1 second')::text as v from public.member_cases where id=$1", [w.caseId]))[0].v;
      for (const [name, save] of Object.entries(saves)) expect([name, await call(outside, ...save(seen))]).toEqual([name, { ok: false, code: "PT409", message: "case changed" }]);
      expect(await sawDate(outside, w.caseId, 3, 20)).toEqual({ ok: false, code: "PT409", message: "case deadline changed" });
      expect([await statusOf(), await told()]).toEqual(["active", []]);
      expect(await q("select 1 from public.member_case_outcomes where case_id=$1", [w.caseId])).toEqual([]);
      for (const name of ["earlier", "status"]) expect([name, await call(outside, ...saves[name](await version()))]).toMatchObject([name, { ok: true }]);
      expect(await statusOf()).toBe("resolved");
      expect(await sawDate(outside, w.caseId, 5, 30)).toMatchObject({ ok: true });
    }

    it("compares a case that has no union and no chapter", async () => {
      // Such a row is older than the rule that every case names its chapter
      // (member_cases_chapter_present), so the proof has to lift that rule.
      await c.query("alter table public.member_cases drop constraint member_cases_chapter_present");
      await c.query("set local session_replication_role=replica");
      await c.query("update public.member_cases set organization_id=null, chapter_id=null, steward_user_id=null, coordinator_user_id=null where id=$1", [w.caseId]);
      await c.query("set local session_replication_role=origin");
      await memberJoins();
      await memberOpens();
      await compared();
    });

    it("compares the case of a member who left the union", async () => {
      await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [w.member.id]);
      await c.query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [w.member.id]);
      await memberOpens();
      await compared();
    });

    it("compares a shared case after the post in its chapter has ended", async () => {
      await memberJoins();
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [outside.id, w.home]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'advisor',$2)", [outside.id, w.home]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'advisor',$2)", [outside.id, w.home]);
      await c.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) values ($1,$2,$3,$4,'Fictional reason',$5)", [w.caseId, outside.id, w.org, w.home, w.coordinator.id]);
      expect(await asked(outside, "casework_staff_can_access(c.id)")).toBe(true);
      for (const table of ["public.member_role_chapters", "public.member_roles"]) await c.query(`delete from ${table} where user_id=$1 and role='advisor'`, [outside.id]);
      await compared();
    });

    it("gives whoever may not save the refusal of the save, and no hint that the case exists", async () => {
      const seen = await version();
      const old = (await q("select (updated_at - interval '1 second')::text as v from public.member_cases where id=$1", [w.caseId]))[0].v;
      const refused = await call(outside, "select public.coordinator_record_case_outcome($1,'settled','Some fictional words') as r", [w.caseId]);
      expect(refused.ok).toBe(false);
      expect(refused.code).not.toBe("PT409");
      const nowhere = randomUUID();
      for (const [id, at] of [[w.caseId, seen], [w.caseId, old], [nowhere, old]]) {
        expect(await call(outside, "select public.coordinator_record_case_outcome($1,$2::timestamptz,'settled','Some fictional words') as r", [id, at])).toEqual(refused);
      }
      const plain = await call(outside, "select public.coordinator_update_case(p_case_id=>$1,p_deadline=>current_date+20,p_reason=>'Some fictional words') as r", [w.caseId]);
      expect(plain.ok).toBe(false);
      for (const id of [w.caseId, nowhere]) expect(await sawDate(outside, id, 3, 20)).toEqual(plain);
    });
  });

  it("refuses a closing macro when anything its question showed has changed", async () => {
    const id = await macro([CLOSE]);
    const state = () => ok(call(w.coordinator, "select public.casework_get_macro_state($1,$2) as r", [id, [w.caseId]]));
    const applyAt = (seen) => call(w.coordinator, "select public.casework_apply_macro($1,$2,$3,$4) as r", [id, [w.caseId], randomUUID(), seen]);
    const changes = [
      "insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,created_by) values ($1,$2,$3,'filing','Fictional date',now()+interval '3 days',$4)",
      "update public.member_cases set deadline = current_date + 3 where id=$1 and organization_id=$2 and chapter_id=$3 and $4::uuid is not null",
      "update public.casework_macros set name = 'Fictional other name' where organization_id=$2 and chapter_id=$3 and created_by=$4 and $1::uuid is not null",
    ];
    for (const change of changes) {
      const seen = await state();
      await c.query(change, [w.caseId, w.org, w.home, w.coordinator.id]);
      expect(await applyAt(seen)).toEqual({ ok: false, code: "PT409", message: "macro cases changed" });
      expect([await statusOf(), await told()]).toEqual(["active", []]);
    }
    expect((await ok(applyAt(await state()))).told).toEqual([answer("closed")]);
    expect(await call(w.steward, "select public.casework_get_macro_state($1,$2) as r", [id, [w.caseId]])).toMatchObject({ ok: false, code: "P0002" });
    expect(await call(w.coordinator, "select public.casework_get_macro_state($1,$2) as r", [id, [randomUUID()]])).toMatchObject({ ok: false, code: "P0002" });
  });

  it("finds the case behind a notice for its reader, while they may open it", async () => {
    await ok(outcome());
    const notice = async (user, key) => (await q("select id from public.member_notifications where user_id=$1 and copy_key=$2", [user.id, key]))[0].id;
    const open = (user, id) => ok(call(user, "select public.open_case_notice($1) as r", [id]));
    const [mine, his] = [await notice(w.member, "case.resolved"), await notice(w.steward, "case.steward.closed")];
    expect(await open(w.member, mine)).toEqual({ caseId: w.caseId, part: "member" });
    expect(await open(w.steward, his)).toEqual({ caseId: w.caseId, part: "steward" });
    expect(await open(w.member2, mine)).toBeNull();
    await c.query("update public.member_cases set steward_user_id=$2 where id=$1", [w.caseId, w.steward2.id]);
    expect(await open(w.steward, his)).toBeNull();
    // A notice about several cases opens the list.
    const two = [await openCase(c, w, w.member2), await openCase(c, w, w.member2)];
    await ok(bulk(two, "active", "resolved"));
    expect(await open(w.member2, await notice(w.member2, "case.member.closed.several"))).toBeNull();
  });

  it("tells whoever was told when a practice closing is undone, once, and nobody when nothing changes in the end", async () => {
    await releaseLearningPeriodHold(c);
    const admin = await person(c, w, "Admin");
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [w.org, admin.id]);
    await ok(call(admin, "select public.start_organization_learning_period() as r"));
    const newest = async (kind) => (await q("select id, version from private.learning_action_journal where action_kind=$1 and organization_id=$2 and state='active' order by created_at desc, id desc limit 1", [kind, w.org]))[0];
    const undo = async (entry) => ok(call(w.coordinator, "select public.undo_my_learning_action($1,$2) as r", [entry.id, entry.version]));
    await ok(update("resolved"));
    await undo(await newest("case_edit"));
    expect(await statusOf()).toBe("active");
    const undone = ["member: case.reopened", "steward: case.steward.reopened"];
    expect(await told()).toEqual([...BOTH, ...undone].sort());
    await c.query("delete from public.member_notifications where user_id = any($1)", [ids()]);
    // An outcome and its status go together: one word for the member, one for the Steward.
    await ok(outcome());
    await undo(await newest("case_outcome"));
    expect(await told()).toEqual(["member: case.resolved", "steward: case.steward.closed", ...undone].sort());
    await c.query("delete from public.member_notifications where user_id = any($1)", [ids()]);
    // Several cases closed with one press.
    const second = await openCase(c, w, w.member2, { steward: w.steward });
    await ok(bulk([w.caseId, second], "active", "resolved"));
    await undo(await newest("case_bulk_update"));
    expect((await told()).filter((line) => line.startsWith("steward"))).toEqual(["steward: case.steward.closed.several", "steward: case.steward.reopened.several"]);
    await c.query("delete from public.member_notifications where user_id = any($1)", [ids()]);
    // One undo over the cases of several people: "several" only for somebody with several of them.
    const [one, two, three] = [await openCase(c, w, w.member, { steward: w.steward, status: "resolved" }), await openCase(c, w, w.member2, { steward: w.steward, status: "resolved" }),
      await openCase(c, w, w.member2, { steward: w.steward2, status: "resolved" })];
    await ok(bulk([one, two, three], "resolved", "active"));
    const reopened = await told();
    await undo(await newest("case_bulk_update"));
    const added = (await told()).filter((line) => !reopened.includes(line));
    expect(added).toEqual(["member2: case.member.closed.several", "member: case.member.closed", "steward2: case.steward.closed", "steward: case.steward.closed.several"]);
    await c.query("delete from public.member_notifications where user_id = any($1)", [ids()]);
    // Closed, reopened: undoing both leaves the case as it was.
    await ok(update("resolved"));
    const first = await newest("case_edit");
    await ok(update("active"));
    await c.query("delete from public.member_notifications where user_id = any($1)", [ids()]);
    await undo(first);
    expect([await statusOf(), await told()]).toEqual(["active", []]);
  });

  it("keeps the helpers from every client, and answers the new forms to signed-in people only", async () => {
    const rights = await q(`select p.oid::regprocedure::text as fn, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as signed_in
      from pg_proc p where p.oid = any($1::regprocedure[]) order by 1`, [[...sql.matchAll(/^comment on function ([^ ]+) is/gmu)].map(([, name]) => name)]);
    expect(rights).toHaveLength(15); // three of them for #16621
    for (const { fn, anon, signed_in: signedIn } of rights) expect([fn, anon, signedIn]).toEqual([fn, false, !fn.startsWith("private.")]);
  });

  // Once a later file has replaced one of these functions, the undo refuses and names it. A
  // file that only calls one does not stand in its way. Never skipped: the required database
  // run takes a skipped test for a failure.
  async function replacedLater() {
    await c.query("savepoint standing");
    const refused = await c.query(inTransaction(undoSql)).then(() => null, (error) => error);
    await c.query("rollback to savepoint standing");
    if (!refused) return false;
    const pinned = [...undoSql.matchAll(/\('((?:public|private)\.[^']+\))', '[0-9a-f]{32}'\)/g)].map(([, name]) => name);
    // Only a text that a later file installs may stand in the way: a file that merely calls the
    // function, or a wrong pin, must fail here.
    expect(refused.code, refused.message).toBe("55000");
    const name = pinned.find((one) => refused.message === `unreviewed predecessor: ${one}`);
    expect(name, refused.message).toBeDefined();
    const { rows: [now] } = await c.query("select prosrc from pg_proc where oid = to_regprocedure($1)", [name]);
    expect(Boolean(now) && migrationFiles().some((file) => file.name > findMigrationName(FRAGMENT) && file.sql.includes(now.prosrc)), `${name} is not what a later file installs`).toBe(true);
    return true;
  }

  it("goes back to the earlier text and on again without a trace, and refuses a changed function both ways", async () => {
    if (await replacedLater()) return;
    const installed = await schemaDigest(c);
    const drift = async (name, file) => {
      await c.query("savepoint drift");
      const [{ def }] = await q("select pg_get_functiondef($1::regprocedure) as def", [name]);
      await c.query(def.replace("AS $function$", "AS $function$\n-- drift"));
      await expect(c.query(inTransaction(file)), name).rejects.toMatchObject({ code: "55000", message: expect.stringContaining(name) });
      await c.query("rollback to savepoint drift");
    };
    for (const name of REPLACED) await drift(name, undoSql);
    await c.query(inTransaction(undoSql));
    expect(await q("select 1 from private.notification_copy where key like 'case.steward.closed%'")).toEqual([]);
    for (const name of REPLACED) await drift(name, sql);
    await c.query(inTransaction(sql));
    expect(await schemaDigest(c)).toEqual(installed);
  }, 120_000);
});

live("two people close the same case at once", () => {
  it("lets one save through and tells everybody once", async () => {
    const [one, two] = [await connect("case-closing-first"), await connect("case-closing-second")];
    try {
      await one.query("begin");
      const w = await world(one);
      const id = await openCase(one, w, w.member, { steward: w.steward });
      await one.query("commit"); // other proofs leave committed fictional rows behind as well
      const seen = (await one.query("select updated_at::text as v from public.member_cases where id=$1", [id])).rows[0].v;
      const start = async (db, user) => { await db.query("begin"); await db.query("set local lock_timeout='20s'"); await db.query("select set_config('request.jwt.claims',$1,true)", [claims(user)]); await db.query("set local role authenticated"); };
      const close = (db) => db.query("select public.coordinator_update_case($1,$2::timestamptz,'resolved',null,'-infinity','Some fictional words',null) as r", [id, seen]);
      await start(one, w.coordinator);
      await start(two, w.coordinator2);
      await close(one);
      const late = close(two).then(() => "saved", (error) => `${error.code} ${error.message}`);
      const waits = await Promise.race([late, new Promise((done) => { setTimeout(() => done("waits"), 400); })]);
      expect(waits).toBe("waits");
      await one.query("commit");
      expect(await late).toBe("PT409 case changed");
      await two.query("rollback");
      const rows = (await one.query("select user_id, copy_key from public.member_notifications where user_id = any($1) and kind = 'cases'", [Object.values(w.people).map((user) => user.id)])).rows;
      expect(rows.map((row) => row.copy_key).sort()).toEqual(["case.member.closed", "case.steward.closed"]);
    } finally {
      for (const db of [one, two]) { await db.query("rollback").catch(() => {}); await db.end(); }
    }
  }, 60_000);
});
