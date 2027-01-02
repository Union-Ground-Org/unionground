// @vitest-environment node
// #14654: a Regional rep manages Civic only in the chapters its
// assigned region covers, and set_organization_group_role_anchor assigns a
// region only to the Regional rep role (#14564). Built to
// the stricter reading of #14659: a Regional rep grant with
// no assigned region gives no Civic officer reach.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const migration = readFileSync(new URL("../supabase/migrations/20261218203000_regional_rep_civic_assigned_region.sql", import.meta.url), "utf8");

describe("Regional rep Civic in the assigned region (#14654): migration text", () => {
  it("guards every redefined function by its catalog md5 and touches no other role function", () => {
    for (const sig of [
      "public.civic_is_org_officer(text)",
      "public.civic_campaign_stats_for_org(text)",
      "public.civic_member_officials_for_org(text)",
      "public.civic_member_place_counts(text)",
      "public.set_organization_group_role_anchor(uuid, uuid, text, uuid, boolean)",
      "private.regional_group_covers(uuid, uuid)",
    ]) expect(migration).toContain(`unreviewed predecessor: ${sig}`);
    expect(migration).toContain("select coalesce(p_org=private.current_mobile_staff_organization()");
    // #14700 rewrites set_member_chapter_role after this stamp.
    expect(migration).not.toMatch(/function public\.set_member_chapter_role/i);
    expect(migration).not.toMatch(/'regional_rep', 'admin'|'vp', 'regional_rep'/);
    expect(migration).toContain("private.regional_chapter_covers(target_chapter.organization_id, target_chapter.id)");
    expect(migration).not.toContain("grant_row.role = 'regional_rep'");
  });
});

