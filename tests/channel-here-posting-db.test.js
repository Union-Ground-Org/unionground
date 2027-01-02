// @vitest-environment node
// #16532: a reminder for a channel's staff follows the channel's posting rule when it
// is created, asked for again, put back by undo and delivered. On a disposable
// database, in one transaction that is rolled back.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";
import { channelReminderNotices } from "../src/lib/channelReminderNoticeCopy.js";
import { filesStandingOn, undoText } from "./helpers/files-standing-on.js";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const dispatchPin = contract.functions.find((entry) => entry.sig === "private.dispatch_due_here_reminders(p_limit integer)");

it("registers the channel reminder proof and pins the complete dispatcher definition", () => {
  expect(PROOF_FILES).toContain("tests/channel-here-posting-db.test.js");
  expect(dispatchPin?.bodyMd5).toMatch(/^[0-9a-f]{32}$/);
});

const STEM = "channel_reminders_conversation_unions_and_topic_rule";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const undoSql = () => inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(STEM)}`, import.meta.url), "utf8"));
// #16097 with #16077 stands on this file and changes the reminder job once more: it comes off first.
// What stands on that one (#16791 and later) comes off before it.
const PORTIONS = "event_poll_and_minutes_notices_in_portions";
const laterOff = () => [...filesStandingOn(PORTIONS), findMigrationName(PORTIONS)].map((name) => inTransaction(undoText(name))).join("\n");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const signatures = [
  "public.create_channel_here_reminder(uuid,timestamptz,text)",
  "private.learning_undo_message_reminder(text,jsonb)",
  "private.dispatch_due_here_reminders(integer)",
  "private.channel_posting_refusal(uuid,uuid)",
];
live("channel reminder authority on an owned disposable database", () => {
  const org = randomUUID(), other = randomUUID();
  const a = "here-a-" + org, b = "here-b-" + org, c = "here-c-" + other;
  const users = {};
  let db, space, hidden, post;
  const q = (sql, args) => db.query(sql, args);
  const rows = async (sql, args) => (await q(sql, args)).rows;
  const scalar = async (sql, args) => {
    const result = await rows(sql, args);
    expect(result).toHaveLength(1);
    return Object.values(result[0])[0];
  };
  const claims = (payload) => q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(payload)]);
  async function as(name, sql, args = [], overrides = {}) {
    await q("savepoint rpc");
    try {
      const { id, session } = users[name];
      await claims({ role: "authenticated", sub: id, session_id: session, aal: "aal2", ...overrides });
      await q("set local role authenticated");
      const result = await scalar(sql, args);
      await q("reset role");
      await claims({});
      return result;
    } catch (error) {
      await q("rollback to savepoint rpc");
      throw error;
    } finally {
      await q("release savepoint rpc");
    }
  }

  async function person(name, places, role, factor = true) {
    const id = randomUUID(), session = randomUUID();
    users[name] = { id, session };
    await q("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [id, id + "@example.invalid"]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    if (factor) await q(`insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at)
      values($1,$2,'totp','verified',now(),now())`, [randomUUID(), id]);
    for (const chapter of places) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [chapter === c ? other : org, id]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    }
    await q("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, places[0], "Fictional " + name]);
    if (role) {
      const home = places.at(-1);
      await q("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [id, role, home]);
      await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [id, role, home]);
    }
  }
  const mode = (value) => as("admin", "select public.set_chapter_space_controls($1,$2,0,false)", [space, value]);
  // now() is transaction-stable, including on the exact retry.
  const create = (note, who = "sender", where = space, extra) => as(who,
    "select public.create_channel_here_reminder($1,now()+interval '2 days',$2)", [where, note], extra);
  const cancel = (id, who = "sender") => as(who, "select public.act_on_connected_workflow_reminder($1,'cancel')", [id]);
  const history = (who) => as(who, "select public.list_channel_here_reminders(50)");
  const status = (id) => scalar("select status from public.member_message_reminders where id=$1", [id]);
  const journal = (id, kind = "message_reminder_change") => scalar(`select id from private.learning_action_journal
    where target_table='public.member_message_reminders' and target_id=$1 and action_kind=$2 and state='active'`, [id, kind]);
  const undo = (id, extra) => as("sender", "select public.undo_my_learning_action($1,1)", [id], extra);
  const dispatch = async () => {
    expect(await scalar("select auth.uid()")).toBeNull();
    return scalar("select private.dispatch_due_here_reminders(1)");
  };
  async function fire(id) {
    await q("update public.member_message_reminders set remind_at=now()-interval '1 minute' where id=$1", [id]);
    return dispatch();
  }
  const effects = () => scalar(`select jsonb_build_object(
    'journal',(select jsonb_agg(j order by j.id) from private.learning_action_journal j where organization_id=$1),
    'audit',(select jsonb_agg(l order by l.id) from public.organization_audit_ledger l where organization_id=$1),
    'receipts',(select count(*) from private.channel_here_reminder_deliveries),
    'notices',(select count(*) from public.member_notifications),
    'outbound',(select count(*) from public.member_notification_deliveries))`, [org]);
  const snapshot = async () => ({
    effects: await effects(),
    reminders: await rows("select * from public.member_message_reminders where owner_id=any($1::uuid[]) order by id",
      [Object.values(users).map((user) => user.id)]),
  });
  const catalog = () => rows(`select p.oid, pg_get_functiondef(p.oid) definition, p.proacl, p.proowner, r.definition_hash
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    left join private.account_lifecycle_trigger_review r on r.kind='function' and r.schema_name=n.nspname
      and r.table_name='' and r.object_name=p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
    where p.oid=any($1::regprocedure[]) order by p.oid`, [signatures]);
  const inventory = async () => expect(await rows("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await db.connect();
    await q("begin isolation level read committed");
    await q("set local statement_timeout='60s'");
    await q("set local lock_timeout='5s'");
    await claims({});
    await releaseLearningPeriodHold(db);
    for (const id of [org, other]) await q("insert into public.organizations(id,slug,name,kind) values($1,$2,$3,'union')", [id, "here-" + id, "Synthetic " + id]);
    for (const [index, chapter] of [a, b, c].entries()) await q(
      "insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,$3)",
      [chapter, chapter === c ? other : org, 9941 + index]);
    await person("admin", [a], "admin");
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)", [org, users.admin.id]);
    await person("sender", [a], "advisor");
    await person("member", [a]);
    await person("elsewhere", [a, b], "advisor"); // A open; only B has the role.
    await person("otherTenant", [c], "advisor");
    await person("noFactor", [a], "advisor", false);
    space = await as("admin", "insert into public.chapter_spaces(name,visibility) values('Synthetic shared','chapter') returning id");
    hidden = await as("admin", "insert into public.chapter_spaces(name,visibility) values('Synthetic private','private') returning id");
    const thread = await as("admin", "insert into public.chapter_threads(space_id,title,kind) values($1,'Synthetic topic','topic') returning id", [space]);
    post = await as("member", "insert into public.chapter_thread_posts(thread_id,body) values($1,'Synthetic post') returning id", [thread]);
    await as("admin", "select public.start_organization_learning_period()");
    // Never consume another fixture's work. This proof owns an isolated stack.
    expect(await scalar(`select count(*)::int from public.member_message_reminders
      where audience='here' and status='scheduled' and remind_at<=now()`)).toBe(0);
  }, 90000);
  beforeEach(async () => { await q("savepoint scenario"); });
  afterEach(async () => {
    await q("rollback to savepoint scenario");
    await q("release savepoint scenario");
  });
  afterAll(async () => {
    if (!db) return;
    try {
      await q("rollback");
      expect(await scalar("select count(*)::int from public.organizations where id=any($1::uuid[])", [[org, other]])).toBe(0);
    } finally {
      await db.end();
    }
  }, 30000);

  it("matches the dispatch contract against pg_get_functiondef, including its header and final newline", async () => {
    const definitions = (await catalog()).filter(({ definition }) =>
      definition.startsWith("CREATE OR REPLACE FUNCTION private.dispatch_due_here_reminders("));
    expect(definitions).toHaveLength(1);
    expect(createHash("md5").update(definitions[0].definition).digest("hex")).toBe(dispatchPin.bodyMd5);
  });

  it("retains definer paths, restricted grants and lifecycle inventory", async () => {
    for (const sig of signatures) {
      expect(await scalar(`select prosecdef and ('search_path=""'=any(proconfig) or 'search_path='=any(proconfig))
        from pg_proc where oid=$1::regprocedure`, [sig])).toBe(true);
      for (const role of ["authenticated", "anon", "service_role"]) {
        expect(await scalar("select has_function_privilege($1::name,$2::regprocedure,'execute')", [role, sig]), role + " " + sig)
          .toBe(role === "authenticated" && sig === signatures[0]);
      }
    }
    await inventory();
  }, 70000);

  it("refuses a fresh send in a read-only channel independently of retry handling", async () => {
    await mode("read_only");
    const before = await snapshot();
    await expect(create("fresh")).rejects.toMatchObject({ code: "42501", hint: "channel-read-only" });
    expect(await snapshot()).toEqual(before);
  });

  it("coalesces only while authorized and denies new sends and exact retries without side effects", async () => {
    const first = await create("  same instant  "); // no controls row
    expect(first).toMatchObject({ coalesced: false, status: "scheduled" });
    await mode("members");
    const before = await snapshot();
    expect(await create("same instant")).toMatchObject({ id: first.id, coalesced: true });
    expect(await snapshot()).toEqual(before);
    expect(await journal(first.id, "message_reminder_set")).toBeTruthy();
    expect(await scalar(`select count(*)::int from public.organization_audit_ledger
      where entity_id=$1 and event_type='message.remind_here.created'`, [first.id])).toBe(1);
    await mode("read_only");
    const locked = await snapshot();
    for (const note of ["same instant", "new"]) {
      await expect(create(note, "sender", space, { posting_mode: "members", may_post: true }))
        .rejects.toMatchObject({ code: "42501", hint: "channel-read-only" });
    }
    await expect(as("sender", `insert into public.member_message_reminders(owner_id,source_kind,source_ref,audience,note,remind_at,status)
      values(auth.uid(),'space',$1,'here','direct',now()+interval '1 day','scheduled') returning id`, [space]))
      .rejects.toMatchObject({ code: "42501" });
    expect(await snapshot()).toEqual(locked);
    await mode("staff_only");
    expect(await create("same instant")).toMatchObject({ id: first.id, coalesced: true });
  });

  it("keeps actor, session, chapter, private space, tenant, archive and feature boundaries", async () => {
    for (const value of ["members", "staff_only", "read_only"]) {
      await mode(value);
      for (const name of ["member", "elsewhere", "noFactor"]) {
        await expect(create("invalid staff", name, space, { is_staff: true, chapter_id: a }))
          .rejects.toMatchObject({ code: "42501", detail: "staff-required" });
      }
    }
    for (const extra of [{ aal: "aal1" }, { session_id: users.admin.session }]) {
      await expect(create("bad session", "sender", space, extra)).rejects.toMatchObject({ code: "42501", message: "authentication required" });
    }
    const unavailable = { code: "42501", message: "channel unavailable" };
    await expect(create("tenant", "otherTenant")).rejects.toMatchObject(unavailable);
    await expect(create("private", "sender", hidden)).rejects.toMatchObject(unavailable);
    await expect(create("missing", "sender", randomUUID())).rejects.toMatchObject(unavailable);
    await q("update public.member_profiles set chapter_id=$1 where id=$2", [b, users.elsewhere.id]);
    await expect(create("wrong open chapter", "elsewhere")).rejects.toMatchObject(unavailable);
    await q(`insert into public.organization_setting_values(organization_id,setting_key,value)
      values($1,'features.messaging.remind_here','false'::jsonb)
      on conflict(organization_id,setting_key) do update set value=excluded.value`, [org]);
    await expect(create("disabled")).rejects.toMatchObject({ code: "42501", detail: "feature-disabled" });
    await as("admin", "update public.chapter_spaces set archived_at=now() where id=$1 returning id", [space]);
    await expect(create("archive")).rejects.toMatchObject(unavailable);
  });

  it("blocks standalone requeue after the flip but allows cancellation, net undo and later authorized requeue", async () => {
    await mode("members");
    const first = await create("restore later");
    const second = await create("net cancellation");
    await expect(cancel(first.id, "admin")).rejects.toMatchObject({ code: "22023" });
    await cancel(first.id);
    const change = await journal(first.id);
    await mode("read_only");
    await cancel(second.id);
    const retained = await snapshot();
    await expect(undo(change)).rejects.toMatchObject({ code: "42501", message: "channel staff reminder authority required" });
    await expect(undo(await journal(second.id))).rejects.toMatchObject({ code: "42501", message: "channel staff reminder authority required" });
    expect(await snapshot()).toEqual(retained);
    expect(await undo(await journal(second.id, "message_reminder_set"))).toMatchObject({ status: "undone", undoneCount: 2 });
    expect(await status(second.id)).toBe("cancelled");
    await mode("staff_only");
    await expect(undo(change, { aal: "aal1" })).rejects.toMatchObject({ code: "42501" });
    expect(await status(first.id)).toBe("cancelled");
    expect(await undo(change)).toMatchObject({ status: "undone" });
    expect(await status(first.id)).toBe("scheduled");
  });

  it("fails a previously allowed send without any receipt or send audit, even after reopening", async () => {
    await mode("members");
    const { id } = await create("before flip");
    await mode("read_only");
    const { notices: _n, outbound: _o, ...before } = await effects();
    expect(await fire(id)).toEqual({ delivered: 0, failed: 1, error: false });
    expect(await status(id)).toBe("failed");
    // Its author's one notice is the next test's.
    const { notices: _m, outbound: _p, ...after } = await effects();
    expect(after).toEqual(before);
    await mode("members");
    expect(await dispatch()).toEqual({ delivered: 0, failed: 0, error: false });
    expect(await history("admin")).toEqual([]);
  });

  it.each([
    ["en", "Canal de prueba", "Your reminder in Synthetic shared was not sent", "The channel takes no posts right now, so its staff were not reminded. Tell them another way if it cannot wait."],
    ["es", "Canal de prueba", "Tu recordatorio en Canal de prueba no se envió", "El canal no acepta publicaciones en este momento, así que no se le recordó a su equipo. Avísales de otra forma si no puede esperar."],
    ["es", " ", "Tu recordatorio en Synthetic shared no se envió", "El canal no acepta publicaciones en este momento, así que no se le recordó a su equipo. Avísales de otra forma si no puede esperar."],
  ])("tells the author once, and nobody else, that a refused reminder was not sent (%s, Spanish channel name '%s')", async (lang, spanishName, title, body) => {
    await q("update public.member_profiles set language=$2 where id=$1", [users.sender.id, lang]);
    await q("update public.chapter_spaces set name_es=nullif($2,'') where id=$1", [space, spanishName.trim()]);
    await mode("members");
    const { id } = await create("File the step 2 answer");
    await mode("read_only");
    const told = () => rows("select user_id,title,body,kind,copy_key from public.member_notifications where user_id=any($1::uuid[]) and copy_key like 'reminder.here%'",
      [Object.values(users).map((user) => user.id)]);
    expect(await told()).toEqual([]);
    expect(await fire(id)).toEqual({ delivered: 0, failed: 1, error: false });
    const notice = { user_id: users.sender.id, title, body, kind: "messages", copy_key: "reminder.here.not_sent" };
    expect(await told()).toEqual([notice]);
    for (const word of ["Synthetic topic", "step 2"]) expect(title + body).not.toContain(word);
    // A repeated run, and one after the channel opens again, say nothing more.
    expect(await dispatch()).toEqual({ delivered: 0, failed: 0, error: false });
    await mode("members");
    expect(await dispatch()).toEqual({ delivered: 0, failed: 0, error: false });
    expect(await told()).toEqual([notice]);
  });

  // 20261221067261: the channel was archived before the reminder was due.
  const told = () => rows("select user_id,title,body,kind,copy_key from public.member_notifications where user_id=any($1::uuid[]) and copy_key like 'reminder.here%' order by user_id",
    [Object.values(users).map((user) => user.id)]);
  const stopped = (key, lang, channel) => {
    const [title, body] = channelReminderNotices.get(key)[lang];
    return { user_id: users.sender.id, title: title.replace("{value}", channel), body, kind: "messages", copy_key: key };
  };
  const archive = (on, where = space) => q("update public.chapter_spaces set archived_at=case when $2 then now() end where id=$1", [where, on]);

  it.each([["en", "Synthetic shared"], ["es", "Canal de prueba"]])("tells the author once that the channel was archived before the hour (%s)", async (lang, channel) => {
    await q("update public.member_profiles set language=$2 where id=$1", [users.sender.id, lang]);
    await q("update public.chapter_spaces set name_es='Canal de prueba' where id=$1", [space]);
    const { id } = await create("File the step 2 answer");
    await archive(true);
    const { notices: _n, outbound: _o, ...before } = await effects();
    expect(await fire(id)).toEqual({ delivered: 0, failed: 1, error: false });
    const notice = stopped("reminder.here.not_sent.archived", lang, channel);
    expect(await told()).toEqual([notice]);
    for (const word of ["Synthetic topic", "Synthetic post", "step 2"]) expect(notice.title + notice.body).not.toContain(word);
    const { notices: _m, outbound: _p, ...after } = await effects();
    expect(after).toEqual(before);
    // A second run, and one after the channel is back, say and send nothing more.
    expect(await dispatch()).toEqual({ delivered: 0, failed: 0, error: false });
    await archive(false);
    expect(await dispatch()).toEqual({ delivered: 0, failed: 0, error: false });
    expect(await status(id)).toBe("failed");
    expect(await told()).toEqual([notice]);
  });

  it("says that an archived channel was archived, whatever its rule was", async () => {
    const { id } = await create("read only before");
    await mode("read_only");
    await archive(true);
    await fire(id);
    expect((await told()).map((row) => row.copy_key)).toEqual(["reminder.here.not_sent.archived"]);
  });

  it("tells nobody about an archived channel its author may no longer read", async () => {
    const actor = users.sender.id;
    await q("update public.chapter_spaces set archived_at=null where id=$1", [hidden]);
    await q("insert into public.chapter_space_members(space_id,user_id) values($1,$2)", [hidden, actor]);
    const loses = {
      role: ["delete from public.member_role_chapters where user_id=$1", "delete from public.member_roles where user_id=$1"],
      chapter: ["update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1"],
      union: ["update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1"],
      factor: ["delete from auth.mfa_factors where user_id=$1"],
      channel: ["delete from public.chapter_space_members where user_id=$1"],
    };
    for (const [what, statements] of Object.entries(loses)) {
      await q("savepoint loss");
      const { id } = await create("private agenda", "sender", hidden);
      for (const sql of statements) await q(sql, [actor]);
      await archive(true, hidden);
      expect(await fire(id), what).toEqual({ delivered: 0, failed: 1, error: false });
      expect(await told(), what).toEqual([]);
      await q("rollback to savepoint loss");
    }
    // The control: with everything in place the same reminder is told about.
    const { id } = await create("private agenda", "sender", hidden);
    await archive(true, hidden);
    await fire(id);
    expect(await told()).toEqual([stopped("reminder.here.not_sent.archived", "en", "Synthetic private")]);
  });

  it("tells nobody about an archived channel when the union turned channel reminders off", async () => {
    const { id } = await create("switched off");
    await archive(true);
    await q(`insert into public.organization_setting_values(organization_id,setting_key,value)
      values($1,'features.messaging.remind_here','false'::jsonb)
      on conflict(organization_id,setting_key) do update set value=excluded.value`, [org]);
    expect(await fire(id)).toEqual({ delivered: 0, failed: 1, error: false });
    expect(await told()).toEqual([]);
  });

  it("sends an acting officer's reminder in a Staff only channel: whoever is staff there may post there", async () => {
    await person("officer", [a], "coordinator");
    await person("acting", [a]);
    await q(`insert into private.acting_officer_terms(organization_id,chapter_id,role,officer_id,user_id,zone,starts_on,through_on,starts_at,ends_at,named_by)
      values($1,$2,'coordinator',$3,$4,'America/New_York',current_date-1,current_date+3,now()-interval '1 day',now()+interval '3 days',$5)`,
    [org, a, users.officer.id, users.acting.id, users.admin.id]);
    const { id } = await create("acting", "acting");
    await mode("staff_only");
    expect(await scalar("select private.channel_posting_refusal($1,$2)", [users.acting.id, space])).toBeNull();
    expect(await fire(id)).toEqual({ delivered: 1, failed: 0, error: false });
    expect((await told()).filter((row) => row.copy_key !== "reminder.here")).toEqual([]);
  });

  it("opens no archived channel: the standing rule is for the job alone, and the staff rule still refuses", async () => {
    const standing = "private.channel_staff_standing(uuid,uuid)";
    for (const role of ["authenticated", "anon", "service_role"]) {
      expect(await scalar("select has_function_privilege($1::name,$2::regprocedure,'execute')", [role, standing]), role).toBe(false);
    }
    const asks = (name) => rows("select private.channel_staff_standing($1,$2) standing, private.remind_here_staff_reads_space($1,$2) reads", [users[name].id, space]);
    expect(await asks("sender")).toEqual([{ standing: true, reads: true }]);
    await archive(true);
    expect(await asks("sender")).toEqual([{ standing: true, reads: false }]);
    for (const name of ["member", "elsewhere", "otherTenant", "noFactor"]) expect(await asks(name), name).toEqual([{ standing: false, reads: false }]);
    expect(await rows("select private.channel_staff_standing(null,$1) standing", [space])).toEqual([{ standing: false }]);
  });

  it("does not let the posting rule go while reminders ask it", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName("channel_posts_removed_reported_and_posting_rules")}`, import.meta.url), "utf8"));
    await q("savepoint asked");
    await expect(q(undo)).rejects.toMatchObject({ code: "55000", message: expect.stringMatching(/still asked by .*dispatch_due_here_reminders\(integer\)/) });
    await q("rollback to savepoint asked");
  });

  it("stores the words the website and the phones know", async () => {
    const stored = await rows("select key,lang,title,body from private.notification_copy where key like 'reminder.here.not_sent%'");
    const known = [...channelReminderNotices].flatMap(([key, copy]) => ["en", "es"].map((lang) => ({ key, lang, title: copy[lang][0].replace("{value}", "{channel}"), body: copy[lang][1] })));
    const order = (list) => [...list].sort((x, y) => (x.key + x.lang).localeCompare(y.key + y.lang));
    expect(order(stored)).toEqual(order(known));
  });

  it("the archived notice comes off and goes on again, and refuses on another predecessor", async () => {
    const LATER = "author_told_when_a_channel_reminder_is_stopped";
    const undoLater = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(LATER)}`, import.meta.url), "utf8"));
    const forward = inTransaction(loadMigrationSql(LATER));
    const reviews = () => scalar("select md5(string_agg(r::text, ',' order by r::text)) from private.account_lifecycle_trigger_review r");
    const state = async () => ({ catalog: await catalog(), schema: await schemaDigest(db), reviews: await reviews() });
    const refuses = async (sql) => {
      await q("savepoint refused");
      await expect(q(sql)).rejects.toMatchObject({ code: "55000" });
      await q("rollback to savepoint refused");
    };
    const installed = await state();
    await refuses(forward);
    await q(undoLater);
    await inventory();
    // The old gap is back: this is what the file repairs.
    const { id } = await create("undo probe");
    await archive(true);
    expect(await fire(id)).toEqual({ delivered: 0, failed: 1, error: false });
    expect(await told()).toEqual([]);
    await archive(false);
    await refuses(undoLater);
    const body = await scalar("select pg_get_functiondef('private.dispatch_due_here_reminders(integer)'::regprocedure)");
    await q("savepoint changed");
    await q(body.replace("\nbegin\n", "\nbegin\n  -- another predecessor\n"));
    await expect(q(forward)).rejects.toMatchObject({ code: "55000" });
    await q("rollback to savepoint changed");
    await q(forward);
    await inventory();
    expect(await state()).toEqual(installed);
  }, 90000);

  it("delivers once as the stored owner without a session, keeps history readable and respects live role loss", async () => {
    await mode("staff_only");
    const { id } = await create("authorized delivery");
    expect(await fire(id)).toEqual({ delivered: 1, failed: 0, error: false });
    expect(await status(id)).toBe("delivered");
    const sent = await effects();
    expect(await dispatch()).toEqual({ delivered: 0, failed: 0, error: false });
    expect(await effects()).toEqual(sent);
    const allowed = [users.sender.id, users.admin.id].sort();
    expect((await rows(`select recipient_id from private.channel_here_reminder_deliveries
      where reminder_id=$1 order by recipient_id`, [id])).map((r) => r.recipient_id)).toEqual(allowed);
    expect((await rows(`select user_id from public.member_notifications where user_id=any($1::uuid[])
      and copy_key='reminder.here' order by user_id`,
    [Object.values(users).map((user) => user.id)])).map((r) => r.user_id)).toEqual(allowed);
    expect(await scalar(`select count(*)::int from public.organization_audit_ledger
      where entity_id=$1 and event_type='message.remind_here.delivered'`, [id])).toBe(1);
    const later = await create("lose staff");
    await mode("read_only");
    expect(await history("admin")).toMatchObject([{ id, note: "authorized delivery", mine: false }]);
    expect(await history("sender")).toMatchObject([{ id, mine: true }]);
    for (const name of ["member", "elsewhere", "otherTenant", "noFactor"]) expect(await history(name)).toEqual([]);
    await mode("members");
    await q("delete from public.member_role_chapters where user_id=$1 and role='advisor'", [users.sender.id]);
    await q("delete from public.member_roles where user_id=$1 and role='advisor'", [users.sender.id]);
    expect(await history("sender")).toEqual([]);
    const before = await effects();
    expect(await fire(later.id)).toEqual({ delivered: 0, failed: 1, error: false });
    expect(await effects()).toEqual(before);
  });

  it("rejects retry, requeue and delivery when only the other chapter still grants a role", async () => {
    const actor = users.sender.id;
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [actor, b]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2)", [actor, b]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2) on conflict do nothing", [actor, b]);
    await mode("staff_only");
    const queued = await create("same instant");
    const cancelled = await create("restore");
    await cancel(cancelled.id);
    const change = await journal(cancelled.id);

    await q("delete from public.member_role_chapters where user_id=$1 and chapter_id=$2 and role='advisor'", [actor, a]);
    await q("delete from public.member_roles where user_id=$1 and chapter_id=$2 and role='advisor'", [actor, a]);
    expect(await scalar("select chapter_id from public.member_profiles where id=$1", [actor])).toBe(a);
    expect(await rows("select chapter_id,role from private.effective_chapter_roles where user_id=$1", [actor]))
      .toEqual([{ chapter_id: b, role: "coordinator" }]);
    const unchanged = await snapshot();
    await expect(create("same instant")).rejects.toMatchObject({ code: "42501", detail: "staff-required" });
    await expect(undo(change)).rejects.toMatchObject({ code: "42501", message: "channel staff reminder authority required" });
    expect(await snapshot()).toEqual(unchanged);
    expect(await fire(queued.id)).toEqual({ delivered: 0, failed: 1, error: false });
    expect(await status(queued.id)).toBe("failed");
    expect(await status(cancelled.id)).toBe("cancelled");
    expect(await effects()).toEqual(unchanged.effects);
  });

  it("does not deliver when the feature is withdrawn or the owner's factor disappears", async () => {
    await mode("staff_only");
    const factor = await create("factor removed");
    const disabled = await create("feature off", "admin");
    await q("delete from auth.mfa_factors where user_id=$1", [users.sender.id]);
    let before = await effects();
    expect(await fire(factor.id)).toEqual({ delivered: 0, failed: 1, error: false });
    expect(await effects()).toEqual(before);
    await q(`insert into public.organization_setting_values(organization_id,setting_key,value)
      values($1,'features.messaging.remind_here','false'::jsonb)
      on conflict(organization_id,setting_key) do update set value=excluded.value`, [org]);
    before = await effects();
    expect(await fire(disabled.id)).toEqual({ delivered: 0, failed: 1, error: false });
    expect(await effects()).toEqual(before);
  });

  it("leaves private reminders on readable posts and standalone personal reminders usable in read-only channels", async () => {
    await mode("read_only");
    const mine = await as("member", "select public.create_member_message_reminder('channel',$1,now()+interval '1 day','For me')", [post]);
    expect(await rows("select audience, status from public.member_message_reminders where id=$1", [mine.id]))
      .toEqual([{ audience: "me", status: "pending" }]);
    await as("member", "select public.cancel_member_message_reminder($1)", [mine.id]);
    expect(await status(mine.id)).toBe("cancelled");
    const personal = await as("sender", "select public.save_personal_reminder(null,'Personal','Only me',now()+interval '1 day','none','UTC')");
    await as("sender", "select public.cancel_personal_reminder($1)", [personal.id]);
    expect(await undo(await journal(personal.id))).toMatchObject({ status: "undone" });
    expect(await rows("select audience, status from public.member_message_reminders where id=$1", [personal.id]))
      .toEqual([{ audience: "me", status: "scheduled" }]);
  });

  it("comes off and goes on again: definitions, rights, comments and review entries return, and the old gap with them", async () => {
    const reviews = () => scalar("select md5(string_agg(r::text, ',' order by r::text)) from private.account_lifecycle_trigger_review r");
    await q(laterOff());
    const installed = { catalog: await catalog(), schema: await schemaDigest(db), reviews: await reviews() };
    await mode("read_only");
    await expect(create("undo probe")).rejects.toMatchObject({ code: "42501", hint: "channel-read-only" });
    const texts = () => scalar("select count(*)::int from private.notification_copy where key='reminder.here.not_sent'");
    expect(await texts()).toBe(2);
    await q(undoSql());
    expect(await texts()).toBe(0);
    const undone = await schemaDigest(db);
    expect(Object.keys(undone).filter((kind) => undone[kind] !== installed.schema[kind])).toEqual(["functions", "policies"]); // the file also holds the topic rule
    await inventory();
    expect(await create("undo probe")).toMatchObject({ status: "scheduled" });
    await q("savepoint twice");
    await expect(q(undoSql())).rejects.toMatchObject({ code: "55000" });
    await q("rollback to savepoint twice");
    await q(inTransaction(loadMigrationSql(STEM)));
    expect({ catalog: await catalog(), schema: await schemaDigest(db), reviews: await reviews() }).toEqual(installed);
    expect(await texts()).toBe(2);
    await expect(create("undo probe")).rejects.toMatchObject({ code: "42501", hint: "channel-read-only" });
    await q("savepoint twice");
    await expect(q(inTransaction(loadMigrationSql(STEM)))).rejects.toMatchObject({ code: "55000" });
    await q("rollback to savepoint twice");
  }, 90000);
});
