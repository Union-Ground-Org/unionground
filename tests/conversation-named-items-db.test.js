// @vitest-environment node
// #13649: archived tasks keep their message link without becoming an archive
// browser. Every fixture is fictional, disposable, and rolled back per case.
import { randomUUID } from "node:crypto";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("named item sharing on the owned disposable database", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(user, sql, params = [], claims = {}) {
    await c.query("savepoint card_call");
    try {
      await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({
        role: user ? "authenticated" : "anon", sub: user?.id, session_id: user?.session, aal: "aal2", ...claims,
      })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const { rows } = await c.query(sql, params);
      await c.query("reset role");
      await c.query("release savepoint card_call");
      return { rows };
    } catch (error) {
      await c.query("rollback to savepoint card_call");
      await c.query("release savepoint card_call");
      return { code: error.code, message: error.message, detail: error.detail };
    }
  }
  const read = (user, ids, after = null, limit = 100, claims) => call(user,
    "select * from public.list_member_message_task_cards($1::uuid[],$2::uuid,$3::integer)", [ids, after, limit], claims);

  async function person(org, chapter, role = null) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("update public.member_profiles set chapter_id=$2,full_name='Fictional card reader' where id=$1", [user.id, chapter]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    if (role) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      if (role === "steward") await scopeFixtureSteward(c, user.id, chapter);
    }
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    return user;
  }

  async function message(owner) {
    const conversation = randomUUID();
    const id = randomUUID();
    await c.query("insert into public.member_conversations(id,user_id,title,initials) values($1,$2,'Fictional conversation','FC')", [conversation, owner.id]);
    await c.query("insert into public.member_messages(id,conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,$3,'member','Fictional reader','Please follow up')", [id, conversation, owner.id]);
    return id;
  }

  async function taskLink(user, messageId, title) {
    const made = await call(user, "select public.create_connected_workflow_task('private_message',$1::text,null,null::uuid) as value", [messageId]);
    expect(made, JSON.stringify(made)).toHaveProperty("rows");
    const task = (await c.query("select task_id from public.chapter_task_attachments where source_kind='message' and source_id=$1", [messageId])).rows[0].task_id;
    // Fixture setup changes only the label; reads below exercise the real RPC.
    await c.query("update public.chapter_tasks set title=$2 where id=$1", [task, title]);
    return task;
  }

  beforeEach(async () => {
    await c.query("begin");
    const org = randomUUID();
    const chapter = `message-card-${randomUUID().slice(0, 8)}`;
    await c.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional task card organization')", [org, chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,976)", [chapter, org]);
    // #14837: steward writes follow the steward read rule (#14648); this proof's subject is not that default, so its chapters open steward reading as before.
    await c.query(OPEN_STEWARD_READING_SQL, [[org]]);
    await c.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [chapter]);
    const admin = await person(org, chapter, "admin");
    const member = await person(org, chapter);
    const msg = await message(admin);
    const task = await taskLink(admin, msg, "Retained task title");
    const steward = await person(org, chapter, "steward");
    const convo = (await c.query("select conversation_id from public.member_messages where id=$1", [msg])).rows[0].conversation_id;
    const request = (await c.query("insert into public.member_peer_contact_requests(requester_id,recipient_id,chapter_id,status,responded_at) values($1,$2,$3,'accepted',now()) returning id", [admin.id,member.id,chapter])).rows[0].id;
    const [low,high] = [admin.id,member.id].sort();
    const peer = (await c.query("insert into public.member_peer_conversations(chapter_id,user_low,user_high,created_from_request) values($1,$2,$3,$4) returning id", [chapter,low,high,request])).rows[0].id;
    const form = (await c.query("insert into public.member_forms(user_id,template_key,template_version,status,answers,step) values($1,'fmla_self',1,'draft','{}',0) returning id", [member.id])).rows[0].id;
    world = { org, chapter, admin, member, steward, msg, task, convo, peer, form };
  });
  afterEach(async () => { await c.query("rollback"); });


  const send = (user, kind, conversation, itemKind, itemId, key = randomUUID(), body = "Fictional attached message", hat = "member") => call(user,
    "select public.send_conversation_named_item($1,$2,$3,$4,$5,$6,$7) as value", [kind,conversation,body,itemKind,itemId,key,hat]);
  const cards = (user, kind, ids) => call(user, "select public.read_conversation_named_items($1,$2::uuid[]) as value", [kind,ids]);
  const value = (result) => { expect(result, JSON.stringify(result)).toHaveProperty("rows"); return result.rows[0].value; };

  it("writes one private task reference and replays the same operation without a second message", async () => {
    const {admin,convo,task} = world;
    const key = randomUUID();
    const first = value(await send(admin,"private",convo,"task",task,key));
    expect(value(await send(admin,"private",convo,"task",task,key))).toEqual(first);
    expect(value(await cards(admin,"private",[first.message.id])).cards).toEqual([{messageId:first.message.id,item:expect.objectContaining({kind:"task",id:task,title:"Retained task title"})}]);
    expect((await c.query("select count(*)::int n from private.conversation_item_references where private_message_id=$1",[first.message.id])).rows[0].n).toBe(1);
    expect(await send(admin,"private",convo,"task",task,key,"Edited payload")).toMatchObject({code:"22023"});
  });

  it("uses the canonical steward writer and attributes its exact newly inserted row", async () => {
    const {steward,member,task} = world;
    const msg = await message(member);
    const convo = (await c.query("select conversation_id from public.member_messages where id=$1",[msg])).rows[0].conversation_id;
    const first = value(await send(steward,"private",convo,"task",task,randomUUID(),"First steward reply","steward"));
    const second = value(await send(steward,"private",convo,"task",task,randomUUID(),"Second steward reply","steward"));
    expect(first.message.sender_kind).toBe("steward");
    expect(second.message.id).not.toBe(first.message.id);
    expect(value(await cards(member,"private",[first.message.id])).cards).toEqual([]);
    expect(value(await cards(steward,"private",[first.message.id])).cards).toHaveLength(1);
  });

  it("shares a peer task without granting the ordinary member task metadata", async () => {
    const first = value(await send(world.admin,"peer",world.peer,"task",world.task));
    expect(value(await cards(world.admin,"peer",[first.message.id])).cards).toHaveLength(1);
    expect(value(await cards(world.member,"peer",[first.message.id])).cards).toEqual([]);
    expect(first.message.body).toBe("Fictional attached message");
  });

  it("uses exact form-version metadata only and never copies answers or grants the other participant access", async () => {
    const first = value(await send(world.member,"peer",world.peer,"form",world.form));
    const item = value(await cards(world.member,"peer",[first.message.id])).cards[0].item;
    expect(item).toMatchObject({kind:"form",id:world.form,templateKey:"fmla_self",status:"draft"});
    expect(item).not.toHaveProperty("answers");
    expect(value(await cards(world.admin,"peer",[first.message.id])).cards).toEqual([]);
    expect(value(await call(world.member,"select public.get_conversation_named_item('form',$1,'es') as value",[world.form])).title).toBeTruthy();
  });

  it("hides a withdrawn role, source or membership and keeps only the message body", async () => {
    const first = value(await send(world.admin,"private",world.convo,"task",world.task));
    await c.query("savepoint revoke_item");
    await c.query("delete from public.member_role_chapters where user_id=$1",[world.admin.id]);
    expect(value(await cards(world.admin,"private",[first.message.id])).cards).toEqual([]);
    await c.query("rollback to savepoint revoke_item");
    await c.query("update public.member_messages set learning_removal_held_at=now() where id=$1",[first.message.id]);
    expect(value(await cards(world.admin,"private",[first.message.id])).cards).toEqual([]);
    expect(await send(world.admin,"private",world.convo,"task",randomUUID())).toMatchObject({code:"42501"});
  });

  it("supports removal before sending and rejects reminder and unavailable item references atomically", async () => {
    const first = value(await send(world.admin,"private",world.convo,null,null));
    expect(value(await cards(world.admin,"private",[first.message.id])).cards).toEqual([]);
    const before = (await c.query("select count(*)::int n from public.member_messages where conversation_id=$1",[world.convo])).rows[0].n;
    expect(await send(world.admin,"private",world.convo,"reminder",randomUUID())).toMatchObject({code:"22023"});
    expect(await send(world.member,"peer",world.peer,"task",world.task)).toMatchObject({code:"42501"});
    expect((await c.query("select count(*)::int n from public.member_messages where conversation_id=$1",[world.convo])).rows[0].n).toBe(before);
  });

  it("bounds and permission-filters picker, conversations and source pages", async () => {
    const page = value(await call(world.admin,"select public.list_conversation_named_items('Retained','task',null,'en') as value"));
    expect(page.items).toEqual([expect.objectContaining({id:world.task,kind:"task"})]);
    expect(page.nextCursor).toBeNull();
    const other = value(await call(world.member,"select public.list_conversation_named_items('Retained','task',null,'en') as value"));
    expect(other.items).toEqual([]);
    const destinations = value(await call(world.admin,"select public.list_item_share_conversations() as value"));
    expect(destinations.items).toContainEqual(expect.objectContaining({kind:"peer",id:world.peer}));
    const owned = value(await call(world.admin,"select public.list_item_share_conversations() as value"));
    expect(owned.items).toContainEqual(expect.objectContaining({kind:"private",id:world.convo,surface:"member"}));
    const steward = value(await call(world.steward,"select public.list_item_share_conversations(null,'steward') as value"));
    expect(steward.items).toContainEqual(expect.objectContaining({kind:"private",id:world.convo,surface:"steward"}));
    expect(await cards(world.admin,"peer",Array(101).fill(randomUUID()))).toMatchObject({code:"22023"});
    expect(await call(null,"select public.list_item_share_conversations() as value")).toMatchObject({code:"42501"});
  });

  it("never borrows held Steward permission for Member destinations or a private send", async () => {
    const {steward,convo,task}=world;
    for (const hat of ["member","admin","coordinator","advisor","vp"]) {
      const listed=value(await call(steward,"select public.list_item_share_conversations(null,$1) as value",[hat]));
      expect(listed.items).not.toContainEqual(expect.objectContaining({id:convo}));
      const op=randomUUID();
      expect(await send(steward,"private",convo,"task",task,op,"Personal hat cannot reply officially",hat)).toMatchObject({code:"42501"});
      expect((await c.query("select count(*)::int n from private.mi1_w2_operation_receipts where idempotency_key=$1",[op])).rows[0].n).toBe(0);
    }
    expect(value(await call(steward,"select public.list_item_share_conversations() as value")).items).not.toContainEqual(expect.objectContaining({id:convo}));
    expect(await call(steward,"select public.send_conversation_named_item('private',$1,'Legacy Member default','task',$2,$3) as value",[convo,task,randomUUID()])).toMatchObject({code:"42501"});
    const personalSteward=await person(world.org,world.chapter,"steward");
    const personalMessage=await message(steward);
    const own=(await c.query("select conversation_id from public.member_messages where id=$1",[personalMessage])).rows[0].conversation_id;
    await c.query("update public.member_conversations set steward_user_id=$2 where id=$1",[own,personalSteward.id]);
    expect(value(await send(steward,"private",own,"task",task)).message.sender_kind).toBe("member");
    const op=randomUUID();
    const sent=value(await send(steward,"private",convo,"task",task,op,"Explicit official reply","steward"));
    expect(sent.message.sender_kind).toBe("steward");
    expect(value(await send(steward,"private",convo,"task",task,op,"Explicit official reply","steward"))).toEqual(sent);
    expect(await send(steward,"private",convo,"task",task,op,"Explicit official reply","member")).toMatchObject({code:"42501"});
  });

  it("validates and rechecks the selected Steward hat before listing, sending or replay", async () => {
    const {steward,member,convo,task}=world;
    expect(await call(member,"select public.list_item_share_conversations(null,'steward') as value")).toMatchObject({code:"42501"});
    expect(await send(member,"private",convo,null,null,randomUUID(),"Forged role","steward")).toMatchObject({code:"42501"});
    for (const hat of [null,"unknown"]) {
      expect(await call(steward,"select public.list_item_share_conversations(null,$1) as value",[hat])).toMatchObject({code:"22023"});
      expect(await send(steward,"private",convo,null,null,randomUUID(),"Invalid selected hat",hat)).toMatchObject({code:"22023"});
    }
    const op=randomUUID();
    value(await send(steward,"private",convo,"task",task,op,"Before role withdrawal","steward"));
    await c.query("delete from public.member_role_chapters where user_id=$1",[steward.id]);
    await c.query("delete from public.member_roles where user_id=$1",[steward.id]);
    expect(await call(steward,"select public.list_item_share_conversations(null,'steward') as value")).toMatchObject({code:"42501"});
    expect(await send(steward,"private",convo,"task",task,op,"Before role withdrawal","steward")).toMatchObject({code:"42501"});
  });

  it("keeps only ids/digest in its operation receipt and cascades reference deletion with its message", async () => {
    const key = randomUUID();
    const first = value(await send(world.admin,"private",world.convo,"task",world.task,key));
    const receipts = await c.query("select request_payload,result from private.mi1_w2_operation_receipts where idempotency_key=$1",[key]);
    expect(JSON.stringify(receipts.rows)).not.toContain("Fictional attached message");
    expect(JSON.stringify(receipts.rows)).not.toContain("Retained task title");
    await c.query("select private.redact_member_message_row($1,'sender_removed',null)",[first.message.id]);
    await c.query("delete from public.member_messages where id=$1",[first.message.id]);
    expect((await c.query("select count(*)::int n from private.conversation_item_references where private_message_id=$1",[first.message.id])).rows[0].n).toBe(0);
  });
  it("keeps Closed for both sender references and legacy made-from-message links without opening the archive table", async () => {
    const sent = value(await send(world.admin,"private",world.convo,"task",world.task));
    await c.query("update public.chapter_tasks set deleted_at=now(),deleted_by=$2 where id=$1",[world.task,world.admin.id]);
    for (const messageId of [sent.message.id,world.msg]) {
      expect(value(await cards(world.admin,"private",[messageId])).cards).toEqual([{messageId,item:expect.objectContaining({id:world.task,closedAt:expect.any(String)})}]);
    }
    expect(await call(world.admin,"select id from public.chapter_tasks where id=$1",[world.task])).toEqual({rows:[]});
  });

  it("makes blocked peers read-only and refuses an outsider without creating a reference", async () => {
    const sent = value(await send(world.admin,"peer",world.peer,"task",world.task));
    await c.query("insert into private.member_peer_blocks(blocker_id,blocked_id) values($1,$2)",[world.member.id,world.admin.id]);
    expect(await send(world.admin,"peer",world.peer,"task",world.task)).toMatchObject({code:"42501"});
    expect(value(await cards(world.admin,"peer",[sent.message.id])).cards).toHaveLength(1);
    expect(value(await cards(world.steward,"peer",[sent.message.id])).cards).toEqual([]);
    expect(await send(world.steward,"peer",world.peer,"task",world.task)).toMatchObject({code:"42501"});
  });

  it("pages every current task exactly once and never returns a phantom final cursor", async () => {
    for (let i=0;i<20;i++) await c.query("insert into public.chapter_tasks(chapter_id,title,created_by) values($1,$2,$3)",[world.chapter,`Fictional page ${i}`,world.admin.id]);
    const first = value(await call(world.admin,"select public.list_conversation_named_items('','task',null,'en') as value"));
    expect(first.items).toHaveLength(20); expect(first.nextCursor).toBeTruthy();
    const second = value(await call(world.admin,"select public.list_conversation_named_items('','task',$1,'en') as value",[first.nextCursor]));
    expect(second.items).toHaveLength(1); expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items,...second.items].map(item=>item.id)).size).toBe(21);
  });

  it("rechecks the active organization, chapter membership and MFA before showing stored cards", async () => {
    const sent = value(await send(world.admin,"private",world.convo,"task",world.task));
    for (const sql of ["update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1", "update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1"]) {
      await c.query("savepoint revoked_named"); await c.query(sql,[world.admin.id]);
      expect(value(await cards(world.admin,"private",[sent.message.id])).cards).toEqual([]);
      expect(await send(world.admin,"private",world.convo,"task",world.task)).toMatchObject({code:"42501"});
      await c.query("rollback to savepoint revoked_named");
    }
    expect(await call(world.admin,"select public.read_conversation_named_items('private',$1::uuid[]) as value",[[sent.message.id]],{aal:"aal1"})).toMatchObject({code:"42501"});
    await c.query("update public.organizations set status='suspended' where id=$1",[world.org]);
    expect(value(await cards(world.admin,"private",[sent.message.id])).cards).toEqual([]);
  });

  it("treats a foreign-organization item exactly like a missing item at send and read", async () => {
    const foreignOrg=randomUUID(), foreignChapter=`named-foreign-${randomUUID().slice(0,8)}`;
    await c.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional other organization')",[foreignOrg,foreignChapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,977)",[foreignChapter,foreignOrg]);
    await c.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing",[foreignChapter]);
    const foreignAdmin=await person(foreignOrg,foreignChapter,"admin");
    // Use the canonical task RPC: the client cannot insert task rows, and
    // the trigger derives the task's chapter from its authenticated author.
    const foreignMessage=await message(foreignAdmin);
    const foreignTask=await taskLink(foreignAdmin,foreignMessage,"Private other-tenant title");
    expect((await c.query("select chapter_id from public.chapter_tasks where id=$1",[foreignTask])).rows[0].chapter_id).toBe(foreignChapter);
    for(const itemId of [foreignTask,randomUUID()]) {
      expect(await send(world.admin,"private",world.convo,"task",itemId)).toMatchObject({code:"42501"});
      const msg=await message(world.admin);
      await c.query("insert into private.conversation_item_references(private_message_id,item_kind,item_id) values($1,'task',$2)",[msg,itemId]);
      expect(value(await cards(world.admin,"private",[msg])).cards).toEqual([]);
    }
  });

  // [LEDGER-1767] #9520: form card titles and the item picker read the exact
  // authorized template version's registered Spanish label, with that
  // version's current English as the fallback (20261211121000). Fixture
  // template versions are inactive (one active version per organization and
  // key) and forms are approved (one draft per member and key); an approved
  // form stays visible to its owner only.
  async function customForm(version, labelEn, labelEs, { owner = world.member, status = "approved" } = {}) {
    const exists = (await c.query("select 1 from public.form_templates where key='c1767_custom' and version=$1", [version])).rowCount;
    if (!exists) await c.query(`insert into public.form_templates select (pg_catalog.jsonb_populate_record(null::public.form_templates,
      pg_catalog.to_jsonb(t) || pg_catalog.jsonb_build_object('key','c1767_custom','version',$1::int,'label_en',$2::text,'label_es',$3::text,
      'organization_id',$4::uuid,'is_platform_seed',false,'active',false))).* from public.form_templates t where t.key='fmla_self' and t.version=1`, [version, labelEn, labelEs, world.org]);
    return (await c.query("insert into public.member_forms(user_id,template_key,template_version,status,answers,step) values($1,'c1767_custom',$2,$3,'{}',0) returning id", [owner.id, version, status])).rows[0].id;
  }
  const titleOf = async (user, form, locale) => value(await call(user, "select public.get_conversation_named_item('form',$1,$2) as value", [form, locale])).title;
  const search = async (user, query, locale = "es") => value(await call(user, "select public.list_conversation_named_items($1,'form',null,$2) as value", [query, locale])).items;
  const found = (items, form) => items.filter((item) => item.id === form);
  // The registered row's key is jsonb text such as ["c1767_custom", 3], never JSON.stringify's compact form.
  const dropRegisteredLabel = async (version) => (await c.query(
    "delete from private.record_translations where source_table='public.form_templates' and source_id=pg_catalog.jsonb_build_array($1::text,$2::int)::text and field='label' and language='es'",
    ["c1767_custom", version])).rowCount;

  it("1767: whitespace-only Spanish shows the current English title on every read path", async () => {
    const spaces = await customForm(1, "Fictional custom survey one", "   ");
    expect(await titleOf(world.member, spaces, "es")).toBe("Fictional custom survey one");
    expect(await titleOf(world.member, spaces, "en")).toBe("Fictional custom survey one");
    const sent = value(await send(world.member, "peer", world.peer, "form", spaces));
    const card = value(await call(world.member, "select public.read_conversation_named_items('peer',$1::uuid[],'es') as value", [[sent.message.id]])).cards[0];
    expect(card.item).toMatchObject({ kind: "form", id: spaces, title: "Fictional custom survey one" });
    expect(found(await search(world.member, ""), spaces)).toEqual([expect.objectContaining({ title: "Fictional custom survey one" })]);
  });

  it("1767: a Spanish picker search finds a form without Spanish by a non-empty part of its English name", async () => {
    const spaces = await customForm(1, "Fictional custom survey one", "   ");
    expect(found(await search(world.member, "custom survey one"), spaces)).toEqual([expect.objectContaining({ title: "Fictional custom survey one" })]);
    expect(found(await search(world.member, "SURVEY ONE"), spaces)).toHaveLength(1);
    expect(found(await search(world.member, "custom survey one", "en"), spaces)).toHaveLength(1);
  });

  it("1767: authored Spanish comes from the exact template version's registered row, in cards and search", async () => {
    const first = await customForm(3, "Fictional custom survey three", "Encuesta ficticia tres");
    const middle = await customForm(4, "Fictional custom survey four", "  ");
    const last = await customForm(5, "Fictional custom survey five", "Encuesta ficticia cinco");
    expect(await titleOf(world.member, first, "es")).toBe("Encuesta ficticia tres");
    expect(await titleOf(world.member, middle, "es")).toBe("Fictional custom survey four");
    expect(await titleOf(world.member, last, "es")).toBe("Encuesta ficticia cinco");
    expect(await titleOf(world.member, last, "en")).toBe("Fictional custom survey five");
    expect(found(await search(world.member, "ficticia tres"), first)).toEqual([expect.objectContaining({ title: "Encuesta ficticia tres" })]);
    expect(found(await search(world.member, "ficticia tres"), last)).toEqual([]);
    expect(found(await search(world.member, "ficticia cinco"), first)).toEqual([]);
    expect(found(await search(world.member, "survey four"), middle)).toEqual([expect.objectContaining({ title: "Fictional custom survey four" })]);
    expect(await titleOf(world.member, world.form, "es")).toBe((await c.query("select label_es from public.form_templates where key='fmla_self' and version=1")).rows[0].label_es);
  });

  it("1767: an absent registered Spanish row falls back to that version's English, not to the column", async () => {
    const first = await customForm(3, "Fictional custom survey three", "Encuesta ficticia tres");
    expect(await titleOf(world.member, first, "es")).toBe("Encuesta ficticia tres");
    expect(await dropRegisteredLabel(3)).toBe(1);
    expect((await c.query("select label_es from public.form_templates where key='c1767_custom' and version=3")).rows[0].label_es).toBe("Encuesta ficticia tres");
    expect(await titleOf(world.member, first, "es")).toBe("Fictional custom survey three");
    expect(found(await search(world.member, "survey three"), first)).toEqual([expect.objectContaining({ title: "Fictional custom survey three" })]);
    expect(found(await search(world.member, "ficticia tres"), first)).toEqual([]);
  });

  it("1767: form access is unchanged in cards and search", async () => {
    const draft = await customForm(6, "Fictional custom survey six", "   ", { status: "draft" });
    const neighbour = await person(world.org, world.chapter);
    expect(await titleOf(neighbour, draft, "es")).toBeUndefined();
    expect(await titleOf(world.admin, draft, "es")).toBeUndefined();
    expect(found(await search(neighbour, "survey six"), draft)).toEqual([]);
    expect(found(await search(world.admin, "survey six"), draft)).toEqual([]);
    expect(found(await search(neighbour, ""), draft)).toEqual([]);
    const anonymous = await call(null, "select public.get_conversation_named_item('form',$1,'es') as value", [draft]);
    expect(anonymous.rows?.[0]?.value?.title).toBeUndefined();
    const foreignOrg = randomUUID(), foreignChapter = `named-1767-${randomUUID().slice(0, 8)}`;
    await c.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional other organization')", [foreignOrg, foreignChapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,978)", [foreignChapter, foreignOrg]);
    const outsider = await person(foreignOrg, foreignChapter);
    expect(await titleOf(outsider, draft, "es")).toBeUndefined();
    expect(found(await search(outsider, "survey six"), draft)).toEqual([]);
    expect(await titleOf(world.member, draft, "es")).toBe("Fictional custom survey six");
    expect(found(await search(world.member, "survey six"), draft)).toHaveLength(1);
    expect((await c.query("select pg_catalog.has_function_privilege('authenticated','private.conversation_named_item_payload(text,uuid,text)','execute') as can")).rows[0].can).toBe(false);
  });

  it("1767: an empty Spanish label is refused before 20261211121500 and shows English after it", async () => {
    // Both database states are asserted: the label rule decides which one this is.
    const rule = (await c.query("select pg_catalog.pg_get_constraintdef(oid) as def from pg_catalog.pg_constraint where conname='form_templates_label_es_check' and conrelid='public.form_templates'::regclass")).rows[0].def;
    const allowsEmpty = /\b0\b/u.test(rule);
    if (!allowsEmpty) {
      await c.query("savepoint empty_label");
      await expect(customForm(7, "Fictional custom survey seven", "")).rejects.toMatchObject({ code: "23514" });
      await c.query("rollback to savepoint empty_label");
      return;
    }
    const empty = await customForm(7, "Fictional custom survey seven", "");
    expect(await titleOf(world.member, empty, "es")).toBe("Fictional custom survey seven");
    expect(found(await search(world.member, "custom survey seven"), empty)).toEqual([expect.objectContaining({ title: "Fictional custom survey seven" })]);
    expect(found(await search(world.member, ""), empty)).toEqual([expect.objectContaining({ title: "Fictional custom survey seven" })]);
  });

});