// #14923 line 1: the Regional desk's coverage line resolves the organization
// the way regional_group_covers has since #14809.
describe("Regional desk coverage line organization lookup (#14923): migration text", () => {
  const followUp = stripComments(loadMigrationSql("regional_org_lookup_and_shared_demo_link_target_guard"));
  it("reads the staff organization behind the reviewed predecessor and changes nothing else", () => {
    expect(followUp).toContain("unreviewed predecessor: public.list_regional_notice_groups()");
    expect(followUp).toContain("where (select private.mfa_satisfied()) and g.organization_id=private.current_mobile_staff_organization()");
    expect(followUp).toContain("and private.regional_group_covers(g.organization_id,g.id);");
    expect(followUp).not.toMatch(/function private\.notice_group_publisher_allows/i);
    expect(followUp).not.toContain("current_member_organization");
    expect(followUp).not.toMatch(/function private\.regional_group_covers/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Regional rep Civic in the assigned region (#14654) on an owned disposable database", () => {
  let db, org, root, north, south, northChapter, southChapter;
  let admin, vp, advisor, rep, chapterRep, coordinator, member, chapterless;
  const sessions = new Map();
  const fixtures = {};
  async function fixture(sql, values = []) {
    await db.query("savepoint fixture_write");
    await db.query("set local session_replication_role = replica");
    try { return await db.query(sql, values); }
    catch (error) { await db.query("rollback to savepoint fixture_write"); throw error; }
    finally { await db.query("set local session_replication_role = origin"); }
  }
  async function as(user, sql, values = []) {
    await db.query("savepoint request");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user) })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, values);
      await db.query("reset role"); await db.query("release savepoint request");
      return { code: "", value: result.rows[0]?.v };
    } catch (error) {
      await db.query("rollback to savepoint request"); await db.query("reset role");
      return { code: error.code, message: error.message };
    }
  }
  const officer = async (user, chapterId) => (await as(user, "select public.civic_is_org_officer($1) v", [chapterId])).value;
  const myOrgs = async (user) => (await as(user, "select coalesce(jsonb_agg(jsonb_build_array(org_id, role) order by org_id),'[]'::jsonb) v from public.civic_my_orgs()")).value;
  const READERS = ["civic_campaign_stats_for_org", "civic_member_officials_for_org", "civic_member_place_counts"];
  // One connection: the readers run one after another, never interleaved.
  const readers = async (user, chapterId) => {
    const out = {};
    for (const reader of READERS) {
      const result = await as(user, `select count(*)::int v from public.${reader}($1)`, [chapterId]);
      out[reader] = result.code || result.value;
    }
    return out;
  };
  // Every Civic write a Regional rep can make, for one chapter. Each returns
  // the refusal code, or "" with how many rows it changed.
  const writes = async (user, chapterId) => {
    const f = fixtures[chapterId];
    const step = async (sql, values) => { const r = await as(user, sql, values); return r.code ? { code: r.code, message: r.message } : { code: "", rows: Number(r.value ?? 0) }; };
    return {
      campaignInsert: await step("with w as (insert into public.civic_campaigns(org_id,title,topic) values ($1,'Fictional rep campaign','Fictional issue') returning 1) select count(*) v from w", [chapterId]),
      campaignUpdate: await step("with w as (update public.civic_campaigns set title='Fictional renamed' where id=$1 returning 1) select count(*) v from w", [f.campaign]),
      gradeInsert: await step("with w as (insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade) values ($1,$2,'Fictional official','Fictional council','2026','B') returning 1) select count(*) v from w", [chapterId, `local:${randomUUID()}`]),
      placeInsert: await step("with w as (insert into public.civic_local_jurisdictions(org_id,name,kind,state,shared,reviewed_at,match_cities) values ($1,$2,'city','MA',false,now(),array['Fictional village']) returning 1) select count(*) v from w", [chapterId, `Fictional ${randomUUID()} village`]),
      localOfficialInsert: await step("with w as (insert into public.civic_local_officials(jurisdiction_id,office,full_name) values ($1,'Fictional mayor','Fictional mayor name') returning 1) select count(*) v from w", [f.jurisdiction]),
      placeReviewed: await step("select 1 v from public.civic_mark_jurisdiction_reviewed($1)", [f.jurisdiction]),
      billRequest: await step("select 1 v from public.civic_request_bill($1,'US','119','HR 1')", [chapterId]),
      restoreCampaign: await step("select 1 v from public.restore_civic_item('campaign',$1)", [f.archivedCampaign]),
    };
  };

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "regional-rep-civic-region-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='30s'");
    [org, root, north, south, admin, vp, advisor, rep, chapterRep, coordinator, member, chapterless] = Array.from({ length: 12 }, () => randomUUID());
    northChapter = `rr-north-${org}`; southChapter = `rr-south-${org}`;
    const users = [admin, vp, advisor, rep, chapterRep, coordinator, member];
    // Everyone but the North chapter's own officers lives in the South chapter.
    const home = (user) => ([admin, vp, advisor].includes(user) ? northChapter : southChapter);
    await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional regional proof')", [org, `rr-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Fictional North chapter',$1,188801,$3),($2,'Fictional South chapter',$2,188802,$3)", [northChapter, southChapter, org]);
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North','region',null),($4,$1,$2,'South','region',null),($5,$1,$3,'North city','chapter',$7),($6,$1,$4,'South town','chapter',$8)", [org, root, north, south, randomUUID(), randomUUID(), northChapter, southChapter]);
    for (const user of users) {
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, home(user)]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, user]);
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [user, home(user)]);
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, user]);
    }
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2),($1,$3,'vp',$2),($1,$4,'advisor',$2),($1,$5,'coordinator',$2)", [org, admin, vp, advisor, coordinator]);
    for (const chapterId of [northChapter, southChapter]) {
      const jurisdiction = (await fixture("insert into public.civic_local_jurisdictions(org_id,name,kind,state,shared,reviewed_at,match_cities) values ($1,$2,'city','MA',false,now(),array['Fictional city']) returning id::text id", [chapterId, `Fictional ${chapterId} city`])).rows[0].id;
      const campaign = (await fixture("insert into public.civic_campaigns(org_id,title,topic,status) values ($1,'Fictional campaign','Fictional issue','active') returning id::text id", [chapterId])).rows[0].id;
      const archivedCampaign = (await fixture("insert into public.civic_campaigns(org_id,title,topic,status,archived_at) values ($1,'Fictional archived campaign','Fictional issue','draft',now()) returning id::text id", [chapterId])).rows[0].id;
      fixtures[chapterId] = { jurisdiction, campaign, archivedCampaign };
    }
    // The advisor makes the rep a Regional rep and assigns it the North region
    // through the production functions.
    const granted = await as(advisor, "select public.set_member_organization_role($1,'regional_rep',true) v", [rep]);
    expect(granted.code, granted.message).toBe("");
    const assigned = await as(advisor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, rep, north]);
    expect(assigned.code, assigned.message).toBe("");
    // A chapter-level Regional rep grant made before #14659 refused new ones (B1).
    await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values ($1,$2,'regional_rep')", [chapterRep, southChapter]);
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("makes the rep a Civic officer only in its region, and leaves Presidents and admins unchanged", async () => {
    expect(await officer(rep, northChapter)).toBe(true);
    expect(await officer(rep, southChapter)).toBe(false);
    for (const user of [admin, vp]) {
      expect(await officer(user, northChapter)).toBe(true);
      expect(await officer(user, southChapter)).toBe(true);
    }
    for (const user of [coordinator, member, advisor]) expect(await officer(user, southChapter)).toBe(false);
  });

  it("lists only the region's chapters for Civic management; the rep's own chapter stays a member chapter", async () => {
    expect(await myOrgs(rep)).toEqual([[northChapter, "officer"], [southChapter, "member"]].sort());
    expect(await myOrgs(admin)).toEqual([[northChapter, "officer"], [southChapter, "officer"]].sort());
    expect(await myOrgs(member)).toEqual([[southChapter, "member"]]);
  });

  it("lets the rep read its region's chapter and refuses every reader on the sibling region's chapter", async () => {
    const north = await readers(rep, northChapter);
    for (const reader of READERS) expect(typeof north[reader], reader).toBe("number");
    expect(await readers(rep, southChapter)).toEqual(Object.fromEntries(READERS.map((reader) => [reader, "42501"])));
    const asAdmin = await readers(admin, southChapter);
    for (const reader of READERS) expect(typeof asAdmin[reader], reader).toBe("number");
  });

  it("lets the rep make every Civic write in its region", async () => {
    const result = await writes(rep, northChapter);
    for (const [name, outcome] of Object.entries(result)) {
      expect(outcome.code, `${name}: ${outcome.message}`).toBe("");
      if (name.endsWith("Insert") || name === "campaignUpdate") expect(outcome.rows, name).toBe(1);
    }
  });

  it("refuses every Civic write on the sibling region's chapter, with the refusal other roles get", async () => {
    const asRep = await writes(rep, southChapter);
    const asCoordinator = await writes(coordinator, southChapter);
    expect(asRep).toEqual(asCoordinator);
    // An update the policies filter changes nothing; every other write refuses.
    expect(asRep.campaignUpdate).toEqual({ code: "", rows: 0 });
    for (const [name, outcome] of Object.entries(asRep)) {
      if (name !== "campaignUpdate") expect(outcome.code, name).toBe("42501");
    }
    expect((await db.query("select title from public.civic_campaigns where id=$1", [fixtures[southChapter].campaign])).rows[0].title).toBe("Fictional campaign");
  });

  it("gives a Regional rep grant with no assigned region no Civic officer reach (#14659)", async () => {
    expect((await db.query("select count(*)::int n from public.member_role_chapters where user_id=$1 and chapter_id=$2 and role='regional_rep'", [chapterRep, southChapter])).rows[0].n).toBe(1);
    expect(await officer(chapterRep, southChapter)).toBe(false);
    expect(await myOrgs(chapterRep)).toEqual([[southChapter, "member"]]);
    expect(await readers(chapterRep, southChapter)).toEqual(Object.fromEntries(READERS.map((reader) => [reader, "42501"])));
    const result = await writes(chapterRep, southChapter);
    expect(result).toEqual(await writes(coordinator, southChapter));
    // An organization grant with its region removed reaches nothing either.
    expect(await as(advisor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,false) v", [org, rep, north])).toMatchObject({ code: "" });
    expect(await officer(rep, northChapter)).toBe(false);
    expect(await as(advisor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, rep, north])).toMatchObject({ code: "" });
    expect(await officer(rep, northChapter)).toBe(true);
  });

  // #14809: a Regional rep whose profile has no chapter keeps its
  // region's Civic reach (its one active organization resolves it, as the
  // officer check always did) and still has none outside the region.
  it("keeps a chapterless Regional rep's reach in its region and refuses the sibling region", async () => {
    await db.query("insert into auth.users(id,email) values ($1::uuid,$1::text||'@example.invalid')", [chapterless]);
    await db.query("update public.member_profiles set chapter_id=null where id=$1", [chapterless]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, chapterless]);
    const session = randomUUID(); sessions.set(chapterless, session);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), chapterless]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, chapterless]);
    expect((await db.query("select count(*)::int n from public.member_chapter_memberships where user_id=$1", [chapterless])).rows[0].n).toBe(0);
    expect(await as(advisor, "select public.set_member_organization_role($1,'regional_rep',true) v", [chapterless])).toMatchObject({ code: "" });
    expect(await as(advisor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, chapterless, north])).toMatchObject({ code: "", value: { changed: true } });
    expect(await officer(chapterless, northChapter)).toBe(true);
    expect(await officer(chapterless, southChapter)).toBe(false);
    const inside = await readers(chapterless, northChapter);
    for (const reader of READERS) expect(typeof inside[reader], reader).toBe("number");
    expect(await readers(chapterless, southChapter)).toEqual(Object.fromEntries(READERS.map((reader) => [reader, "42501"])));
    const inRegion = await writes(chapterless, northChapter);
    expect(inRegion.campaignInsert).toEqual({ code: "", rows: 1 });
    expect(inRegion.gradeInsert).toEqual({ code: "", rows: 1 });
    expect(await writes(chapterless, southChapter)).toEqual(await writes(coordinator, southChapter));
  });

  // #14923 line 1: the coverage line names the chapterless rep's region too,
  // as for a rep with a profile chapter, and nothing for a member.
  it("lists a chapterless Regional rep's region on the Regional desk coverage line", async () => {
    const regions = async (user) => {
      const result = await as(user, "select public.list_regional_notice_groups() v");
      expect(result.code, result.message).toBe("");
      return result.value.map((group) => group.id);
    };
    expect(await regions(chapterless)).toEqual([north]);
    expect(await regions(rep)).toEqual([north]);
    expect(await regions(member)).toEqual([]);
  });

  it("leaves member Civic participation unchanged for the rep and members alike", async () => {
    // Every member of the chapter, Regional rep or not, sees the same open campaigns.
    const open = (await db.query("select count(*)::int n from public.civic_campaigns where org_id=$1 and archived_at is null", [southChapter])).rows[0].n;
    expect(open).toBeGreaterThan(0);
    for (const user of [rep, chapterRep, member]) {
      expect((await as(user, "select public.civic_is_org_member($1) v", [southChapter])).value, user).toBe(true);
      const campaigns = await as(user, "select count(*)::int v from public.civic_campaigns where org_id=$1 and archived_at is null", [southChapter]);
      expect(campaigns, user).toEqual({ code: "", value: open });
    }
  });

  it("assigns no region to a Steward, an Advisor or an organization-wide officer, and says so in plain words", async () => {
    for (const role of ["steward", "coordinator", "advisor", "vp"]) {
      await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$4) on conflict do nothing", [org, member, role, admin]);
      for (const caller of [admin, advisor]) {
        const refused = await as(caller, "select public.set_organization_group_role_anchor($1,$2,$3,$4,true) v", [org, member, role, north]);
        // #9491 (10A): an Admin assigns a chapter's Coordinator or President; someone who holds the role for the
        // whole organization, as here, already reaches every chapter.
        const officer = ["coordinator", "vp"].includes(role);
        expect(refused, `${role} by ${caller === admin ? "admin" : "advisor"}`).toEqual(officer && caller === advisor
          ? { code: "42501", message: "organization role management required" }
          : { code: "22023", message: officer
            ? "This person holds the role for the whole organization and already reaches every chapter. Nothing was changed."
            : "Only the Regional rep, Coordinator and President roles can be assigned a group. Nothing was changed." });
      }
      // #14809: removing an assignment still works for these roles,
      // so a row the 175000 version wrote (made here by a fixture) can be
      // cleaned up by an admin; an advisor still manages only Regional reps.
      await fixture("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,$3,$4)", [org, member, role, north]);
      expect((await as(advisor, "select public.set_organization_group_role_anchor($1,$2,$3,$4,false) v", [org, member, role, north])).code, `${role} removal by advisor`).toBe("42501");
      expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,$3,$4,false) v", [org, member, role, north]), `${role} removal by admin`).toEqual({ code: "", value: { changed: true } });
      expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,$3,$4,false) v", [org, member, role, north]), `${role} removal again`).toEqual({ code: "", value: { changed: false } });
    }
    for (const role of [null, "admin", "member", "Regional_rep"]) {
      expect((await as(admin, "select public.set_organization_group_role_anchor($1,$2,$3,$4,true) v", [org, member, role, north])).code, String(role)).toBe("22023");
    }
    expect((await db.query("select count(*)::int n from private.organization_group_steward_roots where organization_id=$1 and user_id=$2", [org, member])).rows[0].n).toBe(0);
    // The Regional rep role itself is unchanged: an admin assigns and removes it.
    await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2", [org, member]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'regional_rep',$3) on conflict do nothing", [org, member, admin]);
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, member, south])).toMatchObject({ code: "", value: { changed: true } });
    expect(await officer(member, southChapter)).toBe(true);
    expect(await officer(member, northChapter)).toBe(false);
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,false) v", [org, member, south])).toMatchObject({ code: "", value: { changed: true } });
    expect(await officer(member, southChapter)).toBe(false);
  });
});
