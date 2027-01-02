// @vitest-environment node
//
// #15572: the App feedback reads share the message and case gate, a restricted
// PIN session is given no destination, and expired tickets are found by index.
// Readers in separate transactions can only see a committed release, so this
// file commits its own fictional people, one fictional message and an open
// release on an owned disposable database, and closes and removes them in
// afterAll. Every read, write and setting under test is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fictionalReleaseStamp as stamp } from "./helpers/fictional-release.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { connectLocal } from "./helpers/local-lifecycle-contention.mjs";
import { createFeedbackFixture, feedbackQuery, useFeedbackTicket } from "./helpers/app-feedback-dispatch.js";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const forward = loadMigrationSql("app_feedback_reads_shared_lock");
const boundary = loadMigrationSql("app_feedback_dispatch_boundary");
const inverse = readFileSync(new URL("../supabase/rollback/20261221028000_app_feedback_reads_shared_lock.sql", import.meta.url), "utf8");
const flat = (sql) => stripComments(sql).replace(/\s+/gu, " ").trim();
const body = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const definition = (sql, name) => sql.match(new RegExp(`create (?:or replace )?function public\\.${name}\\([\\s\\S]*?\\$fn\\$;`, "u"))[0].replace("create or replace", "create");
const CHANGED = ["dispatch_app_feedback", "get_app_feedback_destination", "issue_feedback_dispatch"];
const READS = ["get_my_app_feedback_context", "get_my_app_feedback", "get_operator_app_feedback"];
const WRITES = ["send_app_feedback", "mark_operator_app_feedback_read"];

