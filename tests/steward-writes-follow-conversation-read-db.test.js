// @vitest-environment node
// #14837:
// a steward writes into a member conversation (a reply, a reaction, a save, a
// reminder, a shared item) and lists it to share into only where
// member_conversations_select lets them read it, the rule #14648 brought in: the member's general Chapter
// steward thread stays with every covering steward, and a thread addressed to
// one steward follows the case rule. A refused reply gets the answer an
// unknown conversation gets. The member's own writes are unchanged.
//
// The offline half pins the migration (20261218228000). The live half builds
// two chapters of one organization on the owned disposable stack and writes
// through the real functions as each person.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const squash = (text) => text.replace(/\s+/g, " ").trim();
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("steward writes follow the conversation read migration (#14837)", () => {
  const raw = loadMigrationSql("steward_writes_follow_conversation_read");
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at the reserved stamp that checks every predecessor", () => {
    expect(findMigrationName("steward_writes_follow_conversation_read")).toBe("20261218228000_steward_writes_follow_conversation_read.sql");
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).toContain("('private.can_actor_send_private_message(uuid,uuid,text)', 'bf6332636d9d44f15791f240d90b737b')");
    expect(sql).toContain("('public.send_steward_reply(uuid,text)', '387328c8990f235a855815a1f4525d62')");
    expect(sql).toContain("('private.steward_conversation_member_ids()', 'bde1c22b00300477f3416b435d67ab22')");
  });

  it("adds the read rule to the shared steward gate and to the steward reply, keeping the member branch", () => {
    const gate = squash(fnBody(raw, "private.can_actor_send_private_message"));
    expect(gate).toContain("when 'member' then c.user_id = p_actor and exists (select 1 from public.member_profiles p where p.id = p_actor)");
    expect(gate).toContain("when 'steward' then private.staff_actor_can_see_user(p_actor, c.user_id) and private.steward_actor_reads_conversation(p_actor, c.id)");
    const rule = squash(fnBody(raw, "private.steward_actor_reads_conversation"));
    expect(rule).toContain("where conversation.id = p_conversation and ( conversation.steward_user_id is null or conversation.steward_user_id = p_actor or exists (");
    const reply = squash(fnBody(raw, "public.send_steward_reply"));
    expect(reply).toContain("and public.staff_can_see_user(user_id, 'steward') and private.steward_actor_reads_conversation(caller, id);");
    expect(reply).toContain("raise exception 'conversation not found' using errcode = '22023';");
    expect(sql).toContain("revoke all on function private.steward_actor_reads_conversation(uuid, uuid) from public, anon, authenticated, service_role;");
    const helper = contract.functions.find((row) => row.sig === "private.steward_actor_reads_conversation(p_actor uuid, p_conversation uuid)");
    expect(helper).toMatchObject({ secdef: true, exec: "" });
    const gateRow = contract.functions.find((row) => row.sig === "private.can_actor_send_private_message(p_actor uuid, p_conversation uuid, p_sender_kind text)");
    expect(gateRow.bodyContains).toContain("private.steward_actor_reads_conversation(p_actor, c.id)");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("steward writes follow the conversation read (#14837)", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-writes-follow-read-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values, user, { asOwner = false } = {}) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
        { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      if (!asOwner) await c.query("set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows, value: rows[0] ? Object.values(rows[0])[0] : undefined };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message, detail: error.detail ?? null };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result;
  };

  async function person(chapters, { orgRoles = [], chapterRoles = [] } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    for (const chapter of chapters) {
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    }
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapters[0], `Proof ${user.id.slice(0, 6)}`]);
    for (const role of orgRoles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, user.id, role]);
    }
    for (const [role, chapter] of chapterRoles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  const reply = (user, conversation, body = "Proof steward reply") =>
    call("select public.send_steward_reply($1,$2) as r", [conversation, body], user);
  const act = (user, message, action, value = null) =>
    call("select public.act_on_member_message('private',$1,$2,$3) as r", [message, action, value], user);
  const reads = async (user, conversation) =>
    ((await one("select count(*)::int as r from public.member_conversations where id = $1", [conversation], user)).value) === 1;
  const gate = async (user, conversation) =>
    (await one("select private.can_actor_send_private_message($1,$2,'steward') as r", [user.id, conversation], user, { asOwner: true })).value;
  // The Admin's page sends the settings it shows (#15730).
  const openReading = (open) => one("select public.set_chapter_access_policy($1,$2,'chapter',public.get_chapter_access_workspace($1)->'policy') as r", [w.a, open], w.admin);

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `stw-write-a-${suffix}`, b: `stw-write-b-${suffix}`, unitA: randomUUID(), unitB: randomUUID() };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Tamarind union')", [w.org, `stw-write-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98441), ($2,$2,$2,$3,98442)", [w.a, w.b, w.org]);
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Proof shop A'), ($2,$3,$5,'Proof shop B')", [w.unitA, w.unitB, w.org, w.a, w.b]);
    w.admin = await person([w.a, w.b], { orgRoles: ["admin"], chapterRoles: [["admin", w.a], ["admin", w.b]] });
    w.member = await person([w.a]);
    w.assigned = await person([w.a]);
    w.other = await person([w.a]);
    w.third = await person([w.a]);
    w.stewardB = await person([w.b]);
    for (const [user, chapter, unit] of [[w.member, w.a, w.unitA], [w.assigned, w.a, w.unitA], [w.other, w.a, w.unitA], [w.third, w.a, w.unitA], [w.stewardB, w.b, w.unitB]]) {
      await one("select public.set_chapter_access_member($1,$2,$3,null,true) as r", [chapter, user.id, unit], w.admin);
    }
    for (const [steward, chapter, unit] of [[w.assigned, w.a, w.unitA], [w.other, w.a, w.unitA], [w.third, w.a, w.unitA], [w.stewardB, w.b, w.unitB]]) {
      await one("select public.set_member_access_role($1,$2,'steward',true,$3,null) as r", [steward.id, chapter, unit], w.admin);
    }
    const caseId = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,steward_user_id)
      values ($1,$2,$3,'Proof case','other',$4,$5,'Step 1','Article 2','active',$6)`, [caseId, w.member.id, `STW-${caseId.slice(0, 8)}`, w.org, w.a, w.assigned.id]);
    w.general = (await c.query("insert into public.member_conversations(user_id,title) values($1,'General steward thread') returning id", [w.member.id])).rows[0].id;
    w.withOther = (await c.query("insert into public.member_conversations(user_id,title,steward_user_id) values($1,'Thread with a steward',$2) returning id", [w.member.id, w.other.id])).rows[0].id;
    w.addressedThird = (await c.query("insert into public.member_conversations(user_id,title,steward_user_id) values($1,'Thread with another steward',$2) returning id", [w.member.id, w.third.id])).rows[0].id;
    w.conversations = [w.general, w.withOther, w.addressedThird];
    w.generalMessage = (await c.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,'member','Member','Proof message') returning id", [w.general, w.member.id])).rows[0].id;
    w.addressedMessage = (await c.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,'member','Member','Proof message') returning id", [w.addressedThird, w.member.id])).rows[0].id;
    // Steward reading starts off in a new chapter (#14648).
    await openReading(false);
  });
  afterEach(async () => { await c.query("rollback"); });

  const share = async (user) => {
    const items = (await one("select public.list_item_share_conversations(null,'steward') as r", [], user)).value.items;
    return items.filter((item) => item.kind === "private" && w.conversations.includes(item.id)).map((item) => item.id).sort();
  };

  it("lets the assigned steward reply in a thread addressed to another steward", async () => {
    expect(await reply(w.assigned, w.addressedThird)).toMatchObject({ ok: true, value: { conversationId: w.addressedThird } });
  });

  it("lets a steward reply in the conversation addressed to them", async () => {
    expect(await reply(w.other, w.withOther)).toMatchObject({ ok: true, value: { conversationId: w.withOther } });
  });

  it("lets every covering steward reply in the member's general Chapter steward thread with reading off", async () => {
    for (const steward of [w.other, w.assigned, w.third]) {
      expect(await reply(steward, w.general)).toMatchObject({ ok: true, value: { conversationId: w.general } });
    }
  });

  it("refuses an unassigned covering steward on a thread addressed to another steward with reading off, as an unknown conversation, then lets them reply once the Admin opens reading", async () => {
    const refused = await reply(w.other, w.addressedThird);
    const unknown = await reply(w.other, randomUUID());
    // #14920: the same answer, and a detail naming the steward-reading rule
    // only for this covering steward; an unknown thread carries none.
    expect(refused).toMatchObject({ ok: false, code: "22023", message: "conversation not found", detail: "steward_reading_closed" });
    expect(unknown).toMatchObject({ ok: false, code: "22023", message: "conversation not found", detail: null });
    const written = (await c.query("select count(*)::int n from public.member_messages where conversation_id=$1 and sender_kind='steward'", [w.addressedThird])).rows[0].n;
    expect(written).toBe(0);
    await openReading(true);
    expect(await reply(w.other, w.addressedThird)).toMatchObject({ ok: true, value: { conversationId: w.addressedThird } });
  });

  it("refuses another chapter's steward everywhere, with reading off and on", async () => {
    for (const open of [false, true]) {
      await openReading(open);
      for (const conversation of w.conversations) {
        // #14920: lost coverage carries no steward-reading detail.
        expect(await reply(w.stewardB, conversation)).toMatchObject({ ok: false, code: "22023", message: "conversation not found", detail: null });
      }
    }
  });

  it("lists exactly the admitted conversations to share an item into", async () => {
    expect(await share(w.other)).toEqual([w.general, w.withOther].sort());
    expect(await share(w.assigned)).toEqual([...w.conversations].sort());
    expect(await share(w.third)).toEqual([w.general, w.addressedThird].sort());
    expect(await share(w.stewardB)).toEqual([]);
    await openReading(true);
    expect(await share(w.other)).toEqual([...w.conversations].sort());
    expect(await share(w.stewardB)).toEqual([]);
  });

  it("holds reactions, saves and reminders on a message in an addressed thread to the same rule", async () => {
    const later = new Date(Date.now() + 86400000).toISOString();
    for (const [action, value] of [["react", "like"], ["save", null], ["remind", later]]) {
      expect(await act(w.other, w.addressedMessage, action, value), action).toMatchObject({ ok: false });
      expect(await act(w.assigned, w.addressedMessage, action, value), action).toMatchObject({ ok: true });
      expect(await act(w.other, w.generalMessage, action, value), `general ${action}`).toMatchObject({ ok: true });
    }
    await openReading(true);
    for (const [action, value] of [["react", "like"], ["save", null], ["remind", later]]) {
      expect(await act(w.other, w.addressedMessage, action, value), action).toMatchObject({ ok: true });
    }
  });

  it("makes the shared steward write gate agree with member_conversations_select for every steward and conversation", async () => {
    for (const open of [false, true]) {
      await openReading(open);
      for (const steward of [w.assigned, w.other, w.third, w.stewardB]) {
        for (const conversation of w.conversations) {
          expect(await gate(steward, conversation), `${open} ${conversation}`).toBe(await reads(steward, conversation));
        }
      }
    }
  });

  it("leaves the member's own writes unchanged", async () => {
    for (const conversation of w.conversations) {
      expect(await one("select public.send_member_message($1,'Member proof') as r", [conversation], w.member)).toMatchObject({ ok: true });
    }
    expect(await act(w.member, w.addressedMessage, "save")).toMatchObject({ ok: true });
  });
});
