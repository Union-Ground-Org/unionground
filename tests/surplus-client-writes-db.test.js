// @vitest-environment node
// #16458. Reconstruct the recorded ACL independently of the migration and undo.
// All data and all ACL changes live in one rolled-back disposable transaction.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { checkClientWrites, stripOuterTransaction } from "../scripts/hosted-migration-apply-runner.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";

const fragment = "close_surplus_client_writes";
const readOnly = [
  "member_broadcasts", "member_rights_lessons",
];
const surplus = {
  "insert, update, delete": readOnly,
  "update, delete": ["member_action_log", "member_broadcast_receipts", "member_guide_messages", "member_steward_requests"],
  "insert, delete": ["member_profiles"],
  delete: ["member_ballot_votes", "member_cases", "member_conversations", "member_guide_threads",
    "member_messages", "member_rights_progress", "member_survey_responses"],
};
// This edition dropped upstream's nine demo_* tables, so 14 tables are left.
const tables = Object.values(surplus).flat();
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

async function seed(db) {
  const org = randomUUID(), user = randomUUID(), session = randomUUID(), conversation = randomUUID();
  const chapter = `proof-${org}`;
  await db.query("insert into auth.users(id,email) values($1,$2)", [user, `${user}@example.invalid`]);
  await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
  await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Proof')", [org]);
  await db.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,false)", [org]);
  await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,16458)", [chapter, org]);
  await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
  await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
  await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
  await db.query(`insert into public.member_broadcasts(id,sender,title,body,published_at,order_index,organization_id,chapter_id,audience_scope)
    values('proof-a','Office','First','First',now(),16458,$1,$2,'chapter'),('proof-b','Office','Second','Second',now(),16459,$1,$2,'chapter')`, [org, chapter]);
  await db.query(`insert into public.member_rights_lessons(id,label,title,description,steps,script,order_index,title_es,description_es,steps_es,script_es)
    values('proof','Proof','Lesson','Test','["One","Two"]','Test',16458,'Prueba','Prueba','["Uno","Dos"]','Prueba')`);
  await db.query("insert into public.member_conversations(id,user_id,organization_id,title) values($1,$2,$3,'Proof')", [conversation, user, org]);
  await db.query(`insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body)
    values($1,$2,'steward','Steward','Proof')`, [conversation, user]);
  // Written by the owner: members cannot write this log in this edition.
  await db.query("insert into public.member_action_log(user_id,action_key,action_kind) values($1,'rights-proof','rights')", [user]);
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, session_id: session, role: "authenticated", aal: "aal2" })]);
}

// Compare effective grants, including column privileges inherited from table
// grants. An accidental loss of a restricted grant fails just like a widening.
async function inventory(db) {
  const { rows } = await db.query(`select c.relname as tbl, r, p, has_table_privilege(r,c.oid,p) as whole,
    array(select a.attname::text from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
      and case when p <> 'DELETE' then has_column_privilege(r,c.oid,a.attnum,p) else false end order by a.attname) as cols
    from pg_class c cross join unnest(array['anon','authenticated']) r
    cross join unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
    where c.relnamespace='public'::regnamespace and c.relname=any($1) order by 1,2,3`, [tables]);
  expect(rows).toHaveLength(tables.length * 2 * 4);
  return rows;
}

function assertClean(rows) {
  for (const { tbl, r, p, whole, cols } of rows) {
    const match = e => e.table === `public.${tbl}` && e.role === r;
    const pin = contract.tableGrants.find(match);
    expect(pin, `${tbl} ${r}`).toBeDefined();
    expect(whole, `${tbl} ${r} ${p}`).toBe(pin.privileges.split(",").includes(p));
    if (!whole) {
      const allowed = contract.columnGrants.find(e => match(e) && e.privilege === p)?.columns;
      expect(cols, `${tbl} ${r} ${p}`).toEqual(allowed ? allowed.split(",").sort() : []);
    }
  }
}

async function refusedOrNothing(db, sql, granted) {
  await db.query("savepoint closed");
  // With the grant but no row policy the statement finds no row; without the grant it is refused.
  if (granted) expect((await db.query(sql)).rowCount, sql).toBe(0);
  else await expect(db.query(sql), sql).rejects.toMatchObject({ code: "42501" });
  await db.query("rollback to closed; release closed");
}