describe("app feedback reads migration", () => {
  it("replaces exactly the three functions, in one transaction, and leaves grants and the switch alone", () => {
    for (const sql of [forward, inverse]) {
      expect(sourceTransactionProblem(sql)).toBeNull();
      expect([...flat(sql).matchAll(/create or replace function public\.([a-z_]+)\(/gu)].map((match) => match[1])).toEqual(CHANGED);
      expect(flat(sql)).not.toMatch(/\b(?:grant|revoke|drop|alter|truncate)\b|\bupdate private\b/iu);
    }
  });

  it("restores the exact bodies of the boundary migration on rollback", () => {
    for (const name of CHANGED) {
      expect(definition(inverse, name), name).toBe(definition(boundary, name));
      expect(definition(forward, name), name).not.toBe(definition(boundary, name));
    }
  });

  it("chooses the gate before any other statement, exclusive unless the operation is one of the three reads", () => {
    const list = READS.map((name) => `'${name}'`).join(", ");
    expect(flat(forward)).toContain(`declare permit private.feedback_dispatch%rowtype; begin if p_operation in (${list}) then perform private.lock_case_graph_read(); else perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]); end if;`);
  });
});

const url = process.env.SUPABASE_DB_URL;
const live = url ? describe : describe.skip;

live("app feedback reads on the shared gate", () => {
  const { dispatchFeedback, enableFeedbackFixture, feedbackTicket } = createFeedbackFixture(stamp);
  const org = randomUUID(), chapter = `feedback-reads-${org}`;
  const people = Object.fromEntries(["member", "other", "operator"].map((name) => [name, { id: randomUUID(), session: randomUUID() }]));
  const EXCLUSIVE = "select private.lock_case_graph(array[]::uuid[], array[]::uuid[])";
  const ARGS = {
    get_my_app_feedback_context: { p_organization_id: org, p_chapter_id: chapter, p_role: "member" },
    get_my_app_feedback: {},
    get_operator_app_feedback: {},
    send_app_feedback: {
      p_body: "Fictional words", p_screen: "Member voice", p_platform: "web", p_app_version: "proof", p_device: "Desktop",
      p_system: "Fictional system", p_browser: "Fictional browser", p_language: "en", p_organization_id: org, p_chapter_id: chapter,
      p_role: "member", p_reply_allowed: false, p_client_key: randomUUID(),
    },
    mark_operator_app_feedback_read: { p_id: randomUUID() },
  };
  const message = ARGS.mark_operator_app_feedback_read.p_id;
  const callerOf = (operation) => (operation.includes("operator") ? people.operator : people.member);
  let setup;
  let open = [];

  async function transaction(label) {
    const client = await connectLocal(url, label);
    open.push(client);
    await client.query("begin");
    await client.query("set local lock_timeout = '200ms'");
    return client;
  }
  const run = (client, operation, caller = callerOf(operation)) => dispatchFeedback(client, caller, operation, ARGS[operation]);
  const gates = async (client) => (await client.query("select mode from pg_locks where pid = pg_backend_pid() and locktype = 'advisory' and granted order by mode")).rows.map((row) => row.mode);
  const attempt = async (client, sql) => {
    await client.query("savepoint attempt");
    try { await client.query(sql); return "ok"; } catch (error) { await client.query("rollback to savepoint attempt"); return error.code; }
  };
  const one = async (client, sql, values = []) => (await client.query(sql, values)).rows[0];

  beforeAll(async () => {
    setup = await connectLocal(url, "feedback-reads-fixture");
    await setup.query("begin");
    await setup.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional Reads Union')", [org, chapter]);
    await setup.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Cedar',$1,$2,9995)", [chapter, org]);
    for (const [name, person] of Object.entries(people)) {
      await setup.query("insert into auth.users(id,email) values($1,$2)", [person.id, `${person.id}@example.invalid`]);
      await setup.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [person.session, person.id]);
      await setup.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), person.id]);
      if (name === "operator") {
        await setup.query("insert into private.compass_platform_operators(user_id,granted_note) values($1,'app feedback reads proof')", [person.id]);
        continue;
      }
      await setup.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, person.id]);
      await setup.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [person.id, chapter]);
      await setup.query("update public.member_profiles set chapter_id=$2 where id=$1", [person.id, chapter]);
    }
    await setup.query(`insert into private.app_feedback(id,sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name)
      values($1,$2,'Fictional words','Member voice','web','proof','Desktop','Fictional system','Fictional browser','en','member','Fictional Reads Union')`, [message, people.member.id]);
    await enableFeedbackFixture(setup);
    await setup.query("commit");
  }, 60_000);

  afterEach(async () => {
    const clients = open;
    open = [];
    for (const client of clients) {
      await client.query("rollback").catch(() => {});
      await client.end().catch(() => {});
    }
  });

  afterAll(async () => {
    if (!setup) return;
    await setup.query("rollback").catch(() => {});
    // The switch goes off first: only an off release may be reversed.
    await setup.query("update private.app_feedback_release set enabled = false where singleton");
    await setup.query("update private.app_feedback_release set chapter_retired = false, approved_pack = null where singleton");
    await setup.query("update public.organizations set status='archived' where id=$1", [org]);
    for (const person of Object.values(people)) await setup.query("delete from auth.users where id=$1", [person.id]);
    await setup.query("delete from private.dues_financial_identity_selections where organization_id=$1", [org]);
    await setup.query("delete from public.dues_member_subjects where organization_id=$1", [org]);
    await setup.query("delete from public.chapters where id=$1", [chapter]);
    await setup.query("delete from public.organizations where id=$1", [org]);
    await setup.end();
  }, 60_000);

  it("runs the three reads side by side, beside another shared-lock reader, while a writer waits", async () => {
    const neighbour = await transaction("feedback-reads-neighbour");
    await neighbour.query("select private.lock_case_graph_read()");
    // Each transaction stays open after its read, so its locks are still held.
    const readers = [];
    for (const [operation, caller] of [...READS.map((name) => [name, callerOf(name)]), ["get_my_app_feedback", people.other]]) {
      const client = await transaction(`feedback-read-${readers.length}`);
      expect(await run(client, operation, caller), operation).toMatchObject({ ok: true, rows: [{ r: { released: true } }] });
      expect(await gates(client), operation).toEqual(["ShareLock", "ShareLock"]);
      readers.push(client);
    }
    const writer = await transaction("feedback-reads-writer");
    expect(await attempt(writer, EXCLUSIVE)).toBe("55P03");
    for (const client of [neighbour, ...readers]) await client.query("rollback");
    expect(await attempt(writer, EXCLUSIVE)).toBe("ok");
  }, 60_000);

  it("keeps sending and marking read exclusive: each waits for an open read, and an open read waits for each", async () => {
    for (const operation of WRITES) {
      const reader = await transaction("feedback-open-read");
      expect(await run(reader, "get_my_app_feedback")).toMatchObject({ ok: true });
      const writer = await transaction("feedback-open-write");
      expect(await run(writer, operation), operation).toMatchObject({ ok: false, code: "55P03" });
      expect(await gates(writer), operation).toEqual([]);
      await reader.query("rollback");

      expect(await run(writer, operation), operation).toMatchObject({ ok: true, rows: [{ r: { id: expect.any(String) } }] });
      const modes = await gates(writer);
      expect(modes.filter((mode) => mode === "ExclusiveLock").length, operation).toBeGreaterThanOrEqual(2);
      const late = await transaction("feedback-late-read");
      expect(await run(late, "get_my_app_feedback"), operation).toMatchObject({ ok: false, code: "55P03" });
      await writer.query("rollback");
      await late.query("rollback");
    }
  }, 60_000);

  it("takes the gate before it looks at the ticket or the caller", async () => {
    const reader = await transaction("feedback-gate-reader");
    await reader.query("select private.lock_case_graph_read()");
    const caller = await transaction("feedback-gate-caller");
    const without = (operation, who) => useFeedbackTicket(caller, randomUUID(), operation, {}, who);
    // Beside a reader, the reads reach their refusal and everything else waits.
    for (const operation of READS) expect(await without(operation, people.operator), operation).toMatchObject({ ok: false, code: "42501" });
    for (const operation of [...WRITES, "delete_everything", null]) {
      for (const who of [people.operator, { role: "authenticated" }]) expect(await without(operation, who), String(operation)).toMatchObject({ ok: false, code: "55P03" });
    }
    await reader.query("rollback");
    // Beside a writer, the reads wait too.
    await reader.query("begin");
    await reader.query(EXCLUSIVE);
    for (const operation of READS) expect(await without(operation, { role: "authenticated" }), operation).toMatchObject({ ok: false, code: "55P03" });
  }, 60_000);

  it("gives a restricted PIN session no destination, and a full session of the same person its own", async () => {
    const client = await transaction("feedback-pin");
    const { member } = people;
    const full = { ...member, session: randomUUID() };
    const ask = async (who) => {
      const answer = await feedbackQuery(client, "select public.get_app_feedback_destination() r", [], who);
      expect(answer.ok, answer.message).toBe(true);
      return answer.rows[0].r;
    };
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [full.session, full.id]);
    await client.query("update public.platform_setting_definitions set release_at=null where key='features.security.member_pin_restricted_sessions'");
    const restrict = (value) => client.query(`insert into public.organization_setting_values(organization_id,setting_key,value)
      values ($1,'features.security.member_pin_restricted_sessions',$2::jsonb)
      on conflict(organization_id,setting_key) do update set value=excluded.value`, [org, JSON.stringify(value)]);
    await restrict(true);
    expect(await ask(member)).toBe("developers");
    await client.query("insert into private.member_pin_sessions(session_id,user_id) values ($1,$2)", [member.session, member.id]);
    expect(await ask(member)).toBeNull();
    expect(await ask(full)).toBe("developers");
    expect(await ask(people.other)).toBe("developers");
    // A union that does not restrict PIN sessions keeps the destination.
    await restrict(false);
    expect(await ask(member)).toBe("developers");
  }, 60_000);

  it("finds expired tickets through the expiry index and removes only those", async () => {
    const client = await transaction("feedback-expiry");
    const minted = await feedbackTicket(client, "get_my_app_feedback");
    await client.query(`insert into private.feedback_dispatch(operation,pack,generation,expires_at)
      select 'get_my_app_feedback','{}','proof', clock_timestamp() + case when n <= 3 then interval '-1 second' else interval '1 hour' end from generate_series(1,5000) n`);
    await client.query("analyze private.feedback_dispatch");
    const scans = () => one(client, "select seq_scan::int as seq, idx_scan::int as idx from pg_stat_xact_all_tables where relid='private.feedback_dispatch'::regclass");
    const before = await scans();
    const next = await feedbackTicket(client, "get_my_app_feedback");
    const after = await scans();
    expect(after.seq).toBe(before.seq);
    expect(after.idx).toBeGreaterThan(before.idx);
    expect(await one(client, "select count(*)::int n, count(*) filter (where id = any($1::uuid[]))::int kept from private.feedback_dispatch", [[minted, next]])).toEqual({ n: 4999, kept: 2 });
  }, 60_000);

  it("rolls back only while off, restores the boundary bodies, and reapplies to the same state", async () => {
    const client = await transaction("feedback-rollback");
    await client.query("set local lock_timeout = '5s'");
    const state = async () => (await client.query(`select p.oid::regprocedure::text as signature, md5(p.prosrc) as source, md5(pg_get_functiondef(p.oid)) as definition, p.proacl::text as acl
      from pg_proc p where p.pronamespace='public'::regnamespace and p.proname = any($1::text[]) order by 1`, [CHANGED])).rows;
    const refused = (sql) => feedbackQuery(client, sql);
    const installed = await state();
    expect(installed.map((row) => row.signature.split("(")[0])).toEqual(CHANGED);

    expect(await refused(body(inverse))).toMatchObject({ ok: false, code: "55000", message: "app feedback release must be off" });
    await client.query("update private.app_feedback_release set enabled = false where singleton");
    // Neither file runs twice, or over a body it does not know.
    expect(await refused(body(forward))).toMatchObject({ ok: false, code: "55000" });
    await client.query(body(inverse));
    const restored = await state();
    for (const [index, row] of restored.entries()) {
      expect(row.acl).toBe(installed[index].acl);
      expect(row.source).not.toBe(installed[index].source);
    }
    expect(await refused(body(inverse))).toMatchObject({ ok: false, code: "55000" });

    // The predecessor is the fault this record is about: two reads cannot overlap.
    await client.query("update private.app_feedback_release set enabled = true where singleton");
    expect(await run(client, "get_my_app_feedback")).toMatchObject({ ok: true });
    expect(await gates(client)).toContain("ExclusiveLock");

    await client.query(body(forward));
    expect(await state()).toEqual(installed);
  }, 60_000);
});
