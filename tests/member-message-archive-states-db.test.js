// @vitest-environment node
// #12620 database slice 1: a per-person archive for direct messages. Archive is
// one viewer's view state; it never changes a message or what anyone else sees.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const MIGRATION = "20261210140100_member_message_archive_states.sql";
const migration = readFileSync(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), "utf8");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("member message archive migration (offline)", () => {
  it("preserves the account exporter byte for byte apart from the one archive domain", () => {
    const body = (sql) => sql.match(/CREATE OR REPLACE FUNCTION private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?\$function\$;/)[0];
    const predecessor = body(readFileSync(new URL("../supabase/migrations/20261113148000_pulse_layout_store.sql", import.meta.url), "utf8"));
    const projection = "\n  || pg_catalog.jsonb_build_object('member_message_archive_states', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('message_id',s.message_id,'state',s.state,'changed_at',s.changed_at) order by s.message_id) from private.member_message_archive_states s where s.viewer_id=p_caller),'[]'::jsonb))";
    const current = body(migration);
    expect(current).toContain(projection);
    expect(current.replace(projection, "")).toBe(predecessor);
  });

  it("never writes a message, its body or any other participant's state", () => {
    const code = migration.replace(/--[^\n]*/g, "");
    expect(code).not.toMatch(/\b(update|delete\s+from|insert\s+into)\s+public\.member_messages\b/i);
    expect(code).not.toMatch(/\bbody\b/i);
    expect(code).toContain("s.viewer_id = caller");
    expect(code).toContain("values (caller, p_message_id, next_state)");
  });

  it("sorts after the migration it was written against", () => {
    expect(MIGRATION > "20261205190813_appointments_workload_reminders_quiet_hours_person_zones.sql").toBe(true);
  });
});

