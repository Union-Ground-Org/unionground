// @vitest-environment node
//
//
// (#16384). Every visitor of the public demo is the same few people, so what
// one saved under Civic action stayed for the next. The database refuses it now
// with 42501 and hint shared-demo-practice-only. Every action below runs three
// times: as an ordinary person with the same role (it is saved), as the shared
// demo person (refused, nothing changed), and as that demo person once the
// guard is rolled back (saved again, so the refusal is the guard's and not a
// fault in the request). Every address here is made up.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const forward = loadMigrationSql("shared_demo_civic_practice_refusal");
const inverse = readFileSync(new URL("../supabase/rollback/20261221067154_shared_demo_civic_practice_refusal.sql", import.meta.url), "utf8");
const flat = (sql) => stripComments(sql).replace(/\s+/g, " ").trim();
// The file without its own transaction lines, to run inside the proof's.
const body = (sql) => sql.replace(/^(?:begin|commit);$/gm, "");
const TRIGGER = "a01_guard_shared_demo_practice_write";
const TABLES = ["public.civic_campaigns", "public.civic_local_flags", "public.civic_local_jurisdictions", "public.civic_local_officials",
  "public.civic_member_addresses", "public.civic_member_messages", "public.civic_official_ratings"];
const REFUSED = { ok: false, code: "42501", hint: "shared-demo-practice-only" };

