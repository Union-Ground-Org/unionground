// @vitest-environment node
//
// #13905: the database boundary App feedback is sent through once it is
// released. The switch stays off. These cases prove what the migration installs,
// that chapter reports are untouched until the old topic is retired, that ON
// needs an approved pack and a retired topic together, that every write to the
// release row ends earlier admissions and tickets, and that the rollback
// restores the predecessor. The five operations themselves are proved in
// tests/app-feedback-sender-live-db.test.js and
// tests/app-feedback-operator-db.test.js. Nothing here commits.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fictionalReleaseStamp as stamp } from "./helpers/fictional-release.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { createFeedbackFixture, feedbackQuery, useFeedbackTicket } from "./helpers/app-feedback-dispatch.js";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const forward = loadMigrationSql("app_feedback_dispatch_boundary");
// #15572 re-emits three of these functions, so a reapplied boundary is followed by it.
const later = loadMigrationSql("app_feedback_reads_shared_lock");
const inverse = readFileSync(new URL("../supabase/rollback/20261221023000_app_feedback_dispatch_boundary.sql", import.meta.url), "utf8");
// The nightly deletion also clears the ticket table, so it is reversed first.
const purge = loadMigrationSql("app_feedback_retention");
const undoPurge = readFileSync(new URL("../supabase/rollback/20261221031000_app_feedback_retention.sql", import.meta.url), "utf8");
const flat = (sql) => stripComments(sql).replace(/\s+/gu, " ").trim();
// The file without its own transaction lines, to run inside the proof's. Its
// comments stay: those inside a function are part of the installed source.
const body = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

const OPERATIONS = {
  get_my_app_feedback_context: "uuid,text,text",
  send_app_feedback: "text,text,text,text,text,text,text,text,uuid,text,text,boolean,uuid",
  get_my_app_feedback: "timestamptz,uuid,uuid",
  get_operator_app_feedback: "timestamptz,uuid",
  mark_operator_app_feedback_read: "uuid",
};
const RETIRED_GRANTS = Object.entries(OPERATIONS).map(([name, args]) => `public.${name}(${args})`);
const REVIEWED = /\('(?:trigger|function)', '[^']+', '[^']*', '[^']+'\)/gu;

