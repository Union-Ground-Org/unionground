// @vitest-environment node
//
// #15394, #15505: a member's chapter switch and their filing, in two sessions
// and both commit orders. When the switch commits first, the waiting filing is
// refused and creates nothing; when the filing commits first, the case stays in
// the chapter it was filed in and the switch waits for it.
//
// Disposable database only: the race needs committed rows, so the fictional
// member, chapters and organization are committed and removed afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a chapter switch racing a case filing on a disposable database", () => {
  const ids = { member: randomUUID(), org: randomUUID(), session: randomUUID() };
  const from = `race-a-${ids.org}`, to = `race-b-${ids.org}`;
  const claims = JSON.stringify({ sub: ids.member, role: "authenticated", aal: "aal2", session_id: ids.session });
  let admin, filer, switcher;

  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    return client;
  };
  const start = async (client) => {
    await client.query("begin");
    await client.query("set local statement_timeout = '20s'");
    await client.query("select set_config('request.jwt.claims',$1,true)", [claims]);
    await client.query("set local role authenticated");
  };
  const file = (chapter) => filer.query(
    "select public.open_member_case(null,'Fictional race','Pay','',null,null,null,null,null,false,$1,'member') as v", [chapter]);
  const move = (chapter) => switcher.query("select public.switch_my_chapter($1)", [chapter]);
  const settled = (promise) => promise.then((result) => ({ rows: result.rows }), (error) => ({ code: error.code, detail: error.detail, message: error.message }));
  // The second session must really be waiting, or the order proves nothing.
  const waiting = async (client) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await admin.query("select wait_event_type = 'Lock' as w from pg_stat_activity where pid=$1", [client.processID]);
      if (rows[0]?.w === true) return true;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return false;
  };
  const cases = async () => (await admin.query("select chapter_id from public.member_cases where user_id=$1", [ids.member])).rows;

  beforeAll(async () => {
    admin = await connect("case-race-admin");
    filer = await connect("case-race-filer");
    switcher = await connect("case-race-switcher");
    await admin.query("begin");
    await admin.query("insert into auth.users(id,email) values($1,$2)", [ids.member, `${ids.member}@race.invalid`]);
    await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [ids.session, ids.member]);
    await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), ids.member]);
    await admin.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [ids.org, `race-${ids.org}`]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$3,9791),($2,$2,$2,$3,9792)", [from, to, ids.org]);
    await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.org, ids.member]);
    await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active'),($1,$3,'active')", [ids.member, from, to]);
    await admin.query("update public.member_profiles set chapter_id=$1,full_name='Fictional Racer' where id=$2", [from, ids.member]);
    await admin.query("commit");
  }, 60_000);

  afterAll(async () => {
    for (const client of [filer, switcher]) {
      await client?.query("rollback").catch(() => {});
      await client?.end();
    }
    await admin?.query("rollback").catch(() => {});
    // Other proofs share this database, so nothing may stay behind. The dues
    // ledger keeps a member's organization row on purpose; a fixture has none.
    if (admin) {
      await admin.query("delete from public.member_cases where user_id=$1", [ids.member]);
      await admin.query("delete from auth.users where id=$1", [ids.member]);
      await admin.query("delete from public.chapters where organization_id=$1", [ids.org]);
      await admin.query("begin");
      await admin.query("set local session_replication_role = replica");
      await admin.query("delete from public.dues_member_subjects where organization_id=$1", [ids.org]);
      await admin.query("commit");
      await admin.query("delete from public.organizations where id=$1", [ids.org]);
    }
    await admin?.end();
  }, 60_000);

  it("refuses a filing that waited behind the switch, and creates nothing", async () => {
    await start(switcher);
    await start(filer);
    await move(to);
    const stale = settled(file(from));
    expect(await waiting(filer), "the filing waits for the switch").toBe(true);
    await switcher.query("commit");
    expect(await stale).toMatchObject({ code: "PT409", detail: "case_chapter_changed" });
    await filer.query("rollback");
    expect(await cases()).toEqual([]);
  }, 60_000);

  it("keeps a filing in its chapter when the switch waited behind it", async () => {
    await start(switcher);
    await start(filer);
    const saved = await settled(file(to));
    expect(saved.rows?.[0].v.chapterId, saved.message).toBe(to);
    const pending = settled(move(from));
    expect(await waiting(switcher), "the switch waits for the filing").toBe(true);
    await filer.query("commit");
    expect((await pending).code).toBeUndefined();
    await switcher.query("commit");
    expect(await cases()).toEqual([{ chapter_id: to }]);
    expect((await admin.query("select chapter_id from public.member_profiles where id=$1", [ids.member])).rows).toEqual([{ chapter_id: from }]);
  }, 60_000);
});