describe("shared demo Civic refusal migration", () => {
  it("puts the existing guard on seven tables, in one transaction", () => {
    const sql = flat(forward);
    expect(sourceTransactionProblem(forward)).toBeNull();
    expect([...sql.matchAll(new RegExp(`create trigger ${TRIGGER} before insert or update or delete on ([a-z_.]+) for each row execute function private.guard_shared_demo_practice_write\\(\\);`, "g"))].map((match) => match[1]).sort()).toEqual(TABLES);
    expect(sql).not.toMatch(/create (?:or replace )?function/);
    // The whole inventory is read once, before the first trigger locks a table.
    const locked = sql.slice(sql.indexOf("create trigger "));
    expect(sql.slice(0, sql.indexOf("create trigger "))).toContain("private.account_lifecycle_referential_action_trigger_issues()");
    expect(locked).not.toMatch(/account_lifecycle_(?:trigger_surface|referential_action_trigger_issues)\(\)/);
  });

  it("rolls back exactly the triggers and review rows it added, and leaves the guard", () => {
    const sql = flat(inverse);
    expect(sourceTransactionProblem(inverse)).toBeNull();
    expect([...sql.matchAll(new RegExp(`drop trigger ${TRIGGER} on ([a-z_.]+) restrict;`, "g"))].map((match) => match[1]).sort()).toEqual(TABLES);
    expect(sql.match(/\('trigger', 'public', 'civic_[a-z_]+', '[^']+'\)/g)).toHaveLength(TABLES.length);
    expect(sql).not.toMatch(/\b(?:cascade|truncate|update|drop function)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("shared demo Civic writes on a disposable database", () => {
  let client;
  const org = randomUUID();
  const chapter = `sd-civic-${org.slice(0, 8)}`;
  const people = {};
  const made = {};
  const sql = async (text, values = []) => (await client.query(text, values)).rows;
  const operator = async (text, values) => {
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    try { return await sql(text, values); } finally { await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'"); }
  };

  async function person(email, admin) {
    const who = { id: randomUUID(), session: randomUUID() };
    await operator("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [who.id, email ?? `${who.id}@example.invalid`]);
    await sql("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [who.session, who.id]);
    await operator("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), who.id]);
    await operator("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, who.id]);
    await operator("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned) values($1,$2,'active',true)", [who.id, chapter]);
    await operator("update public.member_profiles set chapter_id=$2 where id=$1", [who.id, chapter]);
    if (admin) {
      await operator("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, who.id]);
      await operator("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [who.id, chapter]);
      await operator("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [who.id, chapter]);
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
      const { rows, rowCount } = await client.query(text, values);
      await client.query("reset role");
      await claims(null);
      await client.query("release savepoint api");
      return { ok: true, rows, rowCount };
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
  // Every row the guard protects, by content, without printing one.
  const state = async () => {
    const out = {};
    for (const table of TABLES) [{ rows: out[table] }] = await sql(`select count(*)::text || ' ' || coalesce(md5(string_agg(md5(t::text), '' order by md5(t::text))), '') as rows from ${table} t`);
    return out;
  };

  const ADDRESS = "insert into public.civic_member_addresses(user_id,full_name,line1,city,state,postal_code,consent_version) values($1,'Made Up Visitor','1 Example Way','Proofton','PA','19000','2026-09')";
  const LETTER = "insert into public.civic_member_messages(campaign_id,user_id,official_key,official_name,office,channel,subject,body) values($1,$2,$3,'Pat Example','Senator','email','Visitor subject','Visitor words')";
  // The member and the Admin hold an address and a letter, as the seed leaves
  // them; the fresh person holds neither. The last value says how many rows an
  // ordinary person's write reports: a delete that archives reports none.
  const ACTIONS = [
    ["a member saves a first home address", "fresh", ADDRESS, (who) => [who.id]],
    ["a member changes the home address", "member", "update public.civic_member_addresses set line1='2 Example Way', consent_version='2026-09', consented_at=now() where user_id=$1", (who) => [who.id]],
    ["a member withdraws the home address", "member", "select public.civic_withdraw_address()", () => []],
    ["a member saves a letter", "member", LETTER, (who) => [made.campaign, who.id, `local:${made.clerk}`]],
    ["a member changes a letter", "member", "update public.civic_member_messages set body='Other visitor words' where user_id=$1", (who) => [who.id]],
    ["a member deletes a letter", "member", "delete from public.civic_member_messages where user_id=$1", (who) => [who.id]],
    ["a member reports a listed official", "member", "insert into public.civic_local_flags(jurisdiction_id,official_id,user_id,note) values($1,$2,$3,'Visitor words')", (who) => [made.place, made.official, who.id]],
    ["an Admin changes the home address", "admin", "update public.civic_member_addresses set line1='2 Example Way', consent_version='2026-09', consented_at=now() where user_id=$1", (who) => [who.id]],
    ["an Admin grades an official", "admin", "insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published,rationale) values($1,'bioguide:Z000008','Pat Example','Senator','2026','B',false,'Visitor words')", () => [chapter]],
    ["an Admin changes a grade's reason", "admin", "update public.civic_official_ratings set rationale='Visitor words' where id=$1", () => [made.rating]],
    ["an Admin archives a grade", "admin", "delete from public.civic_official_ratings where id=$1", () => [made.rating], 0],
    ["an Admin adds a place", "admin", "insert into public.civic_local_jurisdictions(org_id,name,kind,state,match_zips,created_by) values($1,'Visitor place','city','PA',array['19001'],$2)", (who) => [chapter, who.id]],
    ["an Admin renames a place", "admin", "update public.civic_local_jurisdictions set name='Visitor place' where id=$1", () => [made.place]],
    ["an Admin archives a place", "admin", "delete from public.civic_local_jurisdictions where id=$1", () => [made.place], 0],
    ["an Admin adds a local official", "admin", "insert into public.civic_local_officials(jurisdiction_id,office,full_name,phone,created_by) values($1,'Clerk','Visitor Name','215-555-0100',$2)", (who) => [made.place, who.id]],
    ["an Admin changes a local official's phone", "admin", "update public.civic_local_officials set phone='215-555-0101' where id=$1", () => [made.official]],
    ["an Admin writes a campaign", "admin", "insert into public.civic_campaigns(org_id,title,topic,summary,created_by) values($1,'Visitor title','transit','Visitor words',$2)", (who) => [chapter, who.id]],
    ["an Admin changes a campaign's words", "admin", "update public.civic_campaigns set summary='Visitor words' where id=$1", () => [made.campaign]],
    ["an Admin closes a member's report", "admin", "select public.civic_resolve_local_flag($1,'resolved')", () => [made.flag]],
  ];
  const DEMO = { member: "darnell.foster", fresh: "maya.thompson", admin: "rosa.martinez" };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-civic-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    const owner = randomUUID();
    await sql("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [owner, `${owner}@example.invalid`]);
    await sql("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, chapter, owner]);
    await sql("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9961)", [chapter, org]);
    for (const [key, name] of Object.entries(DEMO)) people[key] = { shared: await person(`${name}@example.invalid`, key === "admin"), ordinary: await person(null, key === "admin") };
    // The seed's rows, written with nobody signed in.
    const admin = people.admin.ordinary.id;
    const one = async (text, values) => (await sql(`${text} returning id`, values))[0].id;
    made.campaign = await one("insert into public.civic_campaigns(org_id,title,topic,summary,status,created_by) values($1,'Seeded title','transit','Seeded words','active',$2)", [chapter, admin]);
    made.place = await one("insert into public.civic_local_jurisdictions(org_id,name,kind,state,match_zips,created_by) values($1,'Seeded place','city','PA',array['19000'],$2)", [chapter, admin]);
    made.official = await one("insert into public.civic_local_officials(jurisdiction_id,office,full_name,created_by) values($1,'Mayor','Seeded Name',$2)", [made.place, admin]);
    made.clerk = await one("insert into public.civic_local_officials(jurisdiction_id,office,full_name,created_by) values($1,'Clerk','Second Name',$2)", [made.place, admin]);
    made.rating = await one("insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published,rationale,rated_by) values($1,'bioguide:Z000007','Pat Example','Senator','2026','B',false,'Seeded words',$2)", [chapter, admin]);
    for (const who of [people.member, people.admin].flatMap(Object.values)) {
      await sql(ADDRESS, [who.id]);
      await sql(LETTER, [made.campaign, who.id, `local:${made.official}`]);
    }
    made.flag = await one("insert into public.civic_local_flags(jurisdiction_id,official_id,user_id,note) values($1,$2,$3,'Seeded words')", [made.place, made.official, people.fresh.ordinary.id]);
  }, 180_000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("installs seven enabled triggers with the review complete", async () => {
    expect((await sql(`select n.nspname || '.' || c.relname as name from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where t.tgname=$1 and t.tgenabled='O' and t.tgtype=31 and t.tgfoid='private.guard_shared_demo_practice_write()'::regprocedure and c.relname like 'civic\\_%' order by 1`, [TRIGGER])).map((row) => row.name)).toEqual(TABLES);
    const reviewed = `object_name = '${TRIGGER}' and table_name like 'civic\\_%' order by 1,2,3,4`;
    const own = await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review where ${reviewed}`);
    expect(own).toHaveLength(TABLES.length);
    expect(own).toEqual(await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_surface() where ${reviewed}`));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
  }, 90_000);

  it.each(ACTIONS)("%s: saved for ordinary people, refused for the demo's own", async (_label, key, text, values, touched = 1) => {
    const before = await state();
    await undone(async () => {
      const saved = await as(people[key].ordinary, text, values(people[key].ordinary));
      expect(saved, saved.message).toMatchObject({ ok: true, rowCount: touched });
      expect(await state()).not.toEqual(before);
    });
    const refused = await as(people[key].shared, text, values(people[key].shared));
    expect(refused, refused.message).toMatchObject(REFUSED);
    expect(await state()).toEqual(before);
    await undone(async () => {
      await client.query(body(inverse));
      const again = await as(people[key].shared, text, values(people[key].shared));
      expect(again, again.message).toMatchObject({ ok: true, rowCount: touched });
    });
  }, 60_000);

  it("refuses to bring an archived grade, place or official back", () => undone(async () => {
    const { ordinary, shared } = people.admin;
    for (const [table, id, restore, kind] of [
      ["civic_official_ratings", made.rating, "restore_civic_item", "rating"],
      ["civic_local_officials", made.official, "restore_civic_local_item", "official"],
    ]) {
      expect(await as(ordinary, `delete from public.${table} where id=$1`, [id])).toMatchObject({ ok: true });
      expect(await as(shared, `select public.${restore}($1,$2)`, [kind, id]), kind).toMatchObject(REFUSED);
      expect(await as(ordinary, `select public.${restore}($1,$2)`, [kind, id]), kind).toMatchObject({ ok: true });
    }
  }), 60_000);

  it("lets a demo person's reads pass, and everyone who writes for the demo", async () => {
    const demo = people.fresh.shared;
    expect(await as(people.member.shared, "select consent_version from public.civic_member_addresses")).toMatchObject({ ok: true, rowCount: 1 });
    // The seed and the refresh import, the address lookup worker and scheduled
    // jobs run with nobody signed in or with the service's claims.
    for (const caller of ["none", "service", "maintenance", "replica"]) await undone(async () => {
      if (caller === "service") await client.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
      if (caller === "maintenance" || caller === "replica") await claims(people.admin.shared);
      if (caller === "maintenance") await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
      if (caller === "replica") await client.query("set local session_replication_role = replica");
      const writes = {
        "public.civic_member_addresses": [ADDRESS, [demo.id]],
        "public.civic_member_messages": [LETTER, [made.campaign, demo.id, `local:${made.official}`]],
        "public.civic_local_flags": ["insert into public.civic_local_flags(jurisdiction_id,user_id,note) values($1,$2,'Seeded words')", [made.place, demo.id]],
        "public.civic_official_ratings": ["update public.civic_official_ratings set rationale='Seeded again' where id=$1", [made.rating]],
        "public.civic_local_jurisdictions": ["update public.civic_local_jurisdictions set name='Seeded again' where id=$1", [made.place]],
        "public.civic_local_officials": ["update public.civic_local_officials set full_name='Seeded Again' where id=$1", [made.official]],
        "public.civic_campaigns": ["update public.civic_campaigns set summary='Seeded again' where id=$1", [made.campaign]],
      };
      expect(Object.keys(writes).sort()).toEqual(TABLES);
      for (const [table, [text, values]] of Object.entries(writes)) expect((await client.query(text, values)).rowCount, `${caller} ${table}`).toBe(1);
    });
    await claims(null);
  }, 60_000);

  it("restores the predecessor on rollback and refuses again once reapplied", () => undone(async () => {
    const review = () => sql("select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4");
    const installed = await review();
    const added = installed.filter((row) => row.object_name === TRIGGER && row.table_name.startsWith("civic_"));
    expect(added).toHaveLength(TABLES.length);
    await client.query(body(inverse));
    expect(await review()).toEqual(installed.filter((row) => !added.includes(row)));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
    await client.query(body(forward));
    expect(await review()).toEqual(installed);
    expect(await as(people.fresh.shared, ADDRESS, [people.fresh.shared.id])).toMatchObject(REFUSED);
  }), 180_000);
});