describe("app feedback dispatch boundary migration", () => {
  const sql = flat(forward);

  it("runs as one transaction, only from the original off state, and never turns the feature on", () => {
    expect(sourceTransactionProblem(forward)).toBeNull();
    expect(sql).toContain("select from private.app_feedback_release where singleton and not enabled for update");
    expect(sql).not.toMatch(/set (?:[^;]*, )?(?:enabled|chapter_retired|approved_pack) ?=/iu);
    // No stored feedback or chapter report is read or changed, and no retention rule is set.
    expect(sql).not.toMatch(/\b(?:from|into|update) (?:private\.app_feedback|public\.member_intake_reports)\b(?!_)/iu);
    expect(sql).not.toMatch(/cron\.|\bdrop (?:table|function|trigger|column)\b/iu);
  });

  it("closes the five direct functions and grants only the destination, the dispatcher and the two backend steps", () => {
    expect(sql).toContain(`revoke all on function ${RETIRED_GRANTS.join(", ")} from public, anon, authenticated, service_role;`);
    expect([...sql.matchAll(/grant [^;]+;/gu)].map(([grant]) => grant).sort()).toEqual([
      "grant execute on function public.begin_feedback_verification() to service_role;",
      "grant execute on function public.dispatch_app_feedback(uuid,text,jsonb) to authenticated;",
      "grant execute on function public.get_app_feedback_destination() to authenticated;",
      "grant execute on function public.issue_feedback_dispatch(text,jsonb,text) to service_role;",
    ]);
  });

  it("takes the case-graph gate before any other statement of the dispatcher", () => {
    expect(sql).toMatch(/declare permit private\.feedback_dispatch%rowtype; begin perform private\.lock_case_graph\(array\[auth\.uid\(\)\], array\[\]::uuid\[\]\);/u);
  });

  it("rolls back exactly what it added, only from an off, unretired release", () => {
    const back = flat(inverse);
    expect(sourceTransactionProblem(inverse)).toBeNull();
    expect(back).toContain("where singleton and not enabled and not chapter_retired and approved_pack is null for update");
    for (const [, kind, name] of sql.matchAll(/\bcreate (function|sequence|table|trigger) ([a-z_.]+)/gu)) {
      expect(back, `${kind} ${name}`).toMatch(new RegExp(`drop ${kind} ${name.replaceAll(".", "\\.")}[( ]`, "u"));
    }
    for (const signature of RETIRED_GRANTS) expect(back).toContain(`grant execute on function ${signature} to authenticated;`);
    expect(back.match(REVIEWED)).toEqual(sql.match(REVIEWED));
    expect(back.match(REVIEWED)).toHaveLength(4);
    expect(back).not.toMatch(/\b(?:cascade|truncate|update private|update public)\b/iu);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("app feedback dispatch boundary on a disposable database", () => {
  let db;
  const { captureAdmission, dispatchFeedback, enableFeedbackFixture, feedbackTicket, issueWithAdmission } = createFeedbackFixture(stamp);
  const { migrationId: release, contentSha256: content, versions } = stamp.release;
  const pack = { release, content, versions };
  const people = {};
  const org = randomUUID(), chapter = `feedback-boundary-${randomUUID()}`;
  const ACTION = "get_my_app_feedback";
  const DENIED = { ok: false, code: "42501" };
  const UNAVAILABLE = { ...DENIED, message: "feedback unavailable" };
  // The refusal came from the release comparison, not from a login or a lost ticket.
  const STALE = { ...UNAVAILABLE, packRefusal: true };

  const rows = async (sql, values = []) => (await db.query(sql, values)).rows;
  const one = async (sql, values = []) => { const found = await rows(sql, values); expect(found).toHaveLength(1); return found[0]; };
  const generation = async () => (await one("select generation from private.app_feedback_release where singleton")).generation;
  const releaseRow = (set, values = []) => db.query(`update private.app_feedback_release set ${set} where singleton`, values);
  const open = async (caller) => { expect(await dispatchFeedback(db, caller, ACTION, {})).toMatchObject({ ok: true, rows: [{ r: { released: true } }] }); };
  const report = (who, category) => feedbackQuery(db,
    "insert into public.member_intake_reports(category,title,details) values($1,'Fictional report','Fictional words') returning id, category, status", [category], who);
  const refusedAlone = async (sql, values = []) => feedbackQuery(db, sql, values, null);

  async function person(email) {
    const user = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, email ?? `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user.id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user.id, chapter]);
    return user;
  }
  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    return client;
  };

  beforeAll(async () => {
    db = await connect("app-feedback-boundary-proof");
    await db.query("begin");
    await db.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional Boundary Union')", [org, org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Cedar',$1,$2,9994)", [chapter, org]);
    for (const name of ["member", "staff"]) people[name] = await person();
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'coordinator',$2)", [org, people.staff.id]);
  }, 60_000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback").catch(() => {}); await db.end(); } });

  it("installs off, unretired and without a pack, with every grant and the lifecycle review in place", async () => {
    expect(await one("select enabled, chapter_retired, approved_pack, generation is not null as generated from private.app_feedback_release"))
      .toEqual({ enabled: false, chapter_retired: false, approved_pack: null, generated: true });
    expect((await one("select count(*)::int n from private.feedback_dispatch")).n).toBe(0);
    const expected = {
      ...Object.fromEntries(RETIRED_GRANTS.map((signature) => [signature, []])),
      "public.get_app_feedback_destination()": ["authenticated"],
      "public.dispatch_app_feedback(uuid,text,jsonb)": ["authenticated"],
      "public.begin_feedback_verification()": ["service_role"],
      "public.issue_feedback_dispatch(text,jsonb,text)": ["service_role"],
      "private.check_feedback_pack(jsonb,text)": [],
      "private.rotate_feedback_generation()": [],
      "private.check_new_chapter_feedback_topic()": [],
    };
    const granted = await rows(`select f.signature, array(select r::text from unnest(array['anon','authenticated','service_role']) r
        where has_function_privilege(r, f.signature::regprocedure, 'execute') order by 1) as roles
      from unnest($1::text[]) f(signature)`, [Object.keys(expected)]);
    expect(Object.fromEntries(granted.map((row) => [row.signature, row.roles]))).toEqual(expected);
    // PostgREST can pick an overload by argument names, so no second copy may exist.
    const names = Object.keys(expected).map((signature) => signature.split("(")[0].split(".")[1]);
    expect((await one("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.proname = any($1::text[])", [names])).n).toBe(names.length);
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(await one(`select has_sequence_privilege($1,'private.feedback_generation_seq','usage,select,update') sequence,
        has_table_privilege($1,'private.feedback_dispatch','select,insert,update,delete') tickets,
        has_table_privilege($1,'private.app_feedback_release','select,insert,update,delete') release`, [role]))
        .toEqual({ sequence: false, tickets: false, release: false });
    }
    expect((await one("select relrowsecurity on_ from pg_class where oid='private.feedback_dispatch'::regclass")).on_).toBe(true);
    expect((await one(`select count(*)::int n from private.account_lifecycle_trigger_review where object_name in
      ('check_new_chapter_feedback_topic','check_new_chapter_feedback_topic()','rotate_feedback_generation','rotate_feedback_generation()')`)).n).toBe(4);
    expect(await rows("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
  }, 90_000);

  it("answers a shared demo visitor as practice only, whether or not the topic is retired (#15378)", async () => {
    const email = JSON.parse(readFileSync("config/sample-backend.json", "utf8")).samplePersonas[0].email;
    await db.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await db.query("delete from auth.users where lower(email)=lower($1)", [email]);
    const visitor = await person(email);
    await db.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    const practice = { ...DENIED, message: "shared demo chapter reports are practice only", hint: "shared-demo-practice-only" };
    const retired = { ...DENIED, message: "chapter feedback unavailable", hint: "chapter-feedback-retired" };
    for (const topic of ["app_feedback", "question"]) expect(await report(visitor, topic), topic).toMatchObject(practice);
    expect(await report(people.member, "app_feedback")).toMatchObject({ ok: true });
    await releaseRow("chapter_retired = true");
    for (const topic of ["app_feedback", "question"]) expect(await report(visitor, topic), topic).toMatchObject(practice);
    expect(await report(people.member, "app_feedback")).toMatchObject(retired);
    expect(await report(people.member, "question")).toMatchObject({ ok: true });
    expect((await one("select count(*)::int n from public.member_intake_reports where reporter_id=$1", [visitor.id])).n).toBe(0);
  });

  it("fires the topic check after the case-graph lock and the shared-demo practice guard on the same table", async () => {
    const triggers = await rows(`select tgname as name, tgtype::int as type, tgenabled as enabled, tgqual is not null as conditional
      from pg_trigger where tgrelid='public.member_intake_reports'::regclass and not tgisinternal and (tgtype & 2) = 2 and (tgtype & 4) = 4 order by tgname collate "C"`);
    const names = triggers.map((row) => row.name);
    const at = names.indexOf("check_new_chapter_feedback_topic");
    expect(triggers[at]).toMatchObject({ type: 7, enabled: "O", conditional: true });
    expect(names).toContain("a01_guard_shared_demo_member_intake");
    for (const earlier of names.filter((name) => /^a\d\d_/u.test(name))) expect(names.indexOf(earlier), earlier).toBeLessThan(at);
  });

  it("names the destination only to a full signed-in session", async () => {
    const ask = (who) => feedbackQuery(db, "select public.get_app_feedback_destination() r", [], who);
    expect(await ask(people.member)).toEqual({ ok: true, rows: [{ r: "chapter" }] });
    expect(await ask({ ...people.member, aal: "aal1" })).toEqual({ ok: true, rows: [{ r: null }] });
    expect(await ask({ role: "authenticated" })).toEqual({ ok: true, rows: [{ r: null }] });
    for (const role of ["anon", "service_role"]) expect(await ask({ role })).toMatchObject(DENIED);
    await db.query("delete from auth.sessions where id=$1", [people.member.session]);
    expect(await ask(people.member)).toEqual({ ok: true, rows: [{ r: null }] });
  });

  it("leaves every chapter topic alone until App feedback is retired, then refuses only new reports under it", async () => {
    const TOPICS = ["workplace_issue", "safety", "question", "app_feedback", "other"];
    for (const topic of TOPICS) expect(await report(people.member, topic), topic).toMatchObject({ ok: true, rows: [{ category: topic, status: "new" }] });
    const earlier = (await one("select id from public.member_intake_reports where reporter_id=$1 and category='app_feedback'", [people.member.id])).id;
    await releaseRow("chapter_retired = true");
    for (const topic of TOPICS) {
      expect(await report(people.member, topic), topic).toMatchObject(topic === "app_feedback"
        ? { ...DENIED, message: "chapter feedback unavailable", hint: "chapter-feedback-retired" } : { ok: true });
    }
    // An earlier report keeps its topic, its owner's view and its triage.
    expect(await feedbackQuery(db, "select category, status from public.member_intake_reports where id=$1", [earlier], people.member))
      .toEqual({ ok: true, rows: [{ category: "app_feedback", status: "new" }] });
    expect(await feedbackQuery(db, "select public.triage_member_intake_report($1,'triaged',null) r", [earlier], people.staff))
      .toMatchObject({ ok: true, rows: [{ r: { category: "app_feedback", status: "triaged" } }] });
    // A release row that is gone is not permission.
    await db.query("delete from private.app_feedback_release");
    expect(await report(people.member, "app_feedback")).toMatchObject({ ...DENIED, hint: "chapter-feedback-retired" });
  });

  it("cannot be on without both an approved pack and a retired topic", async () => {
    for (const [set, values] of [
      ["enabled = true", []], ["enabled = true, chapter_retired = true", []], ["enabled = true, approved_pack = $1::jsonb", [pack]],
      ["enabled = true, chapter_retired = true, approved_pack = $1::jsonb", [{ release, content }]],
      ["enabled = true, chapter_retired = true, approved_pack = '[\"release\",\"content\",\"versions\"]'::jsonb", []],
    ]) expect(await refusedAlone(`update private.app_feedback_release set ${set} where singleton`, values), set).toMatchObject({ ok: false, code: "23514" });
    await enableFeedbackFixture(db);
    await open(people.member);
  });

  it("restores the chapter topic only from off, with the pack cleared in the same write", async () => {
    await enableFeedbackFixture(db);
    const reversal = { ...DENIED, message: "separate disabled feedback reversal required" };
    const refuse = async (set) => expect(await refusedAlone(`update private.app_feedback_release set ${set} where singleton`), set).toMatchObject(reversal);
    await refuse("enabled = false, chapter_retired = false, approved_pack = null");
    await releaseRow("enabled = false");
    // Suspension keeps the topic retired.
    expect(await report(people.member, "app_feedback")).toMatchObject(DENIED);
    await refuse("chapter_retired = false");
    await releaseRow("chapter_retired = false, approved_pack = null");
    expect(await report(people.member, "app_feedback")).toMatchObject({ ok: true });
  });

  it("changes the generation on every write and ignores a supplied one", async () => {
    const seen = new Set([await generation()]);
    for (const set of ["enabled = enabled", "generation = 'chosen'", "chapter_retired = true", "generation = generation"]) {
      await releaseRow(set);
      const next = await generation();
      expect(next).toMatch(/^\d+:[0-9a-f-]{36}$/u);
      expect(seen.has(next), set).toBe(false);
      seen.add(next);
    }
  });

  it.each([
    ["the same pack returns", async () => { await releaseRow("enabled = false"); await releaseRow("enabled = true"); }],
    ["another pack is approved and the first returns", async () => {
      await releaseRow("approved_pack = $1::jsonb", [{ ...pack, release: "fictional" }]);
      await releaseRow("approved_pack = $1::jsonb", [pack]);
    }],
    ["the row is rewritten unchanged", () => releaseRow("enabled = enabled")],
    ["the release is reversed and approved again", async () => {
      await releaseRow("enabled = false");
      await releaseRow("chapter_retired = false, approved_pack = null");
      await releaseRow("chapter_retired = true, approved_pack = $1::jsonb, enabled = true", [pack]);
    }],
  ])("ends earlier admissions and tickets when %s, and accepts fresh ones", async (_name, change) => {
    await enableFeedbackFixture(db);
    const admission = await captureAdmission(db);
    const unused = await feedbackTicket(db, ACTION);
    const restored = await feedbackTicket(db, ACTION);
    // A dispatch that is rolled back gives its ticket back.
    await db.query("savepoint consumed");
    expect(await useFeedbackTicket(db, restored, ACTION, {}, people.member)).toMatchObject({ ok: true });
    await db.query("rollback to savepoint consumed");
    await db.query("release savepoint consumed");
    await change();
    expect(await captureAdmission(db)).not.toBe(admission);
    expect(await issueWithAdmission(db, ACTION, admission)).toMatchObject(STALE);
    for (const ticket of [unused, restored]) {
      expect((await one("select expires_at > clock_timestamp() as live from private.feedback_dispatch where id=$1", [ticket])).live).toBe(true);
      expect(await useFeedbackTicket(db, ticket, ACTION, {}, people.member)).toMatchObject(STALE);
    }
    await open(people.member);
  });

  it("refuses an admission while off, a missing generation, a wrong pack and unready versions", async () => {
    expect(await captureAdmission(db)).toBeNull();
    expect(await issueWithAdmission(db, ACTION, null)).toMatchObject(STALE);
    await enableFeedbackFixture(db);
    const admission = await captureAdmission(db);
    expect(await issueWithAdmission(db, ACTION, null)).toMatchObject(STALE);
    expect(await issueWithAdmission(db, ACTION, admission, undefined, { ...pack, content: "other" })).toMatchObject(STALE);
    const stalePack = { ...pack, versions: { ...versions, [Object.keys(versions)[0]]: "0.0.0" } };
    await releaseRow("approved_pack = $1::jsonb", [stalePack]);
    expect(await issueWithAdmission(db, ACTION, await captureAdmission(db), undefined, stalePack)).toMatchObject(STALE);
  });

  it("refuses an expired ticket, and the next issue removes expired tickets only", async () => {
    await enableFeedbackFixture(db);
    const expired = await feedbackTicket(db, ACTION);
    const current = await feedbackTicket(db, ACTION);
    await db.query("update private.feedback_dispatch set expires_at = clock_timestamp() - interval '1 millisecond' where id=$1", [expired]);
    const late = await useFeedbackTicket(db, expired, ACTION, {}, people.member);
    expect(late).toMatchObject(UNAVAILABLE);
    expect(late.packRefusal).toBeUndefined();
    const next = await feedbackTicket(db, ACTION);
    expect((await rows("select id from private.feedback_dispatch order by id")).map((row) => row.id)).toEqual([current, next].sort());
    expect((await one("select max(expires_at) <= clock_timestamp() + interval '10 seconds' as bounded from private.feedback_dispatch")).bounded).toBe(true);
  });

  it("refuses an operation outside the five without spending the ticket", async () => {
    await enableFeedbackFixture(db);
    const ticket = await feedbackTicket(db, "delete_everything");
    expect(await useFeedbackTicket(db, ticket, "delete_everything", {}, people.member)).toMatchObject({ ok: false, code: "22023", message: "unknown operation" });
    expect(await rows("select operation from private.feedback_dispatch")).toEqual([{ operation: "delete_everything" }]);
  });

  it("makes a release change wait for a chapter report in flight, and a report wait for the change", async () => {
    const other = await connect("app-feedback-boundary-writer");
    try {
      await other.query("begin");
      await other.query("set local lock_timeout = '300ms'");
      await db.query("set local lock_timeout = '300ms'");
      const change = async () => {
        await other.query("savepoint change");
        try {
          await other.query("update private.app_feedback_release set enabled = enabled where singleton");
          return "changed";
        } catch (error) {
          await other.query("rollback to savepoint change");
          return error.code;
        }
      };
      await db.query("savepoint in_flight");
      expect(await report(people.member, "question")).toMatchObject({ ok: true });
      expect(await change(), "another topic holds nothing").toBe("changed");
      await other.query("rollback to savepoint change");
      expect(await report(people.member, "app_feedback")).toMatchObject({ ok: true });
      expect(await change()).toBe("55P03");
      await db.query("rollback to savepoint in_flight");
      expect(await change()).toBe("changed");
      expect(await report(people.member, "app_feedback")).toMatchObject({ ok: false, code: "55P03" });
      expect(await report(people.member, "question")).toMatchObject({ ok: true });
    } finally {
      await other.query("rollback").catch(() => {});
      await other.end();
    }
  });

  it("applies whole or not at all, and the rollback restores the predecessor exactly", async () => {
    const REVIEW = "select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4";
    const NAMES = ["app_feedback_release", "feedback_dispatch", "feedback_generation_seq"];
    const state = async () => ({
      columns: await rows("select table_name, column_name, is_nullable from information_schema.columns where table_schema='private' and table_name = any($1::text[]) order by 1,2", [NAMES]),
      relations: await rows("select relname from pg_class where relnamespace='private'::regnamespace and relname = any($1::text[]) order by 1", [NAMES]),
      functions: await rows(`select p.oid::regprocedure::text as signature, md5(pg_get_functiondef(p.oid)) as definition, p.proacl::text as acl
        from pg_proc p where p.pronamespace in ('public'::regnamespace,'private'::regnamespace) and p.prokind='f' and p.proname ~ 'feedback' order by 1`),
      triggers: await rows("select tgrelid::regclass::text as on_, pg_get_triggerdef(oid) as definition from pg_trigger where not tgisinternal and tgrelid in ('public.member_intake_reports'::regclass,'private.app_feedback_release'::regclass) order by 1,2"),
      constraints: await rows("select conname from pg_constraint where conrelid='private.app_feedback_release'::regclass and contype='c' order by 1"),
      review: await rows(REVIEW),
    });
    // Off and on both refuse to be reversed by this file until their own reversal.
    await db.query("savepoint retired");
    await releaseRow("chapter_retired = true");
    expect(await refusedAlone(body(inverse))).toMatchObject({ ok: false, code: "55000", message: "app feedback release must be off, unretired and without a pack" });
    await db.query("rollback to savepoint retired");

    const installed = await state();
    expect(await refusedAlone(body(inverse))).toMatchObject({ ok: false, code: "55000", message: "roll back 20261221031000 first" });
    expect(await state()).toEqual(installed);
    await db.query(body(undoPurge));
    await db.query(body(inverse));
    const before = await state();
    expect(before.columns.map((row) => row.column_name)).toEqual(["enabled", "singleton"]);
    expect(before.review).toHaveLength(installed.review.length - 4);
    expect(before.functions).toHaveLength(installed.functions.length - 8);
    for (const [name, args] of Object.entries(OPERATIONS)) {
      expect(await one(`select has_function_privilege('authenticated',$1::regprocedure,'execute') person,
        has_function_privilege('anon',$1::regprocedure,'execute') or has_function_privilege('service_role',$1::regprocedure,'execute') other`, [`public.${name}(${args})`]))
        .toEqual({ person: true, other: false });
    }
    expect(await feedbackQuery(db, "select public.get_my_app_feedback() r", [], people.member)).toEqual({ ok: true, rows: [{ r: { released: false } }] });

    // An unreviewed trigger elsewhere fails the file's last check, after every
    // other statement ran: nothing of it may stay.
    await db.query("savepoint late_failure");
    await db.query("create trigger zz_unreviewed_feedback_proof before insert on private.app_feedback_release for each row execute function private.lock_case_graph_statement()");
    expect(await refusedAlone(body(forward))).toMatchObject({ ok: false, message: "account lifecycle trigger inventory differs from review" });
    await db.query("rollback to savepoint late_failure");
    expect(await state()).toEqual(before);

    await db.query(body(forward));
    await db.query(body(later));
    await db.query(body(purge));
    expect(await state()).toEqual(installed);
    await enableFeedbackFixture(db);
    await open(people.member);
  }, 180_000);
});
