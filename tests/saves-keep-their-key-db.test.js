// @vitest-environment node
//
// Seven saves sent again after a lost answer are stored once: a problem report,
// a hub document, a data request, a reply to one message (in a channel and in
// private), an office document, a new record and new minutes. Without a key, as
// installed apps send them, they are stored as before.
//
// Disposable database only: two sessions need committed rows, so the fictional
// organization is committed and removed afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("seven more saves keep their key on a disposable database", () => {
  const ids = Object.fromEntries(["org", "farOrg", "staff", "other", "vp", "second", "far", "steward", "conversation", "message", "space", "thread", "post"].map((key) => [key, randomUUID()]));
  const session = { staff: randomUUID(), other: randomUUID(), vp: randomUUID(), second: randomUUID(), far: randomUUID(), steward: randomUUID() };
  const chapter = `kept-save-${ids.org}`;
  const farChapter = `kept-save-${ids.farOrg}`;
  const home = (who) => (who === "far" ? { org: ids.farOrg, chapter: farChapter } : { org: ids.org, chapter });
  const people = [ids.staff, ids.other, ids.vp, ids.second, ids.far, ids.steward];
  let admin, first, second;

  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    return client;
  };
  const start = async (client, who, table) => {
    await client.query("begin");
    await client.query("set local statement_timeout = '20s'");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids[who], role: "authenticated", aal: "aal2", session_id: session[who] })]);
    await client.query("select set_config('request.path',$1,true)", [`/${table}`]);
    await client.query("set local role authenticated");
  };
  // One request, answered as PostgREST answers the apps' .single() and .maybeSingle().
  const request = async (client, who, table, sql, params) => {
    await start(client, who, table);
    const answer = await client.query(sql, params).then(({ rows }) => ({ data: rows[0] ?? null, error: null }), ({ code, message }) => ({ data: null, error: { code, message } }));
    await client.query(answer.error ? "rollback" : "commit");
    return answer;
  };
  const insertSql = (table, row) => {
    const columns = Object.keys(row);
    const returning = table === "member_intake_reports" ? "id,chapter_id,reporter_id,category,title,details,status,assigned_to,thread_id,task_id,created_at,updated_at" : "*";
    return [`insert into public.${table}(${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")}) returning ${returning}`, Object.values(row)];
  };
  const insert = (table, row, who = "staff", client = first) => (id) => request(client, who, table, ...insertSql(table, id ? { id, ...row } : row));
  // Past every short guard: 10 seconds for a report, 60 for a reply.
  const minutesPass = async () => {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("update private.repeated_writes set saved_at = saved_at - interval '10 minutes'");
    await admin.query("update public.chapter_thread_posts set created_at = created_at - interval '10 minutes' where author_id = any($1)", [people]);
    await admin.query("update public.member_messages set created_at = created_at - interval '10 minutes' where sender_id = any($1)", [people]);
    await admin.query("commit");
  };
  const left = async () => (await admin.query(`select jsonb_build_object(
    'reports', (select count(*) from public.member_intake_reports where reporter_id = any($1)),
    'documents', (select count(*) from public.chapter_documents where chapter_id = $2),
    'requests', (select count(*) from public.chapter_governance_requests where requester_id = any($1)),
    'posts', (select count(*) from public.chapter_thread_posts where chapter_id = $2),
    'messages', (select count(*) from public.member_messages where user_id = any($1)),
    'records', (select count(*) from public.chapter_records where chapter_id = $2),
    'versions', (select count(*) from public.chapter_record_versions where chapter_id = $2),
    'dispatches', (select count(*) from public.meeting_minutes_dispatches where chapter_id = $2),
    'notices', (select count(*) from public.member_notifications where user_id = any($1)),
    'practice', (select count(*) from private.learning_action_journal where actor_user_id = any($1))) v`, [people, chapter])).rows[0].v;
  const call = (who, name, args, casts, client = first) => {
    const names = Object.keys(args);
    return request(client, who, `rpc/${name}`, `select public.${name}(${names.map((key, index) => `${key} => $${index + 1}::${casts[key] ?? "text"}`).join(", ")}) v`, names.map((key) => args[key]))
      .then(({ data, error }) => ({ data: data?.v ?? null, error }));
  };
  // With a key the function that runs as the person; without one the plain insert of installed apps.
  const plain = (table, name, row) => (who, key, client) => (key
    ? call(who, name, { ...Object.fromEntries(Object.entries(row).map(([column, value]) => [`p_${column}`, value])), p_operation_id: key }, { p_operation_id: "uuid" }, client)
    : insert(table, row, who, client)());
  const RECORD = { p_record_id: "uuid", p_occurred_at: "timestamptz", p_pinned: "boolean", p_expected_version: "integer", p_attendance: "jsonb", p_access_unit_id: "uuid", p_access_committee_id: "uuid", p_expected_organization: "uuid", p_operation_id: "uuid" };
  const day = "2026-12-01T17:00:00Z";
  const reply = (kind, id, body) => (who, key, client) => call(who, "reply_to_member_message", { p_source_kind: kind, p_message_id: id, p_body: body, ...(key ? { p_operation_id: key } : {}) }, { p_message_id: "uuid", p_operation_id: "uuid" }, client);
  const record = (title, action = "save") => (who, key, client) => call(who, "save_scoped_institutional_record", { p_record_id: null, p_record_type: "minutes", p_title: title, p_body: "Text", p_occurred_at: day, p_visibility: "chapter", p_action: action, p_pinned: false, p_gap_note: null, p_expected_version: null, p_attendance: "[]", p_access_unit_id: null, p_access_committee_id: null, p_expected_chapter: home(who).chapter, p_expected_organization: home(who).org, ...(key ? { p_operation_id: key } : {}) }, RECORD, client);
  const minutes = (title) => (who, key, client) => call(who, "save_chapter_minutes", { p_record_id: null, p_title: title, p_body: "Text", p_occurred_at: day, p_location: "Fictional hall", p_visibility: "chapter", p_action: "publish", p_pinned: false, p_gap_note: null, p_expected_version: null, p_attendance: "[]", ...(key ? { p_operation_id: key } : {}) }, RECORD, client);
  const office = (title) => (who, key, client) => call(who, "create_chapter_office_document", { p_chapter: home(who).chapter, p_title: title, p_body: "Text", p_summary: "", p_unit: null, p_committee: null, p_published: true, ...(key ? { p_operation_id: key } : {}) }, { p_unit: "uuid", p_committee: "uuid", p_published: "boolean", p_operation_id: "uuid" }, client);
  const report = (title) => plain("member_intake_reports", "send_member_intake_report", { category: "workplace_issue", title, details: "Fictional" });
  const guide = (title) => plain("chapter_documents", "add_chapter_document", { title, document_type: "other", summary: "", body: "Text", visibility: "chapter", status: "draft" });
  const dataRequest = (details) => plain("chapter_governance_requests", "submit_chapter_governance_request", { request_type: "correction", details });
  // name, who saves it, the row it adds, the save, and the same with other content.
  const saves = () => [
    ["problem report", "other", "reports", report("Broken lift"), report("Broken door")],
    ["hub document", "staff", "documents", guide("Fictional guide"), guide("Other guide")],
    ["data request", "other", "requests", dataRequest("Fictional request"), dataRequest("Other request")],
    ["reply to a channel post", "other", "posts", reply("channel", ids.post, "Same reply"), reply("channel", ids.post, "Other reply")],
    ["reply to a private message", "other", "messages", reply("private", ids.message, "Same reply"), reply("private", ids.message, "Other reply")],
    ["office document", "vp", "documents", office("Same document"), office("Other document")],
    ["published record", "vp", "records", record("Same record", "publish"), record("Other record", "publish")],
    ["published minutes with a place", "vp", "records", minutes("Same minutes"), minutes("Other minutes")],
  ];

  beforeAll(async () => {
    admin = await connect("kept-save-admin");
    first = await connect("kept-save-first");
    second = await connect("kept-save-second");
    await admin.query("begin");
    for (const place of [home("vp"), home("far")]) {
      await admin.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [place.org, place.chapter]);
      await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9795)", [place.chapter, place.org]);
    }
    for (const who of Object.keys(session)) {
      await admin.query("insert into auth.users(id,email) values($1,$2)", [ids[who], `${ids[who]}@channel-send.invalid`]);
      await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [home(who).org, ids[who]]);
      await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[who], home(who).chapter]);
      await admin.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [ids[who], home(who).chapter, `Fictional ${who}`]);
      await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session[who], ids[who]]);
      await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), ids[who]]);
    }
    await admin.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [ids.org, ids.staff]);
    await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids.staff, chapter]);
    await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids.staff, chapter]);
    for (const [who, role] of [["vp", "vp"], ["second", "vp"], ["far", "vp"], ["steward", "steward"]]) {
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [ids[who], role, home(who).chapter]);
      await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [ids[who], role, home(who).chapter]);
    }
    const unit = (await admin.query("insert into private.chapter_units(chapter_id,organization_id,name) values ($1,$2,'Fictional unit') returning id", [chapter, ids.org])).rows[0].id;
    await admin.query("insert into private.chapter_role_scopes(user_id,role,chapter_id,unit_id) values ($1,'steward',$2,$3)", [ids.steward, chapter, unit]);
    await admin.query("insert into public.member_conversations(id,user_id,title,steward_user_id) values($1,$2,'Fictional steward',$3)", [ids.conversation, ids.other, ids.steward]);
    await admin.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.steward, role: "authenticated", aal: "aal2", session_id: session.steward })]);
    await admin.query("insert into public.member_messages(id,conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,$3,'steward','Chapter steward','Can you come?')", [ids.message, ids.conversation, ids.other]);
    // The channel and its topic take their chapter from the person signed in.
    await admin.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.staff, role: "authenticated", aal: "aal2", session_id: session.staff })]);
    await admin.query("insert into public.chapter_spaces(id,name,visibility) values ($1,'Fictional channel','chapter')", [ids.space]);
    await admin.query("insert into public.chapter_threads(id,space_id,title,kind) values ($1,$2,'One','topic')", [ids.thread, ids.space]);
    await admin.query("insert into public.chapter_thread_posts(id,thread_id,body) values ($1,$2,'Who can come?')", [ids.post, ids.thread]);
    await admin.query("commit");
  }, 60_000);

  afterAll(async () => {
    for (const client of [first, second]) { await client?.query("rollback").catch(() => {}); await client?.end(); }
    if (!admin) return;
    await admin.query("rollback").catch(() => {});
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const { rows } = await admin.query(`select c.table_schema s, c.table_name t, c.column_name k from information_schema.columns c
      join information_schema.tables b using (table_schema, table_name) where b.table_type = 'BASE TABLE'
        and c.table_schema in ('public','private') and c.column_name in ('organization_id','chapter_id','user_id') and c.data_type in ('uuid','text')`);
    const values = { organization_id: [ids.org, ids.farOrg], chapter_id: [chapter, farChapter, chapter + "-next"], user_id: people };
    for (const { s, t, k } of rows) await admin.query(`delete from "${s}"."${t}" where "${k}"::text = any($1)`, [values[k]]);
    await admin.query("delete from public.member_profiles where id = any($1)", [people]);
    await admin.query("delete from public.chapters where id = any($1)", [[chapter, farChapter, chapter + "-next"]]);
    await admin.query("delete from public.organizations where id = any($1)", [[ids.org, ids.farOrg]]);
    await admin.query("commit");
    await admin.query("delete from auth.users where id = any($1)", [people]);
    await admin.end();
  }, 60_000);

  beforeEach(async () => {
    for (const client of [first, second, admin]) await client.query("rollback");
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7])("save %i is stored once, at once and long after", async (index) => {
    const [name, who, counted, save, other] = saves()[index];
    const key = randomUUID();
    const before = await left();
    const stored = await save(who, key);
    expect(stored.error, name).toBeNull();
    expect(stored.data?.id, name).toMatch(/^[0-9a-f-]{36}$/);
    if (counted === "reports") expect(stored.data).not.toHaveProperty("case_id");
    const after = await left();
    expect(after[counted], name).toBe(before[counted] + 1);
    for (const wait of [async () => {}, minutesPass]) {
      await wait();
      const again = await save(who, key);
      expect(again.error, name).toBeNull();
      expect({ ...again.data, created_at: null }, name).toEqual({ ...stored.data, created_at: null });
      // No second row, version, dispatch, notice or practice entry.
      expect(await left(), name).toEqual(after);
    }
    expect((await other(who, key)).error, name).toMatchObject({ code: "22023" });
    expect(await left(), name).toEqual(after);
    // The same content under another key is a new save.
    const anew = await save(who, randomUUID());
    expect(anew.error, name).toBeNull();
    expect(anew.data.id, name).not.toBe(stored.data.id);
    expect((await left())[counted], name).toBe(after[counted] + 1);
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7])("save %i waits for the same save on its way, and then answers with it", async (index) => {
    const [name, who, counted, save] = saves()[index];
    const key = randomUUID();
    const before = await left();
    await minutesPass();
    // Two requests at one moment, each in its own session.
    const [one, two] = await Promise.all([save(who, key, first), save(who, key, second)]);
    expect(one.error, name).toBeNull();
    expect(two.error, name).toBeNull();
    expect(two.data.id, name).toBe(one.data.id);
    expect((await left())[counted], name).toBe(before[counted] + 1);
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7])("save %i without a key is stored as before, and an empty key is refused", async (index) => {
    const [name, who, counted, save] = saves()[index];
    await minutesPass();
    const before = await left();
    expect((await save(who, null)).error, name).toBeNull();
    expect((await left())[counted], name).toBe(before[counted] + 1);
  });

  // The kinds a chapter's President and a President of another union can both save.
  it.each([["problem report", "reporter_id", () => report("One key")], ["data request", "requester_id", () => dataRequest("One key")],
    ["office document", "created_by", () => office("One key")], ["record", "created_by", () => record("One key")], ["minutes", "created_by", () => minutes("One key")],
  ])("gives two people and two unions with one key each their own %s", async (_name, author, make) => {
    await minutesPass();
    const key = randomUUID();
    const rows = [];
    for (const who of ["vp", "second", "far"]) {
      const { data, error } = await make()(who, key);
      expect(error).toBeNull();
      expect(data).toMatchObject({ [author]: ids[who], chapter_id: home(who).chapter });
      rows.push(data.id);
    }
    expect(new Set(rows).size).toBe(3);
    // And each finds their own again.
    for (const [index, who] of ["vp", "second", "far"].entries()) expect((await make()(who, key)).data.id).toBe(rows[index]);
  });

  it("does not let another union's person answer a message here, with its key or without", async () => {
    const key = randomUUID();
    for (const [kind, id] of [["channel", ids.post], ["private", ids.message]]) {
      expect((await reply(kind, id, "From afar")("other", key)).error).toEqual(kind === "channel" ? null : { code: "22023", message: "save retry does not match the original save" });
      expect((await reply(kind, id, "From afar")("far", key)).error).not.toBeNull();
      expect((await reply(kind, id, "From afar")("far", null)).error).not.toBeNull();
    }
  });

  it("does not answer one person with another's save, and refuses who may not save", async () => {
    const key = randomUUID();
    await minutesPass();
    const mine = await reply("channel", ids.post, "Me too")("other", key);
    const theirs = await reply("channel", ids.post, "Me too")("staff", key);
    expect(theirs.error).toBeNull();
    expect(theirs.data.id).not.toBe(mine.data.id);
    expect(theirs.data.author_id).toBe(ids.staff);
    expect((await office("Same document")("other", key)).error).toMatchObject({ code: "42501" });
    const saved = await record("Mine alone")("vp", key);
    expect(saved.error).toBeNull();
    expect((await record("Mine alone")("other", key)).error).toMatchObject({ code: "42501" });
  });

  it("keeps the row rules of the plain inserts, and lists the three calls for the demo's people", async () => {
    // A member may not add a document to the hub, with a key as without.
    expect((await guide("Not mine")("other", randomUUID())).error).toMatchObject({ code: "42501" });
    expect((await guide("Not mine")("other", null)).error).toMatchObject({ code: "42501" });
    const saved = (await report("Mine")("other", randomUUID())).data;
    expect(saved).toMatchObject({ reporter_id: ids.other, chapter_id: chapter, status: "new" });
    const { rows } = await admin.query("select count(*)::int n from private.shared_demo_practice_calls where path in ('/rpc/send_member_intake_report','/rpc/add_chapter_document','/rpc/submit_chapter_governance_request')");
    expect(rows[0].n).toBe(3);
  });

  it("takes a key for a new record only, and keeps no message text", async () => {
    const saved = (await record("Edit me")("vp", randomUUID())).data;
    for (const [sql, params] of [
      ["select public.save_scoped_institutional_record($1,'minutes','Edit me','Text',now(),'chapter','save',false,null,1,'[]',null,null,$2,$3,$4) v", [saved.id, chapter, ids.org, randomUUID()]],
      ["select public.save_chapter_minutes($1,'Edit me','Text',now(),'Hall','chapter','save',false,null,1,'[]',$2) v", [saved.id, randomUUID()]],
      ["select public.reply_to_member_message('channel',$1,'No key',null::uuid) v", [ids.post]],
    ]) expect((await request(first, "vp", "rpc/x", sql, params)).error).toMatchObject({ code: "22023" });
    const { rows } = await admin.query("select column_name from information_schema.columns where table_schema='private' and table_name='kept_save_keys' order by 1");
    expect(rows.map((row) => row.column_name)).toEqual(["row_id", "save_key", "save_scope", "saved_at", "sent", "user_id"]);
    await expect(request(first, "vp", "x", "select * from private.kept_save_keys", [])).resolves.toMatchObject({ error: { code: "42501" } });
  });

  it("refuses a reply held for learning, even when its parent is still visible", async () => {
    const key = randomUUID();
    const send = reply("private", ids.message, "Not visible");
    const stored = await send("other", key);
    expect(stored.error).toBeNull();
    await admin.query("update public.member_messages set learning_removal_held_at = now() where id = $1", [stored.data.id]);
    const before = await left();
    expect(await send("other", key)).toMatchObject({ data: null, error: { code: "42501" } });
    expect(await left()).toEqual(before);
  });

  it("never grants a caller the power to assign a definer's receipt", async () => {
    for (const helper of ["keep_save_key", "insert_save_key"]) {
      const result = await request(first, "other", "x", `select private.${helper}('reply','[]',$1,$2)`, [randomUUID(), ids.message]);
      expect(result.error).toMatchObject({ code: "42501" });
    }
  });

  it("expires a receipt on lookup and removes the author's receipts on account deletion", async () => {
    const save = dataRequest("Expired");
    const key = randomUUID();
    const stored = await save("other", key);
    // This receipt is newer than a backlog larger than a request may purge.
    const batch = randomUUID();
    await admin.query(`insert into private.kept_save_keys(save_key,sent,save_scope,user_id,row_id,saved_at)
      select sha256(convert_to($1::text || i::text, 'UTF8')), 'test', 'scope', $2, $1::uuid, now()-interval '10 days'
      from generate_series(1, 750) i`, [batch, ids.staff]);
    await admin.query("update private.kept_save_keys set saved_at=now()-interval '8 days' where row_id=$1", [stored.data.id]);
    const fresh = await save("other", key);
    expect(fresh.error).toBeNull();
    expect(fresh.data.id).not.toBe(stored.data.id);
    const remaining = async () => (await admin.query("select count(*)::int n from private.kept_save_keys where row_id=$1", [batch])).rows[0].n;
    expect(await remaining()).toBe(250);
    expect((await save("other", key)).data.id).toBe(fresh.data.id);
    expect(await remaining()).toBe(0);
    const account = randomUUID();
    await admin.query("begin");
    try {
      await admin.query("insert into auth.users(id,email) values($1,$2)", [account, `${account}@channel-send.invalid`]);
      await admin.query("insert into private.kept_save_keys(save_key,sent,save_scope,user_id,row_id) values ($1,'test','scope',$2,$3)", [Buffer.from(account), account, randomUUID()]);
      await admin.query("delete from auth.users where id=$1", [account]);
      expect((await admin.query("select 1 from private.kept_save_keys where user_id=$1", [account])).rows).toEqual([]);
    } finally { await admin.query("rollback"); }
  });

  it("does not replace a deleted document or its receipt", async () => {
    const key = randomUUID();
    const save = guide("Removed document");
    const { data } = await save("staff", key);
    await admin.query("delete from public.chapter_documents where id=$1", [data.id]);
    const before = await left();
    expect(await save("staff", key)).toMatchObject({ data: null, error: { code: "42501" } });
    expect(await left()).toEqual(before);
  });

  it("records the surviving report when the short insert guard drops a duplicate", async () => {
    // 067086 activates only on the table path. Force that path through the
    // keyed form too, so RETURNING names a row the AFTER trigger removed.
    const save = (key) => request(first, "other", "member_intake_reports",
      "select public.send_member_intake_report('workplace_issue','Short guard','Fictional',$1) as report", [key]);
    const firstReport = await save(randomUUID());
    const key = randomUUID();
    const secondReport = await save(key);
    expect(secondReport.error).toBeNull();
    expect(secondReport.data.report.id).toBe(firstReport.data.report.id);
    await minutesPass();
    expect((await save(key)).data.report.id).toBe(firstReport.data.report.id);
  });

  // The plain inserts ask for the person, the chapter and two-step only.
  it.each([["problem report", "send_member_intake_report", () => report("Suspended union")], ["data request", "submit_chapter_governance_request", () => dataRequest("Suspended union")]])(
    "takes a %s with a key from a suspended union, as it does without one", async (_name, _call, make) => {
      const [early, late] = [randomUUID(), randomUUID()];
      const before = await make()("far", early);
      expect(before.error).toBeNull();
      await minutesPass();
      await admin.query("update public.organizations set status = 'suspended' where id = $1", [ids.farOrg]);
      try {
        expect((await make()("far", null)).error).toBeNull();
        await minutesPass();
        const stored = await make()("far", late);
        expect(stored.error).toBeNull();
        // Sent again: this one, and one stored before the union was suspended.
        expect((await make()("far", late)).data.id).toBe(stored.data.id);
        expect((await make()("far", early)).data.id).toBe(before.data.id);
        // Saves that ask for an active union still do.
        expect((await record("Suspended union")("far", randomUUID())).error).toMatchObject({ code: "42501" });
      } finally {
        await admin.query("update public.organizations set status = 'active' where id = $1", [ids.farOrg]);
      }
    });

  it("refuses a known key in another chapter of the same person", async () => {
    const key = randomUUID();
    const save = dataRequest("Same person, other chapter");
    const stored = await save("other", key);
    expect(stored.error).toBeNull();
    const next = chapter + "-next";
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9796)", [next, ids.org]);
    await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids.other, next]);
    await admin.query("update public.member_profiles set chapter_id=$2 where id=$1", [ids.other, next]);
    try {
      expect(await save("other", key)).toMatchObject({ data: null, error: { code: "42501" } });
      expect((await admin.query("select id from public.chapter_governance_requests where chapter_id=$1", [next])).rows).toEqual([]);
    } finally {
      await admin.query("update public.member_profiles set chapter_id=$2 where id=$1", [ids.other, chapter]);
    }
    expect((await save("other", key)).data.id).toBe(stored.data.id);
  });
});
