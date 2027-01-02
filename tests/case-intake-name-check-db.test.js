// @vitest-environment node
//
// #15505: the scoped member search and the filing's name check authorize only
// the people whose name is in question, not the whole chapter, and still tell
// apart everyone a steward could confuse on screen. Disposable database only;
// everything rolls back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SIZE = 1500;

live("the scoped name check in a chapter of 1,500 members on a disposable database", () => {
  let client;
  const org = randomUUID();
  const chapter = `name-check-${org}`;
  const steward = { id: randomUUID(), session: randomUUID() };

  const owner = async () => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  };
  const act = async () => {
    await owner();
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: steward.id, role: "authenticated", aal: "aal2", session_id: steward.session })]);
    await client.query("set local role authenticated");
  };
  const person = async (name, id = randomUUID()) => {
    await owner();
    await client.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@name-check.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [org, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active') on conflict do nothing", [id, chapter]);
    return id;
  };
  // A chapter starts with one default unit that carries the chapter's own name.
  const unit = async (name, ...members) => {
    await owner();
    const { rows: [{ id }] } = await client.query(`insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$2,$3,$4,'unit')
      on conflict (chapter_id,lower(name)) do update set name=excluded.name returning id`, [randomUUID(), org, chapter, name]);
    for (const member of members) await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [id, chapter, member]);
    return id;
  };
  const search = async (query) => {
    await act();
    return (await client.query("select public.list_case_member_candidates($1,'steward',$2) as v", [query, chapter])).rows[0].v;
  };
  const file = async (member) => {
    await act();
    await client.query("savepoint filing");
    try {
      return { value: (await client.query("select public.open_member_case($1,'Fictional name check','Pay','',null,null,null,null,null,false,$2,'steward') as v", [member, chapter])).rows[0].v };
    } catch (error) {
      return { code: error.code, detail: error.detail };
    } finally {
      await client.query("rollback to savepoint filing");
    }
  };
  // Every authorization goes through one helper, re-created here with a counter.
  const authorizations = async (work) => {
    await owner();
    const { rows: [{ before }] } = await client.query("select nextval('public.name_check_calls')::int as before");
    await work();
    await owner();
    const { rows: [{ after }] } = await client.query("select nextval('public.name_check_calls')::int as after");
    return after - before - 1;
  };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-intake-name-check-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    await client.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional Name Check Org')", [org, `name-check-${org}`]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Harbor Local',$1,$2,9783)", [chapter, org]);
    await client.query("create temp table crowd on commit drop as select gen_random_uuid() as id, 'Crowd Member ' || g as name from generate_series(1,$1) g", [SIZE]);
    await client.query("insert into auth.users(id,email) select id, id || '@name-check.invalid' from crowd");
    await client.query("update public.member_profiles p set chapter_id=$1, full_name=c.name from crowd c where c.id=p.id", [chapter]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from crowd on conflict do nothing", [org]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$1,'active' from crowd on conflict do nothing", [chapter]);
    await person("Fictional Name Steward", steward.id);
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [steward.session, steward.id]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), steward.id]);
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, chapter]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, chapter]);
    await client.query("create sequence public.name_check_calls");
    const { rows: [{ body }] } = await client.query("select prosrc as body from pg_proc where oid='private.chapter_case_intake_role_allows(uuid,text)'::regprocedure");
    await client.query(`create or replace function private.chapter_case_intake_role_allows(p_member uuid,p_role text)
      returns boolean language plpgsql volatile security definer set search_path = '' as $counted$
      begin perform pg_catalog.nextval('public.name_check_calls'::pg_catalog.regclass); return (${body.trim().replace(/;$/, "")}); end; $counted$`);
  }, 120_000);

  afterAll(async () => {
    await client?.query("rollback").catch(() => {});
    await client?.end();
  });

  it("authorizes a handful of people for a filing and one page for a search", async () => {
    const member = await person("Dana Whitlock");
    await person("Dana  WHITLOCK");
    let filed;
    expect(await authorizations(async () => { filed = await file(member); })).toBeLessThanOrEqual(8);
    expect(filed).toEqual({ code: "PT409", detail: "case_member_ambiguous" });
    const crowd = (await client.query("select id from crowd limit 1")).rows[0].id;
    expect(await authorizations(async () => { filed = await file(crowd); })).toBeLessThanOrEqual(8);
    expect(filed.value?.chapterId).toBe(chapter);
    let page;
    expect(await authorizations(async () => { page = await search("crowd member"); })).toBeLessThanOrEqual(63);
    expect(page.has_more).toBe(true);
    expect(page.candidates).toHaveLength(20);
    expect(page.candidates.every((row) => row.is_ambiguous === false)).toBe(true);
  }, 60_000);

  it("checks only the people a unit steward can see, however broad the search", async () => {
    const mine = [await person("Unit Crowd Member A"), await person("Unit Crowd Member B")];
    const small = await unit("Small Unit", ...mine);
    await client.query("savepoint unit_steward");
    await client.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [steward.id, chapter, small]);
    let page;
    expect(await authorizations(async () => { page = await search("crowd member"); })).toBeLessThanOrEqual(8);
    expect(page.has_more).toBe(false);
    expect(page.candidates.map((row) => row.userId).sort()).toEqual([...mine].sort());
    await owner();
    await client.query("rollback to savepoint unit_steward");
  }, 60_000);

  it("gives every name the key the full normalizer gives it", async () => {
    for (const name of ["  Ann   Rivera ", "ANN RIVERA", "O'Neil-Smith, Jr.", "Ａnn Rivera", "Zoë​ Núñez", "~!@#$%^&*()_+", "A\tB"]) await person(name);
    await owner();
    const { rows } = await client.query("select full_name from private.case_intake_chapter_names($1) where name_key is distinct from private.case_intake_normalized_name(full_name)", [chapter]);
    expect(rows).toEqual([]);
  }, 30_000);

  it("still catches a name that runs on into another member's unit label", async () => {
    const east = await person("Robin Vale");
    const west = await person("Robin Vale");
    await unit("Harbor Local", east);
    await unit("Depot West", west);
    const flags = async () => Object.fromEntries((await search("robin vale")).candidates.map((row) => [row.userId, row.is_ambiguous]));
    expect(await flags()).toEqual({ [east]: false, [west]: false });
    // Both would read "Robin Vale · Harbor Local · Harbor Local".
    const runOn = await person("Robin Vale · Harbor Local");
    expect(await flags()).toEqual({ [east]: true, [west]: false, [runOn]: true });
    expect(await file(east)).toEqual({ code: "PT409", detail: "case_member_ambiguous" });
    expect((await file(west)).value?.chapterId).toBe(chapter);
  }, 30_000);
});