async function saves(db, { surplusGranted = false } = {}) {
  await db.query("set local role authenticated");
  // This edition closes the action log to members, with or without the surplus update grant.
  await refusedOrNothing(db, `insert into public.member_action_log(user_id,action_key,action_kind) values(auth.uid(),'rights-other','rights')
    on conflict(user_id,action_key) do nothing`, false);
  await refusedOrNothing(db, "update public.member_action_log set action_kind='rights', occurred_at=now() where action_key='rights-proof'", surplusGranted);
  const one = async sql => expect((await db.query(sql)).rowCount, sql).toBe(1);
  const once = async sql => {
    await one(sql);
    expect((await db.query(sql)).rowCount, sql).toBe(0);
  };
  await once(`insert into public.member_broadcast_receipts(user_id,broadcast_id) values(auth.uid(),'proof-a')
    on conflict(broadcast_id,user_id) do nothing`);
  await one("update public.member_broadcast_receipts set read_at=now() where broadcast_id='proof-a'");
  for (const web of [false, true]) {
    await one(`insert into public.member_rights_progress(lesson_id,user_id,completed_steps${web ? ",updated_at" : ""})
      values('proof',auth.uid(),array[0]${web ? ",now()" : ""}) on conflict(lesson_id,user_id) do update
      set user_id=excluded.user_id,lesson_id=excluded.lesson_id,completed_steps=excluded.completed_steps${web ? ",updated_at=excluded.updated_at" : ""}`);
  }
  await one("insert into public.member_steward_requests(user_id,lesson_id) values(auth.uid(),'proof') returning id");
  await one("update public.member_messages set read_at=now() where user_id=auth.uid() and sender_kind='steward' and read_at is null");
  await one("update public.member_messages set read_at=null where user_id=auth.uid() and sender_kind='steward' and read_at is not null");
  // Installed versions still PATCH the profile and read the saved values.
  await one(`update public.member_profiles set first_name='Test',full_name='Test Person',initials='TP',language='es'
    where id=auth.uid() returning id,first_name,full_name,initials,role_line,member_since,chapter_id,language`);
  await one("update public.member_profiles set pulse_score_visible=false where id=auth.uid() returning pulse_score_visible");
  await one(`update public.member_profiles set notification_prefs=notification_prefs, dnd_enabled=true,
    quiet_hours_start=quiet_hours_start,quiet_hours_end=quiet_hours_end,quiet_hours_timezone=quiet_hours_timezone,
    urgent_notifications_enabled=false where id=auth.uid() returning notification_prefs,dnd_enabled`);
  await one("select public.save_member_guide_exchange(null,'Proof question','Proof answer','[]')");
  await one("select public.request_member_steward('proof')");
  await db.query("reset role");
}

async function keyChanges(db, allowed) {
  await db.query("set local role authenticated");
  for (const [sql, changed] of [
    // No row policy lets a member change this log in this edition, even with the surplus grant.
    ["update public.member_action_log set action_key='other' where action_key='rights-proof'", 0],
    ["update public.member_broadcast_receipts set broadcast_id='proof-b' where broadcast_id='proof-a'", 1],
  ]) {
    await db.query("savepoint attempt");
    if (allowed) expect((await db.query(sql)).rowCount, sql).toBe(changed);
    else await expect(db.query(sql)).rejects.toMatchObject({ code: "42501" });
    await db.query("rollback to attempt; release attempt");
  }
  await db.query("reset role");
}

// Snapshot grants, not ACL array order. Include all roles, grantors, grant
// options, redundant column ACLs, and every schema's default ACLs.
async function grants(db) {
  return (await db.query(`
    with objects as (
      select 'table' kind, n.nspname, c.relname, '' col, c.relacl acl
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('private','public') and c.relname not in ('client_write_undo_inventory','client_write_undo_receipt')
      union all
      select 'column', n.nspname, c.relname, a.attname, a.attacl
      from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
      where n.nspname in ('private','public') and a.attnum>0 and not a.attisdropped
      union all
      select 'default', defaclnamespace::text, defaclrole::text, defaclobjtype::text, defaclacl from pg_default_acl
    )
    select kind,nspname,relname,col,priv.* from objects cross join lateral aclexplode(acl) priv
    order by 1,2,3,4,5,6,7,8`)).rows;
}

async function addSurplus(db) {
  for (const [rights, names] of Object.entries(surplus)) {
    await db.query(`grant ${rights} on ${names.map(name => "public." + name).join(", ")} to authenticated`);
  }
  await db.query("alter default privileges for role postgres in schema public grant insert,update,delete on tables to anon,authenticated");
}

