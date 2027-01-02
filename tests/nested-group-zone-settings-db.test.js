// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";

it("ships the group-zone extension in one hosted-safe transaction with explicit service-role exclusions", () => {
  const sql = loadMigrationSql("nested_group_zone_settings");
  expect(sourceTransactionProblem(sql)).toBeNull();
  expect([...sql.matchAll(/revoke all on function [\s\S]*?;/gi)]).toHaveLength(6);
  expect(sql).not.toMatch(/create (table|trigger)|update public.platform_setting_definitions/i);
  for (const predecessor of ["6ff98afe7f975eb91bb4782dc8e52704", "bff2719d516f89a4700c73442b27a3c0", "2ce1b2e98087d5dcb88f1339652b27af"]) expect(sql).toContain(predecessor);
  expect(sql).toContain("pg_catalog.md5(pg_catalog.pg_get_functiondef(oid))");
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("nested group settings and inherited clocks", () => {
  let db, org, other, chapter, unit, root, chapterGroup, unitGroup, agency, department, sibling, foreignGroup, admin, member;
  const q = (sql, args = []) => db.query(sql, args);
  const one = async (sql, args = []) => (await q(sql, args)).rows[0]?.value;
  async function owner() { await q("reset role"); await q("select set_config('request.jwt.claims','',true)"); }
  async function as(actor, aal = "aal2") {
    await owner();
    await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal })]);
    await q("set local role authenticated");
  }
  async function person(role, selectedChapter = true) {
    const id = randomUUID(), session = randomUUID();
    await q("insert into auth.users(id,email) values($1,$2)", [id, id + "@example.invalid"]);
    await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, selectedChapter ? chapter : null]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session,id]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(),id]);
    await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [org,id]);
    if (selectedChapter) await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [id,chapter]);
    if (role) await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org,id,role]);
    return { id, session };
  }
  async function refused(sql, args, code) {
    await q("savepoint refused");
    try { await expect(q(sql,args)).rejects.toMatchObject({code}); }
    finally { await q("rollback to savepoint refused"); await q("release savepoint refused"); }
  }
  const readSql = "select public.get_organization_group_time_zone($1,$2,$3) value";
  const setSql = "select public.set_organization_group_time_zone($1,$2,$3,$4,$5) value";
  const read = (group = department) => one(readSql, ["admin",org,group]);
  const set = (group, zone, previous = null) => one(setSql, ["admin",org,group,zone,previous]);
  async function release(released = true) { await owner(); await q("update public.platform_setting_definitions set release_at=$1 where key='features.governance.group_time_zones'", [released ? null : "infinity"]); await as(admin); }
  beforeEach(async () => {
    db = new pg.Client({connectionString:assertDisposableProofUrl(process.env.SUPABASE_DB_URL)}); await db.connect(); await q("begin");
    org=randomUUID(); other=randomUUID(); chapter="nested-zone-"+org; unit=randomUUID(); agency=randomUUID(); department=randomUUID(); sibling=randomUUID();
    await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)",[org,other]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9949)",[chapter,org]);
    await q("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Depot')",[unit,org,chapter]);
    root=await one("select id value from private.organization_groups where organization_id=$1 and parent_id is null",[org]);
    chapterGroup=await one("select id value from private.organization_groups where organization_id=$1 and chapter_id=$2",[org,chapter]);
    unitGroup=await one("select id value from private.organization_groups where organization_id=$1 and unit_id=$2",[org,unit]);
    foreignGroup=await one("select id value from private.organization_groups where organization_id=$1 and parent_id is null",[other]);
    await q("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,'Agency','Agency'),($1,$4,$2,'Department','Department'),($1,$5,$3,'Sibling','Section')",[org,agency,unitGroup,department,sibling]);
    admin=await person("admin"); member=await person(); await release();
  });
  afterEach(async () => { if(db) { await q("rollback"); await db.end(); } });

  it("reads a department with no override on its nearest ancestor's clock", async () => {
    await set(agency,"Europe/Berlin");
    expect(await read()).toMatchObject({released:true,groupId:department,ownTimeZone:null,timeZone:"Europe/Berlin",inheritedTimeZone:"Europe/Berlin",canInherit:true});
    expect((await read(sibling)).timeZone).not.toBe("Europe/Berlin");
  });
  it("lets a chapterless organization admin read an inherited group clock", async () => {
    await owner(); const chapterless = await person("admin", false); await as(chapterless);
    expect(await read()).toMatchObject({ released: true, groupId: department, ownTimeZone: null, canInherit: true });
  });
  it("lets a chapterless organization admin save and replay a group clock", async () => {
    await owner(); const chapterless = await person("admin", false); await as(chapterless);
    const saved = await set(department, "Asia/Tokyo");
    expect(saved).toMatchObject({ ownTimeZone: "Asia/Tokyo", timeZone: "Asia/Tokyo" });
    expect(await set(department, "Asia/Tokyo")).toEqual(saved);
  });
  it("keeps chapterless zone management tenant, assurance and grant checks", async () => {
    await owner(); const chapterless = await person("admin", false); await as(chapterless);
    await refused(readSql, ["admin", other, department], "42501");
    await refused(setSql, ["admin", other, department, "Asia/Tokyo", null], "42501");
    await as(chapterless, "aal1");
    await refused(readSql, ["admin", org, department], "42501");
    await refused(setSql, ["admin", org, department, "Asia/Tokyo", null], "42501");
    await owner();
    await q("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [org, chapterless.id]);
    await as(chapterless);
    await refused(readSql, ["admin", org, department], "42501");
    await refused(setSql, ["admin", org, department, "Asia/Tokyo", null], "42501");
  });
  it("refuses ambiguous chapterless organization scope for group clocks", async () => {
    await owner(); const chapterless = await person("admin", false);
    await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [other, chapterless.id]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [other, chapterless.id]);
    await as(chapterless);
    for (const tenant of [org, other]) {
      await refused(readSql, ["admin", tenant, department], "42501");
      await refused(setSql, ["admin", tenant, department, "Asia/Tokyo", null], "42501");
    }
  });
  it("preserves the old clock signatures and both optional scope arguments", async () => {
    await owner();
    expect(await one("select pronargdefaults::int value from pg_proc where oid='private.group_time_zone(uuid,text,uuid)'::regprocedure")).toBe(2);
    const original=await one("select time_zone value from public.organizations where id=$1",[org]);
    expect(await one("select private.group_time_zone($1) value",[org])).toBe(original);
    expect(await one("select private.group_time_zone($1,$2) value",[org,chapter])).toBe(original);
    expect(await one("select private.group_time_zone($1,$2,$3) value",[org,chapter,unit])).toBe(original);
    expect(await one("select private.person_time_zone($1) value",[member.id])).toBe(original);
  });
  it("sets and clears the deepest group's own zone", async () => {
    await set(agency,"Europe/Berlin");
    expect(await set(department,"Asia/Kathmandu")).toMatchObject({ownTimeZone:"Asia/Kathmandu",timeZone:"Asia/Kathmandu"});
    expect(await set(department,null,"Asia/Kathmandu")).toMatchObject({ownTimeZone:null,timeZone:"Europe/Berlin"});
  });
  it("takes the person's deepest placement and nearest ancestor rather than the legacy unit mirror", async () => {
    await set(agency,"Asia/Kolkata"); await owner();
    await q("insert into private.organization_group_members(organization_id,group_id,user_id,chapter_id) values($1,$2,$3,$4)",[org,department,member.id,chapter]);
    expect(await one("select private.person_time_zone($1) value",[member.id])).toBe("Asia/Kolkata");
    await as(admin); await set(department,"Pacific/Chatham"); await owner();
    expect(await one("select private.person_time_zone($1) value",[member.id])).toBe("Pacific/Chatham");
  });
  it("keeps sibling placements on the established chapter fallback", async () => {
    await set(chapterGroup,"Europe/Berlin"); await set(agency,"Asia/Tokyo"); await set(sibling,"Pacific/Chatham"); await owner();
    await q("insert into private.organization_group_members(organization_id,group_id,user_id,chapter_id) values($1,$2,$4,$5),($1,$3,$4,$5)",[org,department,sibling,member.id,chapter]);
    expect(await one("select private.person_time_zone($1) value",[member.id])).toBe("Europe/Berlin");
  });
  it("changes inherited ancestry when a unit rehomes", async () => {
    const second="second-"+org; await owner();
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values($1,$1,$1,$2,9950,'Asia/Tokyo')",[second,org]);
    await as(admin); await set(chapterGroup,"Europe/Berlin");
    expect((await read()).timeZone).toBe("Europe/Berlin");
    await owner(); await q("update private.chapter_units set chapter_id=$2 where id=$1",[unit,second]); await as(admin);
    expect((await read()).timeZone).toBe("Asia/Tokyo");
  });
  it("keeps linked zone storage canonical and both readers consistent", async () => {
    await set(root,"Europe/Berlin",(await read(root)).ownTimeZone); await set(chapterGroup,"Asia/Kolkata"); await set(unitGroup,"Asia/Tokyo"); await owner();
    expect(await one("select time_zone value from public.organizations where id=$1",[org])).toBe("Europe/Berlin");
    expect(await one("select time_zone value from public.chapters where id=$1",[chapter])).toBe("Asia/Kolkata");
    expect(await one("select time_zone value from private.chapter_units where id=$1",[unit])).toBe("Asia/Tokyo");
    expect(await one("select count(*)::int value from private.organization_groups where organization_id=$1 and time_zone is not null",[org])).toBe(0);
    expect(await one("select private.group_time_zone($1,$2,$3) value",[org,chapter,unit])).toBe("Asia/Tokyo");
    await as(admin); const legacy=await one("select public.get_group_time_zones() value");
    expect(legacy.units.find(row=>row.unitId===unit).timeZone).toBe("Asia/Tokyo");
  });
  it("audits a real change once and does not reapply the same retry", async () => {
    await set(department,"Asia/Tokyo"); await set(department,"Asia/Tokyo"); await owner();
    expect(await one("select count(*)::int value from public.organization_configuration_audit where organization_id=$1 and item_key='time_zone.group'",[org])).toBe(1);
  });
  it("refuses a stale different save, preserving the newer value", async () => {
    await set(department,"Asia/Tokyo");
    await refused(setSql,["admin",org,department,"Europe/Berlin",null],"23505");
    expect((await read()).ownTimeZone).toBe("Asia/Tokyo");
  });
  it("returns no choices and refuses all writes while the release remains held", async () => {
    await release(false);
    expect(await read()).toEqual({released:false});
    await refused(setSql,["admin",org,department,"Asia/Tokyo",null],"42501");
  });
  it("requires the expected tenant, selected admin hat and live organization grant", async () => {
    for(const [hat,tenant] of [["member",org],[null,org],["admin",other],["admin",null]]) {
      await refused(readSql,[hat,tenant,department],"42501");
      await refused(setSql,[hat,tenant,department,"Asia/Tokyo",null],"42501");
    }
    await as(member); await refused(readSql,["admin",org,department],"42501");
    await as(admin,"aal1"); await refused(readSql,["admin",org,department],"42501");
    await refused(setSql,["admin",org,department,"Asia/Tokyo",null],"42501");
    await as(admin); await owner(); await q("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'",[org,admin.id]); await as(admin);
    await refused(setSql,["admin",org,department,"Asia/Tokyo",null],"42501");
  });
  it("uses the same refusal for foreign and missing groups", async () => {
    for(const id of [foreignGroup,randomUUID()]) {
      await refused(readSql,["admin",org,id],"42501");
      await refused(setSql,["admin",org,id,"Asia/Tokyo",null],"42501");
    }
  });
  it("rejects offsets, unknown regions and clearing the organization", async () => {
    for(const zone of ["Etc/GMT+5","Not/A_Place"]) await refused(setSql,["admin",org,department,zone,null],"22023");
    await refused(setSql,["admin",org,root,null,null],"22023");
  });
  it("excludes anonymous and service-role execution explicitly", async () => {
    await owner();
    for(const role of ["anon","service_role"]) for(const signature of ["public.get_organization_group_time_zone(text,uuid,uuid)","public.set_organization_group_time_zone(text,uuid,uuid,text,text)"]) {
      expect(await one("select has_function_privilege($1,$2,'EXECUTE') value",[role,signature])).toBe(false);
    }
  });
});
