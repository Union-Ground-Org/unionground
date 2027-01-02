// @vitest-environment node
// #12620 database slice 2: only members remove direct messages, and only ones
// they wrote as members; messages written as staff are kept as part of the
// record. Also the archive follow-ups from the gate on #12640.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const MIGRATION = "20261210140200_member_only_message_removal.sql";
const migration = readFileSync(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), "utf8");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("member-only message removal migration (offline)", () => {
  it("removes only the staff branch from the removal function and keeps the rest of its body", () => {
    const body = (sql) => sql.match(/CREATE OR REPLACE FUNCTION public\.redact_member_message\(p_message_id uuid\)[\s\S]*?\n\$function\$;/)[0];
    const predecessor = body(readFileSync(new URL("../supabase/migrations/20261112214000_unit_scoped_steward_private_conversations.sql", import.meta.url), "utf8"));
    const current = body(migration);
    expect(current).not.toMatch(/staff_removed|member_has_role|actor_role_covers_member|staff_can_see_user/);
    expect(predecessor).toMatch(/reason := 'staff_removed';/);
    const strip = (text) => text
      .replace(/ {2}if message_row\.user_id = caller and message_row\.sender_kind = 'member' then[\s\S]*? {2}end if;\n/, "")
      .replace(/ {2}-- A (staff removal during the period|removal outside a learning period) is listed as done; it stays done\.\n/, "");
    expect(strip(current)).toBe(strip(predecessor));
  });

  it("binds every re-emitted function to its exact predecessor", () => {
    for (const sig of ["public.redact_member_message(uuid)", "private.message_archive_window_size(uuid)",
      "public.get_member_message_archive_states(uuid[])", "public.set_member_message_archived(uuid,boolean)"]) {
      expect(migration).toContain(`pg_catalog.pg_get_functiondef('${sig}'::regprocedure)) is distinct from '`);
    }
  });

  it("sorts after the archive slice it repairs", () => {
    expect(MIGRATION > "20261210140100_member_message_archive_states.sql").toBe(true);
  });
});

live("member-only message removal on an owned disposable database (#12620)", () => {
  let db;
  const f = { org: randomUUID(), people: {}, conv: {}, msg: {} };
  f.chapter = `removal-${f.org}`;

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
  const remove = (name, id) => attempt(name, "select public.redact_member_message($1) v", [id]);
  const body = async (id) => (await db.query("select body, redaction_reason from public.member_messages where id=$1", [id])).rows[0];
  async function message(conversation, owner, kind, sender, text) {
    return (await db.query(`insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body,sender_id)
      values($1,$2,$3,'Fictional sender',$4,$5) returning id`, [conversation, owner, kind, text, sender])).rows[0].id;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "member-only-message-removal-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Removal Local')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Removal Main',$1,$2,9994)", [f.chapter, f.org]);
    for (const name of ["member", "steward", "stewardMember", "coordinator", "orgAdmin", "chapterlessAdmin"]) {
      const id = randomUUID(), session = randomUUID();
      f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
      if (name === "chapterlessAdmin") {
        await db.query("update public.member_profiles set chapter_id=null, full_name='Fictional chapterless admin' where id=$1", [id]);
        continue;
      }
      await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, f.chapter, `Fictional ${name}`]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, f.chapter]);
    }
    for (const [name, role] of [["steward", "steward"], ["stewardMember", "steward"], ["coordinator", "coordinator"]]) {
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [f.people[name].id, role, f.chapter]);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [f.people[name].id, role, f.chapter]);
    }
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin'),($1,$3,'admin')",
      [f.org, f.people.orgAdmin.id, f.people.chapterlessAdmin.id]);
    await migrateLegacyStewardFixtures(db);
    for (const owner of ["member", "stewardMember"]) {
      f.conv[owner] = (await db.query("insert into public.member_conversations(user_id,title,steward_user_id,organization_id) values($1,'Fictional thread',$2,$3) returning id",
        [f.people[owner].id, f.people.steward.id, f.org])).rows[0].id;
    }
    const m = f.people.member.id;
    f.msg.memberOwn = await message(f.conv.member, m, "member", m, "Member words");
    f.msg.stewardReply = await message(f.conv.member, m, "steward", f.people.steward.id, "Steward reply");
    f.msg.dualStaffReply = await message(f.conv.member, m, "steward", f.people.stewardMember.id, "Reply written as staff");
    const sm = f.people.stewardMember.id;
    f.msg.dualOwn = await message(f.conv.stewardMember, sm, "member", sm, "Written as a member");
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("reset role"); await db.query("rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("lets a member remove a message they wrote as a member", async () => {
    const result = await remove("member", f.msg.memberOwn);
    expect(result.code, result.message).toBe("");
    expect(result.value).toMatchObject({ redacted: true, reasonCode: "sender_removed" });
    expect(await body(f.msg.memberOwn)).toEqual({ body: "", redaction_reason: "sender_removed" });
  });

  it("keeps every message written as staff, from its author and from every other staff role", async () => {
    for (const [name, id] of [["steward", f.msg.stewardReply], ["stewardMember", f.msg.dualStaffReply],
      ["coordinator", f.msg.stewardReply], ["orgAdmin", f.msg.stewardReply], ["member", f.msg.stewardReply]]) {
      const result = await remove(name, id);
      expect(result.code, `${name}: ${result.message}`).toBe("42501");
      expect(result.message).toBe("not permitted");
    }
    expect((await body(f.msg.stewardReply)).body).toBe("Steward reply");
    expect((await body(f.msg.dualStaffReply)).body).toBe("Reply written as staff");
  });

  it("no longer lets staff remove a member's message", async () => {
    for (const name of ["steward", "stewardMember", "coordinator", "orgAdmin"]) {
      expect((await remove(name, f.msg.memberOwn)).code, name).toBe("42501");
    }
    expect((await body(f.msg.memberOwn)).body).toBe("Member words");
  });

  it("decides by the capacity a message was written in: a steward removes what they wrote as a member", async () => {
    const result = await remove("stewardMember", f.msg.dualOwn);
    expect(result.code, result.message).toBe("");
    expect(await body(f.msg.dualOwn)).toEqual({ body: "", redaction_reason: "sender_removed" });
  });

  it("gives an organization administrator without a chapter the staff window and no archive button", async () => {
    expect(await attempt("chapterlessAdmin", "select public.get_member_message_archive_states('{}'::uuid[]) v"))
      .toEqual({ code: "", value: { windowSize: 25, canArchive: false, states: [] } });
    expect((await attempt("member", "select public.get_member_message_archive_states('{}'::uuid[]) v")).value)
      .toMatchObject({ windowSize: 10, canArchive: true });
  });

  it("refuses both archive functions in a PIN-restricted session", async () => {
    await db.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [f.people.member.session, f.people.member.id]);
    for (const sql of ["select public.get_member_message_archive_states('{}'::uuid[]) v",
      `select public.set_member_message_archived('${f.msg.memberOwn}', true) v`]) {
      const result = await attempt("member", sql);
      expect(result, sql).toMatchObject({ code: "42501", message: "step-up required" });
    }
  });

  it("counts every id of a multi-dimensional array against the 1,000 bound", async () => {
    const result = await attempt("member",
      "select public.get_member_message_archive_states(array_fill(gen_random_uuid(), array[2,1000])) v");
    expect(result.code).toBe("22023");
    const fits = await attempt("member", "select public.get_member_message_archive_states(array_fill(gen_random_uuid(), array[2,500])) v");
    expect(fits.code, fits.message).toBe("");
  });
});
