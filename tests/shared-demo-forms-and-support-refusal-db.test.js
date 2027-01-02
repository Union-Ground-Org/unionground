// @vitest-environment node
//
//
// (#16388), first part. Every visitor of the public demo is the same few
// people, so what one typed into a form, a support request, the pay and proof
// log, a request to invite a colleague or a Steward's contact details stayed
// for the next. The database refuses it now with 42501 and hint
// shared-demo-practice-only. Every action below runs three times: as an ordinary
// person with the same role (it is saved), as the shared demo person (refused,
// nothing changed), and as that demo person once the guard is rolled back
// (saved again, so the refusal is the guard's and not a fault in the request).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const forward = loadMigrationSql("shared_demo_forms_and_support_practice_refusal");
const inverse = readFileSync(new URL("../supabase/rollback/20261221067201_shared_demo_forms_and_support_practice_refusal.sql", import.meta.url), "utf8");
const flat = (sql) => stripComments(sql).replace(/\s+/g, " ").trim();
// The file without its own transaction lines, to run inside the proof's.
const body = (sql) => sql.replace(/^(?:begin|commit);$/gm, "");
const TRIGGER = "a01_guard_shared_demo_practice_write";
const TABLES = ["private.member_form_signatures", "public.member_accommodation_requests", "public.member_emergency_checklists", "public.member_evidence_log_entries",
  "public.member_form_cosigners", "public.member_forms", "public.member_hr_contacts", "public.member_requests", "public.steward_contact_preferences"];
const REFUSED = { ok: false, code: "42501", hint: "shared-demo-practice-only" };

