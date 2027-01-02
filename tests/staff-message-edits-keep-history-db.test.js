// @vitest-environment node
// #12629: a message written as staff is part of the union's record, so an edit
// keeps every earlier version; a member's own message keeps none. Earlier
// versions are destroyed with the body by private.redact_member_message_row.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const MIGRATION = readdirSync(new URL("../supabase/migrations/", import.meta.url)).find((name) => name.endsWith("_staff_message_edits_keep_history.sql"));
const migration = readFileSync(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), "utf8");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("staff message edit history migration (offline)", () => {
  it("changes the edit function only by keeping the replaced text of a non-member message", () => {
    const body = (sql) => sql.match(/create or replace function public\.edit_member_message\(p_message_id uuid, p_body text\)[\s\S]*?\n\$function\$;/)[0];
    const predecessor = body(readFileSync(new URL("../supabase/migrations/20261104111500_learning_period_messages_notices_invites_exports.sql", import.meta.url), "utf8"));
    const current = body(migration);
    const stripped = current
      .replace("declare state jsonb; prior_body text; prior_kind text; clean text", "declare state jsonb; clean text")
      .replace(/ {4}-- #12629:[\s\S]*? {4}end if;\n/, "");
    expect(stripped).toBe(predecessor);
    expect(current).toContain("if prior_kind is distinct from 'member' and prior_body is distinct from clean then");
  });

  it("makes the one body-destroying path destroy the earlier versions too", () => {
    const row = migration.match(/create or replace function private\.redact_member_message_row\([\s\S]*?\n\$function\$;/)[0];
    expect(row).toContain("delete from private.member_message_revisions r where r.message_id = message_row.id;");
    expect(row.indexOf("member_message_under_legal_hold")).toBeLessThan(row.indexOf("delete from private.member_message_revisions"));
  });

  it("binds both re-emitted functions to their exact predecessors", () => {
    expect(migration).toContain("pg_get_functiondef('public.edit_member_message(uuid,text)'::regprocedure)) is distinct from '");
    expect(migration).toContain("pg_get_functiondef('private.redact_member_message_row(uuid,text,uuid)'::regprocedure)) is distinct from '");
  });

  it("sorts after the migration it was written against", () => {
    expect(MIGRATION > "20261205214717_sign_in_method_linked_notice.sql").toBe(true);
  });

  // A later migration that re-emits the function (20261206104020 moves its
  // gate) must carry the delete too, or it would bring the copies back.
  it("keeps the delete in the newest definition of private.redact_member_message_row", () => {
    const dir = new URL("../supabase/migrations/", import.meta.url);
    const definitions = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()
      .map((name) => [name, readFileSync(new URL(name, dir), "utf8").match(/create (?:or replace )?function private\.redact_member_message_row\([\s\S]*?\n\$function\$;/)?.[0]])
      .filter(([, row]) => row);
    const [newest, row] = definitions.at(-1);
    expect(newest >= MIGRATION, newest).toBe(true);
    expect(row, newest).toContain("delete from private.member_message_revisions r where r.message_id = message_row.id;");
    expect(row.indexOf("member_message_under_legal_hold")).toBeLessThan(row.indexOf("delete from private.member_message_revisions"));
  });
});

live("staff message edit history on an owned disposable database (#12629)", () => {
  let db;
  const f = { org: randomUUID(), people: {}, msg: {} };
  f.chapter = `revisions-${f.org}`;

  async function attempt(name, sql, args = []) {
    const person = f.people[name];
    await db.query("savepoint attempt");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)",
        [JSON.stringify({ sub: person.id, session_id: person.session, role: "authenticated", aal: "aal2" })]);
      await db.query("set local role authenticated");
      const value = (await db.query(sql, args)).rows[0]?.v;
      await db.query("reset role");
      await db.query("release savepoint attempt");
      return { code: "", value };
    } catch (error) {
      await db.query("rollback to savepoint attempt");
      await db.query("reset role");
      return { code: error.code, message: error.message };
    }
  }
  const edit = (name, id, text) => attempt(name, "select public.edit_member_message($1,$2) v", [id, text]);
  const history = (name, id) => attempt(name, "select public.list_member_message_revisions($1) v", [id]);
  const stored = async (id) => (await db.query("select revision, body, edited_by from private.member_message_revisions where message_id=$1 order by revision", [id])).rows;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "staff-message-edits-keep-history-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Revisions Local')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Revisions Main',$1,$2,9995)", [f.chapter, f.org]);
    for (const name of ["member", "steward", "outsider"]) {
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
    await migrateLegacyStewardFixtures(db);
    const m = f.people.member.id;
    f.conv = (await db.query("insert into public.member_conversations(user_id,title,steward_user_id,organization_id) values($1,'Fictional thread',$2,$3) returning id",
      [m, f.people.steward.id, f.org])).rows[0].id;
    // Only the newest message of a conversation is editable, by its sender,
    // for 15 minutes: the steward reply is the newest here.
    // An insert trigger stamps sender_id from the session, so each row is
    // written under its sender's claims (still as the fixture owner).
    const message = async (kind, sender, text, minutesAgo) => {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: sender, role: "authenticated" })]);
      const id = (await db.query(`insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body,sender_id,created_at)
        values($1,$2,$3,'Fictional sender',$4,$5,clock_timestamp() - make_interval(mins => $6)) returning id`, [f.conv, m, kind, text, sender, minutesAgo])).rows[0].id;
      await db.query("select set_config('request.jwt.claims','',true)");
      return id;
    };
    f.msg.own = await message("member", m, "Original member words", 2);
    f.msg.reply = await message("steward", f.people.steward.id, "Original steward advice", 1);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("reset role"); await db.query("rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("keeps every earlier version of a staff-written message across edits", async () => {
    const first = await edit("steward", f.msg.reply, "Corrected advice");
    expect(first.code, first.message).toBe("");
    expect(first.value).toMatchObject({ body: "Corrected advice" });
    expect((await edit("steward", f.msg.reply, ".")).code).toBe("");
    expect(await stored(f.msg.reply)).toEqual([
      { revision: 1, body: "Original steward advice", edited_by: f.people.steward.id },
      { revision: 2, body: "Corrected advice", edited_by: f.people.steward.id },
    ]);
    expect((await edit("steward", f.msg.reply, ".")).code).toBe("");
    expect(await stored(f.msg.reply)).toHaveLength(2);
  });

  it("refuses an empty or blank edit and keeps the message", async () => {
    for (const text of ["", "   \n\t "]) {
      expect((await edit("steward", f.msg.reply, text)).code).toBe("22023");
    }
    expect((await db.query("select body from public.member_messages where id=$1", [f.msg.reply])).rows[0].body).toBe("Original steward advice");
    expect(await stored(f.msg.reply)).toEqual([]);
  });

  it("keeps no history of a member's own message", async () => {
    await db.query("update public.member_messages set created_at = clock_timestamp() - interval '3 minutes' where id=$1", [f.msg.reply]);
    const result = await edit("member", f.msg.own, "Changed member words");
    expect(result.code, result.message).toBe("");
    expect(await stored(f.msg.own)).toEqual([]);
  });

  it("lets every reader of the message read its earlier versions, and nobody else", async () => {
    await edit("steward", f.msg.reply, "Corrected advice");
    for (const name of ["member", "steward"]) {
      const result = await history(name, f.msg.reply);
      expect(result.code, `${name}: ${result.message}`).toBe("");
      expect(result.value.revisions).toEqual([expect.objectContaining({ revision: 1, body: "Original steward advice" })]);
    }
    expect((await history("outsider", f.msg.reply)).code).toBe("22023");
    expect((await history("outsider", randomUUID())).code).toBe("22023");
    await db.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [f.people.member.session, f.people.member.id]);
    expect(await history("member", f.msg.reply)).toMatchObject({ code: "42501", message: "step-up required" });
  });

  it("destroys the earlier versions with the body, and a preservation order keeps both", async () => {
    await edit("steward", f.msg.reply, "Corrected advice");
    await db.query("insert into public.member_message_legal_holds(conversation_id,organization_id,reason_code,placed_by) values($1,$2,'arbitration',$3)",
      [f.conv, f.org, f.people.steward.id]);
    await db.query("savepoint held");
    await expect(db.query("select private.redact_member_message_row($1,'retention_expired',null)", [f.msg.reply])).rejects.toMatchObject({ code: "42501" });
    await db.query("rollback to savepoint held");
    expect(await stored(f.msg.reply)).toHaveLength(1);
    await db.query("update public.member_message_legal_holds set released_at=now(), released_by=$2 where conversation_id=$1", [f.conv, f.people.steward.id]);
    expect((await db.query("select private.redact_member_message_row($1,'retention_expired',null) as r", [f.msg.reply])).rows[0].r).toBe(true);
    expect(await stored(f.msg.reply)).toEqual([]);
    expect((await db.query("select body from public.member_messages where id=$1", [f.msg.reply])).rows[0].body).toBe("");
  });

  it("destroys the earlier versions when the account is closed", async () => {
    await edit("steward", f.msg.reply, "Corrected advice");
    expect(await stored(f.msg.reply)).toHaveLength(1);
    expect((await db.query("select private.redact_member_message_row($1,'account_closed',null) as r", [f.msg.reply])).rows[0].r).toBe(true);
    expect(await stored(f.msg.reply)).toEqual([]);
    expect((await db.query("select body from public.member_messages where id=$1", [f.msg.reply])).rows[0].body).toBe("");
  });

  it("keeps the table closed to the Data API and lists it in the account lifecycle manifest", async () => {
    await edit("steward", f.msg.reply, "Corrected advice");
    expect((await attempt("member", "select count(*)::int v from private.member_message_revisions")).code).toBe("42501");
    const manifest = (await db.query("select user_column, delete_disposition, export_disposition from private.account_lifecycle_manifest where schema_name='private' and table_name='member_message_revisions'")).rows;
    expect(manifest).toEqual([{ user_column: "edited_by", delete_disposition: "pseudonymize", export_disposition: "excluded_with_reason" }]);
    const keys = (await db.query(`select confrelid::regclass::text parent, confdeltype from pg_constraint
      where conrelid='private.member_message_revisions'::regclass and contype='f' order by 1`)).rows;
    expect(keys).toEqual([{ parent: "auth.users", confdeltype: "n" }, { parent: "member_messages", confdeltype: "c" }]);
  });
});
