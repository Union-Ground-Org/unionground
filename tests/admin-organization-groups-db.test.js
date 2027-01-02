// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { loadMigrationSql } from "./helpers/migration.js";

it("adds only the two admin group endpoints through a hosted-safe transaction", () => {
  const sql = loadMigrationSql("admin_create_organization_groups");
  expect(sourceTransactionProblem(sql)).toBeNull();
  expect([...sql.matchAll(/create function ([\w.]+)/gi)].map(row => row[1])).toEqual([
    "public.list_admin_organization_group_children", "public.create_organization_group",
  ]);
  expect(sql).not.toMatch(/create (?:or replace function|table|trigger)/i);
});

// Ledger 1758: before group creation opens, a created group's name follows the
// organization-name rule. The invisible and format list is the one Main's
// organization signup refuses, so a direction control or a blank-rendering name
// never reaches a group picker.
it("guards a created group's name with the organization-name rule (ledger 1758)", () => {
  const sql = loadMigrationSql("admin_create_organization_groups");
  const create = sql.slice(sql.indexOf("create function public.create_organization_group("));
  const body = create.slice(0, create.indexOf("$function$;"));
  const signup = loadMigrationSql("public_signup_intake_caps_final");
  const rule = signup.match(/clean_name ~ '(\[[^']*u00AD[^']*\])'/)[1];
  expect(rule).toContain("\\u202A-\\u202E");
  expect(body).toContain("folded_name := pg_catalog.btrim(pg_catalog.regexp_replace(\n    pg_catalog.normalize(coalesce(group_name, ''), 'NFKC'), '[[:space:]]+', ' ', 'g'));");
  expect(body).toContain("or folded_name !~ '[[:alnum:]]'");
  expect(body).toContain(`or folded_name ~ '${rule}'`);
  expect(body.indexOf("or folded_name ~")).toBeLessThan(body.indexOf("raise exception 'parent, group key, name and kind within the stated limits required'"));
  expect(body).toContain("values (org, p_group_id, p_parent_id, group_name, group_kind)");
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("organization admin group management", () => {
  let db, org, otherOrg, chapter, chapterGroup, unitGroup, root, foreignGroup, admin, member;
  const q = (sql, args) => db.query(sql, args);
  async function owner() { await q("reset role"); await q("select set_config('request.jwt.claims','',true)"); }
  async function as(actor, aal = "aal2") {
    await owner();
    await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal })]);
    await q("set local role authenticated");
  }
  async function person(role = null, selectedChapter = true) {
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
  const readSql = "select public.list_admin_organization_group_children($1,$2,$3,$4,$5) page";
  const createSql = "select public.create_organization_group($1,$2,$3,$4,$5,$6) item";
  const read = async (parent = null, after = null, limit = 25) => (await q(readSql,["admin",org,parent,after,limit])).rows[0].page;
  const createArgs = (id = randomUUID(), parent = chapterGroup, name = "Night operations", kind = "Shift team") => ["admin",org,id,parent,name,kind];
  const create = async (...args) => (await q(createSql,createArgs(...args))).rows[0].item;
  beforeEach(async () => {
    db = new pg.Client({connectionString:assertDisposableProofUrl(process.env.SUPABASE_DB_URL)}); await db.connect(); await q("begin");
    org=randomUUID();otherOrg=randomUUID();chapter="groups-admin-"+org;
    await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)",[org,otherOrg]);
    // Roots are made by chapter mirroring, not organization insertion.
    // Give both tenants an actual chapter before looking up either tree.
    await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9931),($3,$3,$3,$4,9932)",[chapter,org,"groups-admin-other-"+otherOrg,otherOrg]);
    root=(await q("select id from private.organization_groups where organization_id=$1 and parent_id is null",[org])).rows[0].id;
    chapterGroup=(await q("select id from private.organization_groups where organization_id=$1 and chapter_id=$2",[org,chapter])).rows[0].id;
    await q("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$2,$3,'Main depot','worksite')",[randomUUID(),org,chapter]);
    unitGroup=(await q("select id from private.organization_groups where organization_id=$1 and unit_id is not null limit 1",[org])).rows[0].id;
    foreignGroup=(await q("select id from private.organization_groups where organization_id=$1 and parent_id is null",[otherOrg])).rows[0].id;
    admin=await person("admin");member=await person();await as(admin);
  });
  afterEach(async()=>{if(db){await q("rollback");await db.end();}});

  it("reads existing chapters through the admin tree", async () => {
    expect(await read()).toMatchObject({items:[{id:root}],hasMore:false,canAdd:false});
    expect((await read(root)).items.map(row=>row.id)).toContain(chapterGroup);
    expect((await read(chapterGroup)).canAdd).toBe(true);
  });
  it("lets a chapterless organization admin browse the group tree", async () => {
    await owner();
    const chapterless = await person("admin", false);
    expect((await q("select chapter_id from public.member_profiles where id=$1", [chapterless.id])).rows[0].chapter_id).toBeNull();
    await as(chapterless);
    expect(await read()).toMatchObject({ items: [{ id: root }], hasMore: false, canAdd: false });
    expect((await read(root)).items.map(row => row.id)).toContain(chapterGroup);
  });
  it("lets a chapterless organization admin create and replay a descendant", async () => {
    await owner();
    const chapterless = await person("admin", false);
    await as(chapterless);
    const id = randomUUID();
    const created = await create(id, unitGroup, "Night operations", "Shift team");
    expect(created).toEqual({ id, parentId: unitGroup, name: "Night operations", kind: "Shift team" });
    expect(await create(id, unitGroup, "Night operations", "Shift team")).toEqual(created);
  });
  it("keeps chapterless admin tenant, assurance and current-grant checks", async () => {
    await owner();
    const chapterless = await person("admin", false);
    await as(chapterless);
    await refused(readSql, ["admin", otherOrg, root, null, 25], "42501");
    const foreignArgs = createArgs(); foreignArgs[1] = otherOrg;
    await refused(createSql, foreignArgs, "42501");
    await as(chapterless, "aal1");
    await refused(readSql, ["admin", org, root, null, 25], "42501");
    await refused(createSql, createArgs(), "42501");
    await owner();
    await q("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [org, chapterless.id]);
    await as(chapterless);
    await refused(readSql, ["admin", org, root, null, 25], "42501");
    await refused(createSql, createArgs(), "42501");
  });
  it("refuses ambiguous organization membership for a chapterless admin", async () => {
    await owner();
    const chapterless = await person("admin", false);
    await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [otherOrg, chapterless.id]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [otherOrg, chapterless.id]);
    await as(chapterless);
    for (const tenant of [org, otherOrg]) {
      await refused(readSql, ["admin", tenant, root, null, 25], "42501");
      const args = createArgs(); args[1] = tenant;
      await refused(createSql, args, "42501");
    }
  });
  it("creates an arbitrary fourth and fifth level visible through the admin tree", async () => {
    const fourth=await create(randomUUID(),unitGroup,"Maintenance","Department");
    const fifth=await create(randomUUID(),fourth.id,"Nights","Shift team");
    expect((await read(fourth.id))).toMatchObject({items:[{id:fifth.id,name:"Nights",kind:"Shift team"}],canAdd:true,hasMore:false});
    expect((await read()).items.map(row=>row.id)).toEqual([root]);
    expect((await read(root)).canAdd).toBe(false);
  });
  it("replays the same key and normalized words exactly once", async () => {
    const id=randomUUID();const first=await create(id,chapterGroup,"  Nights  ","  Shift team  ");
    expect(await create(id,chapterGroup,"Nights","Shift team")).toEqual(first);
    await owner();expect((await q("select count(*)::int n from private.organization_groups where organization_id=$1 and id=$2",[org,id])).rows[0].n).toBe(1);
  });
  it("refuses changed inputs under the same key and rechecks the current grant before replay", async () => {
    const id=randomUUID();await create(id);
    await refused(createSql,createArgs(id,chapterGroup,"Different"),"23505");
    await owner();await q("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'",[org,admin.id]);await as(admin);
    await refused(createSql,createArgs(id),"42501");
  });
  it("cannot read or add under a foreign or missing parent", async () => {
    for(const parent of [foreignGroup,randomUUID()]) {
      await refused(readSql,["admin",org,parent,null,25],"42501");
      await refused(createSql,createArgs(randomUUID(),parent),"42501");
    }
  });
  it("requires an organization admin, expected tenant and explicitly selected admin hat", async () => {
    await as(member);
    await refused(readSql,["admin",org,null,null,25],"42501");
    await refused(createSql,createArgs(),"42501");
    await owner();
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2)",[member.id,chapter]);
    await as(member);
    await refused(readSql,["admin",org,null,null,25],"42501");
    await refused(createSql,createArgs(),"42501");
    await as(admin);
    for(const [hat,tenant] of [["member",org],[null,org],["admin",otherOrg],["admin",null]]) {
      await refused(readSql,[hat,tenant,null,null,25],"42501");
      const args=createArgs();args[0]=hat;args[1]=tenant;await refused(createSql,args,"42501");
    }
  });
  it("refuses low assurance, revoked membership and anonymous execution", async () => {
    await as(admin,"aal1");await refused(createSql,createArgs(),"42501");
    await refused(readSql,["admin",org,null,null,25],"42501");
    await owner();await q("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2",[org,admin.id]);await as(admin);
    await refused(createSql,createArgs(),"42501");
    await owner();await q("set local role anon");
    await refused(readSql,["admin",org,null,null,25],"42501");
    await refused(createSql,createArgs(),"42501");
  });
  it("refuses empty values and excessive lengths", async () => {
    for(const [name,kind] of [["","Shift"],["Name",""],["x".repeat(121),"Shift"],["Name","x".repeat(81)],["Bad\nname","Shift"],["Name","Bad\tKind"]]) {
      await refused(createSql,createArgs(randomUUID(),chapterGroup,name,kind),"22023");
    }
    const accepted=await create(randomUUID(),chapterGroup,"x".repeat(120),"x".repeat(80));expect(accepted.name).toHaveLength(120);
  });
  it("refuses direction controls and blank-rendering names, and keeps meaningful names in any script (ledger 1758)", async () => {
    for(const name of ["\u202ETEELF\u202C","\u2066Nights\u2069","Night\u061C","\u200FNights","Fl\u200Beet","\u2800","\u2800\u2800 \u2800","\u3164"," \u3164 ","\uFFA0","\u2800\u3164"]) {
      await refused(createSql,createArgs(randomUUID(),chapterGroup,name),"22023");
    }
    for(const name of ["\u00C9quipe de nuit","\u041D\u043E\u0447\u043D\u0430\u044F \u0441\u043C\u0435\u043D\u0430","\u591C\u52E4\u30C1\u30FC\u30E0","\u0641\u0631\u064A\u0642 \u0627\u0644\u0644\u064A\u0644","\u05E6\u05D5\u05D5\u05EA \u05DC\u05D9\u05DC\u05D4","\uC57C\uAC04 \uADFC\uBB34\uD300","\u0930\u093E\u0924\u094D\u0930\u093F \u0926\u0932","\u0110\u1ED9i \u0111\u00EAm","\u039F\u03BC\u03AC\u03B4\u03B1 \u03BD\u03CD\u03C7\u03C4\u03B1\u03C2","Shift 2","\uFF12\u756A","Fl\u0435et"]) {
      expect((await create(randomUUID(),chapterGroup,name)).name).toBe(name);
    }
    const spaced=await create(randomUUID(),chapterGroup,"  Night  crew  ");expect(spaced.name).toBe("Night  crew");
  });
  it("pages siblings without truncating the branch or leaking another organization", async () => {
    const baseline=(await read(chapterGroup)).items.length;
    for(let n=0;n<3;n++)await create(randomUUID(),chapterGroup,`Team ${n}`,"Department");
    const first=await read(chapterGroup,null,2), items=[...first.items];
    expect(first.hasMore).toBe(true);
    let last=first;
    for(let n=0;last.hasMore&&n<4;n++) { last=await read(chapterGroup,last.items.at(-1).id,2);items.push(...last.items); }
    expect(last.hasMore).toBe(false);
    expect(new Set(items.map(row=>row.id)).size).toBe(baseline+3);
    await refused("select * from private.organization_groups",[],"42501");
  });
});