live("member message archive states on an owned disposable database (#12620)", () => {
  let db;
  const f = { org: randomUUID(), people: {}, conv: {}, msg: {} };
  f.chapter = `archive-${f.org}`;

  async function as(name, aal = "aal2") {
    const person = f.people[name];
    await db.query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: person.id, session_id: person.session, role: "authenticated", aal })]);
    await db.query("set local role authenticated");
  }
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  async function attempt(name, sql, args = [], aal = "aal2") {
    await db.query("savepoint attempt");
    try {
      await as(name, aal);
      const value = (await db.query(sql, args)).rows[0]?.v;
      await owner();
      await db.query("release savepoint attempt");
      return { code: "", value };
    } catch (error) {
      await db.query("rollback to savepoint attempt");
      await owner();
      return { code: error.code, message: error.message };
    }
  }
  const states = (name, ids) => attempt(name, "select public.get_member_message_archive_states($1::uuid[]) v", [ids]);
  const setArchived = (name, id, archived, aal) => attempt(name, "select public.set_member_message_archived($1,$2) v", [id, archived], aal);
  const conversationRows = async (conversation) => (await db.query(
    "select to_jsonb(m) row from public.member_messages m where m.conversation_id=$1 order by m.created_at, m.id", [conversation])).rows;
  const readAs = async (name, conversation) => (await attempt(name,
    "select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at, m.id),'[]'::jsonb) v from public.member_messages m where m.conversation_id=$1", [conversation])).value;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "member-message-archive-states-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Archive Local')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Archive Main',$1,$2,9993)", [f.chapter, f.org]);
    for (const name of ["memberA", "memberB", "steward", "admin"]) {
      const id = randomUUID(), session = randomUUID();
      f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, f.chapter, `Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, f.chapter]);
    }
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [f.people.steward.id, f.chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.people.steward.id, f.chapter]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.org, f.people.admin.id]);
    await migrateLegacyStewardFixtures(db);
    for (const member of ["memberA", "memberB"]) {
      f.conv[member] = (await db.query("insert into public.member_conversations(user_id,title,steward_user_id,organization_id) values($1,'Fictional thread',$2,$3) returning id",
        [f.people[member].id, f.people.steward.id, f.org])).rows[0].id;
      f.msg[member] = [];
      for (let i = 0; i < 3; i += 1) {
        const [kind, sender] = i === 1 ? ["steward", f.people.steward.id] : ["member", f.people[member].id];
        f.msg[member].push((await db.query(`insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body,sender_id,created_at)
          values($1,$2,$3,'Fictional sender','Words '||$4,$5,now() - make_interval(mins => $6)) returning id`,
        [f.conv[member], f.people[member].id, kind, `${member}-${i}`, sender, 10 - i])).rows[0].id);
      }
    }
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await owner(); await db.query("rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("gives members a window of 10 and the archive button, everyone holding a role 25 and no button", async () => {
    expect(await states("memberA", [])).toEqual({ code: "", value: { windowSize: 10, canArchive: true, states: [] } });
    expect(await states("steward", [])).toEqual({ code: "", value: { windowSize: 25, canArchive: false, states: [] } });
    expect(await states("admin", [])).toEqual({ code: "", value: { windowSize: 25, canArchive: false, states: [] } });
  });

  it("archives and restores for the member only, leaving every message and every other view unchanged", async () => {
    const [mine, theirs] = f.msg.memberA;
    const before = await conversationRows(f.conv.memberA);
    const stewardBefore = await readAs("steward", f.conv.memberA);
    expect(stewardBefore).toHaveLength(3);

    for (const id of [mine, theirs]) {
      const result = await setArchived("memberA", id, true);
      expect(result.code, result.message).toBe("");
      expect(result.value).toMatchObject({ messageId: id, state: "archived" });
    }
    expect((await states("memberA", f.msg.memberA)).value.states.map((s) => [s.messageId, s.state]).sort())
      .toEqual([[mine, "archived"], [theirs, "archived"]].sort());

    expect(await conversationRows(f.conv.memberA)).toEqual(before);
    expect(await readAs("steward", f.conv.memberA)).toEqual(stewardBefore);
    expect((await states("steward", f.msg.memberA)).value.states).toEqual([]);

    expect((await setArchived("memberA", mine, false)).value).toMatchObject({ messageId: mine, state: "restored" });
    expect((await states("memberA", [mine])).value.states).toEqual([expect.objectContaining({ messageId: mine, state: "restored" })]);
    expect(await conversationRows(f.conv.memberA)).toEqual(before);
  });

  it("refuses archiving by hand to anyone holding a role, but lets them bring a message back for themselves", async () => {
    const [first] = f.msg.memberA;
    expect((await setArchived("steward", first, true)).code).toBe("42501");
    // An organization administrator is not a reader of a member's private
    // conversation, so the shared read check refuses first.
    expect((await setArchived("admin", first, true)).code).toBe("22023");
    expect((await setArchived("admin", first, false)).code).toBe("22023");
    expect((await setArchived("memberA", first, true)).code).toBe("");
    const restored = await setArchived("steward", first, false);
    expect(restored.code, restored.message).toBe("");
    expect((await states("steward", [first])).value.states).toEqual([expect.objectContaining({ state: "restored" })]);
    expect((await states("memberA", [first])).value.states).toEqual([expect.objectContaining({ state: "archived" })]);
  });

  it("gives an outsider the same refusal as a missing message and none of another person's states", async () => {
    const [first] = f.msg.memberA;
    await setArchived("memberA", first, true);
    expect((await setArchived("memberB", first, true)).code).toBe("22023");
    expect((await setArchived("memberB", first, false)).code).toBe("22023");
    expect((await setArchived("memberB", randomUUID(), true)).code).toBe("22023");
    expect((await states("memberB", [first])).value.states).toEqual([]);
  });

  it("requires a full session and bounds the read", async () => {
    const [first] = f.msg.memberA;
    expect((await setArchived("memberA", first, true, "aal1")).code).toBe("42501");
    expect((await attempt("memberA", "select public.get_member_message_archive_states($1::uuid[]) v", [[first]], "aal1")).code).toBe("42501");
    expect((await states("memberA", Array.from({ length: 1001 }, () => randomUUID()))).code).toBe("22023");
    expect((await attempt("memberA", "select public.get_member_message_archive_states(null) v")).code).toBe("22023");
    expect((await setArchived("memberA", first, null)).code).toBe("22023");
  });

  it("refuses a message held by a learning-period removal", async () => {
    const [first] = f.msg.memberA;
    await db.query("update public.member_messages set learning_removal_held_at=now() where id=$1", [first]);
    expect((await setArchived("memberA", first, true)).code).toBe("22023");
  });

  it("keeps the table closed to the Data API, and owner-only even under a temporary grant", async () => {
    const [first] = f.msg.memberA;
    await setArchived("memberA", first, true);
    expect((await attempt("memberA", "select count(*)::int v from private.member_message_archive_states")).code).toBe("42501");
    await db.query("grant select,insert,update,delete on private.member_message_archive_states to authenticated");
    expect(await attempt("memberA", "select count(*)::int v from private.member_message_archive_states")).toEqual({ code: "", value: 1 });
    for (const name of ["steward", "admin", "memberB"]) {
      expect(await attempt(name, "select count(*)::int v from private.member_message_archive_states where viewer_id=$1", [f.people.memberA.id])).toEqual({ code: "", value: 0 });
      expect(await attempt(name, "with changed as (update private.member_message_archive_states set state='restored' where viewer_id=$1 returning 1) select count(*)::int v from changed", [f.people.memberA.id])).toEqual({ code: "", value: 0 });
      expect((await attempt(name, "insert into private.member_message_archive_states(viewer_id,message_id,state) values($1,$2,'archived')", [f.people.memberA.id, first])).code).toBe("42501");
    }
  });

  it("exports the caller's own states and removes them with the message or the account", async () => {
    const [first, second] = f.msg.memberA;
    await setArchived("memberA", first, true);
    await setArchived("steward", second, false);
    const exported = (await db.query("select private.account_lifecycle_export_additional_domains($1) -> 'member_message_archive_states' v", [f.people.memberA.id])).rows[0].v;
    expect(exported).toEqual([expect.objectContaining({ message_id: first, state: "archived" })]);
    const manifest = (await db.query("select delete_disposition, export_disposition, export_columns from private.account_lifecycle_manifest where schema_name='private' and table_name='member_message_archive_states'")).rows;
    expect(manifest).toEqual([{ delete_disposition: "cascade", export_disposition: "included", export_columns: ["message_id", "state", "changed_at"] }]);
    const cascades = (await db.query(`select confrelid::regclass::text parent, confdeltype from pg_constraint
      where conrelid='private.member_message_archive_states'::regclass and contype='f' order by 1`)).rows;
    expect(cascades).toEqual([{ parent: "auth.users", confdeltype: "c" }, { parent: "member_messages", confdeltype: "c" }]);
  });
});