describe("shared demo forms and support refusal migration", () => {
  it.each([["the migration", forward, "share row exclusive", "create trigger "], ["its undo", inverse, "access exclusive", "drop trigger "]])(
    "%s takes the nine tables together, before the first trigger", (_name, file, mode, first) => {
      const sql = flat(file);
      const lock = new RegExp(`lock table ([a-z_., ]+) in ${mode} mode;`, "g");
      const taken = [...sql.matchAll(lock)];
      expect(taken).toHaveLength(1);
      expect(taken[0][1].split(", ").sort()).toEqual(TABLES);
      expect(taken[0].index).toBeLessThan(sql.indexOf(first));
      expect(sql.indexOf("account_lifecycle_referential_action_trigger_issues()")).toBeLessThan(taken[0].index);
    });

  it("puts the existing guard on nine tables, in one transaction", () => {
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
    expect(sql.match(/\('trigger', '(?:public|private)', '[a-z_]+', '[^']+'\)/g)).toHaveLength(TABLES.length);
    expect(sql).not.toMatch(/\b(?:cascade|truncate|update|drop function)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("shared demo forms and support on a disposable database", () => {
  let client;
  const org = randomUUID();
  const chapter = `sd-forms-${org.slice(0, 8)}`;
  const people = {};
  const made = {};
  const sql = async (text, values = []) => (await client.query(text, values)).rows;
  const operator = async (text, values) => {
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    try { return await sql(text, values); } finally { await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'"); }
  };

  async function person(email, role) {
    const who = { id: randomUUID(), session: randomUUID() };
    await operator("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [who.id, email ?? `${who.id}@example.invalid`]);
    await sql("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [who.session, who.id]);
    await operator("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), who.id]);
    await operator("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, who.id]);
    await operator("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned) values($1,$2,'active',true)", [who.id, chapter]);
    await operator("update public.member_profiles set chapter_id=$2 where id=$1", [who.id, chapter]);
    if (role === "steward") {
      await operator("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [who.id, chapter]);
      await operator("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [who.id, chapter]);
      await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
      made.unit = await scopeFixtureSteward(client, who.id, chapter, made.unit);
      await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    }
    return who;
  }
  const claims = (who) => client.query("select set_config('request.jwt.claims',$1,true)",
    [who ? JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" }) : "{}"]);

  // Accommodation words are stored sealed: a made-up envelope for one row, as
  // the operator's maintenance channel writes it.
  const seal = (record) => client.query("select set_config('app.sensitive_maintenance','on',true), set_config('app.sensitive_envelopes',$1,true)",
    [JSON.stringify({ description: { organization: org, record, field: "description", purpose: "member_accommodation_requests", schema: "1",
      payload: { ciphertext: "fixture" }, wrappedKey: { kid: "fixture" }, keyVersion: "fixture-1", dataVersion: record } })]);

  const unseal = () => client.query("select set_config('app.sensitive_maintenance','',true), set_config('app.sensitive_envelopes','',true)");

  // One write while `who` is signed in: as an API call under row security, or
  // (inside) as a function with the owner's rights writes it. A refusal is
  // undone alone.
  async function as(who, text, values = [], inside = false) {
    await client.query("savepoint api");
    try {
      if (text === ACCOMMODATION) await seal(values[2]);
      await claims(who);
      if (!inside) await client.query("set local role authenticated");
      const { rowCount } = await client.query(text, values);
      await client.query("reset role");
      await claims(null);
      await unseal();
      await client.query("release savepoint api");
      return { ok: true, rowCount };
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

  const ACCOMMODATION = "insert into public.member_accommodation_requests(id,organization_id,member_user_id,request_type,description) values($3,$1,$2,'schedule','[encrypted]')";
  const SIGNATURE = "insert into private.member_form_signatures(form_id,signer_kind,signer_user_id,strokes,content_digest,signature_digest,consented_at) values($1,'filer',$2,'[]',repeat('a',64),repeat('b',64),now())";
  const HR = "select public.record_member_hr_contact(null,'email','Visitor purpose','reached','Visitor words',now(),null,$1)";
  const PROOF = "insert into public.member_evidence_log_entries(organization_id,chapter_id,user_id,entry_kind,title,notes,witness_name,occurred_at,time_zone) values($1,$2,$3,'witness','Visitor title','Visitor words','Visitor Name',now(),'America/New_York')";
  const ACTIONS = [
    ["a member starts a form", "member", "select public.save_form_draft('service_request','{\"summary\":\"Visitor words\"}'::jsonb,0)", () => []],
    ["a member changes a form's answers", "member", "update public.member_forms set answers='{\"summary\":\"Visitor words\"}' where id=$1", (who) => [who.form], true],
    ["a member removes a draft", "member", "delete from public.member_forms where id=$1", (who) => [who.form], true],
    ["a member signs a form", "member", SIGNATURE, (who) => [who.form, who.id], true],
    ["a member invites a co-signer", "member", "insert into public.member_form_cosigners(form_id,invited_email,invited_by) values($1,'visitor@example.invalid',$2)", (who) => [who.form, who.id], true],
    ["a member asks for an accommodation", "member", ACCOMMODATION, (who) => [org, who.id, randomUUID()], true],
    ["a member withdraws an accommodation request", "member", "update public.member_accommodation_requests set status='withdrawn', resolved_at=now() where member_user_id=$1", (who) => [who.id], true],
    ["a member logs a contact with HR", "member", HR, () => [randomUUID()]],
    ["a member saves the emergency checklist", "member", "select public.save_member_emergency_checklist('unsafe_work', array[0], 'Visitor words', $1)", () => [randomUUID()]],
    ["a member logs a pay proof with a witness", "member", PROOF, (who) => [org, chapter, who.id], true],
    ["a member asks to invite a colleague", "member", "select public.submit_member_request('invitation_suggestion','Visitor Name','visitor@example.invalid',null,'Visitor words')", () => []],
    ["a Steward shows contact details", "steward", "select public.set_my_steward_contact_visibility(true,true,'visitor@example.invalid','215-555-0100')", () => []],
    ["a Steward writes a review note", "steward", "update public.member_forms set review_note='Visitor words' where id=$1", () => [people.member.ordinary.form], true],
    ["a Steward logs a member's contact with HR", "steward", "insert into public.member_hr_contacts(organization_id,member_user_id,actor_user_id,channel,purpose,disposition,note,occurred_at,id) values($1,$2,$3,'phone','Visitor purpose','reached','Visitor words',now(),$4)", (who) => [org, people.member.ordinary.id, who.id, randomUUID()], true],
  ];
  const DEMO = { member: "darnell.foster", steward: "maya.thompson" };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-forms-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    const owner = randomUUID();
    await sql("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [owner, `${owner}@example.invalid`]);
    await sql("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, chapter, owner]);
    await sql("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,true,9971)", [chapter, org]);
    for (const [key, name] of Object.entries(DEMO)) people[key] = { shared: await person(`${name}@example.invalid`, key), ordinary: await person(null, key) };
    // The seed's rows, written with nobody signed in.
    for (const who of Object.values(people.member)) {
      [{ id: who.form }] = await sql("insert into public.member_forms(user_id,template_key,template_version,answers,organization_id) select $1,t.key,t.version,'{\"summary\":\"Seeded words\"}',$2 from public.form_templates t where t.key='grievance' and t.active order by t.version desc limit 1 returning id", [who.id, org]);
      who.request = randomUUID();
      await seal(who.request);
      await sql(ACCOMMODATION, [org, who.id, who.request]);
      await unseal();
    }
  }, 180_000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  const names = TABLES.map((name) => `'${name}'`).join(",");
  it("installs nine enabled triggers with the review complete", async () => {
    expect((await sql(`select n.nspname || '.' || c.relname as name from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where t.tgname=$1 and t.tgenabled='O' and t.tgtype=31 and t.tgfoid='private.guard_shared_demo_practice_write()'::regprocedure and n.nspname || '.' || c.relname in (${names}) order by 1`, [TRIGGER])).map((row) => row.name)).toEqual(TABLES);
    const reviewed = `object_name = '${TRIGGER}' and schema_name || '.' || table_name in (${names}) order by 1,2,3,4`;
    const own = await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review where ${reviewed}`);
    expect(own).toHaveLength(TABLES.length);
    expect(own).toEqual(await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_surface() where ${reviewed}`));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
  }, 90_000);

  it.each(ACTIONS)("%s: saved for ordinary people, refused for the demo's own", async (_label, key, text, values, inside = false) => {
    const before = await state();
    await undone(async () => {
      const saved = await as(people[key].ordinary, text, values(people[key].ordinary), inside);
      expect(saved, saved.message).toMatchObject({ ok: true, rowCount: 1 });
      expect(await state()).not.toEqual(before);
    });
    const refused = await as(people[key].shared, text, values(people[key].shared), inside);
    expect(refused, refused.message).toMatchObject(REFUSED);
    expect(await state()).toEqual(before);
    await undone(async () => {
      await client.query(body(inverse));
      const again = await as(people[key].shared, text, values(people[key].shared), inside);
      expect(again, again.message).toMatchObject({ ok: true, rowCount: 1 });
    });
  }, 60_000);

  it("lets a demo person's reads pass, and everyone who writes for the demo", async () => {
    const member = people.member.shared;
    expect(await as(member, "select status from public.member_forms")).toMatchObject({ ok: true, rowCount: 1 });
    for (const caller of ["none", "service", "maintenance", "replica"]) await undone(async () => {
      if (caller === "service") await client.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
      if (caller === "maintenance" || caller === "replica") await claims(member);
      if (caller === "maintenance") await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
      if (caller === "replica") await client.query("set local session_replication_role = replica");
      const writes = {
        "private.member_form_signatures": [SIGNATURE, [member.form, member.id]],
        "public.member_accommodation_requests": ["update public.member_accommodation_requests set status='under_review' where member_user_id=$1", [member.id]],
        "public.member_emergency_checklists": ["insert into public.member_emergency_checklists(organization_id,member_user_id,scenario,notes) values($1,$2,'unsafe_work','Seeded words')", [org, member.id]],
        "public.member_evidence_log_entries": ["insert into public.member_evidence_log_entries(organization_id,chapter_id,user_id,entry_kind,title,occurred_at,time_zone) values($1,$2,$3,'other','Seeded title',now(),'America/New_York')", [org, chapter, member.id]],
        "public.member_form_cosigners": ["insert into public.member_form_cosigners(form_id,invited_email,invited_by) values($1,'seeded@example.invalid',$2)", [member.form, member.id]],
        "public.member_forms": ["update public.member_forms set review_note='Seeded again' where id=$1", [member.form]],
        "public.member_hr_contacts": ["insert into public.member_hr_contacts(organization_id,member_user_id,actor_user_id,channel,purpose,disposition,note,occurred_at,id) values($1,$2,$2,'phone','Seeded','reached','Seeded words',now(),$3)", [org, member.id, randomUUID()]],
        "public.member_requests": ["insert into public.member_requests(organization_id,chapter_id,kind,requester_user_id,invitee_name,invitee_email) values($1,$2,'invitation_suggestion',$3,'Seeded Name','seeded@example.invalid')", [org, chapter, member.id]],
        "public.steward_contact_preferences": ["insert into public.steward_contact_preferences(steward_user_id,share_email,contact_email) values($1,true,'seeded@example.invalid')", [people.steward.shared.id]],
      };
      expect(Object.keys(writes).sort()).toEqual(TABLES);
      for (const [table, [text, values]] of Object.entries(writes)) expect((await client.query(text, values)).rowCount, `${caller} ${table}`).toBe(1);
    });
    await claims(null);
  }, 60_000);

  it("gives up with a code of its own while a table stays busy, and changes nothing", () => undone(async () => {
    const busy = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL });
    await busy.connect();
    try {
      await busy.query("begin");
      await busy.query("lock table public.steward_contact_preferences in access share mode");
      await client.query("savepoint busy");
      await expect(client.query(body(inverse))).rejects.toMatchObject({ code: "UGLK1" });
      await client.query("rollback to savepoint busy");
      expect((await sql("select count(*)::int as n from pg_trigger where tgname=$1 and tgrelid = any($2::regclass[])", [TRIGGER, TABLES]))[0].n).toBe(TABLES.length);
    } finally { await busy.end(); }
  }), 60_000);

  it("restores the predecessor on rollback and refuses again once reapplied", () => undone(async () => {
    const review = () => sql("select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4");
    const installed = await review();
    const added = installed.filter((row) => row.object_name === TRIGGER && TABLES.includes(`${row.schema_name}.${row.table_name}`));
    expect(added).toHaveLength(TABLES.length);
    await client.query(body(inverse));
    expect(await review()).toEqual(installed.filter((row) => !added.includes(row)));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
    await client.query(body(forward));
    expect(await review()).toEqual(installed);
    expect(await as(people.member.shared, HR, [randomUUID()])).toMatchObject(REFUSED);
  }), 180_000);
});
