// @vitest-environment node
//
// #15766: installed Android versions send a write again by themselves when the
// connection drops before the answer. For each write that has no key, the same
// write from the same sign-in within 10 seconds is saved once and the second
// request gets the first answer, also when both arrive at one moment. Anything
// else still saves: other words, another place, another person, 10 seconds later.
//
// Disposable database only: two sessions need committed rows, so the fictional
// organization is committed and removed afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the same write within 10 seconds on a disposable database", () => {
  const ids = Object.fromEntries(["org", "member", "other", "steward", "coordinator", "case", "case2", "conversation", "conversation2", "task", "task2", "space", "thread", "thread2"]
    .map((key) => [key, randomUUID()]));
  const session = Object.fromEntries(["member", "other", "steward", "coordinator"].map((key) => [key, randomUUID()]));
  const chapter = `same-write-${ids.org}`;
  let admin, first, second, lesson, entry, entry2, held;
  const logSwitch = "features.rights.pay_and_proof_log";

  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    return client;
  };
  // The path is what PostgREST sets for the call the apps make.
  const start = async (client, who, path) => {
    await client.query("begin");
    await client.query("set local statement_timeout = '20s'");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids[who], role: "authenticated", aal: "aal2", session_id: session[who] })]);
    await client.query("select set_config('request.path',$1,true)", [path]);
    await client.query("set local role authenticated");
  };
  const pathOf = ([sql]) => sql.replace(/^select public\.(\w+)[^]*$/, "/rpc/$1").replace(/^insert into public\.(\w+)[^]*$/, "/$1");
  const settled = (promise) => promise.then((result) => ({ answer: result.rows[0]?.v }), (error) => ({ code: error.code, message: error.message }));
  const save = async (client, who, [sql, params], path = pathOf([sql])) => {
    await start(client, who, path);
    const result = await settled(client.query(sql, params));
    await client.query(result.code ? "rollback" : "commit");
    return result;
  };
  const waiting = async (client) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await admin.query("select wait_event_type = 'Lock' as w from pg_stat_activity where pid=$1", [client.processID]);
      if (rows[0]?.w === true) return true;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return false;
  };
  // Everything a write leaves behind: its rows, notices, points and records.
  const traces = async () => (await admin.query(`select jsonb_build_object(
    'cases', (select count(*) from public.member_cases where user_id = any($1)),
    'notes', (select count(*) from public.member_case_updates where user_id = any($1)),
    'messages', (select count(*) from public.member_messages where user_id = any($1)),
    'conversations', (select count(*) from public.member_conversations where user_id = any($1)),
    'translations', (select count(*) from private.record_translations where source_table = 'public.chapter_thread_posts'),
    'posts', (select count(*) from public.chapter_thread_posts where author_id = any($1)),
    'reports', (select count(*) from public.member_intake_reports where reporter_id = any($1)),
    'requests', (select count(*) from public.member_steward_requests where user_id = any($1)),
    'comments', (select count(*) from public.chapter_task_comments where task_id = any($2)),
    'entries', (select count(*) from public.member_evidence_log_entries where user_id = any($1)),
    'notices', (select count(*) from public.member_notifications where user_id = any($1)),
    'actions', (select count(*) from public.member_action_log where user_id = any($1)),
    'points', (select count(*) from public.member_point_events where user_id = any($1)),
    'assignments', (select count(*) from public.member_case_assignment_audit a join public.member_cases c on c.id = a.case_id where c.user_id = any($1)),
    'casework', (select count(*) from public.casework_audit_events where organization_id = $3),
    'coordinator', (select count(*) from public.coordinator_case_audit where user_id = any($1)),
    'practice', (select count(*) from private.learning_action_journal where actor_user_id = any($1))) v`,
  [[ids.member, ids.other, ids.steward, ids.coordinator], [ids.task, ids.task2], ids.org])).rows[0].v;
  const tenSecondsPass = () => admin.query("update private.repeated_writes set saved_at = saved_at - interval '10 seconds'");

  const post = (thread, body) => ["insert into public.chapter_thread_posts(thread_id, body, body_es) values ($1, $2, 'En español: ' || $2) returning jsonb_build_object('body', body, 'es', body_es, 'thread', thread_id, 'author', author_id, 'name', author_name, 'at', created_at) v", [thread, body]];
  const report = (title, details) => ["insert into public.member_intake_reports(category, title, details) values ('question', $1, $2) returning jsonb_build_object('title', title, 'details', details, 'reporter', reporter_id, 'at', created_at) v", [title, details]];
  const openCase = (title, remedy) => ["select public.open_member_case(null, $1, 'Pay', '', null, 'Same words', null, $2, null, false, $3, 'member') v", [title, remedy, chapter]];
  const attach = (id, title) => ["select public.attach_member_evidence_log_to_case($1, null, $2) v", [id, title]];
  const call = (name, casts) => (...params) => [`select public.${name}(${casts.map((cast, index) => `$${index + 1}::${cast}`).join(", ")}) v`, params];
  const message = call("send_member_message", ["uuid", "text"]);
  const reply = call("send_steward_reply", ["uuid", "text"]);
  const begin = call("start_member_steward_conversation", ["uuid", "text"]);
  const comment = call("add_chapter_task_comment", ["uuid", "text", "uuid[]"]);
  const ownNote = call("add_my_case_update", ["uuid", "text", "date"]);
  const stewardNote = call("steward_add_case_note", ["uuid", "text", "date"]);
  const coordinatorNote = call("coordinator_add_case_note", ["uuid", "text"]);
  const ask = call("request_member_steward", ["text"]);
  const log = call("create_member_evidence_log_entry", ["text", "text", "text"]);

  // name, who sends it, the row it adds, the write, and writes that differ from it in one thing.
  const writes = () => [
    ["open_member_case", "member", "cases", openCase("Same case", "Pay it"), [openCase("Other case", "Pay it"), openCase("Same case", "Other remedy")], "other"],
    ["attach_member_evidence_log_to_case", "member", "cases", attach(entry, "From the log"), [attach(entry2, "From the log")]],
    ["send_member_message", "member", "messages", message(ids.conversation, "Same words"), [message(ids.conversation, "Other words")]],
    ["send_steward_reply", "steward", "messages", reply(ids.conversation2, "Same words"), [reply(ids.conversation2, "Other words"), reply(ids.conversation, "Same words")]],
    ["start_member_steward_conversation", "member", "messages", begin(ids.steward, "Same start"), [begin(ids.steward, "Other start")], "other"],
    ["add_chapter_task_comment", "steward", "comments", comment(ids.task, "Same words", []), [comment(ids.task, "Other words", []), comment(ids.task2, "Same words", []), comment(ids.task, "Same words", [ids.coordinator])], "coordinator"],
    ["add_my_case_update", "member", "notes", ownNote(ids.case, "Same words", null), [ownNote(ids.case, "Other words", null), ownNote(ids.case2, "Same words", null), ownNote(ids.case, "Same words", "2026-01-05")]],
    ["steward_add_case_note", "steward", "notes", stewardNote(ids.case, "Same words", null), [stewardNote(ids.case, "Other words", null), stewardNote(ids.case2, "Same words", null)]],
    ["coordinator_add_case_note", "coordinator", "notes", coordinatorNote(ids.case, "Same words"), [coordinatorNote(ids.case, "Other words"), coordinatorNote(ids.case2, "Same words")]],
    ["request_member_steward", "member", "requests", ask(lesson), [ask(null)], "other"],
    ["create_member_evidence_log_entry", "member", "entries", log("other", "Same title", "Same notes"), [log("other", "Same title", "Other notes"), log("incident", "Same title", "Same notes")], "other"],
    ["a channel post", "member", "posts", post(ids.thread, "Same words"), [post(ids.thread, "Other words"), post(ids.thread2, "Same words")], "other"],
    ["a problem report", "member", "reports", report("Same title", "Same details"), [report("Same title", "Other details")], "other"],
  ];

  // What takes the first one back: a removal, an undo, a detach. Done by the owner here.
  const takenBack = {
    open_member_case: "update public.member_cases set learning_undone_at = now() where id = ($1::jsonb->>'caseId')::uuid",
    // #15976: the entry still names the case, but whoever attached it has undone that case.
    attach_member_evidence_log_to_case: "update public.member_cases set learning_undone_at = now() where id = ($1::jsonb->>'attachedCaseId')::uuid",
    send_member_message: "update public.member_messages set learning_removal_held_at = now() where id = ($1::jsonb->>'messageId')::uuid",
    send_steward_reply: "update public.member_messages set learning_removal_held_at = now() where conversation_id = ($1::jsonb->>'conversationId')::uuid and sender_kind = 'steward'",
    start_member_steward_conversation: "update public.member_messages set learning_removal_held_at = now() where id = ($1::jsonb->>'messageId')::uuid",
    add_chapter_task_comment: "delete from public.chapter_task_comments where id = ($1::jsonb->>'id')::uuid",
    add_my_case_update: "update public.member_case_updates set learning_undone_at = now() where id = ($1::jsonb->>'id')::uuid",
    steward_add_case_note: "update public.member_case_updates set learning_undone_at = now() where id = ($1::jsonb->>'id')::uuid",
    coordinator_add_case_note: "update public.member_case_updates set learning_undone_at = now() where id = ($1::jsonb->>'id')::uuid",
    request_member_steward: "delete from public.member_steward_requests where id = ($1::jsonb->>'id')::uuid",
    create_member_evidence_log_entry: "update public.member_evidence_log_entries set archived_at = now() where id = ($1::jsonb->>'id')::uuid",
    "a channel post": "update public.chapter_thread_posts set deleted_at = now() where thread_id = ($1::jsonb->>'thread')::uuid and body = $1::jsonb->>'body'",
    "a problem report": "delete from public.member_intake_reports where reporter_id = ($1::jsonb->>'reporter')::uuid and title = $1::jsonb->>'title'",
  };

  beforeAll(async () => {
    admin = await connect("same-write-admin");
    first = await connect("same-write-first");
    second = await connect("same-write-second");
    lesson = (await admin.query("select id from public.member_rights_lessons order by order_index, id limit 1")).rows[0]?.id;
    await admin.query("begin");
    await admin.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [ids.org, chapter]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9793)", [chapter, ids.org]);
    await admin.query("insert into public.chapter_workstreams(chapter_id,name) values ($1,'General') on conflict do nothing", [chapter]);
    for (const who of Object.keys(session)) {
      await admin.query("insert into auth.users(id,email) values($1,$2)", [ids[who], `${ids[who]}@same-write.invalid`]);
      await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.org, ids[who]]);
      await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[who], chapter]);
      await admin.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [ids[who], chapter, `Fictional ${who}`]);
      await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session[who], ids[who]]);
      await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), ids[who]]);
      if (who === "steward" || who === "coordinator") {
        if (who === "coordinator") await admin.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [ids.org, ids[who], who]);
        await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [ids[who], who, chapter]);
        await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [ids[who], who, chapter]);
      }
    }
    const unit = (await admin.query("select id from private.chapter_units where chapter_id = $1 order by id limit 1", [chapter])).rows[0]?.id
      ?? (await admin.query("insert into private.chapter_units(chapter_id,organization_id,name) values ($1,$2,'Fictional unit') returning id", [chapter, ids.org])).rows[0].id;
    await admin.query("insert into private.chapter_role_scopes(user_id,role,chapter_id,unit_id) values ($1,'steward',$2,$3)", [ids.steward, chapter, unit]);
    for (const id of [ids.case, ids.case2]) {
      await admin.query("insert into public.member_cases(id,user_id,reference,title,case_type,chapter_id,steward_user_id) values($1,$2,$3,'Fictional case','Pay',$4,$5)", [id, ids.member, `GR-${id.slice(0, 8)}`, chapter, ids.steward]);
    }
    await admin.query("insert into public.member_conversations(id,user_id,title) values($1,$2,'Chapter steward')", [ids.conversation, ids.member]);
    await admin.query("insert into public.member_conversations(id,user_id,title,steward_user_id) values($1,$2,'Fictional steward',$3)", [ids.conversation2, ids.member, ids.steward]);
    await admin.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.steward, role: "authenticated", aal: "aal2", session_id: session.steward })]);
    for (const id of [ids.task, ids.task2]) {
      await admin.query("insert into public.chapter_tasks(id,chapter_id,title,created_by,updated_by,workstream) values($1,$2,'Fictional task',$3,$3,'General')", [id, chapter, ids.steward]);
    }
    await admin.query("insert into public.chapter_spaces(id,name,visibility,chapter_id) values ($1,'Fictional space','chapter',$2)", [ids.space, chapter]);
    await admin.query("insert into public.chapter_threads(id,space_id,title,kind) values ($1,$3,'One','topic'),($2,$3,'Two','topic')", [ids.thread, ids.thread2, ids.space]);
    held = (await admin.query("select release_at from public.platform_setting_definitions where key = $1", [logSwitch])).rows[0].release_at;
    await admin.query("update public.platform_setting_definitions set release_at = null where key = $1", [logSwitch]);
    await admin.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,$2,'true')", [ids.org, logSwitch]);
    await admin.query("commit");
    const made = [await save(first, "member", log("other", "First entry", "")), await save(first, "member", log("other", "Second entry", ""))];
    [entry, entry2] = made.map(({ answer, message: why }) => { expect(answer?.id, why).toBeTruthy(); return answer.id; });
    await admin.query("update public.member_evidence_log_entries set shared_with_steward = true, shared_at = now() where id = any($1)", [[entry, entry2]]);
  }, 60_000);

  afterAll(async () => {
    for (const client of [first, second]) { await client?.query("rollback").catch(() => {}); await client?.end(); }
    if (admin) {
      await admin.query("rollback").catch(() => {});
      const people = [ids.member, ids.other, ids.steward, ids.coordinator];
      await admin.query("begin");
      await admin.query("set local session_replication_role = replica");
      // #15976: first, because the loop below deletes the posts by chapter and no trigger runs here.
      await admin.query("delete from private.record_translations where source_table = 'public.chapter_thread_posts' and source_id in (select id::text from public.chapter_thread_posts where author_id = any($1))", [people]);
      const { rows } = await admin.query(`select c.table_schema s, c.table_name t, c.column_name k from information_schema.columns c
        join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
        where c.table_schema in ('public','private') and c.column_name in ('organization_id','chapter_id','user_id') and c.data_type in ('uuid','text')`);
      const values = { organization_id: [ids.org], chapter_id: [chapter], user_id: people };
      for (const { s, t, k } of rows) await admin.query(`delete from "${s}"."${t}" where "${k}"::text = any($1)`, [values[k]]);
      await admin.query("delete from public.chapter_thread_posts where author_id = any($1)", [people]);
      await admin.query("delete from public.member_intake_reports where reporter_id = any($1)", [people]);
      await admin.query("delete from public.chapter_threads where space_id = $1", [ids.space]);
      if (held !== undefined) await admin.query("update public.platform_setting_definitions set release_at = $2 where key = $1", [logSwitch, held]);
      await admin.query("delete from public.member_profiles where id = any($1)", [people]);
      await admin.query("delete from public.chapters where id = $1", [chapter]);
      await admin.query("delete from public.organizations where id = $1", [ids.org]);
      await admin.query("commit");
      await admin.query("delete from auth.users where id = any($1)", [people]);
      await admin.end();
    }
  }, 60_000);

  beforeEach(async () => {
    for (const client of [first, second, admin]) await client.query("rollback");
  });

  it("still serves all 16 legacy pay arguments with the ten-second retry window (#15633)", async () => {
    const legacy = call("create_member_evidence_log_entry", [
      "text", "text", "text", "timestamptz", "numeric", "date", "text", "date",
      "timestamptz", "timestamptz", "text", "integer", "text", "text", "text", "text",
    ]);
    const draft = legacy("witness", "Older client", "Saw the shift", null, null, null, null, null,
      null, null, null, null, null, null, "Fictional witness", "witness@example.invalid");
    const saved = await save(first, "member", draft);
    expect(saved.answer, saved.message).toMatchObject({ witnessName: "Fictional witness", witnessContact: "witness@example.invalid" });
    expect(await save(second, "member", draft)).toEqual(saved);
    await tenSecondsPass();
    const later = await save(second, "member", draft);
    expect(later.answer?.id, later.message).toBeTruthy();
    expect(later.answer.id).not.toBe(saved.answer.id);
  });

  it("keeps a pay entry once across concurrent and late retries with a request key (#15633)", async () => {
    const key = randomUUID();
    const write = (notes, request = key) => [
      "select public.create_member_evidence_log_entry('hours', 'Hours', $1, p_hours_worked => 2.75, p_request_key => $2) as v",
      [notes, request],
    ];
    const same = write("Two shifts");
    const before = (await traces()).entries;
    await start(first, "member", pathOf(same));
    await start(second, "member", pathOf(same));
    const saved = await settled(first.query(...same));
    expect(saved.answer?.id, saved.message).toBeTruthy();
    const repeat = settled(second.query(...same));
    expect(await waiting(second)).toBe(true);
    await first.query("commit");
    expect(await repeat).toEqual(saved);
    await second.query("commit");
    await tenSecondsPass();
    expect(await save(second, "member", same)).toEqual(saved);
    expect(await save(first, "member", write("Changed"))).toMatchObject({ code: "22023" });
    expect((await traces()).entries).toBe(before + 1);
    // Different people and deliberately repeated drafts never share a receipt.
    for (const [who, draft] of [["other", same], ["member", write("Two shifts", randomUUID())]]) {
      const result = await save(first, who, draft);
      expect(result.answer?.id, result.message).toBeTruthy();
      expect(result.answer.id).not.toBe(saved.answer.id);
    }
    const archived = await save(first, "member", ["select public.archive_member_evidence_log_entry($1) v", [saved.answer.id]]);
    expect(archived.code).toBeUndefined();
    expect(await save(second, "member", same)).toMatchObject({ code: "42501" });
  });

  it("answers a pay offer and a witness entry sent again under their key with the first entry, whatever the spacing (#15633)", async () => {
    const offer = (facility, currency, key) => [`select public.create_member_evidence_log_entry('pay_offer', '  Night offer  ', '  ', p_pay_offer_facility => $1,
      p_pay_offer_shift_date => '2026-12-01', p_pay_offer_role => ' RN ', p_pay_offer_rate_cents => 4850, p_pay_offer_currency => $2, p_pay_offer_agency => ' ShiftApp ', p_request_key => $3) v`, [facility, currency, key]];
    const witness = (contact, key) => ["select public.create_member_evidence_log_entry('witness', ' Saw it ', p_witness_name => ' Fictional witness ', p_witness_contact => $1, p_request_key => $2) v", [contact, key]];
    const hours = (worked, key) => ["select public.create_member_evidence_log_entry('hours', 'Hours', p_hours_worked => $1::numeric, p_work_date => '2026-12-01', p_request_key => $2) v", [worked, key]];
    for (const [write, first_, other] of [[offer, [" Mercy ", null], ["Other", null]], [offer, [" Mercy ", " usd "], [" Mercy ", "CAD"]], [witness, [" "], ["witness@example.invalid"]], [hours, ["2.755"], ["3"]]]) {
      const key = randomUUID();
      const saved = await save(first, "member", write(...first_, key));
      expect(saved.answer?.id, saved.message).toBeTruthy();
      await tenSecondsPass();
      expect(await save(second, "member", write(...first_, key))).toEqual(saved);
      expect(await save(second, "member", write(...other, key))).toMatchObject({ code: "22023" });
    }
  });

  it("opens one case for a log entry however late or changed it is asked again, and a new one once that case was undone (#15633)", async () => {
    const made = await save(first, "member", log("other", "One case only", "Fictional"));
    const id = made.answer.id;
    expect((await save(first, "member", ["select public.set_member_evidence_log_share($1, true) v", [id]])).code).toBeUndefined();
    const before = (await traces()).cases;
    const opened = await save(first, "member", attach(id, "First title"));
    expect(opened.answer?.attachedCaseId, opened.message).toBeTruthy();
    expect(opened.answer).not.toHaveProperty("alreadyAttached");
    const after = await traces();
    expect(after.cases).toBe(before + 1);
    await tenSecondsPass();
    for (const title of ["First title", "Edited title"]) {
      const again = await save(second, "member", attach(id, title));
      expect(again.answer, again.message).toEqual({ ...opened.answer, alreadyAttached: true });
      expect(await traces()).toEqual(after);
    }
    expect(await save(second, "other", attach(id, "First title"))).toMatchObject({ code: "42501" });
    // Another case of the same person still takes the entry over.
    const moved = await save(first, "member", ["select public.attach_member_evidence_log_to_case($1, $2) v", [id, ids.case]]);
    expect(moved.answer?.attachedCaseId, moved.message).toBe(ids.case);
    expect(moved.answer).not.toHaveProperty("alreadyAttached");
    const back = await save(first, "member", ["select public.attach_member_evidence_log_to_case($1, $2) v", [id, opened.answer.attachedCaseId]]);
    expect(back.answer?.attachedCaseId, back.message).toBe(opened.answer.attachedCaseId);
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("update public.member_cases set learning_undone_at = now() where id = $1", [opened.answer.attachedCaseId]);
    await admin.query("commit");
    const fresh = await save(second, "member", attach(id, "First title"));
    expect(fresh.answer?.attachedCaseId, fresh.message).toBeTruthy();
    expect(fresh.answer.attachedCaseId).not.toBe(opened.answer.attachedCaseId);
    expect(fresh.answer).not.toHaveProperty("alreadyAttached");
  });

  it.each(Array.from({ length: 13 }, (_, index) => index))("write %i", async (index) => {
    const [name, who, row, write, different, otherPerson] = writes()[index];
    // Two requests at one moment: the second waits for the first, then answers the same.
    await start(first, who, pathOf(write));
    await start(second, who, pathOf(write));
    const saved = await settled(first.query(...write));
    expect(saved.answer, `${name}: ${saved.message}`).toBeTruthy();
    const repeat = settled(second.query(...write));
    expect(await waiting(second), `${name}: the repeat waits`).toBe(true);
    await first.query("commit");
    const after = await traces();
    expect(await repeat, name).toEqual(saved);
    await second.query("commit");
    expect(await traces(), `${name}: the repeat leaves nothing`).toEqual(after);
    // And a moment later.
    expect(await save(second, who, write), name).toEqual(saved);
    expect(await traces(), name).toEqual(after);

    // Taken back and sent again within the 10 seconds: the person means it.
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    expect((await admin.query(takenBack[name], [JSON.stringify(saved.answer)])).rowCount, `${name}, taken back`).toBeGreaterThan(0);
    await admin.query("commit");
    const gone = (await traces())[row];
    const again = await save(first, who, write);
    expect(again.answer, `${name}, again: ${again.message}`).toBeTruthy();
    expect((await traces())[row], `${name}, sent again after it was taken back`).toBe(gone + 1);
    expect(await save(second, who, write), `${name}, and its own repeat`).toEqual(again);

    for (const other of different) {
      const before = (await traces())[row];
      const result = await save(first, who, other);
      expect(result.answer, `${name}, different: ${result.message}`).toBeTruthy();
      expect((await traces())[row], `${name}, different`).toBe(before + 1);
    }
    if (otherPerson) {
      const before = (await traces())[row];
      const result = await save(first, otherPerson, write);
      expect(result.answer, `${name}, another person: ${result.message}`).toBeTruthy();
      expect((await traces())[row], `${name}, another person`).toBe(before + 1);
    }
    await tenSecondsPass();
    const before = (await traces())[row];
    const later = await save(first, who, write);
    expect(later.answer, `${name}, later: ${later.message}`).toBeTruthy();
    // A log entry that has its case is answered with that case, however late (#15633).
    expect((await traces())[row], `${name}, later`).toBe(name === "attach_member_evidence_log_to_case" ? before : before + 1);
  }, 60_000);

  // #16004: a Steward's note under the key its page made for it. The key decides,
  // however long ago the first try was; only the first try is saved.
  it("saves a Steward's case note under its key once, and refuses that key for anything else", async () => {
    const keyed = call("steward_add_case_note", ["uuid", "text", "date", "uuid"]);
    const key = randomUUID();
    const write = keyed(ids.case, "Words under a key", "2026-12-01", key);
    // Two presses at one moment: the second waits, then answers with the first note.
    await start(first, "steward", pathOf(write));
    await start(second, "steward", pathOf(write));
    const saved = await settled(first.query(...write));
    expect(saved.answer, saved.message).toMatchObject({ caseId: ids.case, body: "Words under a key", occurredOn: "2026-12-01" });
    const repeat = settled(second.query(...write));
    expect(await waiting(second)).toBe(true);
    await first.query("commit");
    const after = await traces();
    expect(await repeat).toEqual(saved);
    await second.query("commit");
    // And long after the 10 seconds.
    await tenSecondsPass();
    expect(await save(second, "steward", write)).toEqual(saved);
    expect(await save(second, "steward", keyed(ids.case, "  Words under a key ", null, key))).toEqual(saved);
    expect(await traces()).toEqual(after);

    const mismatch = { code: "22023", message: "note retry does not match the original note" };
    expect(await save(first, "steward", keyed(ids.case, "Changed words", "2026-12-01", key))).toEqual(mismatch);
    expect(await save(first, "steward", keyed(ids.case, "Words under a key", "2026-12-02", key))).toEqual(mismatch);
    expect(await save(first, "steward", keyed(ids.case2, "Words under a key", "2026-12-01", key))).toEqual(mismatch);
    expect(await save(first, "steward", keyed(ids.case, "Words under a key", "2026-12-01", null))).toMatchObject({ code: "22023", message: "a note key is required" });
    // Access comes before the key: who may not write here learns nothing about it.
    for (const id of [key, randomUUID()]) {
      expect(await save(first, "coordinator", keyed(ids.case, "Words under a key", "2026-12-01", id))).toEqual({ code: "42501", message: "steward role and MFA required" });
    }
    const steward = (id) => admin.query("update public.member_cases set steward_user_id = $2 where id = $1", [ids.case, id]);
    try {
      // The case moves to another Steward: the key stays with the note's writer.
      await admin.query("begin");
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [ids.coordinator, chapter]);
      await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [ids.coordinator, chapter]);
      await admin.query("insert into private.chapter_role_scopes(user_id,role,chapter_id,unit_id) select $1, role, chapter_id, unit_id from private.chapter_role_scopes where user_id = $2", [ids.coordinator, ids.steward]);
      await admin.query("commit");
      await steward(ids.coordinator);
      for (const id of [key, randomUUID()]) {
        expect(await save(first, "steward", keyed(ids.case, "Words under a key", "2026-12-01", id))).toEqual({ code: "42501", message: "case not found or not yours" });
      }
      expect(await save(first, "coordinator", keyed(ids.case, "Words under a key", "2026-12-01", key))).toEqual(mismatch);
    } finally {
      await admin.query("rollback");
      await steward(ids.steward);
      await admin.query("begin");
      await admin.query("delete from private.chapter_role_scopes where user_id = $1", [ids.coordinator]);
      await admin.query("delete from public.member_role_chapters where user_id = $1 and role = 'steward'", [ids.coordinator]);
      await admin.query("delete from public.member_roles where user_id = $1 and role = 'steward'", [ids.coordinator]);
      await admin.query("commit");
    }
    expect((await traces()).notes).toBe(after.notes);

    // The same words under a new key are a second note, also within the 10 seconds.
    const secondNote = await save(first, "steward", keyed(ids.case, "Words under a key", "2026-12-01", randomUUID()));
    expect(secondNote.answer?.id, secondNote.message).not.toBe(saved.answer.id);
    expect((await traces()).notes).toBe(after.notes + 1);
    // An undone note gives its key back: the note sent again is saved.
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query(takenBack.steward_add_case_note, [JSON.stringify(saved.answer)]);
    await admin.query("commit");
    const again = await save(first, "steward", write);
    expect(again.answer?.id, again.message).not.toBe(saved.answer.id);
    expect(await save(second, "steward", write)).toEqual(again);
    expect((await traces()).notes).toBe(after.notes + 2);
  }, 60_000);

  // #16240: the Grievance coordinator's two notes, plain and with mentions.
  it.each([
    ["coordinator_add_case_note", ["uuid", "text", "uuid"], []],
    ["casework_add_case_note", ["uuid", "text", "uuid[]", "uuid"], [[ids.steward]]],
  ])("saves %s under its key once, and refuses that key for anything else", async (name, casts, mentions) => {
    const keyed = call(name, casts);
    const key = randomUUID();
    const words = `Words of ${name}`;
    const note = (body, id, at = ids.case, who = mentions) => keyed(at, body, ...who, id);
    const write = note(words, key);
    const before = await traces();
    // Two presses at one moment: the second waits, then answers with the first note.
    await start(first, "coordinator", pathOf(write));
    await start(second, "coordinator", pathOf(write));
    const saved = await settled(first.query(...write));
    expect(saved.answer, saved.message).toMatchObject({ caseId: ids.case, body: words, ...(mentions.length ? { mentionedUserIds: [ids.steward] } : {}) });
    const repeat = settled(second.query(...write));
    expect(await waiting(second)).toBe(true);
    await first.query("commit");
    const after = await traces();
    expect(after.notes).toBe(before.notes + 1);
    if (mentions.length) expect(after.notices).toBeGreaterThan(before.notices);
    expect(await repeat).toEqual(saved);
    await second.query("commit");
    // And long after the 10 seconds. A colleague named twice, or the writer, is the same note.
    await tenSecondsPass();
    expect(await save(second, "coordinator", write)).toEqual(saved);
    expect(await save(second, "coordinator", note(`  ${words} `, key, ids.case, mentions.map((who) => [...who, ...who, ids.coordinator, null])))).toEqual(saved);
    expect(await traces()).toEqual(after);

    const mismatch = { code: "22023", message: "note retry does not match the original note" };
    expect(await save(first, "coordinator", note("Changed words", key))).toEqual(mismatch);
    expect(await save(first, "coordinator", note(words, key, ids.case2))).toEqual(mismatch);
    if (mentions.length) {
      expect(await save(first, "coordinator", note(words, key, ids.case, [[]]))).toEqual(mismatch);
      expect(await save(first, "coordinator", call("coordinator_add_case_note", ["uuid", "text", "uuid"])(ids.case, words, key))).toEqual(mismatch);
    }
    expect(await save(first, "coordinator", note(words, null))).toEqual({ code: "22023", message: "a note key is required" });
    // Access comes before the key: who may not write here learns nothing about it.
    for (const id of [key, randomUUID(), null]) {
      expect(await save(first, "steward", note(words, id))).toEqual({ code: "42501", message: "coordinator role required" });
    }
    try {
      // Another coordinator of the chapter: the key stays with the note's writer.
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids.steward, chapter]);
      await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids.steward, chapter]);
      expect(await save(first, "steward", note(words, key))).toEqual(mismatch);
    } finally {
      await admin.query("delete from public.member_role_chapters where user_id = $1 and role = 'coordinator'", [ids.steward]);
      await admin.query("delete from public.member_roles where user_id = $1 and role = 'coordinator'", [ids.steward]);
    }
    expect((await traces()).notes).toBe(after.notes);

    // The same words under a new key are a second note, also within the 10 seconds.
    const secondNote = await save(first, "coordinator", note(words, randomUUID()));
    expect(secondNote.answer?.id, secondNote.message).not.toBe(saved.answer.id);
    expect((await traces()).notes).toBe(after.notes + 1);
    // An undone note gives its key back: the note sent again is saved.
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query(takenBack.coordinator_add_case_note, [JSON.stringify(saved.answer)]);
    await admin.query("commit");
    const again = await save(first, "coordinator", write);
    expect(again.answer?.id, again.message).not.toBe(saved.answer.id);
    expect(await save(second, "coordinator", write)).toEqual(again);
    expect((await traces()).notes).toBe(after.notes + 2);
  }, 60_000);

  // The forms with a key must call the existing functions, never carry a copy of
  // their text: what a later migration adds there, such as a notice to the
  // member, then holds for notes saved with a key too.
  it.each([
    ["steward_add_case_note", "steward", "private.steward_add_case_note_once(p_case_id uuid, p_body text, p_occurred_on date)", ["uuid", "text", "date", "uuid"], [null]],
    ["coordinator_add_case_note", "coordinator", "private.coordinator_add_case_note_once(p_case_id uuid, p_body text)", ["uuid", "text", "uuid"], []],
    ["casework_add_case_note", "coordinator", "public.casework_add_case_note(p_case_id uuid, p_body text, p_mention_ids uuid[] default '{}'::uuid[])", ["uuid", "text", "uuid[]", "uuid"], [[]]],
  ])("saves %s with a key through the existing function", async (name, who, existing, casts, extra) => {
    const write = call(name, casts)(ids.case, "Words for the existing function", ...extra, randomUUID());
    await start(admin, who, pathOf(write));
    try {
      await admin.query("reset role");
      await admin.query(`create or replace function ${existing} returns jsonb language plpgsql set search_path = '' as $f$ begin raise exception 'the existing function ran' using errcode = 'ZZ610'; end; $f$`);
      await admin.query("set local role authenticated");
      expect(await settled(admin.query(...write))).toEqual({ code: "ZZ610", message: "the existing function ran" });
    } finally {
      await admin.query("rollback");
    }
  });

  it("opens another case for a log entry that was detached and is attached again", async () => {
    await tenSecondsPass();
    const saved = await save(first, "member", attach(entry, "Attached and detached"));
    expect(saved.answer, saved.message).toBeTruthy();
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("update public.member_evidence_log_entries set attached_case_id = null, attached_at = null where id = $1", [entry]);
    await admin.query("commit");
    const { cases } = await traces();
    const again = await save(first, "member", attach(entry, "Attached and detached"));
    expect(again.answer?.attachedCaseId, again.message).toBeTruthy();
    expect(again.answer.attachedCaseId).not.toBe(saved.answer.attachedCaseId);
    expect((await traces()).cases).toBe(cases + 1);
  });

  // #15968: this write brings its own key, so it holds for longer than 10 seconds.
  it("makes one bid round of two sends with one key at the same moment", async () => {
    const bid = (key) => ["select public.save_chapter_bid_window(null, $1, 'One round', '2026-12-01T12:00:00Z', '2026-12-09T12:00:00Z', 'open', $2) v", [chapter, key]];
    const rounds = async () => (await admin.query("select count(*)::int n from private.chapter_bid_windows where chapter_id = $1", [chapter])).rows[0].n;
    const key = randomUUID();
    const before = await rounds();
    await start(first, "steward", pathOf(bid(key)));
    await start(second, "steward", pathOf(bid(key)));
    const saved = await settled(first.query(...bid(key)));
    expect(saved.answer?.id, saved.message).toBeTruthy();
    const repeat = settled(second.query(...bid(key)));
    expect(await waiting(second), "the second one waits").toBe(true);
    await first.query("commit");
    expect(await repeat).toEqual(saved);
    await second.query("commit");
    expect(await rounds()).toBe(before + 1);
  });

  it("leaves a write inside another function alone", async () => {
    const before = (await traces()).messages;
    for (let turn = 0; turn < 2; turn += 1) {
      const result = await save(first, "member", message(ids.conversation, "Sent by another function"), "/rpc/send_connected_workflow_message");
      expect(result.answer, result.message).toBeTruthy();
    }
    expect((await traces()).messages).toBe(before + 2);
  });

  it("keeps nothing for longer than the next write, and nobody can read it", async () => {
    await tenSecondsPass();
    await save(first, "member", message(ids.conversation, "The next write"));
    expect((await admin.query("select count(*)::int n from private.repeated_writes")).rows[0].n).toBe(1);
    // The kept answer holds no readable word of what was sent.
    await save(first, "member", ownNote(ids.case, "Words that stay private", null));
    expect((await admin.query("select bool_or(position(convert_to('stay private', 'UTF8') in answer) > 0) seen from private.repeated_writes")).rows[0].seen).toBe(false);
    expect((await save(first, "member", ["select count(*) v from private.repeated_writes", []], "/repeated_writes")).code).toBe("42501");
  });
});
