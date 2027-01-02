// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { offlinePostgres } from "./tamarack-postgres-helper.mjs";

const migration = new URL("../supabase/migrations/20261211151500_coordinator_people_lifecycle.sql", import.meta.url);
describe("Coordinator People lifecycle contract (#13238)", () => {
  it("admits every emitted audit event while preserving earlier event restrictions", async () => {
    const sql = readFileSync(migration, "utf8");
    const registration = sql.match(/do \$coordinator_audit_events\$[\s\S]*?\$coordinator_audit_events\$;/i)?.[0];
    expect(registration, "register the event types before a live setup/update/archive call").toBeTruthy();
    const emitted = [...sql.matchAll(/perform private\.mi1_write_tenant_audit\([\s\S]*?'(coordinator_people\.[a-z_]+)'/g)].map(match => match[1]);
    expect(emitted).toHaveLength(3);
    const predecessor = readFileSync(new URL("../supabase/migrations/20261015013000_member_economics_bridge.sql", import.meta.url), "utf8");
    const previousRule = predecessor.match(/add constraint organization_audit_events_event_type_check check \(([\s\S]*?\n {2}\))\);/i)?.[1];
    expect(previousRule).toBeTruthy();
    const previousEvents = [...previousRule.matchAll(/'([^']+)'/g)].map(match => match[1]);
    const database = await offlinePostgres();
    try {
      await database.client.query(`create table public.organization_audit_events(event_type text not null, constraint organization_audit_events_event_type_check check(${previousRule}))`);
      await database.client.query(registration);
      for (const event of [...previousEvents, ...emitted]) await database.client.query("insert into public.organization_audit_events values($1)", [event]);
      await expect(database.client.query("insert into public.organization_audit_events values('unreviewed_event')")).rejects.toMatchObject({ code: "23514" });
    } finally { await database.close(); }
  });
  it("keeps the new member domains private and records their explicit ownership", () => {
    const sql = readFileSync(migration, "utf8");
    expect(sql).toContain("force row level security");
    expect(sql).toContain("account_lifecycle_manifest");
    expect(sql).toContain("coordinator_people_history");
    expect(sql).not.toMatch(/grant\s+(?:all|select|insert|update|delete)\s+on\s+(?:table\s+)?private\.coordinator_people/i);
  });
  it("adds no capture or expiry destruction before the second migration", () => {
    const sql = readFileSync(migration, "utf8");
    expect(sql).not.toMatch(/insert into private\.coordinator_people_history/i);
    expect(sql).not.toMatch(/delete from private\.coordinator_people_history/i);
    expect(sql).toContain("personal-data deletion");
    expect(sql).toContain("lock_case_graph_read");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Coordinator People on an owned disposable database", () => {
  let db, org, otherOrg, chapter, otherChapter, admin, coordinator, member, otherMember, foreign, list;
  const sessions = new Map();
  const setup = (user, payload) => as(user, "select public.save_coordinator_people_setup($1) v", [{ requestId: randomUUID(), ...payload }]);
  const page = (user, id = list.id, filters = {}) => as(user, "select public.get_coordinator_people_page($1,$2) v", [id, filters]);
  const search = (user, id = list.id, query = "Fictional", extra = {}) => as(user, "select public.search_coordinator_people_candidates($1,$2) v", [id, query], extra);
  const save = (payload = {}) => as(coordinator, "select public.update_coordinator_people_current($1) v", [{ listId: list.id, memberId: member, expectedRevision: 1, requestId: randomUUID(), changes: { stageId: null, nextStep: "Next conversation", needsFollowUp: true }, recordContact: false, ...payload }]);
  async function fixture(sql, values = []) {
    await db.query("savepoint fixture_write");
    await db.query("set local session_replication_role = replica");
    try { return await db.query(sql, values); }
    catch (error) { await db.query("rollback to savepoint fixture_write"); throw error; }
    finally { await db.query("set local session_replication_role = origin"); }
  }
  async function as(user, sql, values = [], extra = {}) {
    await db.query("savepoint request");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user), ...extra })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, values);
      await db.query("reset role"); await db.query("release savepoint request");
      return { code: "", value: result.rows[0]?.v };
    } catch (error) {
      await db.query("rollback to savepoint request"); await db.query("reset role");
      return { code: error.code, message: error.message };
    }
  }
  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "coordinator-people-rollback-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='30s'");
    [org, otherOrg, admin, coordinator, member, otherMember, foreign] = Array.from({ length: 7 }, () => randomUUID());
    chapter = `people-${org}`; otherChapter = `people-${otherOrg}`;
    const users = [admin, coordinator, member, otherMember, foreign];
    await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values ($1,$3,'People proof'),($2,$4,'Other people proof')", [org, otherOrg, `people-${org}`, `people-${otherOrg}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'People chapter',$1,188701,$3),($2,'Other chapter',$2,188702,$4)", [chapter, otherChapter, org, otherOrg]);
    await db.query("update public.member_profiles set chapter_id=case when id=$2 then $4 else $3 end where id=any($1::uuid[])", [users, foreign, chapter, otherChapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select case when id=$2 then $4::uuid else $3::uuid end,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, foreign, org, otherOrg]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,case when id=$2 then $4 else $3 end,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [users, foreign, chapter, otherChapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2),($1,$3,'coordinator',$2)", [org, admin, coordinator]);
    for (const user of users) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, user]);
    }
    const created = await setup(admin, { chapterId: chapter, name: "Welcome conversations", stages: [{ en: "Contacted", es: "Contactado" }] });
    expect(created.code, created.message).toBe(""); list = created.value;
    expect((await as(coordinator, "select public.add_coordinator_people_member($1,$2) v", [list.id, member])).code).toBe("");
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("delegates only Regional rep, enforcing group boundaries and immediate revocation (#14556)", async () => {
    await db.query("savepoint regional");
    try {
      const [root, region, sibling, child] = Array.from({ length: 4 }, () => randomUUID());
      await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North','region',null),($4,$1,$2,'South','region',null),($5,$1,$3,'City','chapter',$6)", [org, root, region, sibling, child, chapter]);
      await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$3)", [org, member, admin]);
      const grant = (role, enabled, claims) => as(member, "select public.set_member_organization_role($1,$2,$3) v", [otherMember, role, enabled], claims);
      const anchor = (group, enabled) => as(member, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,$4) v", [org, otherMember, group, enabled]);
      const civic = (user) => as(user, "select public.civic_is_org_officer($1) v", [chapter]);
      for (const role of ["admin", "vp", "coordinator", "advisor", "steward"]) {
        expect((await grant(role, true)).code).toBe("42501");
      }
      const chapterGrant = (role, enabled) => as(member, "select public.set_member_chapter_role($1,$2,$3,$4) v", [otherMember, chapter, role, enabled]);
      expect((await chapterGrant("vp", true)).code).toBe("42501");
      // #14659: a chapter-level Regional rep grant is refused.
      expect(await chapterGrant("regional_rep", true)).toEqual({ code: "22023", message: "A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed." });
      expect(await chapterGrant("regional_rep", false)).toMatchObject({ code: "" });
      expect((await grant("regional_rep", true, { aal: "aal1" })).code).toBe("42501");
      expect((await anchor(region, true)).code).toBe("42501");
      expect(await grant("regional_rep", true)).toMatchObject({ code: "" });
      expect((await page(otherMember)).code).toBe("42501");
      expect((await anchor(root, true)).code).toBe("42501");
      const assigned = await anchor(region, true);
      expect(assigned.code, assigned.message).toBe("");
      expect(await page(otherMember)).toMatchObject({ code: "" });
      expect((await as(otherMember, "select public.list_regional_notice_groups() v")).value.map(g => g.id)).toEqual([region]);
      const published = await as(otherMember, "select public.publish_group_notice($1,'Meeting','Meet on Monday') v", [region]);
      expect(published.code, published.message).toBe("");
      expect((await as(otherMember, "select public.publish_group_notice($1,'Hello','World') v", [sibling])).code).toBe("42501");
      expect((await as(member, "select public.list_organization_group_role_anchors($1) v", [otherOrg])).code).toBe("42501");
      expect((await as(member, "select public.list_organization_group_role_anchors($1) v", [org])).value.grants).toMatchObject([{ userId: otherMember, groups: [region] }]);
      expect((await civic(otherMember)).value).toBe(true);
      expect((await civic(coordinator)).value).toBe(false);
      expect((await civic(member)).value).toBe(false);
      expect((await civic(admin)).value).toBe(true);
      // The Civic officer readers count a Regional rep's covered chapter
      // members: the anchored region's chapter answers with the
      // same numbers an administrator sees. Since #14654 the
      // sibling region's chapter, also in this organization, is not the rep's
      // Civic at all: every reader refuses it. The 3 and 25 floors hold.
      const uncovered = `people-south-${org}`;
      await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'South chapter',$1,188703,$2)", [uncovered, org]);
      await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($1,$2,$3,'Town','chapter',$4)", [randomUUID(), org, sibling, uncovered]);
      const civicChapter = async (chapterId, label) => {
        const geoid = `test-${randomUUID()}`;
        await fixture("insert into public.civic_places(geoid,kind,name,state,source,retrieved_at) values ($1,'place',$2,'MA','fictional regression',now())", [geoid, `Fictional ${label} town`]);
        const jurisdiction = (await fixture("insert into public.civic_local_jurisdictions(org_id,name,kind,state,place_geoid,shared,reviewed_at) values ($1,$2,'city','MA',$3,false,now()) returning id::text id", [chapterId, `Fictional ${label} city`, geoid])).rows[0].id;
        const official = (await fixture("insert into public.civic_local_officials(jurisdiction_id,office,full_name) values ($1,'Fictional council',$2) returning id::text id", [jurisdiction, `Fictional ${label} official`])).rows[0].id;
        const campaign = (await fixture("insert into public.civic_campaigns(org_id,title,topic,status) values ($1,'Fictional campaign','Fictional issue','active') returning id::text id", [chapterId])).rows[0].id;
        const residents = Array.from({ length: 25 }, () => randomUUID());
        await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [residents]);
        await db.query("update public.member_profiles set chapter_id=$2 where id=any($1::uuid[])", [residents, chapterId]);
        await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $2,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [residents, org]);
        await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active'", [residents, chapterId]);
        await fixture("insert into public.civic_member_addresses(user_id,full_name,line1,city,state,postal_code,consent_version,civic_lookup_status) select id,'Fictional resident','123 Fictional Avenue','Fictional city','MA','01001','fixture-v1','resolved' from unnest($1::uuid[]) id", [residents]);
        await fixture("insert into public.civic_user_places(user_id,geoid,resolved_at) select id,$2,now() from unnest($1::uuid[]) id", [residents, geoid]);
        await fixture("insert into public.civic_member_messages(campaign_id,user_id,official_key,official_name,office,channel,status,subject,body,drafted_at,sent_at) select $1,id,$3,'Fictional official','Fictional council','letter','sent','Fictional subject','Fictional body',now()-interval '1 day',now()-interval '1 hour' from unnest($2::uuid[]) id", [campaign, residents.slice(0, 2), `local:${official}`]);
        return { geoid, official, campaign, residents };
      };
      const covered = await civicChapter(chapter, "covered");
      const south = await civicChapter(uncovered, "uncovered");
      const read = async (user, chapterId) => {
        const one = async (sql) => {
          const result = await as(user, `select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) v from ${sql} r`, [chapterId]);
          expect(result.code, `${sql} as ${user === admin ? "admin" : "regional rep"}: ${result.message}`).toBe("");
          return result.value;
        };
        return {
          stats: await one("public.civic_campaign_stats_for_org($1)"),
          officials: (await one("public.civic_member_officials_for_org($1)")).map(row => row.official_key),
          places: (await one("public.civic_member_place_counts($1)")).map(row => [row.geoid, Number(row.members)]),
        };
      };
      const expected = ({ geoid, official, campaign }) => ({
        stats: [{ campaign_id: campaign, messages_sent: 2, messages_drafted: 0, members_participating: 2, officials_contacted: 1 }],
        officials: [`local:${official}`], places: [[geoid, 25]],
      });
      expect(await read(admin, chapter)).toEqual(expected(covered));
      expect(await read(admin, uncovered)).toEqual(expected(south));
      expect(await read(otherMember, chapter)).toEqual(expected(covered));
      expect((await civic(otherMember)).value).toBe(true);
      expect((await as(otherMember, "select public.civic_is_org_officer($1) v", [uncovered])).value).toBe(false);
      for (const reader of ["civic_campaign_stats_for_org", "civic_member_officials_for_org", "civic_member_place_counts"]) {
        expect((await as(otherMember, `select count(*) v from public.${reader}($1)`, [uncovered])).code, reader).toBe("42501");
      }
      expect(south.campaign).toBeTruthy();
      // One fewer resident of the place drops it below the 25 floor.
      await fixture("delete from public.civic_user_places where user_id=$1", [covered.residents[0]]);
      expect((await read(otherMember, chapter)).places).toEqual([]);
      expect(await anchor(region, false)).toMatchObject({ code: "" });
      expect((await page(otherMember)).code).toBe("42501");
      expect(await grant("regional_rep", false)).toMatchObject({ code: "" });
      expect((await civic(otherMember)).value).toBe(false);
      expect((await db.query("select * from public.organization_audit_events where organization_id=$1 and event_type='group_role_anchor_changed'", [org])).rowCount).toBe(2);
      // As narrowed by #14654: a chapter-only
      // Regional rep grant (no organization grant, no assigned region) gives
      // no Civic officer reach, in its own chapter or the sibling one.
      // Since #14659 (B1) such a grant can't be made; the row stands for one made before it.
      expect((await db.query("select count(*)::int n from public.organization_role_grants where user_id=$1 and role='regional_rep'", [otherMember])).rows[0].n).toBe(0);
      await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values ($1,$2,'regional_rep')", [otherMember, chapter]);
      expect((await civic(otherMember)).value).toBe(false);
      expect(await read(admin, chapter)).toEqual({ ...expected(covered), places: [] });
      for (const chapterId of [chapter, uncovered]) {
        for (const reader of ["civic_campaign_stats_for_org", "civic_member_officials_for_org", "civic_member_place_counts"]) {
          expect((await as(otherMember, `select count(*) v from public.${reader}($1)`, [chapterId])).code, reader).toBe("42501");
        }
      }
      expect(await chapterGrant("regional_rep", false)).toMatchObject({ code: "" });
      expect((await civic(otherMember)).value).toBe(false);
    } finally {
      await db.query("rollback to savepoint regional");
    }
  });

  // BUG-UNIONGROUND-COORDINATOR-PEOPLE-LIST-CHECKS-NEED-A-PROFILE-CHAPTER-20261220
  // (#15006): the two People checks read the list's organization through the
  // staff organization, as their role checks do. A Coordinator, and a Regional
  // rep in its region, with no chapter on the profile reach the list of their
  // one active organization; a member of two organizations with no profile
  // chapter is refused; a profile chapter keeps today's answer.
  it("reaches the People lists with no profile chapter through the one active organization (#15006)", async () => {
    await db.query("savepoint chapterless");
    try {
      const [root, region, sibling, child] = Array.from({ length: 4 }, () => randomUUID());
      await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North','region',null),($4,$1,$2,'South','region',null),($5,$1,$3,'City','chapter',$6)", [org, root, region, sibling, child, chapter]);
      await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$3)", [org, member, admin]);
      expect(await as(member, "select public.set_member_organization_role($1,'regional_rep',true) v", [otherMember])).toMatchObject({ code: "" });
      expect(await as(member, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, otherMember, region])).toMatchObject({ code: "" });
      const person = (user) => as(user, "select public.get_coordinator_people_person($1,$2) v", [list.id, member]);
      const lists = async (user) => ((await as(user, "select public.list_coordinator_people_lists() v")).value ?? []).map((entry) => entry.id);
      for (const user of [coordinator, otherMember]) {
        expect((await page(user)).code).toBe("");
      }
      await fixture("update public.member_profiles set chapter_id=null where id=any($1::uuid[])", [[coordinator, otherMember]]);
      for (const user of [coordinator, otherMember]) {
        const reached = await page(user);
        expect(reached.code, reached.message).toBe("");
        expect(await lists(user)).toContain(list.id);
        const read = await person(user);
        expect(read.code, read.message).toBe("");
      }
      // A second active organization and no profile chapter: no one staff organization, so no access.
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active'),($1,$3,'active') on conflict do nothing", [otherOrg, coordinator, otherMember]);
      for (const user of [coordinator, otherMember]) {
        expect((await page(user)).code).toBe("42501");
        expect(await lists(user)).not.toContain(list.id);
        expect((await person(user)).code).toBe("42501");
      }
      // With the profile chapter back, the answer is today's, even with the second organization.
      await fixture("update public.member_profiles set chapter_id=$2 where id=any($1::uuid[])", [[coordinator, otherMember], chapter]);
      for (const user of [coordinator, otherMember]) {
        expect((await page(user)).code).toBe("");
      }
    } finally {
      await db.query("rollback to savepoint chapterless");
    }
  });

  // BUG-UNIONGROUND-CHAPTER-SCOPED-COORDINATOR-WITHOUT-PROFILE-CHAPTER-PEOPLE-PAGE-REFUSED-20261220
  // (#15044): a Coordinator whose role is on the list's chapter only, with no
  // chapter on the profile, gets the same answer from the list check as from
  // the person check: both admit in one organization, both refuse in two.
  it("gives a chapter Coordinator with no profile chapter the list as well as the person (#15044)", async () => {
    await db.query("savepoint chapter_coordinator");
    const chapterCoordinator = randomUUID();
    try {
      await db.query("insert into auth.users(id,email) values ($1,$2)", [chapterCoordinator, `${chapterCoordinator}@example.invalid`]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, chapterCoordinator]);
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [chapterCoordinator, chapter]);
      await fixture("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [chapterCoordinator, chapter]);
      await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [chapterCoordinator, chapter]);
      const session = randomUUID(); sessions.set(chapterCoordinator, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), chapterCoordinator]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, chapterCoordinator]);
      const person = () => as(chapterCoordinator, "select public.get_coordinator_people_person($1,$2) v", [list.id, member]);
      const lists = async () => ((await as(chapterCoordinator, "select public.list_coordinator_people_lists() v")).value ?? []).map((entry) => entry.id);
      // With a profile chapter: today's answer, both checks admit.
      await fixture("update public.member_profiles set chapter_id=$2 where id=$1", [chapterCoordinator, chapter]);
      expect((await page(chapterCoordinator)).code).toBe("");
      expect((await person()).code).toBe("");
      // No profile chapter, one organization: the list admits as the person check does.
      await fixture("update public.member_profiles set chapter_id=null where id=$1", [chapterCoordinator]);
      const reached = await page(chapterCoordinator);
      expect(reached.code, reached.message).toBe("");
      expect(await lists()).toContain(list.id);
      expect((await person()).code).toBe("");
      // A second active organization: both refuse.
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [otherOrg, chapterCoordinator]);
      expect((await page(chapterCoordinator)).code).toBe("42501");
      expect(await lists()).not.toContain(list.id);
      expect((await person()).code).toBe("42501");
    } finally {
      await db.query("rollback to savepoint chapter_coordinator");
      sessions.delete(chapterCoordinator);
    }
  });

  it("gives configuration admins no contact-content authority", async () => {
    expect((await page(admin)).code).toBe("42501");
    expect((await page(member)).code).toBe("42501");
    expect((await page(foreign)).code).toBe("42501");
  });
  it("refuses cross-tenant targets and forged stage identifiers", async () => {
    expect((await as(coordinator, "select public.add_coordinator_people_member($1,$2) v", [list.id, foreign])).code).toBe("42501");
    expect((await save({ changes: { stageId: randomUUID(), nextStep: "Unsent", needsFollowUp: false } })).code).toBe("22023");
  });
  it("does not grant direct table or private-helper access to application roles", async () => {
    const result = await db.query("select has_table_privilege('authenticated','private.coordinator_people_current','select') auth_read, has_table_privilege('service_role','private.coordinator_people_history','insert') service_write, has_function_privilege('service_role','public.get_coordinator_people_person(uuid,uuid)','execute') service_rpc");
    expect(result.rows[0]).toEqual({ auth_read: false, service_write: false, service_rpc: false });
  });
  it("deduplicates a retried list creation", async () => {
    const request = { requestId: randomUUID(), chapterId: chapter, name: "Retry-safe list", stages: [] };
    const first = await setup(admin, request); const second = await setup(admin, request);
    expect(first.code, first.message).toBe(""); expect(second.value.id).toBe(first.value.id);
    expect((await setup(admin, { ...request, name: "Different payload" })).code).toBe("22023");
  });
  it("keeps next-step changes separate from recording a contact", async () => {
    const result = await save(); expect(result.code, result.message).toBe("");
    expect(result.value.revision).toBe(2); expect(result.value.lastContactAt).toBeNull();
    expect(result.value.nextStep).toBe("Next conversation");
  });
  it("retries one identical request without double-recording, and rejects reuse with changed content", async () => {
    const request = { expectedRevision: 2, requestId: randomUUID(), recordContact: true };
    const first = await save(request); expect(first.code, first.message).toBe("");
    const second = await save(request); expect(second).toEqual(first);
    expect(first.value.lastContactAt).toBeTruthy();
    expect((await save({ ...request, recordContact: false })).code).toBe("22023");
  });
  it("refuses stale writes without returning concurrent personal fields", async () => {
    const stale = await save(); expect(stale.code).toBe("PT409");
    expect(stale.message).not.toContain("Next conversation");
  });
  it("withholds the whole aggregate vector and goal for a small cohort", async () => {
    const result = await page(coordinator); expect(result.code, result.message).toBe("");
    expect(result.value.people).toHaveLength(1);
    expect(result.value.filterCounts.stages).toBeNull();
    expect(result.value.filterCounts.total).toBeNull();
    expect(result.value.goal).toBeNull();
  });
  it("distinguishes a hidden configured goal from an unconfigured one", async () => {
    await db.query("savepoint hidden_goal");
    try {
      const result = await setup(admin, { id: list.id, chapterId: chapter, expectedRevision: list.revision,
        name: list.name, stages: list.stages, goal: { target: 50, startOn: "2026-01-01", endOn: "2027-12-31" } });
      expect(result.code, result.message).toBe("");
      expect((await page(coordinator)).value.goal).toEqual({ hidden: true, reason: "small-group" });
    } finally { await db.query("rollback to savepoint hidden_goal"); }
  });
  it("reauthorizes MFA and the live session on each read", async () => {
    expect((await as(coordinator, "select public.get_coordinator_people_page($1,$2) v", [list.id, {}], { aal: "aal1" })).code).toBe("42501");
    expect((await as(coordinator, "select public.get_coordinator_people_page($1,$2) v", [list.id, {}], { session_id: randomUUID() })).code).toBe("42501");
  });
  it("ends content access on Coordinator role revocation", async () => {
    await db.query("savepoint role_loss");
    try {
      await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='coordinator'", [org, coordinator]);
      expect((await page(coordinator)).code).toBe("42501");
      expect((await save({ expectedRevision: 3 })).code).toBe("42501");
    } finally { await db.query("rollback to savepoint role_loss"); }
  });
  it("hides a departed subject even though an old row still exists", async () => {
    await db.query("savepoint subject_departure");
    try {
      await fixture("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2", [org, member]);
      expect((await page(coordinator)).value.people).toEqual([]);
      expect((await as(coordinator, "select public.get_coordinator_people_person($1,$2) v", [list.id, member])).code).toBe("42501");
    } finally { await db.query("rollback to savepoint subject_departure"); }
  });
  it("detaches a deleted writer without deleting another member's record", async () => {
    await db.query("savepoint actor_deletion");
    try {
      await db.query("delete from auth.users where id=$1", [coordinator]);
      const row = (await db.query("select member_id,contact_actor,updated_by,next_step from private.coordinator_people_current where list_id=$1 and member_id=$2", [list.id, member])).rows[0];
      expect(row).toEqual({ member_id: member, contact_actor: null, updated_by: null, next_step: "Next conversation" });
    } finally { await db.query("rollback to savepoint actor_deletion"); }
  });
  it("exports current and archived history only to their subject through own-data export", async () => {
    await db.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,next_step,actor_id,archived_at) values ($1,$2,'next_step','Archived personal step',$3,now())", [list.id, member, coordinator]);
    const exported = await as(member, "select public.get_member_data_export() v");
    expect(exported.code, exported.message).toBe("");
    const domains = exported.value.additionalDomains;
    expect(domains.coordinator_people_current[0].next_step).toBe("Next conversation");
    expect(domains.coordinator_people_history.some(entry => entry.next_step === "Archived personal step")).toBe(true);
    for (const entry of domains.coordinator_people_history) expect(entry).not.toHaveProperty("actor_id");
    const other = await as(otherMember, "select public.get_member_data_export() v");
    expect(other.value.additionalDomains.coordinator_people_current).toEqual([]);
    expect(other.value.additionalDomains.coordinator_people_history).toEqual([]);
  });
  it("installs candidate search with strict security attributes, grants, role/session checks, and 42501-before-22023 list validation (#13238)", async () => {
    const meta = (await db.query(`select p.prosecdef, p.provolatile, p.proconfig,
      has_function_privilege('authenticated', p.oid, 'execute') auth_exec,
      has_function_privilege('public', p.oid, 'execute') public_exec,
      has_function_privilege('anon', p.oid, 'execute') anon_exec,
      has_function_privilege('service_role', p.oid, 'execute') service_exec,
      exists (
        select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        where a.grantee <> p.proowner and (a.grantee <> 'authenticated'::regrole or a.is_grantable)
      ) unexpected_acl
      from pg_catalog.pg_proc p where p.oid = 'public.search_coordinator_people_candidates(uuid,text)'::regprocedure`)).rows[0];
    expect(meta).toMatchObject({
      prosecdef: true, provolatile: "v",
      auth_exec: true, public_exec: false, anon_exec: false, service_exec: false, unexpected_acl: false,
    });
    expect(meta.proconfig).toContain('search_path=""');

    await db.query("savepoint search_auth_matrix");
    try {
      for (const roleName of ["anon", "service_role"]) {
        await db.query("savepoint role_denied");
        try {
          await db.query(`set local role ${roleName}`);
          await expect(db.query("select public.search_coordinator_people_candidates($1,$2)", [list.id, "Ab"])).rejects.toMatchObject({ code: "42501" });
        } finally {
          await db.query("rollback to savepoint role_denied");
          await db.query("reset role");
        }
      }
      const stewardOnly = randomUUID();
      const stewardSession = randomUUID();
      await db.query("insert into auth.users(id,email) values($1,$2)", [stewardOnly, `${stewardOnly}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name='Steward Only' where id=$1", [stewardOnly, chapter]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, stewardOnly]);
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [stewardOnly, chapter]);
      const unitId = randomUUID();
      await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$2,$3,'Unit Auth','unit')", [unitId, org, chapter]);
      await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [stewardOnly, chapter]);
      await fixture("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [stewardOnly, chapter, unitId]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), stewardOnly]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [stewardSession, stewardOnly]);
      sessions.set(stewardOnly, stewardSession);

      // Session / MFA / PIN / role refusals
      expect((await search(coordinator, list.id, "Ab", { session_id: null })).code).toBe("42501");
      expect((await search(coordinator, list.id, "Ab", { session_id: randomUUID() })).code).toBe("42501");
      expect((await search(coordinator, list.id, "Ab", { aal: "aal1" })).code).toBe("42501");
      expect((await search(admin, list.id, "Ab")).code).toBe("42501");
      expect((await search(stewardOnly, list.id, "Ab")).code).toBe("42501");
      expect((await search(member, list.id, "Ab")).code).toBe("42501");

      await db.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [sessions.get(coordinator), coordinator]);
      expect((await search(coordinator, list.id, "Ab")).code).toBe("42501");
      await db.query("delete from private.member_pin_sessions where session_id=$1", [sessions.get(coordinator)]);

      // Invalid list gives 42501 even with a bad query term ("x" or null)
      for (const badTerm of ["x", null]) {
        expect((await search(coordinator, null, badTerm)).code).toBe("42501");
        expect((await search(coordinator, randomUUID(), badTerm)).code).toBe("42501");
      }
      // Archived list
      const archivedList = randomUUID();
      await db.query("insert into private.coordinator_people_lists(id,organization_id,chapter_id,name,archived_at) values($1,$2,$3,'Archived list',now())", [archivedList, org, chapter]);
      expect((await search(coordinator, archivedList, "x")).code).toBe("42501");
      // Foreign tenant list
      const foreignList = randomUUID();
      await db.query("insert into private.coordinator_people_lists(id,organization_id,chapter_id,name) values($1,$2,$3,'Foreign list')", [foreignList, otherOrg, otherChapter]);
      expect((await search(coordinator, foreignList, "x")).code).toBe("42501");
      // Other chapter in same org where chapter-only Coordinator lacks authority
      const extraChapter = `people-extra-${org}`;
      const extraList = randomUUID();
      const chCoord = randomUUID();
      const chCoordSession = randomUUID();
      await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Extra chapter',$1,188703,$2)", [extraChapter, org]);
      await db.query("insert into private.coordinator_people_lists(id,organization_id,chapter_id,name) values($1,$2,$3,'Extra list')", [extraList, org, extraChapter]);
      await db.query("insert into auth.users(id,email) values($1,$2)", [chCoord, `${chCoord}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name='Chapter Coord' where id=$1", [chCoord, chapter]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, chCoord]);
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [chCoord, chapter]);
      await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)", [chCoord, chapter]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), chCoord]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [chCoordSession, chCoord]);
      sessions.set(chCoord, chCoordSession);
      expect((await search(chCoord, extraList, "x")).code).toBe("42501");

      // Inactive organization list
      await fixture("update public.organizations set status='archived' where id=$1", [org]);
      expect((await search(coordinator, list.id, "x")).code).toBe("42501");
    } finally {
      await db.query("rollback to savepoint search_auth_matrix");
    }
  });

  it("matches exact Add-eligibility across org/chapter Coordinator scopes, multi-chapter profiles, revoked memberships, and unit-scoped list refusal (#13238)", async () => {
    await db.query("savepoint search_scope_parity");
    try {
      const unitA = randomUUID(), unitB = randomUUID();
      const secondChapter = `people-second-${org}`;
      await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Second chapter',$1,188704,$2)", [secondChapter, org]);
      await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$3,$4,'Unit A','unit'),($2,$3,$4,'Unit B','unit')", [unitA, unitB, org, chapter]);

      const chCoord = randomUUID();
      const chCoordSession = randomUUID();
      const unitCoord = randomUUID();
      const unitCoordSession = randomUUID();
      const inUnitA = randomUUID();
      const multiChapterUnitA = randomUUID();
      const inSecondOnly = randomUUID();
      const revokedOrg = randomUUID();
      const revokedChapter = randomUUID();
      const seeded = [
        { id: chCoord, name: "Scope Chapter Coordinator", profileChapter: chapter, chapterStatus: "active", orgStatus: "active", unit: unitA },
        { id: unitCoord, name: "Scope Unit Coordinator", profileChapter: chapter, chapterStatus: "active", orgStatus: "active", unit: unitA },
        { id: inUnitA, name: "Parity Alpha UnitA", profileChapter: chapter, chapterStatus: "active", orgStatus: "active", unit: unitA },
        { id: multiChapterUnitA, name: "Parity Beta MultiChapter", profileChapter: secondChapter, chapterStatus: "active", orgStatus: "active", unit: unitA, extraChapter: secondChapter },
        { id: inSecondOnly, name: "Parity Gamma SecondChapterOnly", profileChapter: secondChapter, chapterStatus: null, orgStatus: "active", extraChapter: secondChapter },
        { id: revokedOrg, name: "Parity Delta RevokedOrg", profileChapter: chapter, chapterStatus: "active", orgStatus: "revoked", unit: unitA, retainRow: true },
        { id: revokedChapter, name: "Parity Epsilon RevokedCh", profileChapter: chapter, chapterStatus: "revoked", orgStatus: "active", unit: unitA, retainRow: true },
      ];
      for (const p of seeded) {
        await db.query("insert into auth.users(id,email) values($1,$2)", [p.id, `${p.id}@example.invalid`]);
        await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [p.id, p.profileChapter, p.name]);
        await fixture("insert into public.organization_memberships(organization_id,user_id,status,revoked_at) values($1,$2,$3,case when $3='revoked' then now() end)", [org, p.id, p.orgStatus]);
        if (p.chapterStatus) {
          await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at,revoked_at) values($1,$2,$3,true,now(),case when $3='revoked' then now() end)", [p.id, chapter, p.chapterStatus]);
        }
        if (p.extraChapter) {
          await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [p.id, p.extraChapter]);
        }
        if (p.unit) {
          await fixture("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [p.unit, chapter, p.id]);
        }
        if (p.retainRow) {
          await db.query("insert into private.coordinator_people_current(list_id,member_id) values($1,$2)", [list.id, p.id]);
        }
      }
      // Chapter-wide Coordinator on list chapter + steward/admin roles on secondChapter (must NOT leak secondChapter-only members)
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [chCoord, secondChapter]);
      await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2),($1,'steward',$3),($1,'admin',$3)", [chCoord, chapter, secondChapter]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), chCoord]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [chCoordSession, chCoord]);
      sessions.set(chCoord, chCoordSession);

      // Unit-scoped Chapter Coordinator limited to Unit A (+ steward/admin on Unit B):
      // Main's coordinator_people_list_allowed calls private.member_has_chapter_role,
      // which excludes private.chapter_role_scopes; search and page both fail closed 42501.
      await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2),($1,'steward',$2),($1,'admin',$2)", [unitCoord, chapter]);
      await fixture("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3),($1,$2,'steward',$4)", [unitCoord, chapter, unitA, unitB]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), unitCoord]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [unitCoordSession, unitCoord]);
      sessions.set(unitCoord, unitCoordSession);
      expect((await page(unitCoord, list.id)).code).toBe("42501");
      expect((await search(unitCoord, list.id, "Parity")).code).toBe("42501");

      // Both org Coordinator and chapter-wide Coordinator see inUnitA + multiChapterUnitA only
      // (excluding inSecondOnly, revokedOrg, revokedChapter even with retained list rows)
      const orgRes = await search(coordinator, list.id, "Parity");
      expect(orgRes.code, orgRes.message).toBe("");
      expect(orgRes.value.map(r => r.userId).sort()).toEqual([inUnitA, multiChapterUnitA].sort());

      const chRes = await search(chCoord, list.id, "Parity");
      expect(chRes.code, chRes.message).toBe("");
      expect(chRes.value.map(r => r.userId).sort()).toEqual([inUnitA, multiChapterUnitA].sort());
      // Multi-chapter member appears once with the list chapter's name ("People chapter"), not profile's ("Second chapter")
      const multiRows = chRes.value.filter(r => r.userId === multiChapterUnitA);
      expect(multiRows).toEqual([{ userId: multiChapterUnitA, fullName: "Parity Beta MultiChapter", chapterName: "People chapter" }]);

      // Verify exact parity with independent rolled-back Add calls for both admitted callers
      for (const [caller, returned] of [[coordinator, orgRes.value], [chCoord, chRes.value]]) {
        const addEligible = [];
        for (const p of seeded.filter(x => x.name.startsWith("Parity"))) {
          await db.query("savepoint parity_add_probe");
          const added = await as(caller, "select public.add_coordinator_people_member($1,$2) v", [list.id, p.id]);
          await db.query("rollback to savepoint parity_add_probe");
          if (added.code === "") addEligible.push(p.id);
          else expect(added.code).toBe("42501");
        }
        expect(returned.map(r => r.userId).sort()).toEqual(addEligible.sort());
      }
    } finally {
      await db.query("rollback to savepoint search_scope_parity");
    }
  });

  it("enforces 2..100 trimmed query bounds, literal metacharacters, multibyte text, exact keys, and read-only behavior (#13238)", async () => {
    await db.query("savepoint search_bounds_and_literal");
    try {
      const special = randomUUID(), decoy = randomUUID(), multi = randomUUID(), longTarget = randomUUID();
      const hundred = "b".repeat(100);
      for (const [id, name] of [
        [special, "Lit 100%_\\exact Match"],
        [decoy, "Lit 100AXZexact Match"],
        [multi, "Álvaro Núñez"],
        [longTarget, hundred],
      ]) {
        await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, name]);
        await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [id, chapter]);
      }
      const beforeCurrent = (await db.query("select count(*)::int n from private.coordinator_people_current where list_id=$1", [list.id])).rows[0].n;
      const beforeHistory = (await db.query("select count(*)::int n from private.coordinator_people_history where list_id=$1", [list.id])).rows[0].n;

      for (const bad of [null, "", "   \t\u00A0\u2000\u3000\uFEFF", "a", " \ta\u00A0", "b".repeat(101)]) {
        expect((await search(coordinator, list.id, bad)).code, `bad query ${JSON.stringify(bad)}`).toBe("22023");
      }

      // 2 chars with surrounding tabs/NBSP/ideographic space/BOM
      const twoChar = await search(coordinator, list.id, "\t\u00A0ál\u3000\uFEFF");
      expect(twoChar.code, twoChar.message).toBe("");
      expect(twoChar.value).toEqual([{ userId: multi, fullName: "Álvaro Núñez", chapterName: "People chapter" }]);

      // Exact 100 chars
      const maxChar = await search(coordinator, list.id, hundred);
      expect(maxChar.code, maxChar.message).toBe("");
      expect(maxChar.value.map(r => r.userId)).toEqual([longTarget]);

      // Multibyte mixed case
      const mb = await search(coordinator, list.id, "áLvArO nÚñEz");
      expect(mb.code, mb.message).toBe("");
      expect(mb.value.map(r => r.userId)).toEqual([multi]);

      // Literal %, _, and backslash match only literal row, never decoy
      const lit = await search(coordinator, list.id, "100%_\\EXACT");
      expect(lit.code, lit.message).toBe("");
      expect(lit.value).toEqual([{ userId: special, fullName: "Lit 100%_\\exact Match", chapterName: "People chapter" }]);
      expect(Object.keys(lit.value[0]).sort()).toEqual(["chapterName", "fullName", "userId"]);

      // No match returns []
      const empty = await search(coordinator, list.id, "zzzz-no-such-member");
      expect(empty.code, empty.message).toBe("");
      expect(empty.value).toEqual([]);

      // Zero writes to current/history
      expect((await db.query("select count(*)::int n from private.coordinator_people_current where list_id=$1", [list.id])).rows[0].n).toBe(beforeCurrent);
      expect((await db.query("select count(*)::int n from private.coordinator_people_history where list_id=$1", [list.id])).rows[0].n).toBe(beforeHistory);
    } finally {
      await db.query("rollback to savepoint search_bounds_and_literal");
    }
  });

  it("caps results at 20 deterministic name/UUID rows with cutoff ties without displacement by ineligible earlier names (#13238)", async () => {
    await db.query("savepoint search_cap_order");
    try {
      const eligible = [];
      for (let i = 0; i < 21; i += 1) {
        const id = randomUUID();
        // Indices 18, 19, 20 share the exact same full_name across the 20/21 cutoff to test UUID tie-breaking
        const name = i >= 18 ? "CapSeed Tie-Cutoff" : `CapSeed ${String(i).padStart(2, "0")}`;
        eligible.push({ id, name });
        await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, name]);
        await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [id, chapter]);
      }
      // Earlier-sorting ineligible rows (revoked org membership & revoked chapter membership) must not displace eligible rows
      for (let i = 0; i < 5; i += 1) {
        const id = randomUUID();
        const name = `!000 CapSeed Ineligible ${i}`;
        await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, name]);
        await fixture("insert into public.organization_memberships(organization_id,user_id,status,revoked_at) values($1,$2,$3,case when $3='revoked' then now() end)", [org, id, i % 2 === 0 ? "revoked" : "active"]);
        await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at,revoked_at) values($1,$2,$3,true,now(),case when $3='revoked' then now() end)", [id, chapter, i % 2 === 0 ? "active" : "revoked"]);
      }

      const expected = (await db.query(
        "select p.id as \"userId\", p.full_name as \"fullName\" from public.member_profiles p where p.id = any($1::uuid[]) order by p.full_name, p.id limit 20",
        [eligible.map(e => e.id)],
      )).rows.map(r => ({ ...r, chapterName: "People chapter" }));

      const first = await search(coordinator, list.id, "CapSeed");
      const second = await search(coordinator, list.id, "CapSeed");
      expect(first.code, first.message).toBe("");
      expect(first.value).toHaveLength(20);
      expect(first.value).toEqual(expected);
      expect(second.value).toEqual(first.value);
    } finally {
      await db.query("rollback to savepoint search_cap_order");
    }
  });

  it("drops stale search results and refuses Add independently after scope narrowing, membership/role/session revocation, or list archive (#13238)", async () => {
    await db.query("savepoint search_revocations");
    try {
      const unitA = randomUUID(), unitB = randomUUID();
      await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$3,$4,'Rev Unit A','unit'),($2,$3,$4,'Rev Unit B','unit')", [unitA, unitB, org, chapter]);
      const chCoord = randomUUID(), chSession = randomUUID(), target = randomUUID();
      for (const [id, name, u] of [[chCoord, "Rev Chapter Coord", unitA], [target, "Rev Target Person", unitA]]) {
        await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, name]);
        await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [id, chapter]);
        await fixture("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [u, chapter, id]);
      }
      await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)", [chCoord, chapter]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), chCoord]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [chSession, chCoord]);
      sessions.set(chCoord, chSession);

      const baseline = await search(chCoord, list.id, "Rev Target");
      expect(baseline.code, baseline.message).toBe("");
      expect(baseline.value.map(r => r.userId)).toEqual([target]);

      const assertTargetGone = async (expectedSearchCode) => {
        const after = await search(chCoord, list.id, "Rev Target");
        if (expectedSearchCode === "") expect(after.value).toEqual([]);
        else expect(after.code).toBe(expectedSearchCode);
        const addRes = await as(chCoord, "select public.add_coordinator_people_member($1,$2) v", [list.id, target]);
        expect(addRes.code).toBe("42501");
        expect((await db.query("select count(*)::int n from private.coordinator_people_current where list_id=$1 and member_id=$2", [list.id, target])).rows[0].n).toBe(0);
      };

      // (a) Narrow caller's Coordinator role to Unit B while target stays in Unit A
      await db.query("savepoint rev_unit");
      await fixture("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [chCoord, chapter, unitB]);
      await assertTargetGone("42501");
      await db.query("rollback to savepoint rev_unit");

      // (b) Revoke target's organization membership (and chapter membership)
      await db.query("savepoint rev_member");
      await fixture("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2", [org, target]);
      await assertTargetGone("");
      await db.query("rollback to savepoint rev_member");

      await db.query("savepoint rev_chapter_member");
      await fixture("update public.member_chapter_memberships set status='revoked',revoked_at=now() where chapter_id=$1 and user_id=$2", [chapter, target]);
      await assertTargetGone("");
      await db.query("rollback to savepoint rev_chapter_member");

      // (c) Revoke caller's Coordinator role
      await db.query("savepoint rev_role");
      await fixture("delete from public.member_role_chapters where user_id=$1 and role='coordinator' and chapter_id=$2", [chCoord, chapter]);
      await assertTargetGone("42501");
      await db.query("rollback to savepoint rev_role");

      // (d) Invalidate caller's session
      await db.query("savepoint rev_session");
      await db.query("delete from auth.sessions where id=$1", [chSession]);
      await assertTargetGone("42501");
      await db.query("rollback to savepoint rev_session");

      // (e) Archive list
      await db.query("savepoint rev_archive");
      expect((await as(admin, "select public.archive_coordinator_people_list($1) v", [list.id])).code).toBe("");
      await assertTargetGone("42501");
      await db.query("rollback to savepoint rev_archive");
    } finally {
      await db.query("rollback to savepoint search_revocations");
    }
  });

  it("hides contents and refuses writes after list archive without destroying history", async () => {
    const before = (await db.query("select count(*)::int n from private.coordinator_people_history where member_id=$1", [member])).rows[0].n;
    const archive = await as(admin, "select public.archive_coordinator_people_list($1) v", [list.id]);
    expect(archive.code, archive.message).toBe("");
    expect((await page(coordinator)).code).toBe("42501");
    expect((await save({ expectedRevision: 3 })).code).toBe("42501");
    expect((await db.query("select count(*)::int n from private.coordinator_people_history where member_id=$1", [member])).rows[0].n).toBe(before);
  });
  it("removes the subject's personal copies and preserves only an unlinked organization total on account deletion", async () => {
    await db.query("delete from auth.users where id=$1", [member]);
    for (const table of ["coordinator_people_current", "coordinator_people_history"]) {
      expect((await db.query(`select count(*)::int n from private.${table} where member_id=$1`, [member])).rows[0].n).toBe(0);
    }
    const retained = (await db.query("select * from private.coordinator_people_minimized_totals where organization_id=$1", [org])).rows[0];
    expect(retained).toBeTruthy();
    expect(Object.keys(retained).sort()).toEqual(["contact_events", "next_step_changes", "organization_id"]);
    expect(JSON.stringify(retained)).not.toContain(member);
    expect(JSON.stringify(retained)).not.toContain("Archived personal step");
  });
});

