// @vitest-environment node
//
//
// (#16055). The website and both phones keep a demo visitor's notice and People
// change as practice (#16064). An older phone build, or a request made by hand,
// still reached the database, and the next visitor read a stranger's words. The
// database refuses it now with 42501 and hint shared-demo-practice-only. Every
// action below runs three times: as an ordinary person with the same role (it
// is saved), as the shared demo person (refused, nothing changed), and as that
// demo person once the guard is rolled back (saved again, so the refusal is the
// guard's and not a fault in the request).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const forward = loadMigrationSql("shared_demo_notice_and_people_practice_refusal");
const inverse = readFileSync(new URL("../supabase/rollback/20261221067073_shared_demo_notice_and_people_practice_refusal.sql", import.meta.url), "utf8");
// Later files put the same guard on more tables (#16384 seven, #16388 nine and twelve), so they come off first, newest first, and go back last.
const LATER = ["20261221067154_shared_demo_civic_practice_refusal", "20261221067201_shared_demo_forms_and_support_practice_refusal", "20261221067214_shared_demo_appointments_and_notes_practice_refusal"];
const laterForwards = LATER.map((name) => loadMigrationSql(name.slice(15)));
const laterInverses = [
  readFileSync(new URL("../supabase/rollback/20261221067214_shared_demo_appointments_and_notes_practice_refusal.sql", import.meta.url), "utf8"),
  readFileSync(new URL("../supabase/rollback/20261221067201_shared_demo_forms_and_support_practice_refusal.sql", import.meta.url), "utf8"),
  readFileSync(new URL("../supabase/rollback/20261221067154_shared_demo_civic_practice_refusal.sql", import.meta.url), "utf8"),
];
const LATER_TABLES = laterForwards.flatMap((text) => [...stripComments(text).matchAll(/create trigger \w+\s+before [a-z_, ]+ on ([a-z_.]+)/g)].map((match) => match[1]));
const flat = (sql) => stripComments(sql).replace(/\s+/g, " ").trim();
// The file without its own transaction lines, to run inside the proof's.
const body = (sql) => sql.replace(/^(?:begin|commit);$/gm, "");
const TRIGGER = "a01_guard_shared_demo_practice_write";
const REVIEWED = /\('(trigger|function)', '[^']+', '[^']*', '[^']+'\)/g;
const TABLES = ["private.coordinator_people_archive_holds", "private.coordinator_people_archive_policies", "private.coordinator_people_current", "private.coordinator_people_lists",
  "private.coordinator_people_stages", "private.engagement_follow_ups", "private.organization_groups", "public.chapters", "public.member_broadcasts"];

