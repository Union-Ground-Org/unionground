// @vitest-environment node
//
// #15730: eleven staff saves replace a whole row. Each takes the values the
// person saw (p_expected) and is refused, PT409 with nothing written, when a
// colleague has changed one of them, also when both saves arrive at one moment.
// A call that names none, as pages opened earlier send it, still saves, but
// never gives back what is shut now.
//
// Disposable database only: two sessions need committed rows, so the fictional
// organization is committed and removed afterwards.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { stripOuterTransaction } from "../scripts/hosted-migration-apply-runner.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

// Ten in the first migration; the contact entry follows in its own.
const migration = ["staff_saves_refuse_what_changed_meanwhile", "contact_entry_save_refuses_what_changed_meanwhile"].map((name) => stripComments(loadMigrationSql(name))).join("\n");
const CHANGED = { code: "PT409", detail: "changed_since_opened", message: "changed since it was opened" };
const NOTICE_SWITCH = "features.automation.minutes_pre_event_notice";

describe("staff saves refuse what changed meanwhile (migration)", () => {
  it("changes functions only and leaves every table, trigger and policy alone", () => {
    expect(migration).not.toMatch(/\b(alter|create|drop|lock)\s+(table|trigger|policy|index)\b/i);
  });

  it("reads the row under its lock before it compares, in each of the eleven functions", () => {
    const names = [...migration.matchAll(/CREATE FUNCTION (public\.\w+)\([^;]*?p_expected jsonb DEFAULT NULL::jsonb\)/g)].map((match) => match[1]);
    expect(names).toHaveLength(11);
    for (const name of names) {
      const body = fnBody(migration, name);
      expect(body.match(/private\.assert_saw_current\(/g), name).toHaveLength(1);
      const before = body.slice(0, body.indexOf("private.assert_saw_current("));
      expect(before, name).toMatch(/for update/);
      expect(before, name).not.toMatch(/\bupdate (public|private)\./);
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("staff saves refuse what changed meanwhile on a disposable database", () => {
  const ids = Object.fromEntries(["org", "ana", "ben", "member"].map((key) => [key, randomUUID()]));
  const session = Object.fromEntries(["ana", "ben", "member"].map((key) => [key, randomUUID()]));
  const chapter = `staff-saves-${ids.org}`;
  const events = [`staff-saves-a-${ids.org}`, `staff-saves-b-${ids.org}`];
  let admin, first, second;

  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    return client;
  };
  const start = async (client, who) => {
    await client.query("begin");
    await client.query("set local statement_timeout = '20s'");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids[who], role: "authenticated", aal: "aal2", session_id: session[who] })]);
    await client.query("set local role authenticated");
  };
  const settled = (promise) => promise.then((result) => ({ answer: result.rows[0].v }),
    (error) => ({ code: error.code, detail: error.detail, message: error.message }));
  const save = async (client, who, [sql, params]) => {
    await start(client, who);
    const result = await settled(client.query(sql, params));
    await client.query(result.code ? "rollback" : "commit");
    return result;
  };
  const made = async (call) => {
    const { answer, message } = await save(first, "ana", call);
    expect(answer, message).toBeTruthy();
    return answer;
  };
  const waiting = async (client) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await admin.query("select wait_event_type = 'Lock' as w from pg_stat_activity where pid=$1", [client.processID]);
      if (rows[0]?.w === true) return true;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return false;
  };
  // Named arguments, as PostgREST sends them; p_expected only when it is given.
  const call = (name, casts) => (args, expected) => {
    const named = Object.entries(args);
    const parts = named.map(([key], index) => `${key} => $${index + 1}::${casts[key]}`);
    if (expected !== undefined) parts.push(`p_expected => $${named.length + 1}::jsonb`);
    return [`select to_jsonb(public.${name}(${parts.join(", ")})) v`,
      [...named.map(([, value]) => value), ...(expected === undefined ? [] : [JSON.stringify(expected)])]];
  };
  const row = async (table, id, key = "id") => (await admin.query(`select to_jsonb(r) v from ${table} r where r.${key}::text = $1`, [id])).rows[0]?.v ?? null;

  const committee = call("save_chapter_committee", { p_id: "uuid", p_chapter: "text", p_name: "text", p_purpose: "text", p_starts_on: "date", p_ends_on: "date", p_grievance_access: "boolean" });
  const policy = call("set_chapter_access_policy", { p_chapter: "text", p_steward_grievances: "boolean", p_steward_breadth: "text" });
  const document = call("update_chapter_document_content", { p_id: "uuid", p_title: "text", p_document_type: "text", p_summary: "text", p_body: "text", p_visibility: "text", p_action: "text" });
  const space = call("update_chapter_space_content", { p_id: "uuid", p_name: "text", p_description: "text", p_visibility: "text", p_archive: "boolean", p_name_es: "text", p_description_es: "text" });
  const notice = call("save_minutes_pre_event_notice", { p_record_id: "uuid", p_event_id: "text", p_audience: "text", p_hours_before: "integer" });
  const contact = call("save_chapter_contact_log", { p_contact_id: "uuid", p_contact_kind: "text", p_channel: "text", p_purpose: "text", p_summary: "text", p_outcome: "text", p_occurred_at: "timestamptz", p_follow_up_at: "timestamptz", p_subject_user_id: "uuid", p_case_id: "uuid", p_task_id: "uuid", p_archive: "boolean" });
  const article = call("save_chapter_kb_article", { p_article_id: "uuid", p_kind: "text", p_title: "text", p_article_ref: "text", p_body: "text", p_keywords: "text[]", p_status: "text", p_confirm_verified: "boolean", p_chapter_id: "text" });
  const step = call("save_organization_onboarding_step", { p_step_id: "uuid", p_title: "text", p_description: "text", p_position: "integer", p_active: "boolean", p_idempotency_key: "uuid" });
  const message = call("save_welcome_campaign_step", { p_campaign_id: "uuid", p_step_id: "uuid", p_position: "integer", p_delay_days: "integer", p_locale: "text", p_subject: "text", p_body: "text", p_active: "boolean", p_idempotency_key: "uuid" });
  const campaign = call("save_welcome_campaign", { p_campaign_id: "uuid", p_name: "text", p_state: "text", p_idempotency_key: "uuid" });
  const enrollment = call("transition_member_welcome_enrollment", { p_enrollment_id: "uuid", p_state: "text", p_idempotency_key: "uuid" });

  const newCampaign = async (state) => (await made(campaign({ p_campaign_id: null, p_name: `Welcome ${randomUUID()}`, p_state: state, p_idempotency_key: randomUUID() }))).id;
  const newSpace = () => made(["insert into public.chapter_spaces(name,description,visibility,name_es) values($1,'About it','chapter','Espacio') returning id v", [`Space ${randomUUID()}`]]);
  const newDocument = () => made(["insert into public.chapter_documents(title,document_type,summary,body,visibility) values('Plan','policy','Short','Words','chapter') returning id v", []]);
  const newMinutes = async () => (await made(["select public.save_institutional_record(null,'minutes','June minutes','What was said',now(),'chapter','publish') v", []])).id;
  let place = 1;

  // For each function: how the item is made, how it is read, the call that
  // saves a stored row with some fields changed, the fields the save replaces,
  // what a colleague changes, what the person changes, and what an old page
  // may not give back: [the stored state, the save that would undo it].
  const saves = {
    save_chapter_committee: {
      make: async () => (await made(committee({ p_id: null, p_chapter: chapter, p_name: "Safety", p_purpose: "Safe work", p_starts_on: "2026-01-01", p_ends_on: "2027-06-30", p_grievance_access: true }))).id,
      read: (id) => row("private.chapter_committees", id),
      save: (r, expected) => committee({ p_id: r.id, p_chapter: chapter, p_name: r.name, p_purpose: r.purpose, p_starts_on: r.starts_on, p_ends_on: r.ends_on, p_grievance_access: r.grievance_access }, expected),
      fields: ["name", "purpose", "starts_on", "ends_on", "grievance_access"],
      colleague: { grievance_access: false }, person: { purpose: "Safer work" },
      shut: [[{ grievance_access: false }, { grievance_access: true }], [{ ends_on: "2026-02-01" }, { ends_on: "2027-06-30" }],
        [{ ends_on: "2026-02-01" }, { ends_on: null }], [{ starts_on: "2026-03-01" }, { starts_on: "2026-01-01" }]],
    },
    set_chapter_access_policy: {
      make: async () => {
        await admin.query("insert into private.chapter_access_policies(chapter_id,steward_grievances,steward_breadth) values($1,true,'local') on conflict (chapter_id) do update set steward_grievances=true, steward_breadth='local'", [chapter]);
        return chapter;
      },
      read: () => row("private.chapter_access_policies", chapter, "chapter_id"),
      save: (r, expected) => policy({ p_chapter: chapter, p_steward_grievances: r.steward_grievances, p_steward_breadth: r.steward_breadth }, expected),
      fields: ["steward_grievances", "steward_breadth"],
      colleague: { steward_grievances: false }, person: { steward_breadth: "chapter" },
      shut: [[{ steward_grievances: false }, { steward_grievances: true }], [{ steward_breadth: "chapter" }, { steward_breadth: "local" }]],
    },
    update_chapter_document_content: {
      make: newDocument,
      read: (id) => row("public.chapter_documents", id),
      save: (r, expected) => document({ p_id: r.id, p_title: r.title, p_document_type: r.document_type, p_summary: r.summary, p_body: r.body, p_visibility: r.visibility, p_action: r.action ?? "save" }, expected),
      fields: ["title", "document_type", "summary", "body", "visibility", "status"],
      colleague: { visibility: "staff" }, person: { title: "The plan" },
      shut: [[{ visibility: "staff" }, { visibility: "chapter" }], [{ visibility: "staff" }, { visibility: "chapter", action: "republish" }],
        [{ action: "archive" }, { action: "republish" }]],
    },
    update_chapter_space_content: {
      make: newSpace,
      read: (id) => row("public.chapter_spaces", id),
      save: (r, expected) => space({ p_id: r.id, p_name: r.name, p_description: r.description, p_visibility: r.visibility, p_archive: r.archived_at != null }, expected),
      fields: ["name", "description", "name_es", "description_es", "visibility", "archived_at"],
      colleague: { visibility: "private" }, person: { description: "More about it" },
      shut: [[{ visibility: "private" }, { visibility: "chapter" }], [{ visibility: "private" }, { visibility: "staff" }],
        [{ visibility: "staff" }, { visibility: "chapter" }], [{ archived_at: "now" }, { archived_at: null }]],
    },
    save_minutes_pre_event_notice: {
      make: async () => { const id = await newMinutes(); await made(notice({ p_record_id: id, p_event_id: events[0], p_audience: "all_members", p_hours_before: 24 })); return id; },
      read: (id) => row("private.meeting_minutes_event_notices", id, "record_id"),
      save: (r, expected) => notice({ p_record_id: r.record_id, p_event_id: r.event_id, p_audience: r.audience, p_hours_before: r.hours_before }, expected),
      fields: ["event_id", "audience", "hours_before", "status"],
      colleague: { audience: "stewards_only" }, person: { hours_before: 48 },
      shut: [[{ audience: "stewards_only" }, { audience: "all_members" }]],
    },
    save_chapter_contact_log: {
      make: async () => (await made(contact({ p_contact_id: null, p_contact_kind: "management", p_channel: "phone", p_purpose: "Schedule", p_summary: "First words", p_outcome: null, p_occurred_at: "2026-12-01T15:30:00.123456Z", p_follow_up_at: "2026-12-05T15:30:00Z" }))).id,
      read: (id) => row("public.chapter_contact_log", id),
      save: (r, expected) => contact({ p_contact_id: r.id, p_contact_kind: r.contact_kind, p_channel: r.channel, p_purpose: r.purpose, p_summary: r.summary, p_outcome: r.outcome, p_occurred_at: r.occurred_at, p_follow_up_at: r.follow_up_at, p_subject_user_id: r.subject_user_id, p_case_id: r.case_id, p_task_id: r.task_id, p_archive: r.archived_at != null }, expected),
      fields: ["subject_user_id", "contact_kind", "channel", "purpose", "summary", "outcome", "occurred_at", "follow_up_at", "case_id", "task_id", "archived_at"],
      colleague: { summary: "A colleague's words" }, person: { outcome: "Agreed" },
      shut: [[{ archived_at: "now" }, { archived_at: null }]],
    },
    save_chapter_kb_article: {
      make: async () => (await made(article({ p_article_id: null, p_kind: "faq", p_title: "Breaks", p_article_ref: "Guide 1", p_body: "Ten minutes", p_keywords: ["breaks"], p_status: "draft", p_confirm_verified: false }))).id,
      read: (id) => row("public.member_kb_articles", id),
      save: (r, expected) => article({ p_article_id: r.id, p_kind: r.kind, p_title: r.title, p_article_ref: r.article_ref, p_body: r.body, p_keywords: r.keywords, p_status: r.status, p_confirm_verified: r.status === "published" }, expected),
      fields: ["version"],
      colleague: { body: "Fifteen minutes" }, person: { title: "Rest breaks" },
      shut: [[(id) => admin.query("update public.member_kb_articles set status='retired' where id=$1", [id]), { status: "draft" }]],
    },
    save_organization_onboarding_step: {
      make: async () => (await made(step({ p_step_id: null, p_title: "Meet your Steward", p_description: "Say hello", p_position: place += 1, p_active: true, p_idempotency_key: randomUUID() }))).id,
      read: (id) => row("public.organization_onboarding_steps", id),
      save: (r, expected) => step({ p_step_id: r.id, p_title: r.title, p_description: r.description, p_position: r.position, p_active: r.active, p_idempotency_key: randomUUID() }, expected),
      fields: ["title", "description", "position", "active"],
      colleague: { active: false }, person: { title: "Meet the Steward" }, shut: [],
    },
    save_welcome_campaign_step: {
      make: async () => (await made(message({ p_campaign_id: await newCampaign("draft"), p_step_id: null, p_position: 0, p_delay_days: 1, p_locale: "en", p_subject: "Welcome", p_body: "Good to have you", p_active: true, p_idempotency_key: randomUUID() }))).id,
      read: (id) => row("public.organization_welcome_campaign_steps", id),
      save: (r, expected, key = randomUUID()) => message({ p_campaign_id: r.campaign_id, p_step_id: r.id, p_position: r.position, p_delay_days: r.delay_days, p_locale: r.locale, p_subject: r.subject, p_body: r.body, p_active: r.active, p_idempotency_key: key }, expected),
      fields: ["position", "delay_days", "locale", "subject", "body", "active"],
      colleague: { active: false }, person: { delay_days: 3 }, shut: [],
    },
    save_welcome_campaign: {
      make: () => newCampaign("active"),
      read: (id) => row("public.organization_welcome_campaigns", id),
      save: (r, expected, key = randomUUID()) => campaign({ p_campaign_id: r.id, p_name: r.name, p_state: r.state, p_idempotency_key: key }, expected),
      fields: ["name", "state"],
      colleague: { state: "archived" }, person: { state: "paused" },
      shut: [[{ state: "archived" }, { state: "active" }], [{ state: "archived" }, { state: "paused" }]],
    },
    transition_member_welcome_enrollment: {
      make: async () => (await admin.query("insert into public.member_welcome_enrollments(organization_id,campaign_id,member_user_id,state) values($1,$2,$3,'paused') returning id", [ids.org, await newCampaign("paused"), ids.member])).rows[0].id,
      read: (id) => row("public.member_welcome_enrollments", id),
      save: (r, expected, key = randomUUID()) => enrollment({ p_enrollment_id: r.id, p_state: r.state, p_idempotency_key: key }, expected),
      fields: ["state"],
      colleague: { state: "cancelled" }, person: { state: "active" },
      shut: [[{ state: "cancelled" }, { state: "active" }], [{ state: "cancelled" }, { state: "paused" }]],
    },
  };
  const seen = (item, stored) => Object.fromEntries(item.fields.map((field) => [field, stored[field]]));

  beforeAll(async () => {
    admin = await connect("staff-saves-admin");
    first = await connect("staff-saves-first");
    second = await connect("staff-saves-second");
    await admin.query("begin");
    await admin.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [ids.org, chapter]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9795)", [chapter, ids.org]);
    for (const who of Object.keys(session)) {
      await admin.query("insert into auth.users(id,email) values($1,$2)", [ids[who], `${ids[who]}@staff-saves.invalid`]);
      await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session[who], ids[who]]);
      await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), ids[who]]);
      await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.org, ids[who]]);
      await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[who], chapter]);
      await admin.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [ids[who], chapter, `Fictional ${who}`]);
      if (who === "member") continue;
      await admin.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)", [ids.org, ids[who]]);
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[who], chapter]);
      await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[who], chapter]);
    }
    for (const [index, id] of events.entries()) {
      await admin.query("insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id) values($1,'General meeting',now()+interval '30 days','Hall','Monthly meeting',$2,$3,$4)", [id, `SG-SAVE${index}23`, 9795 + index, chapter]);
    }
    await admin.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,$2,'true') on conflict (organization_id,setting_key) do update set value=excluded.value", [ids.org, NOTICE_SWITCH]);
    await admin.query("commit");
  }, 60_000);

  // Other proofs share this database, so nothing may stay behind.
  afterAll(async () => {
    for (const client of [first, second]) { await client?.query("rollback").catch(() => {}); await client?.end(); }
    if (!admin) return;
    await admin.query("rollback").catch(() => {});
    const people = [ids.ana, ids.ben, ids.member];
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const { rows } = await admin.query(`select c.table_schema s, c.table_name t, c.column_name k from information_schema.columns c
      join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
      where c.table_schema in ('public','private') and c.column_name in ('organization_id','chapter_id','user_id') and c.data_type in ('uuid','text')`);
    const values = { organization_id: [ids.org], chapter_id: [chapter], user_id: people };
    for (const { s, t, k } of rows) await admin.query(`delete from "${s}"."${t}" where "${k}"::text = any($1)`, [values[k]]);
    await admin.query("delete from public.member_admin_audit where actor = any($1)", [people]);
    await admin.query("delete from private.chapter_contact_log_audit where actor_id = any($1)", [people]);
    await admin.query("delete from public.member_profiles where id = any($1)", [people]);
    await admin.query("delete from public.chapters where id = $1", [chapter]);
    await admin.query("delete from public.organizations where id = $1", [ids.org]);
    await admin.query("commit");
    await admin.query("delete from auth.users where id = any($1)", [people]);
    await admin.end();
  }, 60_000);

  beforeEach(async () => {
    for (const client of [first, second]) await client.query("rollback");
  });

  it("refuses to undo the staff save helper while the contact save depends on it", async () => {
    const undo = stripOuterTransaction(readFileSync("supabase/rollback/20261221054000_staff_saves_refuse_what_changed_meanwhile.sql", "utf8"));
    await admin.query("begin read only");
    try {
      await expect(admin.query(undo)).rejects.toMatchObject({ code: "55000", message: expect.stringContaining("20261221067063") });
    } finally {
      await admin.query("rollback");
    }
  });

  it.each(Object.keys(saves))("%s refuses the second of two saves at one moment", async (name) => {
    const item = saves[name];
    const id = await item.make();
    const opened = await item.read(id);
    await start(first, "ana");
    await start(second, "ben");
    const saved = await settled(first.query(...item.save({ ...opened, ...item.colleague }, seen(item, opened))));
    expect(saved.answer, saved.message).toBeTruthy();
    const late = settled(second.query(...item.save({ ...opened, ...item.person }, seen(item, opened))));
    expect(await waiting(second), "the second save waits").toBe(true);
    await first.query("commit");
    expect(await late).toEqual(CHANGED);
    await second.query("rollback");
    const stored = await item.read(id);
    expect(stored).toMatchObject(item.colleague);

    // Read again, the same change goes through and keeps the colleague's.
    if (!item.shut.some(([state]) => state.state)) {
      const again = await save(second, "ben", item.save({ ...stored, ...item.person }, seen(item, stored)));
      expect(again.answer, again.message).toBeTruthy();
      expect(await item.read(id)).toMatchObject({ ...item.colleague, ...item.person });
    }
  }, 60_000);

  it.each(Object.keys(saves))("%s notices each value it replaces, and asks for all of them", async (name) => {
    const item = saves[name];
    const id = await item.make();
    const stored = await item.read(id);
    const other = (value) => (typeof value === "boolean" ? !value : typeof value === "number" ? value + 1
      : /^\d{4}-\d\d-\d\dT/.test(value ?? "") ? "2020-01-01T00:00:00Z" : /^\d{4}-\d\d-\d\d$/.test(value ?? "") ? "2020-01-01" : null);
    for (const field of item.fields) {
      const then = stored[field] === null ? (/_at$/.test(field) ? "2020-01-01T00:00:00Z" : /_id$/.test(field) ? randomUUID() : "older") : other(stored[field]);
      expect(await save(first, "ana", item.save({ ...stored, ...item.person }, { ...seen(item, stored), [field]: then })), field).toEqual(CHANGED);
      const { [field]: _left, ...without } = seen(item, stored);
      expect((await save(first, "ana", item.save({ ...stored, ...item.person }, without))).code, `without ${field}`).toBe("22023");
    }
    expect((await save(first, "ana", item.save(stored, []))).code).toBe("22023");
    expect(await item.read(id)).toEqual(stored);
  }, 60_000);

  // The answer of the first press came late or never, so the second names what
  // was stored before it. That is their own save, not a colleague's.
  it.each(Object.keys(saves))("%s answers the person's own save when it comes again, and still refuses it after a colleague's", async (name) => {
    const item = saves[name];
    const id = await item.make();
    const opened = await item.read(id);
    const mine = { ...opened, ...item.person };
    for (const expected of [seen(item, opened), undefined]) {
      const saved = await save(first, "ana", item.save(mine, expected));
      expect(saved.answer, saved.message).toBeTruthy();
      expect(await item.read(id)).toMatchObject(item.person);
    }
    const again = await save(first, "ana", item.save(mine, seen(item, opened)));
    expect(again.answer, again.message).toBeTruthy();
    const stored = await item.read(id);
    const theirs = await save(second, "ben", item.save({ ...stored, ...item.colleague }, seen(item, stored)));
    expect(theirs.answer, theirs.message).toBeTruthy();
    const newer = await item.read(id);
    expect(await save(first, "ana", item.save(mine, seen(item, opened)))).toEqual(CHANGED);
    expect(await item.read(id)).toEqual(newer);
  }, 60_000);

  // The values are what the person saw at first, but not because nothing
  // happened: their save arrived, and a colleague has put the item back since.
  it.each(["save_chapter_committee", "set_chapter_access_policy", "save_welcome_campaign_step", "save_welcome_campaign", "transition_member_welcome_enrollment"])("%s does not repeat a save that arrived and was changed back", async (name) => {
    const item = saves[name];
    const id = await item.make();
    const opened = await item.read(id);
    const press = (row, key, unanswered) => save(first, "ana", item.save(row, { ...seen(item, opened), save: key, unanswered }, key));
    const mine = { ...opened, ...item.person };
    const [arrived, never, last] = [randomUUID(), randomUUID(), randomUUID()];
    // One that never arrived does not stop the next.
    expect((await press(mine, arrived, [never])).answer).toBeTruthy();
    const stored = await item.read(id);
    const back = await save(second, "ben", item.save({ ...stored, ...Object.fromEntries(item.fields.map((field) => [field, opened[field]])) }, seen(item, stored)));
    expect(back.answer, back.message).toBeTruthy();
    const kept = await item.read(id);
    if (!name.includes("welcome")) {
      // A transport retry reuses even the original list of unanswered saves.
      expect(await press(mine, arrived, [never])).toEqual({ ...CHANGED, detail: "changed_since_own_save" });
      expect(await item.read(id)).toEqual(kept);
    }
    expect(await press(mine, last, [never, arrived])).toEqual({ ...CHANGED, detail: "changed_since_own_save" });
    expect(await item.read(id)).toEqual(kept);
    // Somebody else's save is never taken for the person's own.
    if (!name.includes("welcome")) expect((await save(second, "ben", item.save(mine, { ...seen(item, opened), save: randomUUID(), unanswered: [arrived] }))).answer).toBeTruthy();
    // Told once, the person may still decide so.
    else expect((await press(mine, last, [])).answer).toBeTruthy();
  }, 60_000);

  it.each(["save_chapter_committee", "set_chapter_access_policy"])("%s acknowledges an identical request only once in the audit", async (name) => {
    const item = saves[name];
    const opened = await item.read(await item.make());
    const key = randomUUID();
    const request = item.save({ ...opened, ...item.person }, { ...seen(item, opened), save: key });
    const saved = await made(request);
    expect(await made(request)).toEqual(saved);
    const audit = await admin.query("select action from public.member_admin_audit where actor=$1 and detail->>'save'=$2", [ids.ana, key]);
    expect(audit.rows).toHaveLength(1);
  });

  it("keeps the published version of a document on a normalized retry", async () => {
    const item = saves.update_chapter_document_content;
    const opened = await item.read(await item.make());
    const publish = { ...opened, status: "published", action: "republish", title: "  A new title  " };
    const request = item.save(publish, seen(item, opened));
    const published = await made(request);
    expect(published.status).toBe("published");
    expect(await made(request)).toEqual(published);
    expect(await item.read(opened.id)).toEqual(published);
    const edit = await made(item.save({ ...publish, body: "A real change" }, seen(item, published)));
    expect(edit.version).toBe(published.version + 1);
  });

  it("keeps the first archive time on a repeat and an edit of an archived contact", async () => {
    const item = saves.save_chapter_contact_log;
    const opened = await item.read(await item.make());
    const archive = item.save({ ...opened, archived_at: "now" }, seen(item, opened));
    const archived = await made(archive);
    expect(archived.archived_at).toBeTruthy();
    expect((await made(archive)).archived_at).toBe(archived.archived_at);
    const edited = await made(item.save({ ...archived, outcome: "Confirmed" }, seen(item, archived)));
    expect(edited.outcome).toBe("Confirmed");
    expect((await item.read(opened.id)).archived_at).toBe(archived.archived_at);
  });

  it.each(Object.keys(saves))("%s still saves for a page that names nothing, and never gives back what is shut", async (name) => {
    const item = saves[name];
    const plain = await item.make();
    const result = await save(first, "ana", item.save({ ...await item.read(plain), ...item.person }));
    expect(result.answer, result.message).toBeTruthy();
    expect(await item.read(plain)).toMatchObject(item.person);

    for (const [shut, back] of item.shut) {
      const id = await item.make();
      if (typeof shut === "function") await shut(id);
      else {
        const opened = await item.read(id);
        const closed = await save(first, "ana", item.save({ ...opened, ...shut }, seen(item, opened)));
        expect(closed.answer, closed.message).toBeTruthy();
      }
      const stored = await item.read(id);
      const undo = { ...stored, ...back };
      expect(await save(second, "ben", item.save(undo)), JSON.stringify(back)).toEqual(CHANGED);
      expect(await item.read(id)).toEqual(stored);
      // Somebody who has seen that it is shut may open it again.
      const meant = await save(second, "ben", item.save(undo, seen(item, stored)));
      expect(meant.answer, `${JSON.stringify(back)}: ${meant.message}`).toBeTruthy();
    }
  }, 60_000);

  it.each(Object.keys(saves))("%s tells a person without access nothing about the item", async (name) => {
    const item = saves[name];
    const stored = await item.read(await item.make());
    const answers = [];
    for (const expected of [undefined, seen(item, stored), { ...seen(item, stored), [item.fields[0]]: null }]) {
      const { answer, ...refusal } = await save(first, "member", item.save(stored, expected));
      expect(answer).toBeUndefined();
      expect(refusal.code).not.toBe("PT409");
      answers.push(refusal);
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  }, 60_000);

  it("counts a notice scheduled meanwhile as a change for somebody who saw none", async () => {
    const none = { event_id: null, audience: null, hours_before: null, status: null };
    const id = await newMinutes();
    const mine = { record_id: id, event_id: events[1], audience: "all_members", hours_before: null };
    await made(notice({ p_record_id: id, p_event_id: events[0], p_audience: "stewards_only", p_hours_before: 24 }, none));
    expect(await save(second, "ben", saves.save_minutes_pre_event_notice.save(mine, none))).toEqual(CHANGED);
    expect(await save(second, "ben", saves.save_minutes_pre_event_notice.save(mine))).toEqual(CHANGED);
    expect(await row("private.meeting_minutes_event_notices", id, "record_id")).toMatchObject({ event_id: events[0], audience: "stewards_only" });
  }, 60_000);

  // Every app version ever tagged (0.1.2 to 0.1.6) calls two of the eleven
  // functions, and only to add: a contact on the case screen and an onboarding
  // step. These are the calls as those versions send them, without p_expected.
  it("adds what an installed phone app sends, also beside an equal item that is shut", async () => {
    const at = "2026-12-20T15:30:00.000Z";
    const entry = () => contact({ p_contact_id: null, p_contact_kind: "member", p_channel: "phone", p_purpose: "Schedule", p_summary: "Called about the schedule", p_outcome: null,
      p_occurred_at: at, p_follow_up_at: null, p_subject_user_id: ids.member, p_case_id: null, p_task_id: null, p_archive: false });
    const older = (await made(entry())).id;
    await admin.query("update public.chapter_contact_log set archived_at=now() where id=$1", [older]);
    expect((await made(entry())).archived_at).toBeNull();
    expect((await row("public.chapter_contact_log", older)).archived_at).not.toBeNull();

    const added = (position) => step({ p_step_id: null, p_title: "Union card", p_description: "", p_position: position, p_active: true, p_idempotency_key: randomUUID() });
    const off = (await made(added(place += 1))).id;
    await admin.query("update public.organization_onboarding_steps set active=false where id=$1", [off]);
    expect(await made(added(place += 1))).toMatchObject({ active: true });
    expect(await row("public.organization_onboarding_steps", off)).toMatchObject({ active: false });
  }, 60_000);

  it("compares a chapter without steward settings with what its page shows", async () => {
    await admin.query("delete from private.chapter_access_policies where chapter_id=$1", [chapter]);
    const shown = { steward_grievances: false, steward_breadth: "chapter" };
    expect(await save(first, "ana", policy({ p_chapter: chapter, p_steward_grievances: true, p_steward_breadth: "chapter" }))).toEqual(CHANGED);
    expect((await save(first, "ana", policy({ p_chapter: chapter, p_steward_grievances: true, p_steward_breadth: "chapter" }, shown))).answer).toEqual({ updated: true });
    expect(await save(second, "ben", policy({ p_chapter: chapter, p_steward_grievances: false, p_steward_breadth: "local" }, shown))).toEqual(CHANGED);
  }, 60_000);

  it("answers a repeated welcome save with its first answer, whatever changed since", async () => {
    const id = await newCampaign("active");
    const opened = await saves.save_welcome_campaign.read(id);
    const paused = campaign({ p_campaign_id: id, p_name: opened.name, p_state: "paused", p_idempotency_key: randomUUID() }, { name: opened.name, state: "active" });
    const answer = await made(paused);
    await made(campaign({ p_campaign_id: id, p_name: opened.name, p_state: "archived", p_idempotency_key: randomUUID() }, { name: opened.name, state: "paused" }));
    expect((await save(first, "ana", paused)).answer).toEqual(answer);
    expect(await saves.save_welcome_campaign.read(id)).toMatchObject({ state: "archived" });
  }, 60_000);

  it("answers a repeated onboarding step save again, and refuses it once a colleague has changed the step", async () => {
    const item = saves.save_organization_onboarding_step;
    const opened = await item.read(await item.make());
    const edit = item.save({ ...opened, title: "Meet the Steward" }, seen(item, opened));
    await made(edit);
    // The first answer was lost: the same call, with the same key, comes again.
    const repeated = await save(first, "ana", edit);
    expect(repeated.answer, repeated.message).toMatchObject({ id: opened.id, active: true });
    const stored = await item.read(opened.id);
    await made(item.save({ ...stored, active: false }, seen(item, stored)));
    expect(await save(first, "ana", edit)).toEqual(CHANGED);
    expect(await item.read(opened.id)).toMatchObject({ title: "Meet the Steward", active: false });
  }, 60_000);
});