live("Coordinator candidate search two-session read-committed revocation (#13238)", () => {
  it("waits on the graph lock during revocation and observes committed loss of access", async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const writer = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "coordinator-search-2s-writer" });
    const reader = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "coordinator-search-2s-reader" });
    const observer = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "coordinator-search-2s-observer" });
    await writer.connect();
    await reader.connect();
    await observer.connect();

    const org = randomUUID();
    const chapter = `people-2s-${org}`;
    const admin = randomUUID();
    const coord = randomUUID();
    const target = randomUUID();
    const adminSession = randomUUID();
    const coordSession = randomUUID();
    const listId = randomUUID();
    const users = [admin, coord, target];
    let pendingReader = null;

    const runReaderSearch = async () => {
      await reader.query("begin isolation level read committed");
      try {
        await reader.query("set local lock_timeout = '4s'");
        await reader.query("set local statement_timeout = '5s'");
        await reader.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: coord, role: "authenticated", aal: "aal2", session_id: coordSession }),
        ]);
        await reader.query("set local role authenticated");
        const res = await reader.query("select public.search_coordinator_people_candidates($1,$2) v", [listId, "TwoSession Target"]);
        await reader.query("reset role");
        await reader.query("commit");
        return { code: "", value: res.rows[0]?.v };
      } catch (error) {
        await reader.query("rollback").catch(() => {});
        return { code: error.code, message: error.message };
      }
    };

    try {
      const writerPid = (await writer.query("select pg_catalog.pg_backend_pid()::int pid")).rows[0].pid;
      const readerPid = (await reader.query("select pg_catalog.pg_backend_pid()::int pid")).rows[0].pid;

      await writer.query("begin");
      await writer.query("set local session_replication_role = replica");
      await writer.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [users]);
      await writer.query("insert into public.organizations(id,slug,name) values($1,$2,'TwoSession Org')", [org, `people-2s-${org}`]);
      await writer.query("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'TwoSession Chapter',$1,188799,$2)", [chapter, org]);
      await writer.query("insert into public.member_profiles(id,full_name,chapter_id) values($1,'TwoSession Admin',$4),($2,'TwoSession Coord',$4),($3,'TwoSession Target',$4) on conflict(id) do update set full_name=excluded.full_name,chapter_id=excluded.chapter_id", [admin, coord, target, chapter]);
      await writer.query("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from unnest($2::uuid[]) id", [org, users]);
      await writer.query("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,$1,'active',true,now() from unnest($2::uuid[]) id", [chapter, users]);
      await writer.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2),($1,$3,'coordinator',$2)", [org, admin, coord]);
      await writer.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now()),($3,$4,'totp','verified',now(),now())", [randomUUID(), admin, randomUUID(), coord]);
      await writer.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now()),($3,$4,'aal2',now(),now())", [adminSession, admin, coordSession, coord]);
      await writer.query("insert into private.coordinator_people_lists(id,organization_id,chapter_id,name) values($1,$2,$3,'TwoSession List')", [listId, org, chapter]);
      await writer.query("set local session_replication_role = origin");
      await writer.query("commit");

      const baseline = await runReaderSearch();
      expect(baseline.code, baseline.message).toBe("");
      expect(baseline.value.map(r => r.userId)).toEqual([target]);

      // Exercise the real production revocation RPC with triggers enabled,
      // holding its transaction open while the concurrent reader searches.
      await writer.query("begin isolation level read committed");
      await writer.query("set local lock_timeout = '4s'");
      await writer.query("set local statement_timeout = '5s'");
      await writer.query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: admin, role: "authenticated", aal: "aal2", session_id: adminSession }),
      ]);
      await writer.query("set local role authenticated");
      const revoked = await writer.query("select public.set_member_organization_role($1, 'coordinator', false) v", [coord]);
      expect(revoked.rows[0]?.v).toMatchObject({
        organizationId: org,
        userId: coord,
        role: "coordinator",
        enabled: false,
        changed: true,
      });
      await writer.query("reset role");

      pendingReader = runReaderSearch();
      const deadline = Date.now() + 5000;
      let blocked = null;
      while (Date.now() < deadline) {
        const { rows } = await observer.query(
          `with expected as (
             select
               ((k >> 32) & 4294967295::bigint)::oid as classid,
               (k & 4294967295::bigint)::oid as objid
             from (select pg_catalog.hashtextextended('message-lifecycle-global', 0) as k) s
           )
           select
             a.wait_event_type,
             a.wait_event,
             pg_catalog.pg_blocking_pids(a.pid) as blocking_pids,
             l.mode as waiting_mode,
             l.granted as waiting_granted,
             l.objsubid as waiting_objsubid,
             (l.classid = e.classid and l.objid = e.objid) as key_matches,
             exists (
               select 1 from pg_catalog.pg_locks h
               where h.pid = $2 and h.locktype = 'advisory' and h.objsubid = 1
                 and h.classid = e.classid and h.objid = e.objid
                 and h.mode = 'ExclusiveLock' and h.granted = true
             ) as blocker_holds_global_lock,
             exists (
               select 1 from pg_catalog.pg_locks h
               where h.pid = $2 and h.locktype = 'advisory' and h.objsubid = 2
                 and h.classid = 509::oid and h.objid = 700::oid
                 and h.mode = 'ExclusiveLock' and h.granted = true
             ) as blocker_holds_graph_lock
           from pg_catalog.pg_stat_activity a
           cross join expected e
           left join pg_catalog.pg_locks l
             on l.pid = a.pid and l.locktype = 'advisory' and l.granted = false
           where a.pid = $1`,
          [readerPid, writerPid],
        );
        blocked = rows[0] ?? null;
        if (
          blocked
          && blocked.wait_event_type === "Lock"
          && blocked.wait_event === "advisory"
          && Array.isArray(blocked.blocking_pids)
          && blocked.blocking_pids.includes(writerPid)
          && blocked.waiting_granted === false
          && blocked.key_matches === true
          && blocked.blocker_holds_global_lock === true
          && blocked.blocker_holds_graph_lock === true
        ) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(blocked).toMatchObject({
        wait_event_type: "Lock",
        wait_event: "advisory",
        blocking_pids: [writerPid],
        waiting_mode: "ShareLock",
        waiting_granted: false,
        waiting_objsubid: 1,
        key_matches: true,
        blocker_holds_global_lock: true,
        blocker_holds_graph_lock: true,
      });

      await writer.query("commit");
      const afterCommit = await pendingReader;
      expect(afterCommit.code).toBe("42501");
    } finally {
      await writer.query("rollback").catch(() => {});
      if (pendingReader) await pendingReader.catch(() => {});
      try {
        await writer.query("begin");
        // #15796: the revoked role left a notice; it goes with what hangs on it, before the keys are off.
        await writer.query("delete from public.member_notifications where user_id=any($1::uuid[])", [users]);
        await writer.query("set local session_replication_role = replica");
        await writer.query("delete from public.organization_audit_events where organization_id=$1", [org]);
        await writer.query("delete from private.coordinator_people_lists where id=$1", [listId]);
        await writer.query("delete from public.organization_role_grants where organization_id=$1", [org]);
        await writer.query("delete from public.member_chapter_memberships where chapter_id=$1", [chapter]);
        await writer.query("delete from public.organization_memberships where organization_id=$1", [org]);
        await writer.query("delete from public.member_profiles where id=any($1::uuid[])", [users]);
        await writer.query("delete from public.chapters where id=$1", [chapter]);
        await writer.query("delete from public.organizations where id=$1", [org]);
        await writer.query("delete from auth.sessions where user_id=any($1::uuid[])", [users]);
        await writer.query("delete from auth.mfa_factors where user_id=any($1::uuid[])", [users]);
        await writer.query("delete from auth.users where id=any($1::uuid[])", [users]);
        await writer.query("set local session_replication_role = origin");
        await writer.query("commit");
      } catch {
        await writer.query("rollback").catch(() => {});
      }
      await observer.end().catch(() => {});
      await reader.end().catch(() => {});
      await writer.end().catch(() => {});
    }
  }, 30000);
});