describe("shared demo notice and People refusal migration", () => {
  it("adds one guard that judges the caller on nine tables, in one transaction", () => {
    const sql = flat(forward);
    expect(sourceTransactionProblem(forward)).toBeNull();
    expect([...sql.matchAll(new RegExp(`create trigger ${TRIGGER} before [a-z_ ]+ on ([a-z_.]+) for each row`, "g"))].map((match) => match[1]).sort()).toEqual(TABLES);
    expect(sql).toContain("private.is_shared_demo_persona_user((select auth.uid()))");
    expect(sql).toContain("using errcode = '42501', hint = 'shared-demo-practice-only';");
    expect(sql).toContain("revoke all on function private.guard_shared_demo_practice_write() from public, anon, authenticated, service_role;");
    // The whole inventory is read once, before the first trigger locks a table: on SAMPLE one reading takes about 23 seconds.
    const locked = sql.slice(sql.indexOf("create trigger "));
    expect(sql.slice(0, sql.indexOf("create trigger "))).toContain("private.account_lifecycle_referential_action_trigger_issues()");
    expect(locked).not.toMatch(/account_lifecycle_(?:trigger_surface|referential_action_trigger_issues)\(\)/);
    expect(flat(inverse).slice(flat(inverse).indexOf("drop trigger "))).not.toMatch(/account_lifecycle_(?:trigger_surface|referential_action_trigger_issues)\(\)/);
  });

  it("rolls back exactly the objects and review rows it added", () => {
    const sql = flat(inverse);
    expect(sourceTransactionProblem(inverse)).toBeNull();
    expect([...sql.matchAll(new RegExp(`drop trigger ${TRIGGER} on ([a-z_.]+) restrict;`, "g"))].map((match) => match[1]).sort()).toEqual(TABLES);
    expect(sql).toContain("drop function private.guard_shared_demo_practice_write() restrict;");
    expect(sql.match(REVIEWED)).toHaveLength(TABLES.length + 1);
    expect(sql).not.toMatch(/\b(?:cascade|truncate|update)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("shared demo notices and People lists on a disposable database", () => {
  let client;
  const org = randomUUID();
  const chapter = `sd-notice-${org.slice(0, 8)}`;
  const elsewhere = `sd-other-${org.slice(0, 8)}`;
  const people = {};
  const made = {};
  const sql = async (text, values = []) => (await client.query(text, values)).rows;
  const operator = async (text, values) => {
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    try { return await sql(text, values); } finally { await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'"); }
  };

  async function person(email, { chapterRole = null, organizationRole = null } = {}) {
    const who = { id: randomUUID(), session: randomUUID() };
    await operator("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [who.id, email ?? `${who.id}@example.invalid`]);
    await sql("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [who.session, who.id]);
    await operator("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), who.id]);
    await operator("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, who.id]);
    await operator("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned) values($1,$2,'active',true)", [who.id, chapter]);
    await operator("update public.member_profiles set chapter_id=$2 where id=$1", [who.id, chapter]);
    if (organizationRole) await operator("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, who.id, organizationRole]);
    if (chapterRole) {
      await operator("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [who.id, chapterRole, chapter]);
      await operator("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [who.id, chapterRole, chapter]);
    }
    return who;
  }
  const claims = (who) => client.query("select set_config('request.jwt.claims',$1,true)",
    [who ? JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" }) : "{}"]);

  // One API call as a signed-in person, under row security; a refusal is undone alone.
  async function as(who, text, values = []) {
    await client.query("savepoint api");
    try {
      await claims(who);
      await client.query("set local role authenticated");
      const { rows } = await client.query(text, values);
      await client.query("reset role");
      await claims(null);
      await client.query("release savepoint api");
      return { ok: true, value: rows[0]?.v };
    } catch (error) {
      await client.query("rollback to savepoint api");
      await client.query("release savepoint api");
      return { ok: false, code: error.code, hint: error.hint, message: error.message };
    }
  }
  async function undone(run) {
    await client.query("savepoint one_case");
    try { return await run(); } finally {
      await client.query("rollback to savepoint one_case");
      await client.query("release savepoint one_case");
    }
  }
  // Every row the guard protects, by content.
  const state = async () => {
    const out = {};
    for (const table of TABLES) [{ rows: out[table] }] = await sql(`select count(*)::text || ' ' || coalesce(md5(string_agg(md5(t::text), '' order by md5(t::text))), '') as rows from ${table} t`);
    return out;
  };

  const list = (extra) => ({ requestId: randomUUID(), chapterId: chapter, name: "Visitor words", stages: [], ...extra });
  // role: who may do it. A demo person of the same role is the visitor.
  const ACTIONS = [
    ["a Steward sends a notice to a unit", "steward", "select public.publish_chapter_office_notice($1,'Visitor title','Visitor words','en',$2) v", () => [chapter, made.unit]],
    ["a Coordinator sends a notice", "coordinator", "select public.publish_member_broadcast('Visitor title','Visitor words') v", () => []],
    ["an Admin archives a notice", "admin", "select public.retract_member_broadcast($1) v", () => [made.notice]],
    ["an Admin restores a notice", "admin", "select public.restore_member_broadcast($1) v", () => [made.archived]],
    ["a Coordinator dismisses a prepared announcement", "coordinator", "select public.resolve_announcement_draft($1,'dismissed') v", () => [made.draft]],
    ["a Coordinator changes the notice colour", "coordinator", "select to_jsonb(public.set_chapter_notice_glow($1,'violet')) v", () => [chapter]],
    ["an Admin makes a People list", "admin", "select public.save_coordinator_people_setup($1) v", () => [list()]],
    ["an Admin renames a People list and adds a stage", "admin", "select public.save_coordinator_people_setup($1) v",
      () => [list({ id: made.list.id, expectedRevision: made.list.revision, stages: [{ en: "Visitor stage", es: "Etapa" }] })]],
    ["a Coordinator adds a member to a list", "coordinator", "select public.add_coordinator_people_member($1,$2) v", () => [made.list.id, people.other.id]],
    ["a Coordinator writes a next step", "coordinator", "select public.update_coordinator_people_current($1) v",
      () => [{ listId: made.list.id, memberId: people.member.id, expectedRevision: 1, requestId: randomUUID(), recordContact: true, changes: { stageId: null, nextStep: "Visitor words", needsFollowUp: true } }]],
    ["an Admin holds a person's history", "admin", "select public.set_coordinator_people_archive_hold($1,$2,true) v", () => [made.list.id, people.member.id]],
    ["an Admin changes the archive window", "admin", "select public.save_coordinator_people_archive_policy(5,true) v", () => []],
    ["an Admin archives a People list", "admin", "select to_jsonb(public.archive_coordinator_people_list($1)) v", () => [made.list.id]],
  ];
  const DEMO = { steward: "maya.thompson", coordinator: "andre.lewis", admin: "rosa.martinez" };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-notice-people-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    const owner = randomUUID();
    await sql("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [owner, `${owner}@example.invalid`]);
    await sql("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, chapter, owner]);
    for (const [index, id] of [chapter, elsewhere].entries()) await sql("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [id, org, 9954 + index]);
    await sql("select private.bridge_organization_groups($1)", [org]);
    const [{ id: root }] = await sql("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org]);
    [{ id: made.region }] = await sql("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,'Fictional region','Region') returning id", [org, randomUUID(), root]);
    await sql("update private.organization_groups set parent_id=$2 where organization_id=$1 and chapter_id=$3", [org, made.region, chapter]);
    made.root = root;
    for (const role of Object.keys(DEMO)) {
      const roles = { chapterRole: ["steward", "coordinator"].includes(role) ? role : null, organizationRole: role === "steward" ? null : role };
      people[role] = { shared: await person(`${DEMO[role]}@example.invalid`, roles), ordinary: await person(null, roles) };
    }
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    for (const who of Object.values(people.steward)) made.unit = await scopeFixtureSteward(client, who.id, chapter, made.unit);
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    people.member = await person();
    people.other = await person();
    const { admin, coordinator } = people;
    const ok = async (who, text, values) => { const result = await as(who, text, values); expect(result, JSON.stringify(result)).toMatchObject({ ok: true }); return result.value; };
    made.list = await ok(admin.ordinary, "select public.save_coordinator_people_setup($1) v", [list({ name: "Seeded list" })]);
    await ok(coordinator.ordinary, "select public.add_coordinator_people_member($1,$2) v", [made.list.id, people.member.id]);
    for (const name of ["notice", "archived"]) {
      made[name] = `${chapter}-${name}`;
      await sql("insert into public.member_broadcasts(id,sender,title,body,published_at,order_index,created_by,locale,organization_id,chapter_id,audience_scope) select $1,'Union officers',$1,'Seeded words',now(),coalesce(max(order_index),0)+1,$2,'en',$3,$4,'chapter' from public.member_broadcasts",
        [made[name], admin.ordinary.id, org, chapter]);
    }
    await ok(admin.ordinary, "select public.retract_member_broadcast($1) v", [made.archived]);
    [{ id: made.draft }] = await sql(`insert into private.engagement_follow_ups(organization_id,chapter_id,kind,state,source_kind,source_id,title,body)
      values($1,$2,'announcement_draft','draft','event',$3,'Prepared','Prepared words') returning id`, [org, chapter, randomUUID()]);
  }, 180_000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("installs nine enabled triggers that no client role can call, with the review complete", async () => {
    expect((await sql(`select t.tgrelid::regclass::text as name from pg_trigger t where t.tgname=$1 and t.tgenabled='O' and t.tgtype & 3 = 3 and t.tgrelid <> all($2::regclass[])
      and t.tgfoid='private.guard_shared_demo_practice_write()'::regprocedure order by 1`, [TRIGGER, LATER_TABLES])).map((row) => (row.name.includes(".") ? row.name : `public.${row.name}`)).sort()).toEqual(TABLES);
    expect((await sql("select bool_or(has_function_privilege(r,'private.guard_shared_demo_practice_write()','EXECUTE')) as callable from unnest(array['anon','authenticated','service_role']) r"))[0].callable).toBe(false);
    // The rows the migration computed itself are the ones the inventory function gives, all ten, and nothing else is open.
    const reviewed = `(object_name = '${TRIGGER}' or object_name = 'guard_shared_demo_practice_write()') and schema_name || '.' || table_name <> all(array[${LATER_TABLES.map((name) => `'${name}'`).join(", ")}]) order by 1,2,3,4`;
    const own = await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review where ${reviewed}`);
    expect(own).toHaveLength(TABLES.length + 1);
    expect(own).toEqual(await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_surface() where ${reviewed}`));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
  }, 90_000);

  it.each(ACTIONS)("%s: saved for staff, refused for the demo's own", async (_label, role, text, values) => {
    const before = await state();
    await undone(async () => {
      const saved = await as(people[role].ordinary, text, values());
      expect(saved, JSON.stringify(saved)).toMatchObject({ ok: true });
      expect(await state()).not.toEqual(before);
    });
    const refused = await as(people[role].shared, text, values());
    expect(refused, JSON.stringify(refused)).toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
    expect(await state()).toEqual(before);
    await undone(async () => {
      for (const later of laterInverses) await client.query(body(later));
      await client.query(body(inverse));
      const again = await as(people[role].shared, text, values());
      expect(again, JSON.stringify(again)).toMatchObject({ ok: true });
    });
  }, 60_000);

  it("refuses to move a chapter to another group, however it is asked", async () => {
    const move = "update private.organization_groups set parent_id=$2 where organization_id=$1 and chapter_id=$3 returning id";
    const values = [org, made.root, chapter];
    // As a definer function would write it: the request's claims stay the visitor's.
    const direct = async (who) => {
      await client.query("savepoint move");
      try { await claims(who); return await sql(move, values); } finally { await client.query("rollback to savepoint move"); await claims(null); }
    };
    expect(await direct(people.admin.ordinary)).toHaveLength(1);
    await expect(direct(people.admin.shared)).rejects.toMatchObject({ code: "42501", hint: "shared-demo-practice-only" });
    // #14649's screen-to-be: public.move_chapter_to_group (20261221034000).
    const [{ installed }] = await sql("select to_regprocedure('public.move_chapter_to_group(text,uuid,text,uuid,text)') is not null as installed");
    if (!installed) return;
    const attempt = async (who) => {
      const seen = await as(who, "select public.preview_chapter_group_move('admin',$1,$2,$3) v", [org, chapter, made.root]);
      expect(seen, JSON.stringify(seen)).toMatchObject({ ok: true, value: { moves: true } });
      return as(who, "select public.move_chapter_to_group('admin',$1,$2,$3,$4) v", [org, chapter, made.root, seen.value.seen]);
    };
    await undone(async () => expect(await attempt(people.admin.ordinary)).toMatchObject({ ok: true, value: { changed: true } }));
    expect(await attempt(people.admin.shared)).toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
  }, 60_000);

  it("lets a demo person's reads, the seed, jobs and the operator pass", async () => undone(async () => {
    expect(await as(people.coordinator.shared, "select public.list_coordinator_people_lists() v")).toMatchObject({ ok: true });
    // Nobody signed in: the seed, the refresh and scheduled jobs.
    await claims(null);
    expect(await sql("update public.member_broadcasts set title='Seeded again' where id=$1 returning id", [made.notice])).toHaveLength(1);
    expect(await sql("update private.coordinator_people_lists set name='Seeded again' where id=$1 returning id", [made.list.id])).toHaveLength(1);
    // The operator maintenance setting, even with a demo session's claims.
    await claims(people.admin.shared);
    expect(await operator("update public.chapters set notice_glow='blue' where id=$1 returning id", [chapter])).toHaveLength(1);
    // Other changes to the same rows stay a demo Admin's to make.
    expect(await sql("update public.chapters set order_index=order_index+1 where id=$1 returning id", [chapter])).toHaveLength(1);
    await claims(null);
  }), 60_000);

  // The demo's data is written in the demo people's own names. These are the ways
  // the full seed, the bridge, a fill step and the refresh
  // import write; shared-demo-notice-people-seed-writes.test.js shows that no
  // other way is used.
  it.each([
    ["the full seed, under the maintenance setting", "maintenance", "origin", true],
    ["the bridge, with the service's claims", "service", "origin", false],
    ["a fill step or a scheduled job, with nobody signed in", "none", "origin", false],
    ["the refresh import, with these triggers off", "visitor", "replica", false],
    ["and is refused when the demo person itself is signed in", "visitor", "origin", false],
  ])("writes all nine tables in a demo person's name: %s", async (_label, caller, replication, maintenance) => {
    const demo = people.admin.shared.id;
    const [fresh, stage, notice] = [randomUUID(), randomUUID(), `${chapter}-seed-${caller}-${replication}`];
    const writes = {
      "public.member_broadcasts": ["insert into public.member_broadcasts(id,sender,title,body,published_at,order_index,created_by,locale,organization_id,chapter_id,audience_scope) select $1,'Union officers','Seed','Seed',now(),coalesce(max(order_index),0)+1,$2,'en',$3,$4,'chapter' from public.member_broadcasts", [notice, demo, org, chapter]],
      "private.engagement_follow_ups": ["update private.engagement_follow_ups set state='dismissed', resolved_at=now() where id=$1", [made.draft]],
      "public.chapters": ["update public.chapters set notice_glow='gold' where id=$1", [chapter]],
      "private.coordinator_people_lists": ["insert into private.coordinator_people_lists(id,organization_id,chapter_id,name,last_setup_actor) values($1,$2,$3,'Seed list',$4)", [fresh, org, elsewhere, demo]],
      "private.coordinator_people_stages": ["insert into private.coordinator_people_stages(id,list_id,label_en,label_es,position) values($1,$2,'Seed','Semilla',0)", [stage, made.list.id]],
      "private.coordinator_people_current": ["update private.coordinator_people_current set next_step='Seed', updated_by=$3 where list_id=$1 and member_id=$2", [made.list.id, people.member.id, demo]],
      "private.coordinator_people_archive_holds": ["insert into private.coordinator_people_archive_holds(list_id,member_id,placed_by) values($1,$2,$3)", [made.list.id, people.member.id, demo]],
      "private.coordinator_people_archive_policies": ["insert into private.coordinator_people_archive_policies(organization_id,years,confirmed_at,updated_by) values($1,4,now(),$2) on conflict (organization_id) do update set years=excluded.years", [org, demo]],
      "private.organization_groups": ["update private.organization_groups set parent_id=$2 where organization_id=$1 and chapter_id=$3", [org, made.region, elsewhere]],
    };
    expect(Object.keys(writes).sort()).toEqual(TABLES);
    for (const [table, [text, values]] of Object.entries(writes)) await undone(async () => {
      if (caller === "service") await client.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
      else await claims(caller === "none" ? null : people.admin.shared);
      if (maintenance) await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
      if (replication === "replica") await client.query("set local session_replication_role = replica");
      const write = client.query(text, values);
      if (caller === "visitor" && replication === "origin") await expect(write, table).rejects.toMatchObject({ code: "42501", hint: "shared-demo-practice-only" });
      else expect((await write).rowCount, table).toBe(1);
    });
    await claims(null);
  }, 60_000);

  it("restores the predecessor on rollback and refuses again once reapplied", () => undone(async () => {
    const review = () => sql("select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4");
    const installed = await review();
    const added = installed.filter((row) => row.object_name === TRIGGER || row.object_name === "guard_shared_demo_practice_write()");
    // Its own ten rows, and those of the later files that come off with it.
    expect(added).toHaveLength(TABLES.length + 1 + LATER_TABLES.length);
    for (const later of laterInverses) await client.query(body(later));
    await client.query(body(inverse));
    expect(await review()).toEqual(installed.filter((row) => !added.includes(row)));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
    await client.query(body(forward));
    for (const later of laterForwards) await client.query(body(later));
    expect(await review()).toEqual(installed);
    expect(await as(people.coordinator.shared, ACTIONS[1][2])).toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
  }), 180_000);
});
