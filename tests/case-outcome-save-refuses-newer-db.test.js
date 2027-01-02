// @vitest-environment node
// #16058: a case outcome is not replaced by somebody whose screen did not show it. The save
// names the version of the case the screen showed (20261221067245); its other cases stand in
// tests/case-closing-notices-db.test.js. Here: two people at the same moment, and a member
// who has left the chapter.
//
// Disposable database only: two people at the same moment need committed rows,
// so the fictional union is committed and removed afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("saving a case outcome on an owned disposable database", () => {
  const org = randomUUID(), chapter = `outcome-save-${org}`, theCase = randomUUID();
  const users = {};
  let admin, first, second;
  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    return client;
  };
  // Signed in as this person until the transaction ends.
  const start = async (client, who) => {
    await client.query("begin");
    await client.query("set local statement_timeout = '20s'");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: users[who].id, role: "authenticated", aal: "aal2", session_id: users[who].session })]);
    await client.query("set local role authenticated");
  };
  const settled = (promise) => promise.then((result) => ({ v: result.rows[0].v }), (error) => ({ code: error.code, detail: error.detail, message: error.message }));
  const save = (client, outcome, summary, seen) => settled(client.query("select public.coordinator_record_case_outcome($1,$2::timestamptz,$3,$4) v", [theCase, seen, outcome, summary]));
  // What a screen shows: as text, because a JavaScript date drops the microseconds.
  const version = async () => (await admin.query("select updated_at::text as v from public.member_cases where id=$1", [theCase])).rows[0].v;
  // One save in a transaction of its own.
  async function as(who, call) {
    await start(first, who);
    const answer = await call(first);
    await first.query(answer.code ? "rollback" : "commit");
    return answer;
  }
  const stored = async () => (await admin.query("select outcome,summary,recorded_by from public.member_case_outcomes where case_id=$1", [theCase])).rows;
  const audits = async () => (await admin.query("select actor_id,after_value->>'outcome' outcome from public.coordinator_case_audit where case_id=$1 and action='outcome_recorded' order by id", [theCase])).rows;
  const notices = async () => (await admin.query("select 1 from public.member_notifications where user_id=$1 and copy_key='case.resolved'", [users.member.id])).rows.length;
  const waiting = async (client) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await admin.query("select wait_event_type = 'Lock' as w from pg_stat_activity where pid=$1", [client.processID]);
      if (rows[0]?.w === true) return true;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return false;
  };
  // Everything a scenario wrote, so the next one starts with an open case and no outcome.
  async function reset() {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    for (const table of ["public.member_case_outcomes", "public.coordinator_case_audit"]) await admin.query(`delete from ${table} where case_id=$1`, [theCase]);
    await admin.query("delete from public.member_notifications where user_id=$1", [users.member.id]);
    await admin.query("update public.member_cases set status='active' where id=$1", [theCase]);
    await admin.query("commit");
  }

  beforeAll(async () => {
    admin = await connect("outcome-save-admin");
    first = await connect("outcome-save-first");
    second = await connect("outcome-save-second");
    await admin.query("begin");
    await admin.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$2,'Fictional Outcome Union','union')", [org, chapter]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Fictional outcome chapter',$1,$2,9771)", [chapter, org]);
    for (const [name, role] of [["member"], ["ada", "coordinator"], ["ben", "coordinator"], ["union"]]) {
      const user = users[name] = { id: randomUUID(), session: randomUUID() };
      await admin.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
      await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
      await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
      await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user.id]);
      await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
      await admin.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, chapter, `Fictional ${name}`]);
      if (role) {
        await admin.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
        await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [user.id, role, chapter]);
      }
    }
    await admin.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'coordinator')", [org, users.union.id]);
    await admin.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: users.member.id, role: "authenticated", aal: "aal2", session_id: users.member.session })]);
    await admin.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status,deadline) values($1,$2,$3,$4,$5,'Fictional matter','Other','Article 9','Step 1','active',current_date+3)",
      [theCase, users.member.id, org, chapter, `OUT-${theCase.slice(0, 8)}`]);
    await admin.query("commit");
  }, 60_000);
  beforeEach(reset);
  afterEach(async () => { for (const client of [first, second]) await client.query("rollback").catch(() => {}); });
  afterAll(async () => {
    for (const client of [first, second]) await client?.end();
    if (!admin) return;
    await admin.query("rollback").catch(() => {});
    // Other proofs share this database, so nothing may stay behind.
    const everyone = Object.values(users).map((user) => user.id);
    await reset();
    await admin.query("delete from public.member_cases where id=$1", [theCase]);
    await admin.query("delete from auth.users where id=any($1::uuid[])", [everyone]);
    await admin.query("delete from public.chapters where organization_id=$1", [org]);
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    // Audit rows are append-only and name the organization, in more tables with
    // time: clear every table that refers to it, then the organization.
    const { rows: tables } = await admin.query(`select distinct k.conrelid::regclass::text as name, a.attname as key
      from pg_constraint k join pg_attribute a on a.attrelid=k.conrelid and a.attnum=k.conkey[array_position(k.confkey,(
        select o.attnum from pg_attribute o where o.attrelid=k.confrelid and o.attname='id'))]
      where k.contype='f' and k.confrelid='public.organizations'::regclass`);
    for (const { name, key } of tables) await admin.query(`delete from ${name} where ${pg.escapeIdentifier(key)}=$1`, [org]);
    await admin.query("delete from public.organizations where id=$1", [org]);
    await admin.query("commit");
    await admin.end();
  }, 60_000);

  const refused = { code: "PT409", detail: undefined, message: "case changed" };
  const BACK_PAY = { outcome: "settled", summary: "Back pay restored." };
  const DENIED = { outcome: "denied", summary: "Denied at step 1." };

  it("takes one of two people at the same moment, refuses the other, and tells the member once", async () => {
    const seen = await version();
    await start(first, "ada"); await start(second, "ben");
    expect((await save(first, "settled", "Back pay restored.", seen)).v).toMatchObject(BACK_PAY);
    const behind = save(second, "denied", "Denied at step 1.", seen);
    expect(await waiting(second), "the second save waits for the first").toBe(true);
    await first.query("commit");
    expect(await behind).toEqual(refused);
    await second.query("rollback");
    expect(await stored()).toEqual([{ ...BACK_PAY, recorded_by: users.ada.id }]);
    expect(await audits()).toEqual([{ actor_id: users.ada.id, outcome: "settled" }]);
    expect(await notices()).toBe(1);
  }, 60_000);

  it("lets the one behind save when the first is taken back", async () => {
    const seen = await version();
    await start(first, "ada"); await start(second, "ben");
    expect((await save(first, "settled", "Back pay restored.", seen)).v).toMatchObject(BACK_PAY);
    const behind = save(second, "denied", "Denied at step 1.", seen);
    expect(await waiting(second), "the second save waits for the first").toBe(true);
    await first.query("rollback");
    expect((await behind).v).toMatchObject(DENIED);
    await second.query("commit");
    expect(await stored()).toEqual([{ ...DENIED, recorded_by: users.ben.id }]);
  }, 60_000);

  it("holds when the member has left the chapter: its coordinator still records, and an unseen outcome is still not replaced", async () => {
    const membership = async (status) => {
      await admin.query("begin");
      await admin.query("set local session_replication_role = replica");
      await admin.query("update public.member_chapter_memberships set status=$3,revoked_at=case when $3='revoked' then now() end where user_id=$1 and chapter_id=$2", [users.member.id, chapter, status]);
      await admin.query("commit");
    };
    await membership("revoked");
    try {
      const seen = await version();
      expect((await as("ada", (client) => save(client, "settled", "Back pay restored.", seen))).v).toMatchObject(BACK_PAY);
      // Closed already, and by the coordinator of the whole union: the older page is refused all the same.
      expect(await as("union", (client) => save(client, "denied", "Denied at step 1.", seen))).toEqual(refused);
      expect(await stored()).toEqual([{ ...BACK_PAY, recorded_by: users.ada.id }]);
      const shown = await version();
      expect((await as("union", (client) => save(client, "denied", "Denied at step 1.", shown))).v).toMatchObject(DENIED);
      // The second outcome is a new version too, although the case was closed before it.
      expect(await as("ada", (client) => save(client, "withdrawn", "Withdrawn.", shown))).toEqual(refused);
      expect(await stored()).toEqual([{ ...DENIED, recorded_by: users.union.id }]);
    } finally {
      await membership("active");
    }
  });
});