const apply = () => stripOuterTransaction(loadMigrationSql(fragment));
const undo = () => stripOuterTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(fragment)}`, import.meta.url), "utf8"));

describe.skipIf(!process.env.SUPABASE_DB_URL)("client write grants on a disposable database", () => {
  it.each(["clean", "surplus", "mixed"])("restores only the %s predecessor, and replays identically", async baseline => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    try {
      await db.query("begin");
      const clean = await grants(db);
      await db.query(undo());
      expect(await grants(db)).toEqual(clean);
      if (baseline === "surplus") await addSurplus(db);
      if (baseline === "mixed") {
        // Missing redundant grants, a grant option and a column-only
        // surplus must all survive a round trip without widening any other ACL.
        await db.query("revoke update(read_at) on public.member_broadcast_receipts from authenticated");
        await db.query("grant update on public.member_broadcast_receipts to authenticated");
        await db.query("grant delete on public.member_cases to authenticated with grant option");
        await db.query("grant update(id) on public.member_action_log to authenticated");
        await db.query("alter default privileges for role postgres in schema public grant update on tables to anon");
      }
      const before = await grants(db);
      await db.query(apply());
      const after = await grants(db);
      expect(after).toEqual(clean);
      assertClean(await inventory(db));
      await db.query(undo());
      expect(await grants(db)).toEqual(before);
      expect((await db.query("select to_regclass('private.client_write_undo_receipt') r, to_regclass('private.client_write_undo_inventory') v")).rows[0])
        .toEqual({ r: null, v: null });
      await db.query(apply());
      expect(await grants(db)).toEqual(after);
    } finally {
      await db.query("rollback");
      await db.end();
    }
  });

  it("keeps the receipt owner-only and refuses missing, damaged or stale evidence without changing grants", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    try {
      await db.query("begin");
      const exposed = await db.query(`select c.relname from pg_class c cross join lateral aclexplode(c.relacl) a
        where c.oid in ('private.client_write_undo_receipt'::regclass,'private.client_write_undo_inventory'::regclass)
          and (a.grantee <> c.relowner or c.relowner <> 'postgres'::regrole)`);
      expect(exposed.rows).toEqual([]);
      for (const [damage, code] of [
        ["delete from private.client_write_undo_receipt", "P0002"],
        ["update private.client_write_undo_receipt set predecessor='[]'", "55000"],
        ["grant update(id) on public.member_action_log to authenticated", "55000"],
        ["alter default privileges for role postgres in schema public grant insert on tables to anon", "55000"],
        ["drop table private.client_write_undo_receipt", "42P01"],
      ]) {
        await db.query("savepoint intact");
        await db.query(damage);
        const before = await grants(db);
        await db.query("savepoint damaged");
        await expect(db.query(undo()), damage).rejects.toMatchObject({ code });
        await db.query("rollback to damaged");
        expect(await grants(db)).toEqual(before);
        await db.query("rollback to intact; release intact");
      }
    } finally {
      await db.query("rollback");
      await db.end();
    }
  });

  it("finds the own-row change, closes all 14 gaps, keeps saves and reverses exactly", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    try {
      await db.query("begin");
      await seed(db);
      const original = await inventory(db);
      await db.query(undo());
      await addSurplus(db);
      const before = await inventory(db);
      await db.query("savepoint old_saves");
      await saves(db, { surplusGranted: true });
      await keyChanges(db, true);
      await db.query("rollback to old_saves");
      await db.query(apply());
      const after = await inventory(db);
      assertClean(after);
      assertClean(original);
      // Exercise the same catalog query and comparison used by rehearsal and
      // independent read-back. Plant grants where there is no column pin.
      const cte = readFileSync(new URL("../scripts/hosted-migration-apply/lifecycle-cte.sql", import.meta.url), "utf8");
      const state = readFileSync(new URL("../scripts/hosted-migration-apply/state-select.sql", import.meta.url), "utf8");
      const rights = async () => (await db.query(`${cte} select (${state})->'client_writes' as acl`)).rows[0].acl;
      checkClientWrites(await rights(), contract);
      await db.query("savepoint drift");
      await db.query("grant insert (id) on public.member_profiles to anon; grant update(action_key) on public.member_action_log to authenticated");
      await db.query("revoke update (read_at) on public.member_broadcast_receipts from authenticated");
      const drift = await rights();
      expect(() => checkClientWrites(drift, contract)).toThrow(/anon\|public.member_profiles\|INSERT\|id/);
      expect(() => checkClientWrites(drift, contract)).toThrow(/authenticated\|public.member_action_log\|UPDATE\|action_key/);
      expect(() => checkClientWrites(drift, contract)).toThrow(/missing .*member_broadcast_receipts\|UPDATE\|read_at/);
      await db.query("rollback to drift");
      await saves(db);
      await keyChanges(db, false);
      await db.query("create table public.client_default_probe(id integer)");
      const defaults = async () => (await db.query(`select r,p from unnest(array['anon','authenticated']) r
        cross join unnest(array['INSERT','UPDATE','DELETE']) p where has_table_privilege(r,'public.client_default_probe',p)`)).rows;
      expect(await defaults()).toEqual([]);
      await db.query(undo());
      expect(await inventory(db)).toEqual(before);
      await keyChanges(db, true);
      await db.query("drop table public.client_default_probe; create table public.client_default_probe(id integer)");
      expect(await defaults()).toHaveLength(6);
    } finally {
      await db.query("rollback");
      await db.end();
    }
  });
});
