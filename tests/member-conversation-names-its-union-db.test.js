// @vitest-environment node
// #15989: for a member of several unions, public.get_my_steward_conversation_unions()
// names the union of each of their own conversations with Stewards and says whether a
// Steward there could read a message now, exactly as the send decides it. On a
// disposable database; fictional people; each test is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn, undoText } from "./helpers/files-standing-on.js";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const STEM = "channel_reminders_conversation_unions_and_topic_rule";
const SIG = "public.get_my_steward_conversation_unions()";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const undoSql = () => inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(STEM)}`, import.meta.url), "utf8"));
// #16097 with #16077 stands on this file and changes the reminder job once more: it comes off first.
// What stands on that one (#16791 and later) comes off before it.
const PORTIONS = "event_poll_and_minutes_notices_in_portions";
const laterOff = () => [...filesStandingOn(PORTIONS), findMigrationName(PORTIONS)].map((name) => inTransaction(undoText(name))).join("\n");

it("is one of the required database proofs", () => { expect(PROOF_FILES).toContain("tests/member-conversation-names-its-union-db.test.js"); });

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("the union of a member's own conversations on an owned disposable database", () => {
  const tag = randomUUID().slice(0, 8);
  const NAMES = { harbor: `Fictional Harbor Local ${tag}`, valley: `Fictional Valley Local ${tag}` };
  const unions = { harbor: randomUUID(), valley: randomUUID() }, chapters = { harbor: `cu-harbor-${tag}`, valley: `cu-valley-${tag}` };
  let db, users;
  const claims = (user, aal = "aal2") => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal }) : ""]);
  async function call(name, sql, args = [], aal) {
    await db.query("savepoint door");
    try {
      await claims(users[name], aal);
      await db.query("set local role authenticated");
      const { rows } = await db.query(sql, args);
      await db.query("reset role"); await claims(null);
      await db.query("release savepoint door");
      return rows[0].v;
    } catch (error) {
      await db.query("rollback to savepoint door; release savepoint door");
      throw error;
    }
  }
  const answers = (name, aal) => call(name, `select ${SIG} v`, [], aal);
  const about = async (name, id) => {
    const row = (await answers(name)).find((entry) => entry.conversationId === id);
    if (row) expect(Object.keys(row).sort()).toEqual(["conversationId", "stewardCanRead", "union"]);
    return row && [row.union, row.stewardCanRead];
  };
  const join = async (name, union) => {
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [unions[union], users[name].id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[name].id, chapters[union]]);
  };
  const open = async (name, union) => {
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, chapters[union]]);
    await db.query("update public.member_chapter_memberships set last_selected_at=clock_timestamp() where user_id=$1 and chapter_id=$2", [users[name].id, chapters[union]]);
  };
  async function person(name, places, role) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    for (const place of places) await join(name, place);
    await open(name, places[0]);
    await db.query("update public.member_profiles set full_name=$2 where id=$1", [user.id, `Fictional ${name}`]);
    if (role) for (const table of ["member_roles", "member_role_chapters"]) await db.query(`insert into public.${table}(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing`, [user.id, role, chapters[places[0]]]);
  }
  const noSteward = async (name) => { for (const table of ["member_role_chapters", "member_roles"]) await db.query(`delete from public.${table} where user_id=$1`, [users[name].id]); };
  const start = async (name, union, words) => { await open(name, union); return (await call(name, "select public.start_member_conversation($1) v", [words])).conversationId; };
  // The send itself, taken back: true when it is stored, false when no Steward could read it.
  async function sends(name, id) {
    await db.query("savepoint sending");
    try { await call(name, "select public.send_member_message($1,$2) v", [id, `Fictional words ${randomUUID()}`]); return true; }
    catch (error) { expect(error).toMatchObject({ code: "22023", detail: "no_steward_assigned" }); return false; }
    finally { await db.query("rollback to savepoint sending; release savepoint sending"); }
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "conversation-union-proof" });
    await db.connect();
    await db.query("begin"); await db.query("set local statement_timeout='60s'");
    users = {};
    for (const union of ["harbor", "valley"]) {
      await db.query("insert into public.organizations(id,slug,name,kind) values($1,$2,$3,'union')", [unions[union], chapters[union], NAMES[union]]);
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9971)", [chapters[union], unions[union]]);
    }
    await person("harborSteward", ["harbor"], "steward");
    await person("valleySteward", ["valley"], "steward");
    await person("member", ["harbor", "valley"]);
    await person("other", ["harbor", "valley"]);
    await person("single", ["valley"]);
    // The member was in Harbor first, then in both.
    for (const name of ["member", "other"]) {
      await db.query("update public.organization_memberships set created_at=now()-interval '300 days' where user_id=$1 and organization_id=$2", [users[name].id, unions.harbor]);
      await db.query("update public.organization_memberships set created_at=now()-interval '100 days' where user_id=$1 and organization_id=$2", [users[name].id, unions.valley]);
    }
    users.harborThread = await start("member", "harbor", "Fictional Harbor words");
    users.valleyThread = await start("member", "valley", "Fictional Valley words");
  }, 90000);
  beforeEach(() => db.query("savepoint scenario"));
  afterEach(() => db.query("rollback to savepoint scenario; release savepoint scenario"));
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it.each(["harbor", "valley"])("names both unions, whichever is open (%s)", async (union) => {
    await open("member", union);
    expect(await answers("member")).toHaveLength(2);
    expect(await about("member", users.harborThread)).toEqual([NAMES.harbor, true]);
    expect(await about("member", users.valleyThread)).toEqual([NAMES.valley, true]);
  });

  it.each(["harbor", "valley"])("says what the send decides when Harbor has no Steward left, with %s open", async (union) => {
    await open("member", union);
    expect(await sends("member", users.harborThread)).toBe(true);
    await noSteward("harborSteward");
    expect(await about("member", users.harborThread)).toEqual([NAMES.harbor, false]);
    expect(await sends("member", users.harborThread)).toBe(false);
    expect(await about("member", users.valleyThread)).toEqual([NAMES.valley, true]);
    expect(await sends("member", users.valleyThread)).toBe(true);
  });

  it("says of a conversation with one named Steward whether anybody there can open it", async () => {
    await open("member", "harbor");
    const named = (await call("member", "select public.start_member_steward_conversation($1,'Fictional words') v", [users.harborSteward.id])).conversationId;
    await open("member", "valley");
    expect(await about("member", named)).toEqual([NAMES.harbor, true]);
    await noSteward("harborSteward");
    expect(await about("member", named)).toEqual([NAMES.harbor, false]);
    expect(await sends("member", named)).toBe(true); // stored; it waits for a Steward
  });

  it("still names the union a member left, and agrees with the send there", async () => {
    await open("member", "valley");
    // Written while they were a member there; the whole test runs at one instant.
    await db.query("update public.member_conversations set created_at=now()-interval '200 days' where id=$1", [users.harborThread]);
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [users.member.id, unions.harbor]);
    const [union, canRead] = await about("member", users.harborThread);
    expect(union).toBe(NAMES.harbor);
    expect(canRead).toBe(false);
    expect(await sends("member", users.harborThread)).toBe(canRead);
  });

  it("places a conversation without a recorded union by its date, and names none when that cannot tell", async () => {
    await db.query("update public.member_conversations set organization_id=null,created_at=now()-interval '200 days' where id=$1", [users.harborThread]);
    await open("member", "valley");
    expect(await about("member", users.harborThread)).toEqual([NAMES.harbor, true]);
    // From a time in both unions: the first one, and only while it is open.
    await db.query("update public.member_conversations set created_at=now()-interval '50 days' where id=$1", [users.harborThread]);
    expect(await about("member", users.harborThread)).toEqual([null, false]);
    expect(await sends("member", users.harborThread)).toBe(false);
    await open("member", "harbor");
    expect(await about("member", users.harborThread)).toEqual([NAMES.harbor, true]);
  });

  it("answers for nobody else's conversation, and with nothing for a member of one union", async () => {
    const theirs = await start("other", "valley", "Other fictional words");
    expect((await answers("other")).map((row) => row.conversationId)).toEqual([theirs]);
    expect((await answers("member")).map((row) => row.conversationId).sort()).toEqual([users.harborThread, users.valleyThread].sort());
    await start("single", "valley", "Single fictional words");
    expect(await answers("single")).toEqual([]);
    expect(await answers("harborSteward")).toEqual([]);
    const said = JSON.stringify(await answers("member"));
    for (const steward of ["harborSteward", "valleySteward"]) for (const secret of [users[steward].id, `Fictional ${steward}`]) expect(said).not.toContain(secret);
    for (const id of [...Object.values(unions), ...Object.values(chapters)]) expect(said).not.toContain(id);
  });

  it("asks for the second factor and is closed to everybody who is not signed in", async () => {
    await expect(answers("member", "aal1")).rejects.toMatchObject({ code: "42501" });
    for (const [role, may] of [["authenticated", true], ["anon", false], ["service_role", false]]) {
      expect((await db.query("select has_function_privilege($1::name,$2::regprocedure,'execute') v", [role, SIG])).rows[0].v, role).toBe(may);
    }
  });

  it("comes off and goes on again, and refuses a second time and a changed rule", async () => {
    await db.query(laterOff());
    const before = await schemaDigest(db);
    const refused = async (sql) => {
      await db.query("savepoint no");
      await expect(db.query(sql)).rejects.toMatchObject({ code: "55000" });
      await db.query("rollback to savepoint no; release savepoint no");
    };
    await refused(inTransaction(loadMigrationSql(STEM)));
    await db.query(undoSql());
    expect((await db.query("select to_regprocedure($1) v", [SIG])).rows[0].v).toBeNull();
    await refused(undoSql());
    await db.query("savepoint changed");
    await db.query("do $d$ begin execute replace(pg_get_functiondef('private.item_union(uuid,uuid,timestamptz)'::regprocedure), 'possible uuid[];', 'possible uuid[]; -- changed'); end $d$");
    await refused(inTransaction(loadMigrationSql(STEM)));
    await db.query("rollback to savepoint changed");
    await db.query(inTransaction(loadMigrationSql(STEM)));
    expect(await schemaDigest(db)).toEqual(before);
  }, 60000);
});
